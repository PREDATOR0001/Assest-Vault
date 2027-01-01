import "server-only";

import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { summarizePortfolio } from "@/lib/analytics";
import { createSeedDatabase } from "@/services/mock-data";
import type { AlertCondition, MarketPrice, MetalKey, PriceAlert, Workspace } from "@/types";

/**
 * Market data provider abstraction.
 *
 * Every quote carries a `dataKind` value that says what it is:
 *   - "simulated": generated sample data. NOT a market price.
 *   - "live":      from an external provider. Only when a provider is configured.
 *   - "manual":    entered by a user.
 *
 * The default provider is the simulated feed. No live provider is configured
 * by default, so the app never presents simulated prices as live quotes.
 */

export type MarketDataKind = "simulated" | "live" | "manual";

export const METALS: { metal: string; label: string; symbol: string }[] = [
  { metal: "gold", label: "Gold", symbol: "XAU" },
  { metal: "silver", label: "Silver", symbol: "XAG" },
  { metal: "platinum", label: "Platinum", symbol: "XPT" },
  { metal: "copper", label: "Copper", symbol: "XCU" },
  { metal: "diamond", label: "Diamond", symbol: "CAR" },
  { metal: "precious_stone", label: "Precious stone", symbol: "GEM" },
  { metal: "other", label: "Other / appraisal", symbol: "OTH" },
];

const VALID_METALS = new Set(METALS.map((m) => m.metal));

export interface MarketQuote {
  metal: string;
  label: string;
  symbol: string;
  unit: string;
  pricePaisePerGram: number;
  previousClosePaisePerGram: number;
  source: string;
  dataKind: MarketDataKind;
  updatedAt: string;
  history?: { date: string; pricePaisePerGram: number }[];
}

export interface MarketProvider {
  name: string;
  dataKind: MarketDataKind;
  /** True when the provider can be used (has credentials / config). */
  isConfigured(): boolean;
  fetchQuotes(): Promise<MarketQuote[]>;
}

export class MarketProviderError extends Error {}

/** Validate and normalise one quote from any provider. Reject bad data. */
export function normalizeQuote(raw: unknown): MarketQuote {
  if (!raw || typeof raw !== "object") throw new MarketProviderError("Provider returned an invalid quote.");
  const r = raw as Record<string, unknown>;
  const metal = typeof r.metal === "string" ? r.metal : "";
  if (!VALID_METALS.has(metal)) throw new MarketProviderError(`Provider returned an unknown metal "${metal}".`);
  const price = r.pricePaisePerGram;
  const prev = r.previousClosePaisePerGram ?? price;
  if (typeof price !== "number" || !Number.isInteger(price) || price < 0) {
    throw new MarketProviderError(`Provider returned an invalid price for ${metal}.`);
  }
  if (typeof prev !== "number" || !Number.isInteger(prev) || prev < 0) {
    throw new MarketProviderError(`Provider returned an invalid previous close for ${metal}.`);
  }
  const updatedAt = typeof r.updatedAt === "string" && !Number.isNaN(Date.parse(r.updatedAt)) ? r.updatedAt : new Date().toISOString();
  const dataKind: MarketDataKind = r.dataKind === "live" ? "live" : r.dataKind === "manual" ? "manual" : "simulated";
  return {
    metal,
    label: typeof r.label === "string" && r.label ? r.label : metal,
    symbol: typeof r.symbol === "string" ? r.symbol : "",
    unit: typeof r.unit === "string" && r.unit ? r.unit : "per gram",
    pricePaisePerGram: price,
    previousClosePaisePerGram: prev,
    source: typeof r.source === "string" && r.source ? r.source : "unknown",
    dataKind,
    updatedAt,
    history: Array.isArray(r.history)
      ? r.history
          .filter((h): h is { date: string; pricePaisePerGram: number } =>
            Boolean(h) &&
            typeof (h as { date?: unknown }).date === "string" &&
            Number.isInteger((h as { pricePaisePerGram?: unknown }).pricePaisePerGram),
          )
      : undefined,
  };
}

/**
 * Deterministic simulated feed built from the sample base prices. Values move
 * a little each day by a fixed formula so screens look alive, but they are
 * synthetic and clearly labelled "simulated".
 */
