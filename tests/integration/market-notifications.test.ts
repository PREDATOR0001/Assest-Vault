import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { alertTriggered, normalizeQuote, isQuoteStale, MarketProviderError, SimulatedMarketProvider, type MarketProvider } from "@/server/market";
import { deliverExternal, notificationChannels } from "@/server/notifications";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import type { AuthUser } from "@/lib/auth-shared";

let testDb: TestDatabase;
let owner: AuthUser;

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const result = await setupOwner({ name: "Owner One", email: "owner@example.com", password: "Str0ngPass1" });
  assert.ok(result.ok);
  owner = result.user;
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("quote normalisation rejects invalid provider data and keeps the data kind", () => {
  const ok = normalizeQuote({ metal: "gold", pricePaisePerGram: 7_450_00, previousClosePaisePerGram: 7_400_00, dataKind: "live", source: "vendor", updatedAt: "2026-01-01T00:00:00.000Z" });
  assert.equal(ok.metal, "gold");
  assert.equal(ok.dataKind, "live");
  assert.throws(() => normalizeQuote({ metal: "unobtainium", pricePaisePerGram: 1 }), MarketProviderError);
  assert.throws(() => normalizeQuote({ metal: "gold", pricePaisePerGram: -5 }), MarketProviderError);
  assert.throws(() => normalizeQuote({ metal: "gold", pricePaisePerGram: 10.5 }), MarketProviderError);
  assert.throws(() => normalizeQuote({ metal: "gold", pricePaisePerGram: 10, previousClosePaisePerGram: -1 }), MarketProviderError);
  assert.throws(() => normalizeQuote(null), MarketProviderError);
  // A provider that omits dataKind is treated as simulated, never live.
  assert.equal(normalizeQuote({ metal: "gold", pricePaisePerGram: 100 }).dataKind, "simulated");
});

test("stale quote detection", () => {
  assert.equal(isQuoteStale(new Date(Date.now() - 60 * 60 * 1000).toISOString(), 30), true);
  assert.equal(isQuoteStale(new Date().toISOString(), 30), false);
  assert.equal(isQuoteStale("not-a-date"), true);
});

test("simulated provider is labelled simulated, deterministic for the day and refreshes stored prices", async () => {
  const { refreshSystemPrices } = await import("@/server/market");
  const provider = new SimulatedMarketProvider();
  const a = await provider.fetchQuotes();
  const b = await provider.fetchQuotes();
  assert.equal(a.length, 7);
  assert.deepEqual(a.map((q) => q.pricePaisePerGram), b.map((q) => q.pricePaisePerGram));
  assert.ok(a.every((q) => q.dataKind === "simulated" && /simulated/i.test(q.source)));

  const result = await refreshSystemPrices(provider);
  assert.equal(result.ok, true);
  assert.equal(result.dataKind, "simulated");
  assert.equal(result.updated, 7);

  const { getPool } = await import("@/lib/db");
  const rows = await getPool().query(`SELECT metal, data_kind, source FROM market_prices WHERE workspace_id IS NULL AND custom = false`);
  assert.equal(rows.rowCount, 7);
  assert.ok(rows.rows.every((r) => r.data_kind === "simulated" && /not live/i.test(r.source)));
});

test("provider failure or invalid response returns an error and changes no stored price", async () => {
  const { refreshSystemPrices } = await import("@/server/market");
  const { getPool } = await import("@/lib/db");
  const before = await getPool().query(`SELECT metal, price_paise_per_gram FROM market_prices WHERE workspace_id IS NULL AND custom = false ORDER BY metal`);

  const failing: MarketProvider = {
    name: "broken-vendor",
    dataKind: "live",
    isConfigured: () => true,
    fetchQuotes: async () => {
      throw new Error("vendor timeout");
    },
  };
  const result = await refreshSystemPrices(failing);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /vendor timeout/);

  const invalid: MarketProvider = {
    name: "bad-vendor",
    dataKind: "live",
    isConfigured: () => true,
    fetchQuotes: async () => [{ metal: "gold", label: "Gold", symbol: "XAU", unit: "per gram", pricePaisePerGram: -1, previousClosePaisePerGram: 1, source: "bad", dataKind: "live", updatedAt: new Date().toISOString() }],
  };
  const invalidResult = await refreshSystemPrices(invalid);
  assert.equal(invalidResult.ok, false);
  assert.match(invalidResult.error ?? "", /invalid price/i);

  const after = await getPool().query(`SELECT metal, price_paise_per_gram FROM market_prices WHERE workspace_id IS NULL AND custom = false ORDER BY metal`);
  assert.deepEqual(after.rows, before.rows);

  const unconfigured: MarketProvider = { name: "no-creds", dataKind: "live", isConfigured: () => false, fetchQuotes: async () => [] };
  const third = await refreshSystemPrices(unconfigured);
  assert.equal(third.ok, false);
  assert.match(third.error ?? "", /not configured/i);
});

