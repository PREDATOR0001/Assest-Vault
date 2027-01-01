import { guardWorkspace } from "@/lib/api-auth";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Lightweight Server-Sent Events (SSE) stream for real-time workspace updates.
 * Emits `event: rev` whenever `workspaces.rev` changes (every ~4s check, indexed
 * PK read), plus a heartbeat comment every ~16s. Cleans up immediately when
 * the client disconnects.
 */
export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const workspaceId = workspace!.id;

  const encoder = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastRev: number | null = null;
  let tick = 0;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const checkRev = async () => {
        if (closed) return;
        try {
          const res = await getPool().query<{ rev: string }>(
            `SELECT rev::text AS rev FROM workspaces WHERE id = $1`,
            [workspaceId],
          );
          const rev = res.rows[0] ? Number(res.rows[0].rev) : null;
          if (rev !== null && rev !== lastRev) {
            lastRev = rev;
            send(`event: rev\ndata: ${JSON.stringify({ rev, workspaceId })}\n\n`);
          } else {
            tick += 1;
            if (tick % 4 === 0) send(`: ping\n\n`);
          }
        } catch {
          // Keep stream alive across transient pool hiccups; client also polls as fallback.
        }
      };

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };

      request.signal.addEventListener("abort", cleanup, { once: true });

      // Send initial revision immediately on connect.
      await checkRev();
      if (!closed) {
        timer = setInterval(() => {
          void checkRev();
        }, 4_000);
      }
    },
    cancel() {
      closed = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
