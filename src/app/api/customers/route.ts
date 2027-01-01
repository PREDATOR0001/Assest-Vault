import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { decryptField, encryptField } from "@/server/crypto";

export const dynamic = "force-dynamic";

/**
 * Granular, paginated Customers API with server-side ID/code sequence generation.
 * GET  /api/customers?search=&status=&page=1&pageSize=25
 * POST /api/customers
 */
export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Customers belong to business workspaces." }, { status: 400 });
  }
  const sp = new URL(request.url).searchParams;
  const search = (sp.get("search") ?? "").trim();
  const status = sp.get("status");
  const sort = sp.get("sort") ?? "newest";
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize") ?? 25) || 25));
  const offset = (page - 1) * pageSize;

  const orderBy =
    sort === "name_asc"
      ? "full_name ASC, id ASC"
      : sort === "name_desc"
        ? "full_name DESC, id DESC"
        : sort === "oldest"
          ? "registered_at ASC, id ASC"
          : "registered_at DESC, id DESC";

  const where: string[] = ["workspace_id = $1", "archived_at IS NULL"];
  const params: unknown[] = [workspace!.id];
  if (status === "active" || status === "inactive") {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(full_name ILIKE $${params.length} OR mobile ILIKE $${params.length} OR code ILIKE $${params.length})`);
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const totalRes = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM customers WHERE ${where.join(" AND ")}`,
      params,
    );
    params.push(pageSize, offset);
    const rows = await client.query(
      `SELECT * FROM customers WHERE ${where.join(" AND ")}
       ORDER BY ${orderBy} LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      page,
      pageSize,
      total: Number(totalRes.rows[0]?.n ?? 0),
      customers: rows.rows.map((c) => ({
        id: c.id,
        code: c.code,
        fullName: c.full_name,
        mobile: c.mobile,
        address: c.address,
        idType: c.id_type ?? undefined,
        idNumber: decryptField(c.id_number),
        notes: c.notes,
        registeredAt: c.registered_at,
        status: c.status,
        riskRating: c.risk_rating ?? "low",
        guarantorName: c.guarantor_name ?? "",
        guarantorMobile: c.guarantor_mobile ?? "",
        nomineeName: c.nominee_name ?? "",
        nomineeRelation: c.nominee_relation ?? "",
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not list customers.", "api/customers GET");
  } finally {
    client.release();
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Customers belong to business workspaces." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const mobile = typeof body?.mobile === "string" ? body.mobile.trim() : "";
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) : "";
  const status = body?.status === "inactive" ? "inactive" : "active";
  const idType = typeof body?.idType === "string" && body.idType ? body.idType : null;
  const idNumber = typeof body?.idNumber === "string" && body.idNumber.trim() ? body.idNumber.trim() : null;

  if (fullName.length < 2 || mobile.replace(/\D/g, "").length < 10) {
    return NextResponse.json({ ok: false, error: "Enter a valid full name and mobile number." }, { status: 400 });
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const seqRes = await client.query<{ value: string }>(
      `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'customer', 1)
       ON CONFLICT (workspace_id, name) DO UPDATE SET value = sequences.value + 1
       RETURNING value`,
      [workspace!.id],
    );
    const id = `CUS-${String(Number(seqRes.rows[0].value)).padStart(4, "0")}`;
    await client.query(
      `INSERT INTO customers (workspace_id, id, code, full_name, mobile, address, id_type, id_number, notes, registered_at, status)
       VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [workspace!.id, id, fullName, mobile, address, idType, encryptField(idNumber), notes, todayISO(), status],
    );
    await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [workspace!.id]);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'customer.create','customer',$4,'{}'::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, id],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, code: id }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not create customer.", "api/customers POST");
  } finally {
    client.release();
  }
}
