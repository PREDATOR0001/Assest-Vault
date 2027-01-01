import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, guardWorkspace, guardUser } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import {
  getMarketProvider,
  isQuoteStale,
  refreshSystemPrices,
  triggerPriceAlertNotifications,
} from "@/server/market";

export const dynamic = "force-dynamic";

const manualRateSchema = z.object({
  metal: z.enum(["gold", "silver", "platinum", "copper", "diamond", "precious_stone", "other"]),
  pricePaisePerGram: z.number().int().positive("Enter a positive rate per gram."),
  source: z.string().trim().min(2).max(120).optional(),
});

/**
 * GET  /api/market/prices -> current system feed with its data kind (simulated/live)
 * POST /api/market/prices -> refresh the system feed from the configured provider.
 *                            Fails with 503 when the provider fails; never invents prices.
 */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  try {
    const provider = getMarketProvider();
    const res = await getPool().query(
      `SELECT metal, label, symbol, unit, price_paise_per_gram, previous_close_paise_per_gram, source, data_kind, updated_at
       FROM market_prices WHERE workspace_id IS NULL AND custom = false ORDER BY id`,
    );
    const prices = res.rows.map((p) => ({
      metal: p.metal,
      label: p.label,
      symbol: p.symbol,
      unit: p.unit,
      pricePaisePerGram: Number(p.price_paise_per_gram),
      previousClosePaisePerGram: Number(p.previous_close_paise_per_gram),
      source: p.source,
      dataKind: p.data_kind,
      updatedAt: p.updated_at,
      stale: isQuoteStale(p.updated_at),
    }));
    return NextResponse.json({
      ok: true,
      provider: { name: provider.name, dataKind: provider.dataKind, configured: provider.isConfigured() },
      prices,
    });
  } catch (error) {
    return errorResponse(error, "Could not load market prices.", "api/market/prices GET");
  }
}

export async function POST() {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  if (guard.user?.isDemo || workspace!.id !== BUSINESS_WORKSPACE_ID) {
    return NextResponse.json(
      { ok: false, error: "Refreshing global market rates requires the primary business workspace." },
      { status: 403 },
    );
  }
  try {
    const result = await refreshSystemPrices();
    if (!result.ok) {
      return NextResponse.json(result, { status: 503 });
    }
    const client = await getPool().connect();
    let alertNotifications = 0;
    try {
      await client.query("BEGIN");
      alertNotifications = await triggerPriceAlertNotifications(client);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return NextResponse.json({ ...result, alertNotifications, actor: guard.user?.name });
  } catch (error) {
    return errorResponse(error, "Could not refresh market prices.", "api/market/prices POST");
  }
}

/**
 * PUT /api/market/prices
 * Saves a manual daily local bullion rate (data_kind = 'manual'), appends today's
 * market_price_history point, and evaluates triggered price alerts.
 */
export async function PUT(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  if (guard.user?.isDemo || workspace!.id !== BUSINESS_WORKSPACE_ID) {
    return NextResponse.json(
      { ok: false, error: "Updating global market rates requires an owner or admin of the primary business workspace." },
      { status: 403 },
    );
  }
  try {
    const parsed = manualRateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid manual rate." },
        { status: 400 },
      );
    }
    const { metal, pricePaisePerGram } = parsed.data;
    const rawSource = parsed.data.source ?? `Manual entry (${guard.user?.name ?? "Admin"})`;
    const source = rawSource.replace(/[\x00-\x1f\x7f<>]+/g, "").trim().slice(0, 120) || "Manual entry";
    const today = todayISO();

    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      await setWorkspaceRls(client, workspace!.id);
      const updated = await client.query(
        `UPDATE market_prices
            SET previous_close_paise_per_gram = price_paise_per_gram,
                price_paise_per_gram = $2,
                source = $3,
                data_kind = 'manual',
                updated_at = now()
          WHERE workspace_id IS NULL AND custom = false AND metal = $1
          RETURNING metal, label, price_paise_per_gram, previous_close_paise_per_gram, source, data_kind, updated_at`,
        [metal, pricePaisePerGram, source],
      );
      if (!updated.rowCount) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, error: `Unknown metal "${metal}".` }, { status: 404 });
      }
      await client.query(
        `INSERT INTO market_price_history (workspace_id, metal, date, price_paise_per_gram)
         VALUES (NULL, $1, $2, $3)
         ON CONFLICT (workspace_id, metal, date)
         DO UPDATE SET price_paise_per_gram = EXCLUDED.price_paise_per_gram`,
        [metal, today, pricePaisePerGram],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'market_price_manual_set', 'market_price', $4, $5::jsonb)`,
        [
          workspace!.id,
          guard.user?.id ?? null,
          guard.user?.name ?? "",
          metal,
          JSON.stringify({ pricePaisePerGram, source, date: today }),
        ],
      );
      const alertNotifications = await triggerPriceAlertNotifications(client);
      await client.query("COMMIT");
      return NextResponse.json({
        ok: true,
        price: {
          metal: updated.rows[0].metal,
          label: updated.rows[0].label,
          pricePaisePerGram: Number(updated.rows[0].price_paise_per_gram),
          previousClosePaisePerGram: Number(updated.rows[0].previous_close_paise_per_gram),
          source: updated.rows[0].source,
          dataKind: updated.rows[0].data_kind,
          updatedAt: updated.rows[0].updated_at,
        },
        alertNotifications,
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    return errorResponse(error, "Could not save manual market rate.", "api/market/prices PUT");
  }
}
