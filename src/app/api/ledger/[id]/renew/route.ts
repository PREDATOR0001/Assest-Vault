import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { addDays, todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { summarizeEntry } from "@/lib/interest";
import { postJournalEntry } from "@/server/journal";
import { loadWorkspaceSlice } from "@/server/workspace-store";

export const dynamic = "force-dynamic";

/**
 * POST /api/ledger/[id]/renew
 * Closes an open loan and rolls its remaining principal (plus optional cash
 * top-up) into a new linked loan entry (parent_entry_id = id). Active
 * collateral items still in custody are carried forward with custody logs.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const rawTopUp = body?.topUpPaise === undefined ? 0 : Number(body.topUpPaise);
  if (!Number.isFinite(rawTopUp) || rawTopUp < 0) {
    return NextResponse.json({ ok: false, error: "topUpPaise must be a non-negative finite number." }, { status: 400 });
  }
  const topUpPaise = Math.round(rawTopUp);
  const rawDuration = body?.durationDays === undefined ? 90 : Number(body.durationDays);
  if (!Number.isFinite(rawDuration) || rawDuration < 1 || rawDuration > 3650) {
    return NextResponse.json({ ok: false, error: "durationDays must be between 1 and 3650." }, { status: 400 });
  }
  const durationDays = Math.round(rawDuration);
  const entryDate =
    typeof body?.entryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.entryDate)
      ? body.entryDate
      : todayISO();
  const capitalizeInterest = Boolean(body?.capitalizeInterest);
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) : "";

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);

    const oldRes = await client.query(
      `SELECT * FROM ledger_entries WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspace!.id, id],
    );
    const old = oldRes.rows[0];
    if (!old) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Original loan not found." }, { status: 404 });
    }
    if (["draft", "cancelled", "closed", "settled", "written_off"].includes(old.status)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, error: `Cannot renew a loan with status "${old.status}".` },
        { status: 409 },
      );
    }

    const slice = await loadWorkspaceSlice(client, workspace!.id, "business");
    const oldEntry = slice.entries.find((e) => e.id === id);
    const parentSummary = oldEntry
      ? summarizeEntry(oldEntry, slice.payments, entryDate, slice.settings.overdueRateBp, slice.settings.overdueRateBasis ?? "monthly")
      : null;

    const paidRes = await client.query<{ principal_recovered: string }>(
      `SELECT COALESCE(sum(a.principal_paise), 0)::text AS principal_recovered
       FROM payments p
       JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
       WHERE p.workspace_id = $1 AND p.entry_id = $2 AND p.status = 'posted'`,
      [workspace!.id, id],
    );
    const recovered = Number(paidRes.rows[0]?.principal_recovered ?? 0);
    const remainingPrincipal = Math.max(0, Number(old.principal_paise) - recovered);
    const archivedInterest = parentSummary?.interestOutstandingPaise ?? 0;
    const archivedCharges = parentSummary?.chargesOutstandingPaise ?? 0;
    const capitalizedInterest = capitalizeInterest ? archivedInterest : 0;
    const newPrincipal = remainingPrincipal + capitalizedInterest + topUpPaise;
    if (newPrincipal <= 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Nothing left to roll over and no top-up entered." }, { status: 400 });
    }

    const rawRate = body?.rateBp !== undefined ? Number(body.rateBp) : Number(old.rate_bp);
    if (!Number.isFinite(rawRate) || rawRate < 0 || rawRate > 10000) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "rateBp must be between 0 and 10000." }, { status: 400 });
    }
    const rateBp = Math.round(rawRate);
    const dueDate = addDays(entryDate, durationDays);
    const renewalKind: "renewal" | "rollover" | "top_up" =
      topUpPaise > 0
        ? "top_up"
        : body?.renewalKind === "rollover"
          ? "rollover"
          : "renewal";

    const seqRes = await client.query<{ value: string }>(
      `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'entry', 1)
       ON CONFLICT (workspace_id, name) DO UPDATE SET value = sequences.value + 1
       RETURNING value`,
      [workspace!.id],
    );
    const newId = `AV-${String(Number(seqRes.rows[0].value)).padStart(4, "0")}`;

    // Close old entry with exact archived accrued interest & principal snapshot.
    await client.query(`UPDATE ledger_entries SET status = 'closed', updated_at = now() WHERE workspace_id = $1 AND id = $2`, [
      workspace!.id,
      id,
    ]);
    await client.query(
      `INSERT INTO ledger_closures (
         workspace_id, entry_id, at, by_name, reason, prior_status,
         archived_interest_paise, archived_principal_paise
       ) VALUES ($1,$2,$3::timestamptz,$4,$5,$6,$7,$8)`,
      [
        workspace!.id,
        id,
        `${entryDate}T12:00:00.000Z`,
        guard.user!.name,
        `Renewed into ${newId}${topUpPaise > 0 ? " with top-up" : ""}`,
        old.status,
        archivedInterest,
        remainingPrincipal,
      ],
    );
    if (parentSummary) {
      await client.query(
        `INSERT INTO interest_accruals (
           workspace_id, entry_id, as_of_date, basis_status, eligible_days,
           base_interest_paise, overdue_days, overdue_interest_paise, total_interest_paise
         ) VALUES ($1,$2,$3,'closed',$4,$5,$6,$7,$8)
         ON CONFLICT (workspace_id, entry_id, as_of_date, basis_status) DO NOTHING`,
        [
          workspace!.id,
          id,
          entryDate,
          parentSummary.eligibleDays,
          parentSummary.interestAccruedPaise - parentSummary.overdueInterestPaise,
          parentSummary.overdueDays,
          parentSummary.overdueInterestPaise,
          parentSummary.interestAccruedPaise,
        ],
      );
    }
    await client.query(
      `INSERT INTO ledger_status_history (
         workspace_id, id, entry_id, at, actor, field, from_value, to_value, reason
       ) VALUES ($1,$2,$3,now(),$4,'status',$5,'closed',$6)`,
      [workspace!.id, `HIS-${randomUUID().slice(0, 8)}`, id, guard.user!.name, old.status, `Renewed into ${newId}`],
    );

    // Record a non-cash rollover settlement on the parent loan so parent + child
    // never double-count rolled principal in Dashboard, Reports or Customer Summary.
    if (remainingPrincipal > 0) {
      const maxPayRes = await client.query<{ max_seq: string }>(
        `SELECT GREATEST(
           COALESCE((SELECT value FROM sequences WHERE workspace_id = $1 AND name = 'payment'), 0),
           COALESCE((SELECT max(NULLIF(regexp_replace(receipt_no, '\\D', '', 'g'), '')::bigint) FROM payments WHERE workspace_id = $1), 0)
         )::text AS max_seq`,
        [workspace!.id],
      );
      const paySeq = Number(maxPayRes.rows[0]?.max_seq ?? 0) + 1;
      await client.query(
        `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'payment', $2)
         ON CONFLICT (workspace_id, name) DO UPDATE SET value = GREATEST(sequences.value, EXCLUDED.value)`,
        [workspace!.id, paySeq],
      );
      const rollPayId = `PAY-${entryDate.slice(0, 4)}-${String(paySeq).padStart(4, "0")}`;
      const rollRcpt = `RCPT-${String(paySeq).padStart(4, "0")}`;
      await client.query(
        `INSERT INTO payments (
           workspace_id, id, receipt_no, customer_id, entry_id, date, amount_paise, method, kind,
           reference, notes, status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'other','adjustment',$8,$9,'posted',$10)`,
        [
          workspace!.id,
          rollPayId,
          rollRcpt,
          old.customer_id,
          id,
          entryDate,
          remainingPrincipal,
          `ROLLOVER->${newId}`,
          `Non-cash principal rollover to ${newId}`,
          guard.user!.name,
        ],
      );
      await client.query(
        `INSERT INTO payment_allocations (workspace_id, payment_id, principal_paise, interest_paise, charges_paise)
         VALUES ($1,$2,$3,0,0)`,
        [workspace!.id, rollPayId, remainingPrincipal],
      );
    }

    // Create new linked loan with renewal_kind populated.
    await client.query(
      `INSERT INTO ledger_entries (
         workspace_id, id, customer_id, type, entry_date, principal_paise, rate_bp, rate_basis,
         interest_method, duration_days, due_date, grace_days, additional_charges_paise,
         notes, status, parent_entry_id, renewal_kind
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$13,'active',$14,$15)`,
      [
        workspace!.id,
        newId,
        old.customer_id,
        old.type,
        entryDate,
        newPrincipal,
        rateBp,
        old.rate_basis,
        old.interest_method,
        durationDays,
        dueDate,
        Number(old.grace_days),
        notes || `Renewed from ${id}${topUpPaise > 0 ? " (+ top-up)" : ""}`,
        id,
        renewalKind,
      ],
    );
    await client.query(
      `INSERT INTO ledger_terms (
         workspace_id, entry_id, principal_paise, rate_bp, rate_basis, interest_method,
         duration_days, due_date, grace_days, additional_charges_paise, recorded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,now())`,
      [workspace!.id, newId, newPrincipal, rateBp, old.rate_basis, old.interest_method, durationDays, dueDate, Number(old.grace_days)],
    );
    await client.query(
      `INSERT INTO ledger_disbursements (workspace_id, entry_id, amount_paise, date, method, reference)
       VALUES ($1,$2,$3,$4,'renewal',$5)
       ON CONFLICT (workspace_id, entry_id) DO NOTHING`,
      [workspace!.id, newId, topUpPaise, entryDate, `parent:${id}`],
    );
    await client.query(
      `INSERT INTO interest_rules (workspace_id, scope, entry_id, rate_bp, overdue_rate_bp, rate_basis, interest_method, grace_days, effective_from)
       VALUES ($1,'entry',$2,$3,0,$4,$5,$6,$7)
       ON CONFLICT (workspace_id, entry_id) WHERE scope = 'entry' DO NOTHING`,
      [workspace!.id, newId, rateBp, old.rate_basis, old.interest_method, Number(old.grace_days), entryDate],
    );

    // Copy active in-custody collateral items preserving custody & deduction metadata.
    const cols = await client.query(
      `SELECT * FROM collateral_items WHERE workspace_id = $1 AND entry_id = $2 AND status = 'in_custody'`,
      [workspace!.id, id],
    );
    for (const c of cols.rows) {
      const newColId = `COL-${randomUUID().slice(0, 8).toUpperCase()}`;
      await client.query(
        `INSERT INTO collateral_items (
           workspace_id, id, entry_id, name, category, description, agreed_value_paise,
           condition, photo_count, status, submitted_at, packet_no, locker_location,
           seal_id, hallmark_huid, test_method, deduction_weight_mg
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'in_custody',$10,$11,$12,$13,$14,$15,$16)`,
        [
          workspace!.id,
          newColId,
          newId,
          c.name,
          c.category,
          c.description,
          Number(c.agreed_value_paise),
          c.condition,
          Number(c.photo_count),
          entryDate,
          c.packet_no ?? "",
          c.locker_location ?? "",
          c.seal_id ?? "",
          c.hallmark_huid ?? "",
          c.test_method ?? "",
          Number(c.deduction_weight_mg ?? 0),
        ],
      );
      const cmps = await client.query(
        `SELECT * FROM collateral_components WHERE workspace_id = $1 AND collateral_id = $2`,
        [workspace!.id, c.id],
      );
      for (const cmp of cmps.rows) {
        await client.query(
          `INSERT INTO collateral_components (workspace_id, collateral_id, metal, label, gross_weight_mg, purity_bp)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [workspace!.id, newColId, cmp.metal, cmp.label ?? "", Number(cmp.gross_weight_mg), Number(cmp.purity_bp)],
        );
      }
      await client.query(
        `UPDATE collateral_items SET status = 'released', released_at = $3::date, updated_at = now() WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, c.id, entryDate],
      );
      await client.query(
        `INSERT INTO collateral_custody_logs (
           workspace_id, id, entry_id, collateral_id, event_type, packet_no, locker_location, seal_id, actor_name, notes
         ) VALUES ($1,$2,$3,$4,'moved',$5,$6,$7,$8,$9)`,
        [workspace!.id, `CUSLOG-${randomUUID().slice(0, 8).toUpperCase()}`, id, c.id, c.packet_no ?? "", c.locker_location ?? "", c.seal_id ?? "", guard.user!.name, `Transferred in custody to ${newId} (physical release did not occur)`],
      );
      await client.query(
        `INSERT INTO collateral_custody_logs (
           workspace_id, id, entry_id, collateral_id, event_type, packet_no, locker_location, seal_id, actor_name, notes
         ) VALUES ($1,$2,$3,$4,'moved',$5,$6,$7,$8,$9)`,
        [workspace!.id, `CUSLOG-${randomUUID().slice(0, 8).toUpperCase()}`, newId, newColId, c.packet_no ?? "", c.locker_location ?? "", c.seal_id ?? "", guard.user!.name, `Carried forward from ${id}`],
      );
    }

    // Balanced journal entry for principal rollover transfer (zero cash impact).
    if (remainingPrincipal > 0) {
      await postJournalEntry(client, {
        workspaceId: workspace!.id,
        entryDate,
        sourceType: "loan_rollover",
        sourceId: `${id}->${newId}`,
        memo: `Principal rollover transfer ${id} -> ${newId}`,
        createdBy: guard.user!.name,
        lines: [
          { accountCode: "1100", accountName: "Loans Receivable", debitPaise: remainingPrincipal, creditPaise: 0 },
          { accountCode: "1100", accountName: "Loans Receivable", debitPaise: 0, creditPaise: remainingPrincipal },
        ],
      });
    }
    if (capitalizedInterest > 0) {
      await postJournalEntry(client, {
        workspaceId: workspace!.id,
        entryDate,
        sourceType: "rollover_interest_cap",
        sourceId: `${id}->${newId}`,
        memo: `Capitalized accrued interest on rollover ${id} -> ${newId}`,
        createdBy: guard.user!.name,
        lines: [
          { accountCode: "1100", accountName: "Loans Receivable", debitPaise: capitalizedInterest, creditPaise: 0 },
          { accountCode: "4000", accountName: "Interest Income", debitPaise: 0, creditPaise: capitalizedInterest },
        ],
      });
    }
    // Post balanced journal entry if additional cash top-up was disbursed.
    if (topUpPaise > 0) {
      await postJournalEntry(client, {
        workspaceId: workspace!.id,
        entryDate,
        sourceType: "ledger_disbursement",
        sourceId: `${newId}-TOPUP`,
        memo: `Renewal top-up ${id} -> ${newId}`,
        createdBy: guard.user!.name,
        lines: [
          { accountCode: "1100", accountName: "Loans Receivable", debitPaise: topUpPaise, creditPaise: 0 },
          { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 0, creditPaise: topUpPaise },
        ],
      });
    }

    const revRes = await client.query<{ rev: string }>(
      `UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev`,
      [workspace!.id],
    );
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'entry.renew','ledger_entry',$4,$5::jsonb)`,
      [
        workspace!.id,
        guard.user!.id,
        guard.user!.name,
        newId,
        JSON.stringify({
          parentEntryId: id,
          renewalKind,
          remainingPrincipal,
          archivedInterest,
          archivedCharges,
          capitalizedInterest,
          topUpPaise,
          newPrincipal,
        }),
      ],
    );
    await client.query("COMMIT");
    return NextResponse.json(
      {
        ok: true,
        oldEntryId: id,
        newEntryId: newId,
        renewalKind,
        remainingPrincipal,
        archivedInterest,
        archivedCharges,
        capitalizedInterest,
        topUpPaise,
        newPrincipal,
        rev: Number(revRes.rows[0]?.rev ?? 0),
      },
      { status: 201 },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not renew loan.", "api/ledger/[id]/renew POST");
  } finally {
    client.release();
  }
}
