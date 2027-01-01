import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { addDays, todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { postJournalEntry } from "@/server/journal";

export const dynamic = "force-dynamic";

/**
 * Granular, paginated Ledger API with server-side AV-XXXX sequence IDs,
 * RLS scoping, and balanced double-entry disbursement posting.
 * GET  /api/ledger?search=&status=&type=&customerId=&page=1&pageSize=25&sort=newest
 * POST /api/ledger
 */
export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Ledger belongs to business workspaces." }, { status: 400 });
  }
  const sp = new URL(request.url).searchParams;
  const search = (sp.get("search") ?? "").trim();
  const status = (sp.get("status") ?? "").trim();
  const type = (sp.get("type") ?? "").trim();
  const customerId = (sp.get("customerId") ?? "").trim();
  const sort = sp.get("sort") ?? "newest";
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize") ?? 25) || 25));
  const offset = (page - 1) * pageSize;

  const orderBy =
    sort === "due_asc"
      ? "l.due_date ASC, l.id ASC"
      : sort === "principal_desc"
        ? "l.principal_paise DESC, l.id DESC"
        : sort === "oldest"
          ? "l.entry_date ASC, l.id ASC"
          : "l.entry_date DESC, l.id DESC";

  const where: string[] = ["l.workspace_id = $1"];
  const params: unknown[] = [workspace!.id];
  if (status && status !== "all") {
    params.push(status);
    where.push(`l.status = $${params.length}`);
  }
  if (type === "secured" || type === "unsecured") {
    params.push(type);
    where.push(`l.type = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    where.push(`l.customer_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(l.id ILIKE $${params.length} OR c.full_name ILIKE $${params.length} OR c.mobile ILIKE $${params.length})`);
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const totalRes = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n
       FROM ledger_entries l
       JOIN customers c ON c.workspace_id = l.workspace_id AND c.id = l.customer_id
       WHERE ${where.join(" AND ")}`,
      params,
    );
    params.push(pageSize, offset);
    const rows = await client.query(
      `SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile
       FROM ledger_entries l
       JOIN customers c ON c.workspace_id = l.workspace_id AND c.id = l.customer_id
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
      entries: rows.rows.map((r) => ({
        id: r.id,
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerMobile: r.customer_mobile,
        type: r.type,
        status: r.status,
        entryDate: r.entry_date,
        dueDate: r.due_date,
        principalPaise: Number(r.principal_paise),
        rateBp: Number(r.rate_bp),
        rateBasis: r.rate_basis,
        interestMethod: r.interest_method,
        durationDays: Number(r.duration_days),
        graceDays: Number(r.grace_days),
        additionalChargesPaise: Number(r.additional_charges_paise),
        parentEntryId: r.parent_entry_id ?? null,
        notes: r.notes,
        broker: r.broker_name
          ? {
              name: String(r.broker_name),
              ...(r.broker_mobile ? { mobile: String(r.broker_mobile) } : {}),
              ...(r.broker_notes ? { notes: String(r.broker_notes) } : {}),
            }
          : undefined,
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not list ledger entries.", "api/ledger GET");
  } finally {
    client.release();
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Ledger belongs to business workspaces." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const customerId = typeof body?.customerId === "string" ? body.customerId.trim() : "";
  const type = body?.type === "unsecured" ? "unsecured" : "secured";
  const rawPrincipal = Number(body?.principalPaise);
  const rawRate = body?.rateBp === undefined ? 200 : Number(body.rateBp);
  if (!Number.isFinite(rawPrincipal) || !Number.isFinite(rawRate)) {
    return NextResponse.json({ ok: false, error: "principalPaise and rateBp must be finite numbers." }, { status: 400 });
  }
  const principalPaise = Math.round(rawPrincipal);
  const rateBp = Math.round(rawRate);
  const rateBasis = body?.rateBasis === "daily" ? "daily" : "monthly";
  const interestMethod = ["actual_days_30", "thirty_360", "actual_365", "fixed_period"].includes(
    String(body?.interestMethod),
  )
    ? String(body?.interestMethod)
    : "actual_days_30";
  const entryDate =
    typeof body?.entryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.entryDate)
      ? body.entryDate
      : todayISO();
  const durationDays = Math.max(1, Math.min(3650, Math.round(Number(body?.durationDays ?? 90))));
  const dueDate =
    typeof body?.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)
      ? body.dueDate
      : addDays(entryDate, durationDays);
  const graceDays = Math.max(0, Math.min(365, Math.round(Number(body?.graceDays ?? 3))));
  const rawCharges = body?.additionalChargesPaise === undefined ? 0 : Number(body.additionalChargesPaise);
  if (!Number.isFinite(rawCharges) || rawCharges < 0) {
    return NextResponse.json({ ok: false, error: "additionalChargesPaise must be a non-negative number." }, { status: 400 });
  }
  const additionalChargesPaise = Math.round(rawCharges);
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 600) : "";
  const rawBroker = body?.broker && typeof body.broker === "object" ? (body.broker as Record<string, unknown>) : null;
  const brokerName = typeof rawBroker?.name === "string" ? rawBroker.name.trim().slice(0, 80) : "";
  const brokerMobile = brokerName && typeof rawBroker?.mobile === "string" ? rawBroker.mobile.trim().slice(0, 32) : "";
  const brokerNotes = brokerName && typeof rawBroker?.notes === "string" ? rawBroker.notes.trim().slice(0, 300) : "";

  if (!customerId || principalPaise <= 0 || rateBp < 0 || rateBp > 10000) {
    return NextResponse.json(
      { ok: false, error: "Provide customerId, positive principalPaise, and rateBp between 0 and 10000." },
      { status: 400 },
    );
  }
  if (dueDate < entryDate) {
    return NextResponse.json({ ok: false, error: "dueDate cannot be before entryDate." }, { status: 400 });
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const cusRes = await client.query(`SELECT id FROM customers WHERE workspace_id = $1 AND id = $2 AND archived_at IS NULL`, [
      workspace!.id,
      customerId,
    ]);
    if (!cusRes.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Customer not found." }, { status: 404 });
    }
    const seqRes = await client.query<{ value: string }>(
      `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'entry', 1)
       ON CONFLICT (workspace_id, name) DO UPDATE SET value = sequences.value + 1
       RETURNING value`,
      [workspace!.id],
    );
    const id = `AV-${String(Number(seqRes.rows[0].value)).padStart(4, "0")}`;
    await client.query(
      `INSERT INTO ledger_entries (
         workspace_id, id, customer_id, type, entry_date, principal_paise, rate_bp, rate_basis,
         interest_method, duration_days, due_date, grace_days, additional_charges_paise, notes, status,
         broker_name, broker_mobile, broker_notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15,$16,$17)`,
      [
        workspace!.id,
        id,
        customerId,
        type,
        entryDate,
        principalPaise,
        rateBp,
        rateBasis,
        interestMethod,
        durationDays,
        dueDate,
        graceDays,
        additionalChargesPaise,
        notes,
        brokerName,
        brokerMobile,
        brokerNotes,
      ],
    );
    await client.query(
      `INSERT INTO ledger_terms (
         workspace_id, entry_id, principal_paise, rate_bp, rate_basis, interest_method,
         duration_days, due_date, grace_days, additional_charges_paise, recorded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())`,
      [
        workspace!.id,
        id,
        principalPaise,
        rateBp,
        rateBasis,
        interestMethod,
        durationDays,
        dueDate,
        graceDays,
        additionalChargesPaise,
      ],
    );
    await client.query(
      `INSERT INTO ledger_disbursements (workspace_id, entry_id, amount_paise, date, method, reference)
       VALUES ($1,$2,$3,$4,'disbursement','')
       ON CONFLICT (workspace_id, entry_id) DO NOTHING`,
      [workspace!.id, id, principalPaise, entryDate],
    );
    await client.query(
      `INSERT INTO interest_rules (workspace_id, scope, entry_id, rate_bp, overdue_rate_bp, rate_basis, interest_method, grace_days, effective_from)
       VALUES ($1,'entry',$2,$3,0,$4,$5,$6,$7)
       ON CONFLICT (workspace_id, entry_id) WHERE scope = 'entry' DO NOTHING`,
      [workspace!.id, id, rateBp, rateBasis, interestMethod, graceDays, entryDate],
    );
    await postJournalEntry(client, {
      workspaceId: workspace!.id,
      entryDate,
      sourceType: "ledger_disbursement",
      sourceId: id,
      memo: `Loan disbursed ${id} (${type})`,
      createdBy: guard.user!.name,
      lines: [
        { accountCode: "1100", accountName: "Loans Receivable", debitPaise: principalPaise, creditPaise: 0 },
        { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 0, creditPaise: principalPaise },
      ],
    });
    if (additionalChargesPaise > 0) {
      await postJournalEntry(client, {
        workspaceId: workspace!.id,
        entryDate,
        sourceType: "ledger_charges",
        sourceId: id,
        memo: `Initial charges for ${id}`,
        createdBy: guard.user!.name,
        lines: [
          { accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: additionalChargesPaise, creditPaise: 0 },
          { accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: 0, creditPaise: additionalChargesPaise },
        ],
      });
    }
    const revRes = await client.query<{ rev: string }>(
      `UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev`,
      [workspace!.id],
    );
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'entry.create','ledger_entry',$4,$5::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, id, JSON.stringify({ customerId, type, principalPaise })],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, rev: Number(revRes.rows[0]?.rev ?? 0) }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not create ledger entry.", "api/ledger POST");
  } finally {
    client.release();
  }
}
