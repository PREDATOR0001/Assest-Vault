import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { generateRepaymentSchedule } from "@/lib/loans";
import { loadWorkspaceSlice } from "@/server/workspace-store";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  try {
    const res = await withWorkspaceTx(workspace!.id, (client) =>
      client.query(
        `SELECT instalment_no, due_date, principal_due_paise, interest_due_paise, total_due_paise, status
         FROM ledger_repayment_schedules WHERE workspace_id = $1 AND entry_id = $2 ORDER BY instalment_no ASC`,
        [workspace!.id, id],
      ),
    );
    return NextResponse.json({
      ok: true,
      schedule: res.rows.map((r) => ({
        instalmentNo: Number(r.instalment_no),
        dueDate: r.due_date,
        principalDuePaise: Number(r.principal_due_paise),
        interestDuePaise: Number(r.interest_due_paise),
        totalDuePaise: Number(r.total_due_paise),
        status: r.status,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load repayment schedule.", "api/ledger/[id]/schedule GET");
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as { mode?: unknown; instalments?: unknown } | null;
  const mode =
    body?.mode === "bullet" || body?.mode === "monthly_interest" || body?.mode === "equal_instalments"
      ? body.mode
      : "equal_instalments";
  const instalments = Math.max(1, Math.min(36, Math.round(Number(body?.instalments ?? 3) || 3)));
  try {
    const schedule = await withWorkspaceTx(workspace!.id, async (client) => {
      const slice = await loadWorkspaceSlice(client, workspace!.id, workspace!.kind);
      const entry = slice.entries.find((e) => e.id === id);
      if (!entry) return null;
      const rows = generateRepaymentSchedule(entry, mode, instalments);
      await client.query(`DELETE FROM ledger_repayment_schedules WHERE workspace_id = $1 AND entry_id = $2`, [workspace!.id, id]);
      for (const row of rows) {
        await client.query(
          `INSERT INTO ledger_repayment_schedules (
             workspace_id, entry_id, instalment_no, due_date, principal_due_paise, interest_due_paise, total_due_paise, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,'upcoming')`,
          [workspace!.id, id, row.instalmentNo, row.dueDate, row.principalDuePaise, row.interestDuePaise, row.totalDuePaise],
        );
      }
      return rows;
    });
    if (!schedule) {
      return NextResponse.json({ ok: false, error: "Ledger entry not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, mode, schedule });
  } catch (error) {
    return errorResponse(error, "Could not generate repayment schedule.", "api/ledger/[id]/schedule POST");
  }
}
