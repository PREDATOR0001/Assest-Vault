import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { summarizeEntry } from "@/lib/interest";
import {
  buildPaymentJournalLines,
  getOpenAccruedChargesPaise,
  postJournalEntry,
} from "@/server/journal";
import { loadWorkspaceSlice } from "@/server/workspace-store";

export const dynamic = "force-dynamic";

/**
 * Granular, paginated Payments API with server-side receipt numbering,
 * idempotency key deduplication on `payments.idempotency_key`, and balanced
 * double-entry journal posting.
 */
export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize") ?? 25) || 25));
  const offset = (page - 1) * pageSize;
  const search = (sp.get("search") ?? "").trim();
  const status = sp.get("status");
  const entryId = (sp.get("entryId") ?? "").trim();
  const customerId = (sp.get("customerId") ?? "").trim();
  const from = (sp.get("from") ?? "").trim();
  const to = (sp.get("to") ?? "").trim();
  const sort = sp.get("sort") ?? "newest";
  const orderBy =
    sort === "amount_desc"
      ? "p.amount_paise DESC, p.created_at DESC"
      : sort === "amount_asc"
        ? "p.amount_paise ASC, p.created_at DESC"
        : sort === "oldest"
          ? "p.date ASC, p.created_at ASC"
          : "p.date DESC, p.created_at DESC";

  const where: string[] = ["p.workspace_id = $1"];
  const params: unknown[] = [workspace!.id];
  if (status === "posted" || status === "reversed") {
    params.push(status);
    where.push(`p.status = $${params.length}`);
  }
  if (entryId) {
    params.push(entryId);
    where.push(`p.entry_id = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    where.push(`p.customer_id = $${params.length}`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    params.push(from);
    where.push(`p.date >= $${params.length}::date`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    params.push(to);
    where.push(`p.date <= $${params.length}::date`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(p.receipt_no ILIKE $${params.length} OR p.entry_id ILIKE $${params.length} OR p.reference ILIKE $${params.length})`);
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const totalRes = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payments p WHERE ${where.join(" AND ")}`,
      params,
    );
    params.push(pageSize, offset);
    const res = await client.query(
      `SELECT p.*, a.principal_paise AS a_principal, a.interest_paise AS a_interest, a.charges_paise AS a_charges
       FROM payments p
       LEFT JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
       WHERE ${where.join(" AND ")}
       ORDER BY ${orderBy} LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      page,
      pageSize,
      total: Number(totalRes.rows[0]?.n ?? 0),
      payments: res.rows.map((p) => ({
        id: p.id,
        receiptNo: p.receipt_no,
        customerId: p.customer_id,
        entryId: p.entry_id,
        date: p.date,
        amountPaise: Number(p.amount_paise),
        method: p.method,
        kind: p.kind,
        reference: p.reference,
        status: p.status,
        allocation: {
          principalPaise: Number(p.a_principal),
          interestPaise: Number(p.a_interest),
          chargesPaise: Number(p.a_charges),
        },
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not list payments.", "api/payments GET");
  } finally {
    client.release();
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const idemKey = request.headers.get("idempotency-key")?.trim() || null;
  const body = (await request.json().catch(() => null)) as
    | {
        entryId?: unknown;
        date?: unknown;
        amountPaise?: unknown;
        method?: unknown;
        kind?: unknown;
        reference?: unknown;
        notes?: unknown;
        allocation?: { principalPaise?: unknown; interestPaise?: unknown; chargesPaise?: unknown };
      }
    | null;
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  const date = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : "";
  const rawAmount = Number(body?.amountPaise);
  const rawPrincipal = body?.allocation?.principalPaise === undefined ? 0 : Number(body.allocation.principalPaise);
  const rawInterest = body?.allocation?.interestPaise === undefined ? 0 : Number(body.allocation.interestPaise);
  const rawCharges = body?.allocation?.chargesPaise === undefined ? 0 : Number(body.allocation.chargesPaise);
  const method = ["cash", "upi", "bank_transfer", "cheque", "other"].includes(String(body?.method))
    ? String(body?.method)
    : "cash";
  const kind = body?.kind === "adjustment" ? "adjustment" : "receipt";

  if (
    !Number.isFinite(rawAmount) ||
    !Number.isFinite(rawPrincipal) ||
    !Number.isFinite(rawInterest) ||
    !Number.isFinite(rawCharges)
  ) {
    return NextResponse.json({ ok: false, error: "Payment and allocation amounts must be finite numbers." }, { status: 400 });
  }
  const amountPaise = Math.round(rawAmount);
  const principalPaise = Math.round(rawPrincipal);
  const interestPaise = Math.round(rawInterest);
  const chargesPaise = Math.round(rawCharges);

  if (!entryId || !date || amountPaise <= 0) {
    return NextResponse.json({ ok: false, error: "Provide entryId, date and positive amountPaise." }, { status: 400 });
  }
  if (
    principalPaise < 0 ||
    interestPaise < 0 ||
    chargesPaise < 0 ||
    principalPaise + interestPaise + chargesPaise !== amountPaise
  ) {
    return NextResponse.json({ ok: false, error: "Allocation must be non-negative and equal amountPaise." }, { status: 400 });
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    if (idemKey) {
      // Serialize concurrent retries with the same idempotency key inside this workspace.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`${workspace!.id}:pay:${idemKey}`]);
      const prior = await client.query<{ id: string; receipt_no: string }>(
        `SELECT id, receipt_no FROM payments WHERE workspace_id = $1 AND idempotency_key = $2`,
        [workspace!.id, idemKey],
      );
      if (prior.rows[0]) {
        await client.query("COMMIT");
        return NextResponse.json({ ok: true, id: prior.rows[0].id, receiptNo: prior.rows[0].receipt_no, replayed: true });
      }
    }
    const entryRes = await client.query<{
      customer_id: string;
      status: string;
      entry_date: string;
    }>(
      `SELECT customer_id, status, entry_date::text AS entry_date
       FROM ledger_entries WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspace!.id, entryId],
    );
    const entryRow = entryRes.rows[0];
    if (!entryRow) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Ledger entry not found." }, { status: 404 });
    }
    if (entryRow.status === "draft" || entryRow.status === "cancelled") {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, error: `Cannot post payment on a "${entryRow.status}" ledger entry.` },
        { status: 409 },
      );
    }
    if (date < entryRow.entry_date) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, error: `Payment date (${date}) cannot be earlier than entry date (${entryRow.entry_date}).` },
        { status: 400 },
      );
    }

    const slice = await loadWorkspaceSlice(client, workspace!.id, "business");
    const entryObj = slice.entries.find((e) => e.id === entryId);
    if (entryObj && entryObj.status !== "written_off") {
      const summary = summarizeEntry(entryObj, slice.payments, date, slice.settings.overdueRateBp, slice.settings.overdueRateBasis ?? "monthly");
      if (
        principalPaise > summary.outstandingPrincipalPaise ||
        chargesPaise > summary.chargesOutstandingPaise ||
        (kind === "receipt" && amountPaise > summary.totalDuePaise)
      ) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            ok: false,
            error: "Payment exceeds outstanding balance for this entry.",
            outstanding: {
              principalPaise: summary.outstandingPrincipalPaise,
              interestPaise: summary.interestOutstandingPaise,
              chargesPaise: summary.chargesOutstandingPaise,
              totalDuePaise: summary.totalDuePaise,
            },
          },
          { status: 409 },
        );
      }
    }

    // Derive next sequence safely past any imported/seeded receipt numbers.
    const maxRes = await client.query<{ max_seq: string }>(
      `SELECT GREATEST(
         COALESCE((SELECT value FROM sequences WHERE workspace_id = $1 AND name = 'payment'), 0),
         COALESCE((SELECT max(NULLIF(regexp_replace(receipt_no, '\\D', '', 'g'), '')::bigint) FROM payments WHERE workspace_id = $1), 0)
       )::text AS max_seq`,
      [workspace!.id],
    );
    const nextSeq = Number(maxRes.rows[0]?.max_seq ?? 0) + 1;
    await client.query(
      `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'payment', $2)
       ON CONFLICT (workspace_id, name) DO UPDATE SET value = GREATEST(sequences.value, EXCLUDED.value)`,
      [workspace!.id, nextSeq],
    );
    const year = date.slice(0, 4);
    const id = `PAY-${year}-${String(nextSeq).padStart(4, "0")}`;
    const receiptNo = `RCPT-${String(nextSeq).padStart(4, "0")}`;
    await client.query(
      `INSERT INTO payments (
         workspace_id, id, receipt_no, customer_id, entry_id, date, amount_paise, method, kind,
         reference, notes, status, idempotency_key, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'posted',$12,$13)`,
      [
        workspace!.id,
        id,
        receiptNo,
        entryRow.customer_id,
        entryId,
        date,
        amountPaise,
        method,
        kind,
        typeof body?.reference === "string" ? body.reference.trim().slice(0, 80) : "",
        typeof body?.notes === "string" ? body.notes.trim().slice(0, 400) : "",
        idemKey,
        guard.user!.name,
      ],
    );
    await client.query(
      `INSERT INTO payment_allocations (workspace_id, payment_id, principal_paise, interest_paise, charges_paise)
       VALUES ($1,$2,$3,$4,$5)`,
      [workspace!.id, id, principalPaise, interestPaise, chargesPaise],
    );
    if (entryObj?.writeOff && date >= entryObj.writeOff.date) {
      await client.query(
        `INSERT INTO recoveries_after_writeoff (workspace_id, entry_id, payment_id, amount_paise, date)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, payment_id) DO NOTHING`,
        [workspace!.id, entryId, id, amountPaise, date],
      );
    }
    const accruedAvailable = chargesPaise > 0 ? await getOpenAccruedChargesPaise(client, workspace!.id) : 0;
    await postJournalEntry(client, {
      workspaceId: workspace!.id,
      entryDate: date,
      sourceType: "payment_posted",
      sourceId: id,
      memo: `${kind === "adjustment" ? "Adjustment" : "Payment"} ${receiptNo} (${method}) for ${entryId}`,
      createdBy: guard.user!.name,
      lines: buildPaymentJournalLines({
        kind,
        amountPaise,
        principalPaise,
        interestPaise,
        chargesPaise,
        accruedChargesAvailablePaise: accruedAvailable,
      }),
    });
    await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [workspace!.id]);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'payment.create','payment',$4,$5::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, id, JSON.stringify({ entryId, amountPaise })],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, receiptNo }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not record payment.", "api/payments POST");
  } finally {
    client.release();
  }
}
