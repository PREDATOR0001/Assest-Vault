import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { decryptField, encryptField } from "@/server/crypto";
import { buildRedactedDiff } from "@/lib/audit-sanitize";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const res = await client.query(
      `SELECT * FROM customers WHERE workspace_id = $1 AND id = $2 AND archived_at IS NULL`,
      [workspace!.id, id],
    );
    await client.query("COMMIT");
    const c = res.rows[0];
    if (!c) return NextResponse.json({ ok: false, error: "Customer not found." }, { status: 404 });
    return NextResponse.json({
      ok: true,
      customer: {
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
      },
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not load customer.", "api/customers/[id] GET");
  } finally {
    client.release();
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Invalid payload." }, { status: 400 });
  }
  const expectedRev =
    typeof body.expectedRev === "number" && Number.isInteger(body.expectedRev) ? body.expectedRev : null;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const wsRes = await client.query<{ rev: string }>(
      `SELECT rev FROM workspaces WHERE id = $1 FOR UPDATE`,
      [workspace!.id],
    );
    const currentRev = Number(wsRes.rows[0]?.rev ?? 0);
    if (expectedRev !== null && expectedRev !== currentRev) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, conflict: true, rev: currentRev, error: "This record changed in another tab. Reload to continue." },
        { status: 409 },
      );
    }
    const existing = await client.query(
      `SELECT * FROM customers WHERE workspace_id = $1 AND id = $2 AND archived_at IS NULL FOR UPDATE`,
      [workspace!.id, id],
    );
    const row = existing.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Customer not found." }, { status: 404 });
    }
    const next = {
      fullName: typeof body.fullName === "string" && body.fullName.trim().length >= 2 ? body.fullName.trim() : row.full_name,
      mobile: typeof body.mobile === "string" && body.mobile.replace(/\D/g, "").length >= 10 ? body.mobile.trim() : row.mobile,
      address: typeof body.address === "string" ? body.address.trim() : row.address,
      idType: body.idType === null ? null : typeof body.idType === "string" ? body.idType : row.id_type,
      idNumber:
        body.idNumber === undefined
          ? row.id_number
          : typeof body.idNumber === "string" && body.idNumber.trim()
            ? encryptField(body.idNumber.trim())
            : null,
      notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : row.notes,
      status: body.status === "inactive" ? "inactive" : body.status === "active" ? "active" : row.status,
    };
    await client.query(
      `UPDATE customers SET full_name=$3, mobile=$4, address=$5, id_type=$6, id_number=$7, notes=$8, status=$9
       WHERE workspace_id = $1 AND id = $2`,
      [workspace!.id, id, next.fullName, next.mobile, next.address, next.idType, next.idNumber, next.notes, next.status],
    );
    const diff = buildRedactedDiff(
      { fullName: row.full_name, mobile: row.mobile, address: row.address, status: row.status, idType: row.id_type },
      { fullName: next.fullName, mobile: next.mobile, address: next.address, status: next.status, idType: next.idType },
      ["fullName", "mobile", "address", "status", "idType"],
    );
    const nextRev = currentRev + 1;
    await client.query(`UPDATE workspaces SET rev = $2, updated_at = now() WHERE id = $1`, [workspace!.id, nextRev]);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'customer.update','customer',$4,$5::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, id, JSON.stringify({ diff })],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, rev: nextRev });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not update customer.", "api/customers/[id] PATCH");
  } finally {
    client.release();
  }
}
