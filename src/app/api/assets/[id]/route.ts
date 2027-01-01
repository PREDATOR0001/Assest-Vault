import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";

export const dynamic = "force-dynamic";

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
    const wsRes = await client.query<{ rev: string }>(`SELECT rev FROM workspaces WHERE id = $1 FOR UPDATE`, [
      workspace!.id,
    ]);
    const currentRev = Number(wsRes.rows[0]?.rev ?? 0);
    if (expectedRev !== null && expectedRev !== currentRev) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, conflict: true, rev: currentRev, error: "This asset changed in another tab. Reload before saving." },
        { status: 409 },
      );
    }
    const existing = await client.query(
      `SELECT * FROM personal_assets WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspace!.id, id],
    );
    const row = existing.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Asset not found." }, { status: 404 });
    }
    if (body.action === "sell") {
      const rawProceeds = body.proceedsPaise === undefined ? 0 : Number(body.proceedsPaise);
      if (!Number.isFinite(rawProceeds) || rawProceeds < 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, error: "proceedsPaise must be a finite non-negative number." }, { status: 400 });
      }
      const proceedsPaise = Math.round(rawProceeds);
      const saleDate =
        typeof body.saleDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.saleDate) ? body.saleDate : todayISO();
      const saleNotes = typeof body.notes === "string" ? body.notes.trim().slice(0, 300) : "";
      await client.query(
        `UPDATE personal_assets SET status = 'sold', sale_date = $3, sale_proceeds_paise = $4, sale_notes = $5
         WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id, saleDate, proceedsPaise, saleNotes],
      );
      await client.query(
        `INSERT INTO asset_transactions (workspace_id, asset_id, kind, date, amount_paise, notes)
         VALUES ($1,$2,'sale',$3,$4,$5)
         ON CONFLICT (workspace_id, asset_id, kind) DO NOTHING`,
        [workspace!.id, id, saleDate, proceedsPaise, saleNotes],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1,$2,$3,'asset.sell','personal_asset',$4,$5::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, id, JSON.stringify({ saleDate, proceedsPaise })],
      );
    } else {
      const name = typeof body.name === "string" && body.name.trim().length >= 2 ? body.name.trim() : row.name;
      const sellerName = typeof body.sellerName === "string" ? body.sellerName.trim().slice(0, 120) : row.seller_name ?? "";
      const invoiceNumber = typeof body.invoiceNumber === "string" ? body.invoiceNumber.trim().slice(0, 80) : row.invoice_number ?? "";
      const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : row.notes;
      let manualValuePaise: number | null = row.manual_value_paise;
      if (body.manualValuePaise === null) {
        manualValuePaise = null;
      } else if (body.manualValuePaise !== undefined) {
        const rawManual = Number(body.manualValuePaise);
        if (!Number.isFinite(rawManual) || rawManual < 0) {
          await client.query("ROLLBACK");
          return NextResponse.json({ ok: false, error: "manualValuePaise must be a finite non-negative number." }, { status: 400 });
        }
        manualValuePaise = Math.round(rawManual);
      }
      await client.query(
        `UPDATE personal_assets SET name = $3, seller_name = $4, invoice_number = $5, notes = $6, manual_value_paise = $7
         WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id, name, sellerName, invoiceNumber, notes, manualValuePaise],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1,$2,$3,'asset.update','personal_asset',$4,'{}'::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, id],
      );
    }
    const nextRev = currentRev + 1;
    await client.query(`UPDATE workspaces SET rev = $2, updated_at = now() WHERE id = $1`, [workspace!.id, nextRev]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, rev: nextRev });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not update asset.", "api/assets/[id] PATCH");
  } finally {
    client.release();
  }
}