export class SimulatedMarketProvider implements MarketProvider {
  name = "simulated-feed";
  dataKind: MarketDataKind = "simulated";
  isConfigured(): boolean {
    return true;
  }
  async fetchQuotes(): Promise<MarketQuote[]> {
    const seed = createSeedDatabase().prices.filter((p) => !p.custom);
    const today = todayISO();
    const dayNumber = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
    return seed.map((p) => {
      const digest = createHash("sha256").update(`${p.metal}:${dayNumber}`).digest();
      const driftBp = (digest[0] % 61) - 30; // -30..+30 basis points of percent
      const price = Math.round(p.previousClosePaisePerGram * (1 + driftBp / 10000));
      return {
        metal: p.metal,
        label: p.label,
        symbol: p.symbol,
        unit: p.unit,
        pricePaisePerGram: Math.max(0, price),
        previousClosePaisePerGram: p.previousClosePaisePerGram,
        source: "AssetVault simulated feed (not live)",
        dataKind: "simulated" as const,
        updatedAt: new Date().toISOString(),
      };
    });
  }
}

/**
 * HTTP provider for a real market data service. Not configured unless
 * MARKET_API_URL (and usually MARKET_API_KEY) are set in the environment.
 * The response must be JSON: { quotes: [{ metal, pricePaisePerGram, ... }] }.
 */
function isPrivateOrReservedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h.startsWith("fe80:") ||
    h.startsWith("fc") ||
    h.startsWith("fd")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // cloud metadata & link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}

export function assertSafeMarketUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new MarketProviderError("Invalid MARKET_API_URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new MarketProviderError("MARKET_API_URL must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new MarketProviderError("MARKET_API_URL must not embed credentials.");
  }
  if (isPrivateOrReservedHost(parsed.hostname)) {
    throw new MarketProviderError("MARKET_API_URL cannot target private or loopback addresses.");
  }
  return parsed;
}

