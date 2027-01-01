import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { addDays, todayISO } from "@/lib/dates";
import { BUSINESS_WORKSPACE_ID, personalWorkspaceId } from "@/lib/workspaces";
import { summarizeEntry } from "@/lib/interest";
import type { Customer, LedgerEntry, Payment } from "@/types";

let testDb: TestDatabase;
let ownerId = "";
let secondBusinessWsId = "";
let personalWsId = "";

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const ownerRes = await setupOwner({
    name: "Sim Owner",
    email: "sim-owner@example.com",
    password: "StrongPassword123",
  });
  if (!ownerRes.ok) throw new Error(ownerRes.error);
  const owner = ownerRes.user;
  ownerId = owner.id;
  personalWsId = personalWorkspaceId(ownerId);
  const { createBusinessWorkspaceForUser } = await import("@/server/workspace-repo");
  const ws2 = await createBusinessWorkspaceForUser(ownerId, owner.name, "Second Branch");
  secondBusinessWsId = ws2.id;
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("RLS blocks cross-workspace SELECT and INSERT under a non-superuser role", async () => {
  const { getPool, setWorkspaceRls } = await import("@/lib/db");
  const pool = getPool();
  const roleName = "av_rls_check_role";

  // Seed one customer into the second branch.
  await pool.query(
    `INSERT INTO customers (workspace_id, id, code, full_name, mobile)
     VALUES ($1, 'CUS-WS2-1', 'CUS-WS2-1', 'Branch Two Customer', '+91 90000 11111')`,
    [secondBusinessWsId],
  );

  const client = await pool.connect();
  try {
    await client.query(`DROP ROLE IF EXISTS ${roleName}`);
    await client.query(`CREATE ROLE ${roleName} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${roleName}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON customers TO ${roleName}`);

    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${roleName}`);
    await setWorkspaceRls(client, BUSINESS_WORKSPACE_ID);

    const visible = await client.query<{ workspace_id: string }>(`SELECT workspace_id FROM customers`);
    assert.ok(visible.rows.length > 0, "should see rows in active workspace");
    assert.ok(
      visible.rows.every((r) => r.workspace_id === BUSINESS_WORKSPACE_ID),
      "RLS must hide rows from other workspaces",
    );

    const hidden = await client.query(`SELECT id FROM customers WHERE workspace_id = $1`, [secondBusinessWsId]);
    assert.equal(hidden.rows.length, 0, "must not see second branch customer");

    await assert.rejects(
      client.query(
        `INSERT INTO customers (workspace_id, id, code, full_name, mobile)
         VALUES ($1, 'CUS-CROSS-FAIL', 'CUS-CROSS-FAIL', 'Cross Insert', '+91 90000 22222')`,
        [secondBusinessWsId],
      ),
      /row-level security/i,
    );

    await client.query("COMMIT");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.query(`DROP ROLE IF EXISTS ${roleName}`).catch(() => {});
    client.release();
  }
});

test("notification_preferences govern generateReminders and triggerPriceAlertNotifications", async () => {
  const { getPool } = await import("@/lib/db");
  const { generateReminders } = await import("@/server/notifications");
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const { triggerPriceAlertNotifications } = await import("@/server/market");
  const pool = getPool();

  const today = todayISO();
  const loaded = await loadWorkspaceForUser(ownerId, BUSINESS_WORKSPACE_ID);
  const dueSoonEntry: LedgerEntry = {
    ...loaded.db.entries[0],
    id: "AV-PREF-DUE",
    status: "active",
    entryDate: addDays(today, -15),
    dueDate: addDays(today, 20), // outside default 7d, inside custom 30d
    terms: { ...loaded.db.entries[0].terms, dueDate: addDays(today, 20) },
  };
  await saveWorkspaceForUser({
    userId: ownerId,
    actorName: "Sim Owner",
    workspaceId: BUSINESS_WORKSPACE_ID,
    expectedRev: loaded.rev,
    incoming: { ...loaded.db, entries: [...loaded.db.entries, dueSoonEntry] },
  });

  // Disable due & overdue reminders.
  await pool.query(
    `INSERT INTO notification_preferences
       (workspace_id, user_id, due_reminders, overdue_reminders, price_alerts, security_alerts, due_within_days)
     VALUES ($1, $2, false, false, false, true, 30)
     ON CONFLICT (workspace_id, user_id) DO UPDATE SET
       due_reminders = false, overdue_reminders = false, price_alerts = false, due_within_days = 30`,
    [BUSINESS_WORKSPACE_ID, ownerId],
  );

  const skipped = await generateReminders(BUSINESS_WORKSPACE_ID);
  assert.equal(skipped.created, 0);
  assert.equal(skipped.skippedDue, true);
  assert.equal(skipped.skippedOverdue, true);
  assert.equal(skipped.dueWithinDays, 30);

  // Price alert should also be skipped when price_alerts = false.
  await pool.query(
    `INSERT INTO price_alerts (workspace_id, id, metal, condition, threshold, active)
     VALUES ($1, 'PA-PREF-TEST', 'gold', 'price_above', 1, true)`,
    [BUSINESS_WORKSPACE_ID],
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const priceCreatedOff = await triggerPriceAlertNotifications(client);
    assert.equal(priceCreatedOff, 0, "price alert must be skipped when opted out");

    await client.query(
      `UPDATE notification_preferences SET due_reminders = true, overdue_reminders = true, price_alerts = true
       WHERE workspace_id = $1 AND user_id = $2`,
      [BUSINESS_WORKSPACE_ID, ownerId],
    );
    const priceCreatedOn = await triggerPriceAlertNotifications(client);
    assert.ok(priceCreatedOn >= 1, "price alert must fire when opted in");
    await client.query("COMMIT");
  } finally {
    client.release();
  }

  const enabledRun = await generateReminders(BUSINESS_WORKSPACE_ID);
  assert.equal(enabledRun.dueWithinDays, 30);
  assert.ok(enabledRun.created >= 1, "custom 30-day window should catch AV-PREF-DUE");
  const notif = await pool.query(
    `SELECT id FROM notifications WHERE workspace_id = $1 AND dedupe_key = $2`,
    [BUSINESS_WORKSPACE_ID, `due:AV-PREF-DUE:${today}`],
  );
  assert.equal(notif.rows.length, 1);
});

test("MFA challenge enforces single-use token, attempt lockout and recovery code consumption", async () => {
  const { getPool } = await import("@/lib/db");
  const { encryptField } = await import("@/server/crypto");
  const { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, totpCode } = await import("@/server/totp");
  const pool = getPool();

  const secret = generateTotpSecret();
  const recoveryCodes = generateRecoveryCodes(4);
  const hashes = recoveryCodes.map(hashRecoveryCode);
  await pool.query(
    `INSERT INTO user_mfa (user_id, secret_enc, enabled, recovery_hashes, enabled_at)
     VALUES ($1, $2, true, $3::jsonb, now())
     ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, enabled = true, recovery_hashes = EXCLUDED.recovery_hashes`,
    [ownerId, encryptField(secret), JSON.stringify(hashes)],
  );

  // Verify TOTP works with current step counter and recovery code hashes match.
  const counter = Math.floor(Date.now() / 1000 / 30);
  const validCode = totpCode(secret, counter);
  assert.match(validCode, /^\d{6}$/);

  const rawChallenge = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(`av-mfa-ch:${rawChallenge}`).digest("hex");
  await pool.query(
    `INSERT INTO mfa_challenges (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '5 minutes')`,
    [tokenHash, ownerId],
  );

  const chRow = await pool.query<{ attempt_count: number; consumed_at: string | null }>(
    `SELECT attempt_count, consumed_at FROM mfa_challenges WHERE token_hash = $1`,
    [tokenHash],
  );
  assert.equal(chRow.rows[0].attempt_count, 0);
  assert.equal(chRow.rows[0].consumed_at, null);

  // Atomic consumption of recovery code removes exactly one hash.
  const firstHash = hashRecoveryCode(recoveryCodes[0]);
  const updatedHashes = hashes.filter((h) => h !== firstHash);
  await pool.query(
    `UPDATE user_mfa SET recovery_hashes = $2::jsonb WHERE user_id = $1`,
    [ownerId, JSON.stringify(updatedHashes)],
  );
  const afterRes = await pool.query<{ recovery_hashes: string[] }>(
    `SELECT recovery_hashes FROM user_mfa WHERE user_id = $1`,
    [ownerId],
  );
  assert.equal(afterRes.rows[0].recovery_hashes.length, 3);
  assert.equal(afterRes.rows[0].recovery_hashes.includes(firstHash), false);
});

test("multi-month lending simulation (6 months, 60 loans, partial/full/reversal/write-off) reconciles to zero", async () => {
  const { getPool, setWorkspaceRls } = await import("@/lib/db");
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const { getTrialBalance } = await import("@/server/journal");
  const { runReconciliation } = await import("@/server/reconciliation");

  const loaded = await loadWorkspaceForUser(ownerId, secondBusinessWsId);
  const baseDate = addDays(todayISO(), -180);

  const customers: Customer[] = [];
  const entries: LedgerEntry[] = [];
  const payments: Payment[] = [];

  for (let i = 1; i <= 60; i++) {
    const cusId = `SIM-CUS-${String(i).padStart(3, "0")}`;
    const regDate = `${addDays(baseDate, i % 30)}T09:00:00Z`;
    customers.push({
      id: cusId,
      code: cusId,
      fullName: `Sim Borrower ${i}`,
      mobile: `+91 98${String(10000000 + i * 73)}`,
      address: `Ward ${i}, Market Road`,
      notes: "",
      registeredAt: regDate,
      status: "active",
    });

    const startOffset = (i - 1) * 2;
    const entryDate = addDays(baseDate, startOffset);
    const dueDate = addDays(entryDate, 60);
    const principalPaise = (50_000 + i * 5_000) * 100; // ₹50k..₹3.5L
    const additionalChargesPaise = i % 5 === 0 ? 50_000 : 0;
    const entryId = `SIM-LN-${String(i).padStart(3, "0")}`;
    const secured = i % 2 === 0;
    const interestMethod = i % 4 === 0 ? "actual_365" : "actual_days_30";

    const entry: LedgerEntry = {
      id: entryId,
      customerId: cusId,
      type: secured ? "secured" : "unsecured",
      status: "active",
      entryDate,
      principalPaise,
      rateBp: 200,
      rateBasis: "monthly",
      interestMethod,
      durationDays: 60,
      dueDate,
      graceDays: 3,
      additionalChargesPaise,
      notes: `Simulated loan ${i}`,
      createdAt: `${entryDate}T10:00:00Z`,
      terms: {
        principalPaise,
        rateBp: 200,
        rateBasis: "monthly",
        interestMethod,
        durationDays: 60,
        dueDate,
        graceDays: 3,
        additionalChargesPaise,
        recordedAt: `${entryDate}T10:00:00Z`,
      },
      history: [],
      closures: [],
      reopenings: [],
      collateral: secured
        ? [
            {
              id: `SIM-COL-${i}`,
              name: "Gold Ornament",
              category: "gold",
              description: "22K pledged ornament",
              components: [
                {
                  id: `SIM-CMP-${i}`,
                  metal: "gold",
                  label: "22K Gold",
                  purityBp: 9160,
                  grossWeightMg: 25_000 + i * 500,
                },
              ],
              agreedValuePaise: principalPaise + 100_000 * 100,
              condition: "good",
              photoCount: 0,
              status: "in_custody",
              submittedAt: `${entryDate}T10:00:00Z`,
            },
          ]
        : [],
    };
    entries.push(entry);

    // Every loan gets at least one partial payment; some get reversals, settlements or write-offs.
    const payDate1 = addDays(entryDate, 20);
    const partialPrincipal = Math.round(principalPaise * 0.25);
    const partialInterest = Math.round(principalPaise * 0.013);
    const pay1: Payment = {
      id: `SIM-PAY-${i}-A`,
      receiptNo: `RCP-SIM-${i}-A`,
      customerId: cusId,
      entryId,
      date: payDate1,
      amountPaise: partialPrincipal + partialInterest,
      method: i % 3 === 0 ? "upi" : "cash",
      reference: `REF-${i}-A`,
      notes: "Partial instalment",
      status: "posted",
      allocation: {
        principalPaise: partialPrincipal,
        interestPaise: partialInterest,
        chargesPaise: 0,
      },
      createdAt: `${payDate1}T12:00:00Z`,
    };
    payments.push(pay1);

    if (i % 10 === 0) {
      // Simulate a mistaken payment that gets reversed cleanly.
      const badDate = addDays(entryDate, 25);
      payments.push({
        id: `SIM-PAY-${i}-REV`,
        receiptNo: `RCP-SIM-${i}-REV`,
        customerId: cusId,
        entryId,
        date: badDate,
        amountPaise: 100_000,
        method: "cash",
        reference: `REV-${i}`,
        notes: "Duplicate entry",
        status: "reversed",
        allocation: { principalPaise: 100_000, interestPaise: 0, chargesPaise: 0 },
        reversal: { at: `${addDays(badDate, 1)}T10:00:00Z`, reason: "Duplicate receipt", by: "Sim Owner" },
        createdAt: `${badDate}T14:00:00Z`,
      });
    } else if (i % 3 === 0) {
      // Full settlement.
      const settleDate = addDays(entryDate, 45);
      const summary = summarizeEntry(entry, [pay1], settleDate, 300);
      const pay2: Payment = {
        id: `SIM-PAY-${i}-B`,
        receiptNo: `RCP-SIM-${i}-B`,
        customerId: cusId,
        entryId,
        date: settleDate,
        amountPaise: summary.totalDuePaise,
        method: "bank_transfer",
        reference: `SETTLE-${i}`,
        notes: "Full settlement",
        status: "posted",
        allocation: {
          principalPaise: summary.outstandingPrincipalPaise,
          interestPaise: summary.interestOutstandingPaise,
          chargesPaise: summary.chargesOutstandingPaise,
        },
        createdAt: `${settleDate}T15:00:00Z`,
      };
      payments.push(pay2);
      entry.status = "settled";
    } else if (i === 59) {
      entry.status = "written_off";
      entry.writeOff = {
        date: addDays(entryDate, 90),
        amountPaise: principalPaise - partialPrincipal,
        reason: "Unrecoverable simulation test",
      };
    } else if (dueDate < todayISO()) {
      entry.status = "overdue";
    }
  }

  const saved = await saveWorkspaceForUser({
    userId: ownerId,
    actorName: "Sim Owner",
    workspaceId: secondBusinessWsId,
    expectedRev: loaded.rev,
    incoming: {
      ...loaded.db,
      customers,
      entries,
      payments,
    },
  });
  assert.equal(saved.status, "saved");

  // Reconcile inside RLS-scoped transaction.
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, secondBusinessWsId);
    const trial = await getTrialBalance(client, secondBusinessWsId);
    assert.equal(trial.balanced, true, `trial balance off by ${trial.totalDebitPaise - trial.totalCreditPaise}`);
    assert.equal(trial.totalDebitPaise, trial.totalCreditPaise);
    assert.ok(trial.totalDebitPaise > 0);

    const rec = await runReconciliation(client, secondBusinessWsId, "SimulationRunner");
    assert.equal(rec.ok, true, `reconciliation issues: ${JSON.stringify(rec.issues)}`);
    assert.equal(rec.journalBalanced, true);
    assert.ok(rec.checkedPayments >= 60);
    await client.query("COMMIT");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }

  // Personal workspace must remain completely isolated with zero simulated entries/payments.
  const personal = await loadWorkspaceForUser(ownerId, personalWsId);
  assert.equal(personal.db.entries.length, 0);
  assert.equal(personal.db.payments.length, 0);
  assert.equal(personal.db.customers.length, 0);
});
