import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { getPool, setWorkspaceRls, withWorkspaceTx } from "@/lib/db";
import { runReconciliation } from "@/server/reconciliation";

export const dynamic = "force-dynamic";

export async function GET() {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  try {
    const res = await withWorkspaceTx(workspace!.id, (client) =>
      client.query(
        `SELECT id, ok, checked_payments, checked_documents, checked_entries, journal_balanced, issues, run_by, checked_at
         FROM reconciliation_runs WHERE workspace_id = $1 ORDER BY checked_at DESC LIMIT 20`,
        [workspace!.id],
      ),
    );
    return NextResponse.json({
      ok: true,
      runs: res.rows.map((r) => ({
        runId: r.id,
        ok: Boolean(r.ok),
        checkedPayments: Number(r.checked_payments),
        checkedDocuments: Number(r.checked_documents),
        checkedEntries: Number(r.checked_entries),
        journalBalanced: Boolean(r.journal_balanced),
        issues: Array.isArray(r.issues) ? r.issues : [],
        runBy: r.run_by,
        checkedAt: r.checked_at,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load reconciliation history.", "api/reconciliation GET");
  }
}

export async function POST() {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const report = await runReconciliation(client, workspace!.id, guard.user!.name);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, 'reconciliation.run', 'workspace', $1, $4::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, JSON.stringify({ runId: report.runId, ok: report.ok, issueCount: report.issues.length })],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, report });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not run reconciliation.", "api/reconciliation POST");
  } finally {
    client.release();
  }
}
