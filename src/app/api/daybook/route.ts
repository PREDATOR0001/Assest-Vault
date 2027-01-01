import { NextResponse } from "next/server";
import type { PoolClient } from "pg";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { withWorkspaceTx } from "@/lib/db";

export const dynamic = "force-dynamic";

async function computeDayTotals(client: PoolClient, workspaceId: string, date: string) {
  const inRes = await client.query<{ method: string; total: string }>(
    `SELECT method, COALESCE(sum(amount_paise), 0)::text AS total
     FROM payments
     WHERE workspace_id = $1 AND date = $2::date AND status = 'posted' AND kind = 'receipt'
     GROUP BY method`,
    [workspaceId, date],
  );
  const byMethod = new Map(inRes.rows.map((r) => [r.method, Number(r.total)]));
  // Count cash disbursed from ledger_disbursements excluding zero-cash rollovers,
  // preferring actual journal cash-out when present (1000 Cash & Bank credit lines).
  const cashOutJournalRes = await client.query<{ total: string }>(
    `SELECT COALESCE(sum(jl.credit_paise), 0)::text AS total
     FROM journal_entries je
     JOIN journal_lines jl ON jl.workspace_id = je.workspace_id AND jl.journal_id = je.id
     WHERE je.workspace_id = $1 AND je.entry_date = $2::date
       AND jl.account_code = '1000' AND jl.credit_paise > 0
       AND je.source_type IN ('ledger_disbursement', 'disbursement', 'payment_reversal')`,
    [workspaceId, date],
  );
  const journalOut = Number(cashOutJournalRes.rows[0]?.total ?? 0);
  const outRes = await client.query<{ total: string }>(
    `SELECT COALESCE(sum(principal_paise), 0)::text AS total
     FROM ledger_entries
     WHERE workspace_id = $1 AND entry_date = $2::date
       AND parent_entry_id IS NULL
       AND status NOT IN ('draft', 'cancelled')`,
    [workspaceId, date],
  );
  return {
    cashInPaise: byMethod.get("cash") ?? 0,
    upiInPaise: byMethod.get("upi") ?? 0,
    bankInPaise: byMethod.get("bank_transfer") ?? 0,
    chequeInPaise: byMethod.get("cheque") ?? 0,
    otherInPaise: byMethod.get("other") ?? 0,
    cashOutPaise: journalOut > 0 ? journalOut : Number(outRes.rows[0]?.total ?? 0),
  };
}

export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Day-book belongs to business workspaces." }, { status: 400 });
  }
  const dateParam = new URL(request.url).searchParams.get("date");
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayISO();
  try {
    const result = await withWorkspaceTx(workspace!.id, async (client) => {
      const totals = await computeDayTotals(client, workspace!.id, date);
      const prev = await client.query<{ counted_cash_paise: string }>(
        `SELECT counted_cash_paise FROM day_book_closes
         WHERE workspace_id = $1 AND close_date < $2::date
         ORDER BY close_date DESC LIMIT 1`,
        [workspace!.id, date],
      );
      const history = await client.query(
        `SELECT * FROM day_book_closes WHERE workspace_id = $1 ORDER BY close_date DESC LIMIT 30`,
        [workspace!.id],
      );
      return {
        suggestedOpeningCashPaise: Number(prev.rows[0]?.counted_cash_paise ?? 0),
        totals,
        closes: history.rows.map((r) => ({
          closeDate: r.close_date,
          openingCashPaise: Number(r.opening_cash_paise),
          cashInPaise: Number(r.cash_in_paise),
          cashOutPaise: Number(r.cash_out_paise),
          upiInPaise: Number(r.upi_in_paise),
          bankInPaise: Number(r.bank_in_paise),
          chequeInPaise: Number(r.cheque_in_paise),
          otherInPaise: Number(r.other_in_paise),
          expectedCashPaise: Number(r.expected_cash_paise),
          countedCashPaise: Number(r.counted_cash_paise),
          variancePaise: Number(r.variance_paise),
          notes: r.notes,
          closedBy: r.closed_by,
          closedAt: r.closed_at,
        })),
      };
    });
    return NextResponse.json({ ok: true, date, ...result });
  } catch (error) {
    return errorResponse(error, "Could not load day-book.", "api/daybook GET");
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Day-book belongs to business workspaces." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as
    | { date?: unknown; openingCashPaise?: unknown; countedCashPaise?: unknown; notes?: unknown }
    | null;
  if (body?.date !== undefined && (typeof body.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.date))) {
    return NextResponse.json({ ok: false, error: "Use YYYY-MM-DD for date." }, { status: 400 });
  }
  const date = typeof body?.date === "string" ? body.date : todayISO();
  const rawOpening = Number(body?.openingCashPaise ?? 0);
  const rawCounted = Number(body?.countedCashPaise ?? NaN);
  if (!Number.isFinite(rawOpening) || !Number.isFinite(rawCounted) || rawOpening < 0 || rawCounted < 0) {
    return NextResponse.json({ ok: false, error: "Enter valid non-negative opening and counted cash amounts." }, { status: 400 });
  }
  const openingCashPaise = Math.round(rawOpening);
  const countedCashPaise = Math.round(rawCounted);
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) : "";
  try {
    const outcome = await withWorkspaceTx(workspace!.id, async (client) => {
      const existing = await client.query(`SELECT 1 FROM day_book_closes WHERE workspace_id = $1 AND close_date = $2::date`, [
        workspace!.id,
        date,
      ]);
      if (existing.rowCount) {
        return { conflict: true as const };
      }
      const totals = await computeDayTotals(client, workspace!.id, date);
      const expectedCashPaise = openingCashPaise + totals.cashInPaise - totals.cashOutPaise;
      const variancePaise = countedCashPaise - expectedCashPaise;
      await client.query(
        `INSERT INTO day_book_closes (
           workspace_id, close_date, opening_cash_paise, cash_in_paise, cash_out_paise,
           upi_in_paise, bank_in_paise, cheque_in_paise, other_in_paise,
           expected_cash_paise, counted_cash_paise, variance_paise, notes, closed_by, closed_at
         ) VALUES ($1,$2::date,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())`,
        [
          workspace!.id,
          date,
          openingCashPaise,
          totals.cashInPaise,
          totals.cashOutPaise,
          totals.upiInPaise,
          totals.bankInPaise,
          totals.chequeInPaise,
          totals.otherInPaise,
          expectedCashPaise,
          countedCashPaise,
          variancePaise,
          notes,
          guard.user!.name,
        ],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'daybook.close', 'daybook', $4, $5::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, date, JSON.stringify({ expectedCashPaise, countedCashPaise, variancePaise })],
      );
      return { conflict: false as const, expectedCashPaise, variancePaise };
    });
    if (outcome.conflict) {
      return NextResponse.json(
        { ok: false, error: `Day-book for ${date} is already closed and cannot be overwritten.` },
        { status: 409 },
      );
    }
    return NextResponse.json({
      ok: true,
      date,
      expectedCashPaise: outcome.expectedCashPaise,
      countedCashPaise,
      variancePaise: outcome.variancePaise,
    });
  } catch (error) {
    return errorResponse(error, "Could not close day-book.", "api/daybook POST");
  }
}
