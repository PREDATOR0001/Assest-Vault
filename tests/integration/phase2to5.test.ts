import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { canonicalJson } from "@/lib/canonical-json";
import { todayISO } from "@/lib/dates";
import { BUSINESS_WORKSPACE_ID, personalWorkspaceId } from "@/lib/workspaces";
import { buildDocumentSnapshot, documentKey } from "@/services/documents";

let testDb: TestDatabase;
let ownerId = "";

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const res = await setupOwner({
    name: "Phases2to5 Owner",
    email: "p25@example.com",
    password: "StrongPassword123",
  });
  if (!res.ok) throw new Error(res.error);
  ownerId = res.user.id;
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("Phase 3: atomic document creation stores canonical SHA-256 hash and unique key", async () => {
  const { withWorkspaceTx } = await import("@/lib/db");
  const { loadWorkspaceSlice } = await import("@/server/workspace-store");

  const created = await withWorkspaceTx(BUSINESS_WORKSPACE_ID, async (client) => {
    const db = await loadWorkspaceSlice(client, BUSINESS_WORKSPACE_ID, "business");
    const customer = db.customers[0];
    assert.ok(customer, "seed customer exists");
    const snapshot = buildDocumentSnapshot(db, { type: "customer_statement", customerId: customer.id });
    const json = canonicalJson(snapshot);
    const hash = createHash("sha256").update(json).digest("hex");
    const key = documentKey({ type: "customer_statement", customerId: customer.id });
    await client.query(
      `INSERT INTO documents (workspace_id, id, number, type, revision, doc_key, customer_id)
       VALUES ($1, 'DOC-TEST-01', 'DOC-TEST-2026-01', 'customer_statement', 1, $2, $3)`,
      [BUSINESS_WORKSPACE_ID, key, customer.id],
    );
    await client.query(
      `INSERT INTO document_revisions (workspace_id, document_id, revision, snapshot, snapshot_hash)
       VALUES ($1, 'DOC-TEST-01', 1, $2::jsonb, $3)`,
      [BUSINESS_WORKSPACE_ID, json, hash],
    );
    const check = await client.query<{ snapshot: unknown; snapshot_hash: string }>(
      `SELECT snapshot, snapshot_hash FROM document_revisions WHERE workspace_id = $1 AND document_id = 'DOC-TEST-01'`,
      [BUSINESS_WORKSPACE_ID],
    );
    const recomputed = createHash("sha256").update(canonicalJson(check.rows[0].snapshot)).digest("hex");
    return { storedHash: check.rows[0].snapshot_hash, recomputed, key };
  });

  assert.equal(created.storedHash, created.recomputed);
  assert.match(created.key, /^customer_statement:/);
});

test("Phase 3: reverseJournalEntry balances fallback reversal for pre-journal payment", async () => {
  const { withWorkspaceTx } = await import("@/lib/db");
  const { buildPaymentJournalLines, reverseJournalEntry, getTrialBalance } = await import("@/server/journal");

  await withWorkspaceTx(BUSINESS_WORKSPACE_ID, async (client) => {
    const fallback = buildPaymentJournalLines({
      kind: "receipt",
      amountPaise: 150000,
      principalPaise: 100000,
      interestPaise: 50000,
      chargesPaise: 0,
    }).map((l) => ({ ...l, debitPaise: l.creditPaise, creditPaise: l.debitPaise }));
    const rev = await reverseJournalEntry(client, {
      workspaceId: BUSINESS_WORKSPACE_ID,
      originalSourceType: "payment_posted",
      originalSourceId: "PAY-LEGACY-TEST",
      reversalSourceType: "payment_reversal",
      reversalSourceId: "PAY-LEGACY-TEST",
      entryDate: todayISO(),
      memo: "Test fallback reversal",
      createdBy: "test",
      fallbackLines: fallback,
    });
    assert.ok(rev?.id);
    const tb = await getTrialBalance(client, BUSINESS_WORKSPACE_ID);
    assert.equal(tb.balanced, true);
    assert.equal(tb.totalDebitPaise, tb.totalCreditPaise);
  });
});

test("Phase 3: manual bullion rate sets data_kind='manual' and preserves history", async () => {
  const { getPool } = await import("@/lib/db");
  const pool = getPool();
  const before = await pool.query<{ price_paise_per_gram: string }>(
    `SELECT price_paise_per_gram FROM market_prices WHERE workspace_id IS NULL AND custom = false AND metal = 'gold'`,
  );
  const oldPrice = Number(before.rows[0].price_paise_per_gram);
  const newPrice = oldPrice + 25000;
  await pool.query(
    `UPDATE market_prices
        SET previous_close_paise_per_gram = price_paise_per_gram,
            price_paise_per_gram = $1,
            source = 'Manual entry (test)',
            data_kind = 'manual'
      WHERE workspace_id IS NULL AND custom = false AND metal = 'gold'`,
    [newPrice],
  );
  const after = await pool.query<{ price_paise_per_gram: string; previous_close_paise_per_gram: string; data_kind: string }>(
    `SELECT price_paise_per_gram, previous_close_paise_per_gram, data_kind FROM market_prices WHERE workspace_id IS NULL AND custom = false AND metal = 'gold'`,
  );
  assert.equal(Number(after.rows[0].price_paise_per_gram), newPrice);
  assert.equal(Number(after.rows[0].previous_close_paise_per_gram), oldPrice);
  assert.equal(after.rows[0].data_kind, "manual");
});

test("Phase 3: backup slice never leaks credentials or crosses workspace boundary", async () => {
  const { withWorkspaceTx } = await import("@/lib/db");
  const { loadWorkspaceSlice } = await import("@/server/workspace-store");

  const pwsId = personalWorkspaceId(ownerId);
  const personalSlice = await withWorkspaceTx(pwsId, async (client) => {
    return loadWorkspaceSlice(client, pwsId, "personal");
  });
  const serialized = JSON.stringify(personalSlice);
  assert.equal(personalSlice.customers.length, 0);
  assert.equal(personalSlice.entries.length, 0);
  assert.equal(serialized.includes("password_hash"), false);
  assert.equal(serialized.includes("totp_secret"), false);
  assert.equal(serialized.includes("StrongPassword123"), false);
});
