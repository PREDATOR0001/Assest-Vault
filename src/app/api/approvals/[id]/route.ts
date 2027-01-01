import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { postJournalEntry } from "@/server/journal";

export const dynamic = "force-dynamic";

/**
 * POST /api/approvals/:id { decision: "approved" | "rejected", note?: string }
 * Maker-checker decision. Enforces four-eyes separation when multiple
 * owners/admins exist, and executes approved late-fee postings/waivers with
 * balanced double-entry journal entries.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as { decision?: unknown; note?: unknown } | null;
  const decision = body?.decision === "approved" || body?.decision === "rejected" ? body.decision : null;
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";
  if (!decision) {
    return NextResponse.json({ ok: false, error: "Decision must be approved or rejected." }, { status: 400 });
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const found = await client.query<{
      status: string;
      requested_by_user_id: string | null;
      action_type: string;
      entity_id: string;
      payload: Record<string, unknown> | null;
    }>(
      `SELECT status, requested_by_user_id, action_type, entity_id, payload
       FROM approval_requests WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspace!.id, id],
    );
    const reqRow = found.rows[0];
    if (!reqRow) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Approval request not found." }, { status: 404 });
    }
    if (reqRow.status !== "pending") {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "This request has already been decided." }, { status: 409 });
    }
    // Enforce four-eyes control when more than one owner/admin belongs to this workspace.
    if (reqRow.requested_by_user_id && reqRow.requested_by_user_id === guard.user!.id) {
      const approversRes = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM workspace_members
         WHERE workspace_id = $1 AND role IN ('owner', 'admin')`,
        [workspace!.id],
      );
      if (Number(approversRes.rows[0]?.n ?? 0) > 1) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { ok: false, error: "Another owner or admin must review your own approval request." },
          { status: 403 },
        );
      }
    }

    await client.query(
      `UPDATE approval_requests
       SET status = $3, decided_by_user_id = $4, decided_by_name = $5, decided_at = now(), decision_note = $6
       WHERE workspace_id = $1 AND id = $2`,
      [workspace!.id, id, decision, guard.user!.id, guard.user!.name, note],
    );

    // Automatically execute approved late-fee posting or waiver.
    if (decision === "approved" && (reqRow.action_type === "late_fee_post" || reqRow.action_type === "late_fee_waiver")) {
      const rawFee = Number(reqRow.payload?.amountPaise ?? 0);
      const amountPaise = Number.isFinite(rawFee) ? Math.max(0, Math.round(rawFee)) : 0;
      const effectiveDate =
        typeof reqRow.payload?.effectiveDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(reqRow.payload.effectiveDate)
          ? reqRow.payload.effectiveDate
          : todayISO();
      if (amountPaise > 0) {
        const entryRes = await client.query<{ additional_charges_paise: string; status: string }>(
          `SELECT additional_charges_paise, status FROM ledger_entries WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
          [workspace!.id, reqRow.entity_id],
        );
        const entryRow = entryRes.rows[0];
        if (!entryRow) {
          await client.query("ROLLBACK");
          return NextResponse.json({ ok: false, error: "Target ledger entry not found." }, { status: 404 });
        }
        if (["draft", "cancelled", "closed", "settled", "written_off"].includes(entryRow.status)) {
          await client.query("ROLLBACK");
          return NextResponse.json(
            { ok: false, error: `Cannot apply late fee operation to a "${entryRow.status}" entry.` },
            { status: 409 },
          );
        }
        const current = Number(entryRow.additional_charges_paise);
        const paidChargesRes = await client.query<{ paid: string }>(
          `SELECT COALESCE(sum(a.charges_paise), 0)::text AS paid
           FROM payments p
           JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
           WHERE p.workspace_id = $1 AND p.entry_id = $2 AND p.status = 'posted'`,
          [workspace!.id, reqRow.entity_id],
        );
        const paidCharges = Number(paidChargesRes.rows[0]?.paid ?? 0);
        const next =
          reqRow.action_type === "late_fee_post"
            ? current + amountPaise
            : Math.max(paidCharges, current - amountPaise);
        const delta = Math.abs(next - current);
        if (delta > 0) {
          await client.query(
            `UPDATE ledger_entries SET additional_charges_paise = $3 WHERE workspace_id = $1 AND id = $2`,
            [workspace!.id, reqRow.entity_id, next],
          );
          await client.query(
            `INSERT INTO ledger_status_history (
               workspace_id, id, entry_id, at, actor, field, from_value, to_value, reason
             ) VALUES ($1,$2,$3,now(),$4,'additionalChargesPaise',$5,$6,$7)`,
            [
              workspace!.id,
              `HIS-${randomUUID().slice(0, 8)}`,
              reqRow.entity_id,
              guard.user!.name,
              String(current),
              String(next),
              note || `${reqRow.action_type} (${id})`,
            ],
          );
          // Use 1200 Accrued Charges Receivable (never 1100 Loans Receivable) so fees never
          // pollute loan principal or double-count 4100 Fee & Charges Income upon cash receipt.
          await postJournalEntry(client, {
            workspaceId: workspace!.id,
            entryDate: effectiveDate,
            sourceType: reqRow.action_type,
            sourceId: id,
            memo:
              reqRow.action_type === "late_fee_post"
                ? `Approved late fee on ${reqRow.entity_id}`
                : `Approved late-fee waiver on ${reqRow.entity_id}`,
            createdBy: guard.user!.name,
            lines:
              reqRow.action_type === "late_fee_post"
                ? [
                    { accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: delta, creditPaise: 0 },
                    { accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: 0, creditPaise: delta },
                  ]
                : [
                    { accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: delta, creditPaise: 0 },
                    { accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: 0, creditPaise: delta },
                  ],
          });
          await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [workspace!.id]);
        }
      }
    }

    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, $4, 'approval_request', $5, $6::jsonb)`,
      [
        workspace!.id,
        guard.user!.id,
        guard.user!.name,
        `approval.${decision}`,
        id,
        JSON.stringify({ actionType: reqRow.action_type, targetId: reqRow.entity_id, note }),
      ],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, status: decision });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not decide approval request.", "api/approvals/[id] POST");
  } finally {
    client.release();
  }
}
