import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { withWorkspaceTx } from "@/lib/db";
import { encryptField } from "@/server/crypto";

export const dynamic = "force-dynamic";

interface ImportRow {
  fullName: string;
  mobile: string;
  address?: string;
  notes?: string;
  status?: "active" | "inactive";
}

/**
 * POST /api/import/customers
 * Body: { rows: ImportRow[], dryRun?: boolean }
 * Validates and imports customers in bulk with server-side sequences and
 * duplicate mobile detection (matches normalized mobile index).
 */
export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  if (workspace!.kind !== "business") {
    return NextResponse.json({ ok: false, error: "Customer import is only available in business workspaces." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as { rows?: unknown; dryRun?: unknown } | null;
  if (!body || !Array.isArray(body.rows) || body.rows.length === 0) {
    return NextResponse.json({ ok: false, error: "Provide at least one row to import." }, { status: 400 });
  }
  if (body.rows.length > 500) {
    return NextResponse.json({ ok: false, error: "Maximum 500 rows per import batch." }, { status: 400 });
  }
  const dryRun = Boolean(body.dryRun);
  try {
    const out = await withWorkspaceTx(workspace!.id, async (client) => {
      const existing = await client.query<{ norm: string }>(
        `SELECT regexp_replace(lower(mobile), '\\s+', '', 'g') AS norm FROM customers WHERE workspace_id = $1 AND archived_at IS NULL`,
        [workspace!.id],
      );
      const seen = new Set(existing.rows.map((r) => r.norm));
      const maxSeqRes = await client.query<{ n: string }>(
        `SELECT COALESCE(MAX((regexp_match(id, '(\\d+)$'))[1]::int), 0)::text AS n FROM customers WHERE workspace_id = $1`,
        [workspace!.id],
      );
      let seq = Number(maxSeqRes.rows[0]?.n ?? 0);

      const results: { row: number; status: "ok" | "skip" | "error"; message: string; id?: string }[] = [];
      let imported = 0;

      for (let i = 0; i < (body.rows as unknown[]).length; i++) {
        const r = (body.rows as unknown[])[i] as Partial<ImportRow> | null;
        const fullName = typeof r?.fullName === "string" ? r.fullName.trim().slice(0, 120) : "";
        const mobile = typeof r?.mobile === "string" ? r.mobile.trim().slice(0, 32) : "";
        const address = typeof r?.address === "string" ? r.address.trim().slice(0, 500) : "Not provided";
        const notes = typeof r?.notes === "string" ? r.notes.trim().slice(0, 500) : "";
        const status = r?.status === "inactive" ? "inactive" : "active";

        if (fullName.length < 2) {
          results.push({ row: i + 1, status: "error", message: "Missing or short full name." });
          continue;
        }
        if (mobile.replace(/\D/g, "").length < 10) {
          results.push({ row: i + 1, status: "error", message: "Invalid mobile number (need 10+ digits)." });
          continue;
        }
        const norm = mobile.toLowerCase().replace(/\s+/g, "");
        if (seen.has(norm)) {
          results.push({ row: i + 1, status: "skip", message: `Duplicate mobile ${mobile}.` });
          continue;
        }
        seen.add(norm);
        seq += 1;
        const id = `CUS-${String(seq).padStart(4, "0")}`;
        if (!dryRun) {
          await client.query(
            `INSERT INTO customers (workspace_id, id, code, full_name, mobile, address, id_number, notes, registered_at, status)
             VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [workspace!.id, id, fullName, mobile, address, encryptField(null), notes, todayISO(), status],
          );
        }
        imported += 1;
        results.push({ row: i + 1, status: "ok", message: dryRun ? `Would import ${fullName}` : `Imported ${fullName}`, id });
      }

      if (!dryRun && imported > 0) {
        await client.query(
          `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, 'customer', $2)
           ON CONFLICT (workspace_id, name) DO UPDATE SET value = GREATEST(sequences.value, EXCLUDED.value)`,
          [workspace!.id, seq],
        );
        await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [workspace!.id]);
        await client.query(
          `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
           VALUES ($1,$2,$3,'customer.import','workspace',$1,$4::jsonb)`,
          [workspace!.id, guard.user!.id, guard.user!.name, JSON.stringify({ imported, totalRows: (body.rows as unknown[]).length })],
        );
      }

      return { imported, results };
    });
    return NextResponse.json({ ok: true, dryRun, imported: out.imported, results: out.results });
  } catch (error) {
    return errorResponse(error, "Could not import customers.", "api/import/customers POST");
  }
}
