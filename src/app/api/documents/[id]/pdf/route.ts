import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { renderDocumentPdf } from "@/server/pdf";
import { safeContentDispositionFilename } from "@/server/storage";
import type { DocumentRecord } from "@/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  const requestedRevRaw = new URL(request.url).searchParams.get("revision");
  const requestedRev = requestedRevRaw && /^\d+$/.test(requestedRevRaw) ? Number(requestedRevRaw) : null;
  try {
    const row = await withWorkspaceTx(workspace!.id, async (client) => {
      const res = requestedRev
        ? await client.query(
            `SELECT d.id, d.number, d.type, r.revision, d.customer_id, d.entry_id, d.doc_key, d.created_at, r.snapshot
             FROM documents d
             JOIN document_revisions r
               ON r.workspace_id = d.workspace_id AND r.document_id = d.id AND r.revision = $3
             WHERE d.workspace_id = $1 AND d.id = $2`,
            [workspace!.id, id, requestedRev],
          )
        : await client.query(
            `SELECT d.*, r.snapshot
             FROM documents d
             JOIN document_revisions r
               ON r.workspace_id = d.workspace_id AND r.document_id = d.id AND r.revision = d.revision
             WHERE d.workspace_id = $1 AND d.id = $2`,
            [workspace!.id, id],
          );
      return res.rows[0] ?? null;
    });
    if (!row) {
      return NextResponse.json({ ok: false, error: "Document not found." }, { status: 404 });
    }
    const doc: DocumentRecord = {
      id: row.id,
      number: row.number,
      type: row.type,
      revision: Number(row.revision),
      createdAt: String(row.created_at),
      customerId: row.customer_id ?? undefined,
      entryId: row.entry_id ?? undefined,
      key: row.doc_key ?? undefined,
      snapshot: row.snapshot,
    };
    const { buffer, sha256, filename } = renderDocumentPdf(doc);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeContentDispositionFilename(filename)}"`,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Document-SHA256": sha256,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error, "Could not render document PDF.", "api/documents/[id]/pdf GET");
  }
}
