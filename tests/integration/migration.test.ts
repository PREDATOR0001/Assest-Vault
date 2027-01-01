import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { createSeedDatabase } from "@/services/mock-data";

let testDb: TestDatabase;

before(async () => {
  testDb = await createTestDatabase();
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("fresh database: schema, migrations, seeded business workspace, system prices", async () => {
  const { ensureReady } = await import("@/server/migrate");
  const { getPool } = await import("@/lib/db");
  await ensureReady();
  const pool = getPool();

  const tables = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  const names = new Set(tables.rows.map((t) => t.table_name));
  for (const expected of [
    "users", "workspaces", "workspace_members", "user_sessions", "login_attempts",
    "customers", "customer_contacts", "customer_addresses",
    "ledger_entries", "ledger_disbursements", "ledger_terms", "interest_rules", "interest_accruals",
    "ledger_status_history", "collateral_items", "collateral_components",
    "payments", "payment_allocations", "payment_reversals", "write_offs", "recoveries_after_writeoff",
    "personal_assets", "asset_components", "asset_transactions", "asset_valuations",
    "market_prices", "market_price_history", "price_alerts", "commodity_settings",
    "documents", "document_revisions", "document_snapshots",
    "notifications", "audit_logs", "app_settings", "sequences",
  ]) {
    assert.ok(names.has(expected), `missing table ${expected}`);
  }
  assert.ok(names.has("users"));
  assert.ok(!names.has("app_users"), "legacy auth table should not exist on a fresh database");

  const migrations = await pool.query(`SELECT version FROM schema_migrations ORDER BY version`);
  assert.deepEqual(migrations.rows.map((r) => r.version), [
    "001_normalized_schema",
    "002_production_features",
    "003_mfa_challenges_and_rls_force",
    "004_file_versions",
    "005_approval_late_fees",
    "006_wave6_financial_integrity",
    "007_functional_upgrades",
    "008_file_encryption_and_avatars",
    "009_rls_all_child_tables",
    "010_broker_and_overdue_basis",
  ]);

  const ws = await pool.query(`SELECT id, kind, rev FROM workspaces WHERE id = 'ws-business'`);
  assert.equal(ws.rows[0].kind, "business");
  assert.equal(Number(ws.rows[0].rev), 1);

  const counts = await pool.query(
    `SELECT (SELECT count(*)::int FROM customers WHERE workspace_id='ws-business') AS customers,
            (SELECT count(*)::int FROM ledger_entries WHERE workspace_id='ws-business') AS entries,
            (SELECT count(*)::int FROM payments WHERE workspace_id='ws-business') AS payments,
            (SELECT count(*)::int FROM market_prices WHERE workspace_id IS NULL AND custom = false) AS prices`,
  );
  assert.deepEqual(counts.rows[0], { customers: 10, entries: 16, payments: 19, prices: 7 });

  // Running bootstrap again must not duplicate anything.
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await ensureReady();
  const again = await getPool().query(`SELECT count(*)::int AS n FROM customers WHERE workspace_id='ws-business'`);
  assert.equal(again.rows[0].n, 10);

  // The demo account must not exist as a member of any real workspace.
  const demoMembership = await getPool().query(
    `SELECT 1 FROM workspace_members WHERE workspace_id = 'ws-business' AND user_id = 'demo-account'`,
  );
  assert.equal(demoMembership.rowCount, 0);
});

test("data integrity: foreign keys, unique constraints, immutability triggers and rollback", async () => {
  const { getPool } = await import("@/lib/db");
  const pool = getPool();

  // Foreign key: entry for a customer that does not exist in this workspace.
  await assert.rejects(
    pool.query(
      `INSERT INTO ledger_entries (workspace_id, id, customer_id, type, entry_date, principal_paise, rate_basis,
          interest_method, duration_days, due_date, grace_days)
       VALUES ('ws-business', 'LE-BAD-1', 'CUS-NOPE', 'unsecured', '2026-01-01', 1000, 'monthly', 'actual_days_30', 30, '2026-01-31', 0)`,
    ),
    /foreign key/i,
  );

  // Unique customer code per workspace.
  await assert.rejects(
    pool.query(
      `INSERT INTO customers (workspace_id, id, code, full_name, mobile) VALUES ('ws-business', 'CUS-DUP', 'CUS-0001', 'Dup', '0000000001')`,
    ),
    /duplicate key/i,
  );

  // Payment allocation cannot be negative.
  await assert.rejects(
    pool.query(
      `INSERT INTO payment_allocations (workspace_id, payment_id, principal_paise, interest_paise, charges_paise)
       VALUES ('ws-business', 'PAY-2026-0007', -1, 0, 0)`,
    ),
    /check constraint/i,
  );

  // An allocation row for a payment that does not exist is refused.
  await assert.rejects(
    pool.query(
      `INSERT INTO payment_allocations (workspace_id, payment_id, principal_paise, interest_paise, charges_paise)
       VALUES ('ws-business', 'PAY-NOPE', 1, 0, 0)`,
    ),
    /foreign key/i,
  );

  // A transaction that fails half way rolls back completely.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO customers (workspace_id, id, code, full_name, mobile) VALUES ('ws-business', 'CUS-TX', 'CUS-TX', 'Rollback Test', '9999999999')`,
    );
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
  const rolledBack = await pool.query(`SELECT 1 FROM customers WHERE id = 'CUS-TX'`);
  assert.equal(rolledBack.rowCount, 0);

  // Audit log is append-only: it cannot be updated or deleted.
  await pool.query(
    `INSERT INTO audit_logs (workspace_id, actor_name, action) VALUES ('ws-business', 'test', 'test.immutable')`,
  );
  await assert.rejects(pool.query(`UPDATE audit_logs SET action = 'tampered' WHERE action = 'test.immutable'`), /append-only/i);
  await assert.rejects(pool.query(`DELETE FROM audit_logs WHERE action = 'test.immutable'`), /append-only/i);
});

test("legacy JSONB migration preserves ids, timestamps, values and never duplicates", async () => {
  // Build a second disposable database with the old table layout.
  const legacyDb = await createTestDatabase();
  const legacy = createSeedDatabase();
  legacy.sequence.document = 3;
  legacy.documents = [];
  const legacyRev = 7;

  const raw = new Client({ connectionString: legacyDb.url });
  await raw.connect();
  await raw.query(`
    CREATE TABLE app_users (
      id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL,
      role text NOT NULL DEFAULT 'member', password_hash text NOT NULL,
      is_demo boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE app_sessions (token_hash text PRIMARY KEY, user_id text NOT NULL, created_at timestamptz DEFAULT now(), expires_at timestamptz NOT NULL);
    CREATE TABLE app_login_attempts (key text PRIMARY KEY, fails integer NOT NULL DEFAULT 0, first_at timestamptz NOT NULL DEFAULT now(), locked_until timestamptz);
    CREATE TABLE app_database (id integer PRIMARY KEY, data jsonb NOT NULL, rev bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());
  `);
  await raw.query(
    `INSERT INTO app_users (id, email, name, role, password_hash, is_demo) VALUES ('demo-account', 'demo@assetvault.app', 'Demo Account', 'owner', 'demo$disabled', true)`,
  );
  await raw.query(`INSERT INTO app_database (id, data, rev) VALUES (1, $1::jsonb, $2)`, [JSON.stringify(legacy), legacyRev]);
  const legacyRawBefore = await raw.query(`SELECT data::text AS data, rev FROM app_database WHERE id = 1`);
  await raw.end();

  const { ensureReady } = await import("@/server/migrate");
  const { getPool, closePool } = await import("@/lib/db");
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await closePool();
  process.env.DATABASE_URL = legacyDb.url;
  await ensureReady();

  try {
    const pool = getPool();
    const ws = await pool.query(`SELECT id, rev FROM workspaces WHERE id = 'ws-business'`);
    assert.equal(Number(ws.rows[0].rev), legacyRev);

    const cust = await pool.query(
      `SELECT id, code, full_name, mobile, address, id_type, id_number, registered_at::text AS registered_at
       FROM customers WHERE workspace_id = 'ws-business' AND id = 'CUS-0001'`,
    );
    const seedCustomer = legacy.customers.find((c) => c.id === "CUS-0001")!;
    assert.equal(cust.rows[0].id, "CUS-0001");
    assert.equal(cust.rows[0].full_name, seedCustomer.fullName);
    assert.equal(cust.rows[0].mobile, seedCustomer.mobile);
    assert.equal(cust.rows[0].registered_at, seedCustomer.registeredAt);
    assert.equal(cust.rows[0].id_number, seedCustomer.idNumber);

    const counts = await pool.query(
      `SELECT (SELECT count(*)::int FROM customers WHERE workspace_id='ws-business') AS customers,
              (SELECT count(*)::int FROM ledger_entries WHERE workspace_id='ws-business') AS entries,
              (SELECT count(*)::int FROM payments WHERE workspace_id='ws-business') AS payments,
              (SELECT count(*)::int FROM collateral_items WHERE workspace_id='ws-business') AS collateral,
              (SELECT count(*)::int FROM personal_assets WHERE workspace_id='ws-legacy-personal') AS assets`,
    );
    assert.deepEqual(counts.rows[0], {
      customers: legacy.customers.length,
      entries: legacy.entries.length,
      payments: legacy.payments.length,
      collateral: legacy.entries.reduce((s, e) => s + e.collateral.length, 0),
      assets: legacy.assets.length,
    });

    // Financial values and timestamps preserved.
    const pay = await pool.query(
      `SELECT p.amount_paise, p.date::text AS date, p.status, p.created_at, a.principal_paise, a.interest_paise, a.charges_paise
       FROM payments p JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
       WHERE p.workspace_id = 'ws-business' AND p.id = 'PAY-2025-0131'`,
    );
    const seedPay = legacy.payments.find((p) => p.id === "PAY-2025-0131")!;
    assert.equal(pay.rows[0].amount_paise, seedPay.amountPaise);
    assert.equal(pay.rows[0].principal_paise, seedPay.allocation.principalPaise);
    assert.equal(pay.rows[0].interest_paise, seedPay.allocation.interestPaise);
    assert.equal(pay.rows[0].date, seedPay.date);
    assert.equal(new Date(pay.rows[0].created_at).toISOString(), seedPay.createdAt);

    const entry = await pool.query(
      `SELECT e.principal_paise, e.status, t.rate_bp, t.due_date::text AS due_date, t.recorded_at
       FROM ledger_entries e JOIN ledger_terms t ON t.workspace_id = e.workspace_id AND t.entry_id = e.id
       WHERE e.workspace_id = 'ws-business' AND e.id = 'LE-2026-0047'`,
    );
    const seedEntry = legacy.entries.find((e) => e.id === "LE-2026-0047")!;
    assert.equal(entry.rows[0].principal_paise, seedEntry.principalPaise);
    assert.equal(entry.rows[0].status, "written_off");
    assert.equal(entry.rows[0].rate_bp, seedEntry.rateBp);
    assert.equal(entry.rows[0].due_date, seedEntry.dueDate);
    assert.equal(new Date(entry.rows[0].recorded_at).toISOString(), seedEntry.terms.recordedAt);

    const wo = await pool.query(`SELECT amount_paise, date::text AS date, reason FROM write_offs WHERE workspace_id='ws-business' AND entry_id='LE-2026-0047'`);
    assert.equal(wo.rows[0].amount_paise, seedEntry.writeOff!.amountPaise);
    assert.equal(wo.rows[0].date, seedEntry.writeOff!.date);

    const closure = await pool.query(`SELECT count(*)::int AS n FROM ledger_closures WHERE workspace_id='ws-business'`);
    assert.ok(closure.rows[0].n > 0);

    // Personal and business data are in different workspaces.
    const bizAssets = await pool.query(`SELECT count(*)::int AS n FROM personal_assets WHERE workspace_id='ws-business'`);
    assert.equal(bizAssets.rows[0].n, 0);
    const personalCustomers = await pool.query(`SELECT count(*)::int AS n FROM customers WHERE workspace_id='ws-legacy-personal'`);
    assert.equal(personalCustomers.rows[0].n, 0);

    // Audit row for the migration exists.
    const audit = await pool.query(`SELECT action FROM audit_logs WHERE action = 'legacy.migrate'`);
    assert.equal(audit.rowCount, 1);

    // The old table is untouched as a backup.
    const rawLegacy = await pool.query(`SELECT data::text AS data, rev FROM app_database WHERE id = 1`);
    assert.equal(rawLegacy.rows[0].data, legacyRawBefore.rows[0].data);
    assert.equal(Number(rawLegacy.rows[0].rev), Number(legacyRawBefore.rows[0].rev));

    // Second run does not duplicate the migration.
    resetReadyCache();
    await closePool();
    await ensureReady();
    const second = await getPool().query(`SELECT count(*)::int AS n FROM customers WHERE workspace_id='ws-business'`);
    assert.equal(second.rows[0].n, legacy.customers.length);
    const auditAgain = await getPool().query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'legacy.migrate'`);
    assert.equal(auditAgain.rows[0].n, 1);
  } finally {
    await closePool();
    resetReadyCache();
    await legacyDb.drop();
  }
});
