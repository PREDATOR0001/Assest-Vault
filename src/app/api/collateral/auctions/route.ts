import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { summarizeEntry } from "@/lib/interest";
import { getOpenAccruedChargesPaise, postJournalEntry, type JournalLineInput } from "@/server/journal";
import { loadWorkspaceSlice } from "@/server/workspace-store";

export const dynamic = "force-dynamic";

export async function GET() {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const res = await client.query(
      `SELECT * FROM collateral_auctions WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [workspace!.id],
    );
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      auctions: res.rows.map((r) => ({
        id: r.id,
        entryId: r.entry_id,
        collateralId: r.collateral_id,
        noticeDate: r.notice_date ?? undefined,
        auctionDate: r.auction_date ?? undefined,
        reservePricePaise: Number(r.reserve_price_paise),
        hammerPricePaise: Number(r.hammer_price_paise),
        amountDuePaise: Number(r.amount_due_paise),
        surplusPaise: Number(r.surplus_paise),
        shortfallPaise: Number(r.shortfall_paise),
        buyerName: r.buyer_name,
        status: r.status,
        notes: r.notes,
        createdBy: r.created_by,
        createdAt: r.created_at,
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not load auctions.", "api/collateral/auctions GET");
  } finally {
    client.release();
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  const body = (await request.json().catch(() => null)) as
    | {
        entryId?: unknown;
        collateralId?: unknown;
        noticeDate?: unknown;
        auctionDate?: unknown;
        reservePricePaise?: unknown;
        hammerPricePaise?: unknown;
        amountDuePaise?: unknown;
        buyerName?: unknown;
        status?: unknown;
        notes?: unknown;
      }
    | null;
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  const collateralId = typeof body?.collateralId === "string" ? body.collateralId.trim() : "";
  const status =
    body?.status === "notice_sent" || body?.status === "scheduled" || body?.status === "completed" || body?.status === "cancelled"
      ? body.status
      : "notice_sent";
  const rawReserve = Number(body?.reservePricePaise ?? 0);
  const rawHammer = Number(body?.hammerPricePaise ?? 0);
  if (!Number.isFinite(rawReserve) || !Number.isFinite(rawHammer) || rawReserve < 0 || rawHammer < 0) {
    return NextResponse.json({ ok: false, error: "Reserve and hammer prices must be non-negative finite numbers." }, { status: 400 });
  }
  const reservePricePaise = Math.round(rawReserve);
  const hammerPricePaise = Math.round(rawHammer);
  const buyerName = typeof body?.buyerName === "string" ? body.buyerName.trim().slice(0, 120) : "";
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) : "";
  const noticeDate = typeof body?.noticeDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.noticeDate) ? body.noticeDate : null;
  const auctionDate = typeof body?.auctionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.auctionDate) ? body.auctionDate : null;

  if (!entryId || !collateralId) {
    return NextResponse.json({ ok: false, error: "Select a ledger entry and collateral item." }, { status: 400 });
  }
  if (status === "completed" && hammerPricePaise <= 0) {
    return NextResponse.json({ ok: false, error: "Completed auction requires a positive hammerPricePaise." }, { status: 400 });
  }

  const id = `AUC-${randomUUID().slice(0, 8).toUpperCase()}`;
  const effectiveDate = auctionDate ?? todayISO();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);

    // Verify entry and collateral exist and belong together in this workspace.
    const colRes = await client.query<{ id: string; customer_id: string; status: string; packet_no: string; locker_location: string; seal_id: string }>(
      `SELECT c.id, l.customer_id, c.status, c.packet_no, c.locker_location, c.seal_id
       FROM collateral_items c
       JOIN ledger_entries l ON l.workspace_id = c.workspace_id AND l.id = c.entry_id
       WHERE c.workspace_id = $1 AND c.entry_id = $2 AND c.id = $3 FOR UPDATE OF c, l`,
      [workspace!.id, entryId, collateralId],
    );
    const colRow = colRes.rows[0];
    if (!colRow) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Collateral item not found for this ledger entry." }, { status: 404 });
    }
    if (status === "completed" && colRow.status === "forfeited") {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Collateral item has already been auctioned/forfeited." }, { status: 409 });
    }

    // Derive authoritative amount due on the server (never trust client-submitted amountDuePaise).
    const slice = await loadWorkspaceSlice(client, workspace!.id, "business");
    const entryObj = slice.entries.find((e) => e.id === entryId);
    const summary = entryObj
      ? summarizeEntry(entryObj, slice.payments, effectiveDate, slice.settings.overdueRateBp, slice.settings.overdueRateBasis ?? "monthly")
      : null;
    const amountDuePaise = summary ? summary.totalDuePaise : Math.max(0, Math.round(Number(body?.amountDuePaise ?? 0)));
    const surplusPaise = status === "completed" ? Math.max(0, hammerPricePaise - amountDuePaise) : 0;
    const shortfallPaise = status === "completed" ? Math.max(0, amountDuePaise - hammerPricePaise) : 0;

    await client.query(
      `INSERT INTO collateral_auctions (
         workspace_id, id, entry_id, collateral_id, notice_date, auction_date,
         reserve_price_paise, hammer_price_paise, amount_due_paise, surplus_paise, shortfall_paise,
         buyer_name, status, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        workspace!.id,
        id,
        entryId,
        collateralId,
        noticeDate,
        status === "completed" ? effectiveDate : auctionDate,
        reservePricePaise,
        hammerPricePaise,
        amountDuePaise,
        surplusPaise,
        shortfallPaise,
        buyerName,
        status,
        notes,
        guard.user!.name,
      ],
    );

    if (status === "completed") {
      await client.query(
        `UPDATE collateral_items SET status = 'forfeited', released_at = $3::date, updated_at = now()
         WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, collateralId, effectiveDate],
      );
      await client.query(
        `INSERT INTO collateral_custody_logs (
           workspace_id, id, entry_id, collateral_id, event_type, packet_no, locker_location, seal_id, actor_name, notes
         ) VALUES ($1,$2,$3,$4,'forfeited',$5,$6,$7,$8,$9)`,
        [workspace!.id, `CUSLOG-${randomUUID().slice(0, 8).toUpperCase()}`, entryId, collateralId, colRow.packet_no ?? "", colRow.locker_location ?? "", colRow.seal_id ?? "", guard.user!.name, `Auction ${id} completed (buyer: ${buyerName || "unspecified"})`],
      );

      // Waterfall allocation of hammer proceeds: charges -> interest -> principal -> surplus payable.
      let remaining = hammerPricePaise;
      const chargesPaid = summary ? Math.min(summary.chargesOutstandingPaise, remaining) : 0;
      remaining -= chargesPaid;
      const interestPaid = summary ? Math.min(summary.interestOutstandingPaise, remaining) : 0;
      remaining -= interestPaid;
      const principalPaid = summary ? Math.min(summary.outstandingPrincipalPaise, remaining) : 0;
      remaining -= principalPaid;
      const allocatedToLoan = chargesPaid + interestPaid + principalPaid;

      if (allocatedToLoan > 0) {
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
        const payId = `PAY-${effectiveDate.slice(0, 4)}-${String(paySeq).padStart(4, "0")}`;
        const rcpt = `RCPT-${String(paySeq).padStart(4, "0")}`;
        await client.query(
          `INSERT INTO payments (
             workspace_id, id, receipt_no, customer_id, entry_id, date, amount_paise, method, kind,
             reference, notes, status, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,'bank_transfer','receipt',$8,$9,'posted',$10)`,
          [workspace!.id, payId, rcpt, colRow.customer_id, entryId, effectiveDate, allocatedToLoan, id, `Auction proceeds for ${collateralId}`, guard.user!.name],
        );
        await client.query(
          `INSERT INTO payment_allocations (workspace_id, payment_id, principal_paise, interest_paise, charges_paise)
           VALUES ($1,$2,$3,$4,$5)`,
          [workspace!.id, payId, principalPaid, interestPaid, chargesPaid],
        );
      }

      const accruedAvail = chargesPaid > 0 ? await getOpenAccruedChargesPaise(client, workspace!.id) : 0;
      const accruedChargesPortion = Math.min(chargesPaid, accruedAvail);
      const unaccruedChargesPortion = chargesPaid - accruedChargesPortion;
      const jLines: JournalLineInput[] = [
        { accountCode: "1000", accountName: "Cash & Bank", debitPaise: hammerPricePaise, creditPaise: 0 },
      ];
      if (principalPaid > 0) jLines.push({ accountCode: "1100", accountName: "Loans Receivable", debitPaise: 0, creditPaise: principalPaid });
      if (interestPaid > 0) jLines.push({ accountCode: "4000", accountName: "Interest Income", debitPaise: 0, creditPaise: interestPaid });
      if (accruedChargesPortion > 0) jLines.push({ accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: 0, creditPaise: accruedChargesPortion });
      if (unaccruedChargesPortion > 0) jLines.push({ accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: 0, creditPaise: unaccruedChargesPortion });
      if (surplusPaise > 0) jLines.push({ accountCode: "2100", accountName: "Auction Surplus Payable", debitPaise: 0, creditPaise: surplusPaise });

      await postJournalEntry(client, {
        workspaceId: workspace!.id,
        entryDate: effectiveDate,
        sourceType: "collateral_auction",
        sourceId: id,
        memo: `Auction settlement ${id} for ${entryId}/${collateralId}`,
        createdBy: guard.user!.name,
        lines: jLines,
      });

      await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [workspace!.id]);
    }

    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, 'collateral.auction', 'collateral', $4, $5::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, collateralId, JSON.stringify({ id, entryId, status, hammerPricePaise, amountDuePaise, surplusPaise, shortfallPaise })],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, amountDuePaise, surplusPaise, shortfallPaise }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not record auction.", "api/collateral/auctions POST");
  } finally {
    client.release();
  }
}
