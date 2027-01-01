import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { getPool, withWorkspaceTx } from "@/lib/db";
import { refreshSystemPrices, triggerPriceAlertNotifications } from "@/server/market";
import { generateReminders } from "@/server/notifications";
import { runReconciliation } from "@/server/reconciliation";

export const dynamic = "force-dynamic";

function bearerMatches(authHeader: string, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const actual = Buffer.from(authHeader, "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/**
 * GET /api/cron/daily
 * Scheduled maintenance job (Vercel Cron or external scheduler).
 * Requires `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  const auth = request.headers.get("authorization") ?? "";
  if (!bearerMatches(auth, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }
  try {
    const priceResult = await refreshSystemPrices();
    const client = await getPool().connect();
    let alertCount = 0;
    let sessionsCleaned = 0;
    try {
      await client.query("BEGIN");
      alertCount = await triggerPriceAlertNotifications(client);
      const cleanedSessions = await client.query(`DELETE FROM user_sessions WHERE expires_at < now() OR revoked_at IS NOT NULL`);
      sessionsCleaned = cleanedSessions.rowCount ?? 0;
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    const wsRes = await getPool().query<{ id: string; kind: string }>(`SELECT id, kind FROM workspaces WHERE archived_at IS NULL`);
    let remindersCreated = 0;
    let reconciled = 0;
    for (const ws of wsRes.rows) {
      if (ws.kind === "business") {
        const rem = await generateReminders(ws.id);
        remindersCreated += rem.created;
      }
      try {
        await withWorkspaceTx(ws.id, async (rc) => {
          await runReconciliation(rc, ws.id, "Cron");
        });
        reconciled += 1;
      } catch {
        // Continue reconciling remaining workspaces.
      }
    }
    return NextResponse.json({
      ok: true,
      priceRefresh: priceResult.ok,
      alertNotifications: alertCount,
      remindersCreated,
      workspacesReconciled: reconciled,
      sessionsCleaned,
    });
  } catch (error) {
    console.error("[api/cron/daily] failed:", error);
    return NextResponse.json({ ok: false, error: "Daily cron failed." }, { status: 500 });
  }
}