export class HttpMarketProvider implements MarketProvider {
  name: string;
  dataKind: MarketDataKind = "live";
  private safeUrl: URL;
  constructor(private url: string, private apiKey: string | undefined) {
    this.safeUrl = assertSafeMarketUrl(url);
    this.name = this.safeUrl.hostname;
  }
  isConfigured(): boolean {
    return Boolean(this.url);
  }
  async fetchQuotes(): Promise<MarketQuote[]> {
    const response = await fetch(this.safeUrl.toString(), {
      redirect: "error",
      headers: {
        accept: "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      throw new MarketProviderError(`Market provider returned HTTP ${response.status}.`);
    }
    const body = (await response.json().catch(() => null)) as { quotes?: unknown } | null;
    if (!body || !Array.isArray(body.quotes)) {
      throw new MarketProviderError("Market provider returned an invalid response.");
    }
    return body.quotes.map((q) => normalizeQuote({ ...(q as object), dataKind: "live", source: this.name }));
  }
}

export function getMarketProvider(): MarketProvider {
  const url = process.env.MARKET_API_URL?.trim();
  if (process.env.MARKET_PROVIDER === "http" && url) {
    return new HttpMarketProvider(url, process.env.MARKET_API_KEY?.trim());
  }
  return new SimulatedMarketProvider();
}

/** True when a quote is older than `maxAgeMinutes`. */
export function isQuoteStale(updatedAt: string, maxAgeMinutes = 30): boolean {
  const time = Date.parse(updatedAt);
  if (Number.isNaN(time)) return true;
  return Date.now() - time > maxAgeMinutes * 60 * 1000;
}

export interface RefreshResult {
  ok: boolean;
  provider: string;
  dataKind: MarketDataKind;
  updated: number;
  stale: boolean;
  error?: string;
}

/**
 * Fetch quotes and store them as the system price feed. If the provider fails
 * or returns invalid data, nothing is written and the error is reported.
 */
export async function refreshSystemPrices(provider?: MarketProvider): Promise<RefreshResult> {
  const p = provider ?? getMarketProvider();
  if (!p.isConfigured()) {
    return { ok: false, provider: p.name, dataKind: p.dataKind, updated: 0, stale: true, error: "Market data provider is not configured." };
  }
  let quotes: MarketQuote[];
  try {
    quotes = (await p.fetchQuotes()).map((q) => normalizeQuote({ ...q, dataKind: p.dataKind }));
    if (quotes.length === 0) throw new MarketProviderError("Market provider returned no quotes.");
  } catch (error) {
    return {
      ok: false,
      provider: p.name,
      dataKind: p.dataKind,
      updated: 0,
      stale: true,
      error: error instanceof Error ? error.message : "Market provider failed.",
    };
  }
  const pool = getPool();
  const client = await pool.connect();
  let updated = 0;
  try {
    await client.query("BEGIN");
    for (const q of quotes) {
      await client.query(
        `INSERT INTO market_prices (workspace_id, metal, label, symbol, unit, price_paise_per_gram,
            previous_close_paise_per_gram, source, data_kind, custom, updated_at)
         VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, false, $9)
         ON CONFLICT (metal) WHERE workspace_id IS NULL AND custom = false DO UPDATE SET
           label = EXCLUDED.label, symbol = EXCLUDED.symbol, unit = EXCLUDED.unit,
           previous_close_paise_per_gram = EXCLUDED.previous_close_paise_per_gram,
           price_paise_per_gram = EXCLUDED.price_paise_per_gram, source = EXCLUDED.source,
           data_kind = EXCLUDED.data_kind, updated_at = EXCLUDED.updated_at`,
        [q.metal, q.label, q.symbol, q.unit, q.pricePaisePerGram, q.previousClosePaisePerGram, q.source, q.dataKind, q.updatedAt],
      );
      await client.query(
        `INSERT INTO market_price_history (workspace_id, metal, date, price_paise_per_gram)
         VALUES (NULL, $1, $2, $3)
         ON CONFLICT (workspace_id, metal, date) DO UPDATE SET price_paise_per_gram = EXCLUDED.price_paise_per_gram`,
        [q.metal, q.updatedAt.slice(0, 10), q.pricePaisePerGram],
      );
      updated += 1;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { ok: true, provider: p.name, dataKind: p.dataKind, updated, stale: false };
}

/* -------------------------------------------------------------------------- */
/* Price alerts                                                                */
/* -------------------------------------------------------------------------- */

export interface PriceSnapshot {
  metal: string;
  pricePaisePerGram: number;
  previousClosePaisePerGram: number;
  dataKind: MarketDataKind;
}

/** True when the alert threshold is crossed by the current price. */
export function alertTriggered(
  alert: Pick<PriceAlert, "metal" | "condition" | "threshold">,
  price: Pick<PriceSnapshot, "pricePaisePerGram" | "previousClosePaisePerGram"> | undefined,
  portfolioPaise = 0,
): boolean {
  if (alert.condition === "portfolio_above") return portfolioPaise > alert.threshold;
  if (alert.condition === "portfolio_below") return portfolioPaise < alert.threshold;
  if (!price) return false;
  const changeBp =
    price.previousClosePaisePerGram > 0
      ? Math.round(((price.pricePaisePerGram - price.previousClosePaisePerGram) / price.previousClosePaisePerGram) * 10000)
      : 0;
  switch (alert.condition) {
    case "price_above":
      return price.pricePaisePerGram > alert.threshold;
    case "price_below":
      return price.pricePaisePerGram < alert.threshold;
    case "pct_up":
      return changeBp >= alert.threshold;
    case "pct_down":
      return changeBp <= -Math.abs(alert.threshold);
    default:
      return false;
  }
}

export function alertConditionLabel(condition: AlertCondition): string {
  const labels: Record<AlertCondition, string> = {
    price_above: "price goes above",
    price_below: "price goes below",
    pct_up: "price rises by (bp)",
    pct_down: "price falls by (bp)",
    portfolio_above: "portfolio value goes above",
    portfolio_below: "portfolio value goes below",
  };
  return labels[condition];
}

/**
 * Evaluate every active price alert in every workspace against the system
 * prices. A triggered alert creates one notification per alert per day
 * (dedupe key), so repeated refreshes do not spam the same alert.
 */
export async function triggerPriceAlertNotifications(
  client: PoolClient,
  prices?: MarketPriceRow[],
): Promise<number> {
  const rows = prices ?? (await client.query(`SELECT * FROM market_prices WHERE workspace_id IS NULL AND custom = false`)).rows;
  const byMetal = new Map(rows.map((r) => [r.metal, r]));
  const alerts = await client.query<{
    workspace_id: string;
    workspace_kind: Workspace;
    id: string;
    metal: string;
    condition: AlertCondition;
    threshold: number | string;
  }>(
    `SELECT a.workspace_id, w.kind AS workspace_kind, a.id, a.metal, a.condition, a.threshold
     FROM price_alerts a JOIN workspaces w ON w.id = a.workspace_id
     WHERE a.active AND w.archived_at IS NULL`,
  );
  const marketPriceObjects: MarketPrice[] = rows.map((r) => ({
    metal: r.metal as MetalKey,
    label: r.label,
    symbol: r.metal.toUpperCase(),
    unit: "per gram",
    pricePaisePerGram: Number(r.price_paise_per_gram),
    previousClosePaisePerGram: Number(r.previous_close_paise_per_gram),
    source: r.source,
    dataKind: r.data_kind,
    updatedAt: new Date().toISOString(),
    history: [],
  }));
  const portfolioCache = new Map<string, number>();
  const prefCache = new Map<string, boolean>();
  const allowsPriceAlerts = async (workspaceId: string): Promise<boolean> => {
    if (prefCache.has(workspaceId)) return prefCache.get(workspaceId)!;
    const res = await client.query<{ price_alerts: boolean }>(
      `SELECT p.price_alerts
       FROM notification_preferences p
       JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = p.user_id
       WHERE p.workspace_id = $1`,
      [workspaceId],
    );
    const allowed = res.rows.length === 0 || res.rows.some((r) => r.price_alerts);
    prefCache.set(workspaceId, allowed);
    return allowed;
  };

  const getPortfolioPaise = async (workspaceId: string, kind: Workspace): Promise<number | null> => {
    if (kind !== "personal") return null;
    if (portfolioCache.has(workspaceId)) return portfolioCache.get(workspaceId)!;
    const { loadWorkspaceSlice } = await import("@/server/workspace-store");
    await setWorkspaceRls(client, workspaceId);
    const slice = await loadWorkspaceSlice(client, workspaceId, "personal");
    await setWorkspaceRls(client, "");
    const value = summarizePortfolio(slice.assets, marketPriceObjects, slice.settings.estimatedResalePct).marketValuePaise;
    portfolioCache.set(workspaceId, value);
    return value;
  };

  let created = 0;
  const today = todayISO();
  for (const alert of alerts.rows) {
    if (!(await allowsPriceAlerts(alert.workspace_id))) continue;
    const isPortfolio = alert.condition === "portfolio_above" || alert.condition === "portfolio_below";
    const p = byMetal.get(alert.metal);
    let portfolioPaise = 0;
    if (isPortfolio) {
      const val = await getPortfolioPaise(alert.workspace_id, alert.workspace_kind);
      if (val === null) continue;
      portfolioPaise = val;
    }
    if (
      !alertTriggered(
        { metal: alert.metal as MetalKey, condition: alert.condition, threshold: Number(alert.threshold) },
        p
          ? {
              pricePaisePerGram: Number(p.price_paise_per_gram),
              previousClosePaisePerGram: Number(p.previous_close_paise_per_gram),
            }
          : undefined,
        portfolioPaise,
      )
    ) {
      continue;
    }
    const dedupeKey = `price-alert:${alert.id}:${today}`;
    const title = isPortfolio ? "Portfolio alert triggered" : `Price alert: ${p?.label ?? alert.metal}`;
    const thresholdText =
      alert.condition === "pct_up" || alert.condition === "pct_down"
        ? `${(Math.abs(Number(alert.threshold)) / 100).toFixed(2)}%`
        : `₹${(Number(alert.threshold) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
    const priceKindLabel =
      p?.data_kind === "live" ? "live market" : p?.data_kind === "manual" ? "manual" : "simulated";
    const message = isPortfolio
      ? `Your personal portfolio value is ₹${Math.round(portfolioPaise / 100).toLocaleString("en-IN")} and crossed your alert (${alertConditionLabel(alert.condition)} ${thresholdText}).`
      : `The ${priceKindLabel} price for ${p?.label ?? alert.metal} is ₹${Math.round(Number(p?.price_paise_per_gram ?? 0) / 100).toLocaleString("en-IN")} per gram and crossed your alert (${alertConditionLabel(alert.condition)} ${thresholdText}). Source: ${p?.source ?? "unknown"} (${p?.data_kind ?? "simulated"}).`;
    const notifId = `NTF-P-${createHash("sha1").update(`${alert.workspace_id}:${dedupeKey}`).digest("hex").slice(0, 10)}`;
    await setWorkspaceRls(client, alert.workspace_id);
    const inserted = await client.query(
      `INSERT INTO notifications (workspace_id, id, kind, title, message, at, read, href, dedupe_key)
       VALUES ($1, $2, 'price', $3, $4, now(), false, '/market', $5)
       ON CONFLICT (workspace_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [alert.workspace_id, notifId, title, message, dedupeKey],
    );
    if (inserted.rowCount) {
      created += 1;
      await client.query(
        `UPDATE price_alerts SET last_triggered_at = now() WHERE workspace_id = $1 AND id = $2`,
        [alert.workspace_id, alert.id],
      );
      await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [alert.workspace_id]);
    }
    await setWorkspaceRls(client, "");
  }
  return created;
}

interface MarketPriceRow {
  metal: string;
  label: string;
  price_paise_per_gram: number | string;
  previous_close_paise_per_gram: number | string;
  source: string;
  data_kind: MarketDataKind;
}