test("alert threshold logic covers price, percent and portfolio conditions", () => {
  const price = { pricePaisePerGram: 7_500_00, previousClosePaisePerGram: 7_400_00 }; // +1.35%
  assert.equal(alertTriggered({ metal: "gold", condition: "price_above", threshold: 7_450_00 }, price), true);
  assert.equal(alertTriggered({ metal: "gold", condition: "price_above", threshold: 7_500_00 }, price), false);
  assert.equal(alertTriggered({ metal: "gold", condition: "price_below", threshold: 7_600_00 }, price), true);
  assert.equal(alertTriggered({ metal: "gold", condition: "price_below", threshold: 7_500_00 }, price), false);
  assert.equal(alertTriggered({ metal: "gold", condition: "pct_up", threshold: 100 }, price), true); // +1.35% >= 1%
  assert.equal(alertTriggered({ metal: "gold", condition: "pct_up", threshold: 200 }, price), false);
  assert.equal(alertTriggered({ metal: "gold", condition: "pct_down", threshold: 100 }, price), false);
  const down = { pricePaisePerGram: 7_300_00, previousClosePaisePerGram: 7_400_00 };
  assert.equal(alertTriggered({ metal: "gold", condition: "pct_down", threshold: 100 }, down), true);
  assert.equal(alertTriggered({ metal: "gold", condition: "portfolio_above", threshold: 1000 }, undefined, 5000), true);
  assert.equal(alertTriggered({ metal: "gold", condition: "portfolio_below", threshold: 1000 }, undefined, 5000), false);
  // Missing price never triggers a price alert.
  assert.equal(alertTriggered({ metal: "gold", condition: "price_below", threshold: 1_000_000 }, undefined), false);
  // Zero previous close cannot cause a divide-by-zero percent alert.
  assert.equal(alertTriggered({ metal: "gold", condition: "pct_up", threshold: 1 }, { pricePaisePerGram: 100, previousClosePaisePerGram: 0 }), false);
});

test("triggered price alerts create one notification per alert per day and bump the workspace version", async () => {
  const { getPool } = await import("@/lib/db");
  const { refreshSystemPrices, triggerPriceAlertNotifications } = await import("@/server/market");
  const { loadWorkspaceForUser } = await import("@/server/workspace-repo");
  const pool = getPool();

  const before = await loadWorkspaceForUser(owner.id, BUSINESS_WORKSPACE_ID);
  // ALR-0001 (price above 7,50,000 paise) will trigger with the simulated gold price (~7,45,000). Use a certain threshold instead.
  await pool.query(
    `INSERT INTO price_alerts (workspace_id, id, metal, condition, threshold, active) VALUES ($1, 'ALR-T1', 'gold', 'price_above', 1, true)`,
    [BUSINESS_WORKSPACE_ID],
  );
  await pool.query(
    `INSERT INTO price_alerts (workspace_id, id, metal, condition, threshold, active) VALUES ($1, 'ALR-T2', 'gold', 'price_above', 999999999, true)`,
    [BUSINESS_WORKSPACE_ID],
  );
  await refreshSystemPrices(new SimulatedMarketProvider());

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const first = await triggerPriceAlertNotifications(client);
    const second = await triggerPriceAlertNotifications(client);
    await client.query("COMMIT");
    assert.ok(first >= 1, "expected at least one triggered alert");
    assert.equal(second, 0, "duplicate prevention: second run creates nothing");
  } finally {
    client.release();
  }
  const notifs = await pool.query(
    `SELECT kind, title, dedupe_key FROM notifications WHERE workspace_id = $1 AND dedupe_key LIKE 'price-alert:ALR-T1:%'`,
    [BUSINESS_WORKSPACE_ID],
  );
  assert.equal(notifs.rowCount, 1);
  assert.equal(notifs.rows[0].kind, "price");
  const notCrossed = await pool.query(`SELECT 1 FROM notifications WHERE workspace_id = $1 AND dedupe_key LIKE 'price-alert:ALR-T2:%'`, [BUSINESS_WORKSPACE_ID]);
  assert.equal(notCrossed.rowCount, 0);
  const triggered = await pool.query(`SELECT last_triggered_at FROM price_alerts WHERE workspace_id = $1 AND id = 'ALR-T1'`, [BUSINESS_WORKSPACE_ID]);
  assert.ok(triggered.rows[0].last_triggered_at);
  const after = await loadWorkspaceForUser(owner.id, BUSINESS_WORKSPACE_ID);
  assert.ok(after.rev > before.rev, "workspace rev must bump so open tabs refresh");
});

test("due-date and overdue reminders: generated once per day per entry, workspace scoped", async () => {
  const { generateReminders } = await import("@/server/notifications");
  const { getPool } = await import("@/lib/db");
  const pool = getPool();
  const first = await generateReminders(BUSINESS_WORKSPACE_ID);
  assert.ok(first.created > 0, "seed data has overdue and due-soon entries");
  const second = await generateReminders(BUSINESS_WORKSPACE_ID);
  assert.equal(second.created, 0, "same-day rerun must not duplicate reminders");

  const rows = await pool.query(
    `SELECT kind, title, href, dedupe_key FROM notifications
     WHERE workspace_id = $1 AND (dedupe_key LIKE 'overdue:%' OR dedupe_key LIKE 'due:%')`,
    [BUSINESS_WORKSPACE_ID],
  );
  const kinds = new Set(rows.rows.map((r) => r.kind));
  assert.ok(kinds.has("overdue"), "expected overdue reminders");
  assert.ok(rows.rows.every((r) => r.href?.startsWith("/ledger/")));

  // Personal workspace is not a business ledger: no ledger reminders.
  const personal = await pool.query(`SELECT id FROM workspaces WHERE kind = 'personal' AND owner_user_id = $1`, [owner.id]);
  const personalReminders = await generateReminders(personal.rows[0].id);
  assert.equal(personalReminders.created, 0);
});

test("external notification channels are honest when no credentials exist", async () => {
  const channels = notificationChannels();
  assert.deepEqual(channels.map((c) => c.name), ["email", "sms", "push"]);
  assert.ok(channels.every((c) => c.isConfigured() === false));
  const results = await deliverExternal({ workspaceId: BUSINESS_WORKSPACE_ID, title: "Test", body: "Body" });
  assert.equal(results.length, 3);
  assert.ok(results.every((r) => r.delivered === false && r.reason === "not_configured"));
});
