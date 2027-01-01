import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Granular, paginated Personal Vault Assets API with server-side AST-XXXX IDs and RLS.
 * GET  /api/assets?search=&status=&category=&page=1&pageSize=25&sort=newest
 * POST /api/assets
 */
export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  if (workspace!.kind !== "personal") {
    return NextResponse.json({ ok: false, error: "Personal assets belong to personal workspaces." }, { status: 400 });
  }
  const sp = new URL(request.url).searchParams;
  const search = (sp.get("search") ?? "").trim();
  const status = (sp.get("status") ?? "").trim();
  const category = (sp.get("category") ?? "").trim();
  const sort = sp.get("sort") ?? "newest";
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize") ?? 25) || 25));
  const offset = (page - 1) * pageSize;

  const orderBy =
    sort === "cost_desc"
      ? "purchase_paise DESC, id DESC"
      : sort === "name_asc"
        ? "name ASC, id ASC"
        : sort === "oldest"
          ? "purchase_date ASC, id ASC"
          : "purchase_date DESC, id DESC";

  const where: string[] = ["workspace_id = $1"];
  const params: unknown[] = [workspace!.id];
  if (status && ["in_vault", "pledged", "sold"].includes(status)) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (category && category !== "all") {
    params.push(category);
    where.push(`category = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length} OR notes ILIKE $${params.length})`);
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const totalRes = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM personal_assets WHERE ${where.join(" AND ")}`,
      params,
    );
    params.push(pageSize, offset);
    const rows = await client.query(
      `SELECT * FROM personal_assets WHERE ${where.join(" AND ")}
       ORDER BY ${orderBy} LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      page,
      pageSize,
      total: Number(totalRes.rows[0]?.n ?? 0),
      assets: rows.rows.map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        category: a.category,
        purchasePaise: Number(a.purchase_paise),
        purchaseDate: a.purchase_date,
        sellerName: a.seller_name ? String(a.seller_name) : undefined,
        invoiceNumber: a.invoice_number ? String(a.invoice_number) : undefined,
        valuationMethod: a.valuation_method,
        manualValuePaise: a.manual_value_paise === null ? undefined : Number(a.manual_value_paise),
        estimatedResalePct: Number(a.estimated_resale_pct),
        status: a.status,
        notes: a.notes,
        ownershipKind: a.ownership_kind ?? "personal",
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not list assets.", "api/assets GET");
  } finally {
    client.release();
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  if (workspace!.kind !== "personal") {
    return NextResponse.json({ ok: false, error: "Personal assets belong to personal workspaces." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 160) : "";
  const category = typeof body?.category === "string" && body.category ? body.category.trim().slice(0, 40) : "gold";
  const rawPurchase = body?.purchasePaise === undefined ? 0 : Number(body.purchasePaise);
  if (!Number.isFinite(rawPurchase) || rawPurchase < 0) {
    return NextResponse.json({ ok: false, error: "purchasePaise must be a finite non-negative number." }, { status: 400 });
  }
  const purchasePaise = Math.round(rawPurchase);
  const purchaseDate =
    typeof body?.purchaseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.purchaseDate)
      ? body.purchaseDate
      : todayISO();
  const valuationMethod = ["market_rate", "agreed", "appraisal", "manual"].includes(String(body?.valuationMethod))
    ? String(body?.valuationMethod)
    : "market_rate";
  let manualValuePaise: number | null = null;
  if (body?.manualValuePaise !== undefined && body?.manualValuePaise !== null) {
    const rawManual = Number(body.manualValuePaise);
    if (!Number.isFinite(rawManual) || rawManual < 0) {
      return NextResponse.json({ ok: false, error: "manualValuePaise must be a finite non-negative number." }, { status: 400 });
    }
    manualValuePaise = Math.round(rawManual);
  }
  // estimated_resale_pct is stored in basis points (9200 = 92.00%).
  const rawResale = body?.estimatedResalePct === undefined ? 9200 : Number(body.estimatedResalePct);
  const estimatedResalePct = Number.isFinite(rawResale)
    ? Math.max(1, Math.min(10000, Math.round(rawResale)))
    : 9200;
  const sellerName = typeof body?.sellerName === "string" ? body.sellerName.trim().slice(0, 120) : "";
  const invoiceNumber = typeof body?.invoiceNumber === "string" ? body.invoiceNumber.trim().slice(0, 80) : "";
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) : "";

  if (name.length < 2) {
    return NextResponse.json({ ok: false, error: "Provide an asset name." }, { status: 400 });
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const seqRes = await client.query<{ value: string }>(
      `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'asset', 1)
       ON CONFLICT (workspace_id, name) DO UPDATE SET value = sequences.value + 1
       RETURNING value`,
      [workspace!.id],
    );
    const id = `AST-${String(Number(seqRes.rows[0].value)).padStart(4, "0")}`;
    await client.query(
      `INSERT INTO personal_assets (
         workspace_id, id, code, name, category, purchase_paise, purchase_date, seller_name, invoice_number,
         photos, notes, valuation_method, manual_value_paise, estimated_resale_pct, status
       ) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,'[]'::jsonb,$9,$10,$11,$12,'in_vault')`,
      [workspace!.id, id, name, category, purchasePaise, purchaseDate, sellerName, invoiceNumber, notes, valuationMethod, manualValuePaise, estimatedResalePct],
    );
    await client.query(
      `INSERT INTO asset_transactions (workspace_id, asset_id, kind, date, amount_paise, notes)
       VALUES ($1,$2,'acquisition',$3,$4,$5)
       ON CONFLICT (workspace_id, asset_id, kind) DO NOTHING`,
      [workspace!.id, id, purchaseDate, purchasePaise, notes],
    );
    const revRes = await client.query<{ rev: string }>(
      `UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev`,
      [workspace!.id],
    );
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'asset.create','personal_asset',$4,$5::jsonb)`,
      [workspace!.id, guard.user!.id, guard.user!.name, id, JSON.stringify({ category, purchasePaise })],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, code: id, rev: Number(revRes.rows[0]?.rev ?? 0) }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not create asset.", "api/assets POST");
  } finally {
    client.release();
  }
}
