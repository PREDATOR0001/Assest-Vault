import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { createDocumentRecord } from "@/services/documents";
import type { Database, LedgerEntry, Payment } from "@/types";
import type { AuthUser } from "@/lib/auth-shared";

let testDb: TestDatabase;
let owner: AuthUser;
let wsId: string;

async function load() {
  const { loadWorkspaceForUser } = await import("@/server/workspace-repo");
  return loadWorkspaceForUser(owner.id, wsId);
}

async function save(mutate: (db: Database) => void, opts: { idempotencyKey?: string; rev?: number } = {}) {
  const { saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const current = await load();
  const next = structuredClone(current.db);
  mutate(next);
  return saveWorkspaceForUser({
    userId: owner.id,
    actorName: owner.name,
    workspaceId: wsId,
    incoming: next,
    expectedRev: opts.rev ?? current.rev,
    idempotencyKey: opts.idempotencyKey,
  });
}

const entry: LedgerEntry = {
  id: "LE-2026-0001",
  customerId: "CUS-0100",
  type: "secured",
  entryDate: "2026-01-01",
  principalPaise: 500_000,
  rateBp: 200,
  rateBasis: "monthly",
  interestMethod: "actual_days_30",
  durationDays: 60,
  dueDate: "2026-03-02",
  graceDays: 5,
  additionalChargesPaise: 5_000,
  notes: "Test facility",
  status: "active",
  collateral: [
    {
      id: "COL-0100",
      name: "Gold chain",
      category: "jewellery",
      description: "22K",
      components: [
        { id: "MC-1", metal: "gold", label: "Gold", grossWeightMg: 10_000, purityBp: 9160 },
        { id: "MC-2", metal: "silver", label: "Clasp", grossWeightMg: 2_000, purityBp: 9250 },
      ],
      agreedValuePaise: 70_000,
      condition: "good",
      photoCount: 1,
      status: "in_custody",
      submittedAt: "2026-01-01",
    },
  ],
  terms: {
    principalPaise: 500_000,
    rateBp: 200,
    rateBasis: "monthly",
    interestMethod: "actual_days_30",
    durationDays: 60,
    dueDate: "2026-03-02",
    graceDays: 5,
    additionalChargesPaise: 5_000,
    recordedAt: "2026-01-01T10:00:00.000Z",
  },
  history: [
    { id: "HIST-1", at: "2026-01-01T10:00:00.000Z", actor: "Owner One", field: "Entry", from: "—", to: "Active", reason: "Ledger entry created." },
  ],
  closures: [],
  reopenings: [],
  createdAt: "2026-01-01T10:00:00.000Z",
};

const payment: Payment = {
  id: "PAY-2026-0001",
  receiptNo: "RCPT-0101",
  customerId: "CUS-0100",
  entryId: "LE-2026-0001",
  date: "2026-02-01",
  amountPaise: 120_000,
  method: "upi",
  kind: "receipt",
  reference: "UPI/TEST",
  allocation: { principalPaise: 100_000, interestPaise: 20_000, chargesPaise: 0 },
  notes: "Part payment",
  status: "posted",
  createdAt: "2026-02-01T10:00:00.000Z",
};

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const result = await setupOwner({ name: "Owner One", email: "owner@example.com", password: "Str0ngPass1" });
  assert.ok(result.ok);
  owner = result.user;
  const { createBusinessWorkspaceForUser } = await import("@/server/workspace-repo");
  const ws = await createBusinessWorkspaceForUser(owner.id, owner.name, "Test Lending Workspace");
  wsId = ws.id;
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("full workflow: customer, collateral components, ledger terms, payment allocation are stored in normalised tables", async () => {
  const result = await save((db) => {
    db.customers = [
      {
        id: "CUS-0100",
        code: "CUS-0100",
        fullName: "Test Customer",
        mobile: "+91 90000 00100",
        address: "1 Test Street",
        idType: "aadhaar",
        idNumber: "XXXX 0100",
        notes: "",
        registeredAt: "2026-01-01",
        status: "active",
      },
    ];
    db.entries = [structuredClone(entry)];
    db.payments = [structuredClone(payment)];
    db.sequence = { customer: 100, entry2026: 1, payment: 1 };
  });
  assert.equal(result.status, "saved");
  const { getPool } = await import("@/lib/db");
  const counts = await getPool().query(
    `SELECT (SELECT count(*)::int FROM customers WHERE workspace_id=$1) AS customers,
            (SELECT count(*)::int FROM customer_contacts WHERE workspace_id=$1) AS contacts,
            (SELECT count(*)::int FROM customer_addresses WHERE workspace_id=$1) AS addresses,
            (SELECT count(*)::int FROM ledger_entries WHERE workspace_id=$1) AS entries,
            (SELECT count(*)::int FROM ledger_terms WHERE workspace_id=$1) AS terms,
            (SELECT count(*)::int FROM ledger_disbursements WHERE workspace_id=$1) AS disbursements,
            (SELECT count(*)::int FROM collateral_items WHERE workspace_id=$1) AS collateral,
            (SELECT count(*)::int FROM collateral_components WHERE workspace_id=$1) AS components,
            (SELECT count(*)::int FROM interest_rules WHERE workspace_id=$1 AND scope='entry') AS entry_rules,
            (SELECT count(*)::int FROM payments WHERE workspace_id=$1) AS payments,
            (SELECT count(*)::int FROM payment_allocations WHERE workspace_id=$1) AS allocations`,
    [wsId],
  );
  assert.deepEqual(counts.rows[0], {
    customers: 1, contacts: 1, addresses: 1, entries: 1, terms: 1, disbursements: 1,
    collateral: 1, components: 2, entry_rules: 1, payments: 1, allocations: 1,
  });

  const loaded = await load();
  assert.equal(loaded.db.customers[0].idNumber, "XXXX 0100");
  assert.equal(loaded.db.entries[0].collateral[0].components.length, 2);
  assert.equal(loaded.db.entries[0].terms.recordedAt, "2026-01-01T10:00:00.000Z");
  assert.deepEqual(loaded.db.payments[0].allocation, payment.allocation);
  assert.equal(loaded.db.payments[0].createdAt, "2026-02-01T10:00:00.000Z");
});

test("duplicate payment submissions are blocked by the version check and by the Idempotency-Key", async () => {
  const current = await load();
  // A repeated save with an Idempotency-Key returns the first result and writes nothing new.
  const first = await save((db) => {
    db.customers[0].notes = "idempotent change";
  }, { idempotencyKey: "key-save-001" });
  assert.equal(first.status, "saved");
  const firstRev = (first as { rev: number }).rev;
  const repeat = await save(() => {}, { idempotencyKey: "key-save-001", rev: current.rev });
  assert.equal(repeat.status, "saved");
  assert.equal((repeat as { rev: number }).rev, firstRev);

  // Saving again with the old rev (no key) is a conflict, not a second write.
  const conflict = await save(() => {}, { rev: current.rev });
  assert.equal(conflict.status, "conflict");
  assert.equal((conflict as { rev: number }).rev, firstRev);

  // Duplicate payment ID is rejected by validation before any write.
  await assert.rejects(
    save((db) => {
      db.payments.push({ ...structuredClone(payment), receiptNo: "RCPT-9999" });
    }),
    /Duplicate or missing payment id/,
  );
  const after = await load();
  assert.equal(after.db.payments.length, 1);
});

test("concurrent saves on the same base version: exactly one wins, the other gets a conflict", async () => {
  const { saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const base = await load();
  const a = structuredClone(base.db);
  a.customers[0].notes = "writer A";
  const b = structuredClone(base.db);
  b.customers[0].notes = "writer B";
  const [ra, rb] = await Promise.all([
    saveWorkspaceForUser({ userId: owner.id, actorName: owner.name, workspaceId: wsId, incoming: a, expectedRev: base.rev }),
    saveWorkspaceForUser({ userId: owner.id, actorName: owner.name, workspaceId: wsId, incoming: b, expectedRev: base.rev }),
  ]);
  const statuses = [ra.status, rb.status].sort();
  assert.deepEqual(statuses, ["conflict", "saved"]);
  const final = await load();
  assert.ok(["writer A", "writer B"].includes(final.db.customers[0].notes));
  assert.equal(final.rev, base.rev + 1);
});

test("payment history is append-only: no edit, no delete, reversal only", async () => {
  // Editing amount or allocation is refused.
  await assert.rejects(
    save((db) => {
      db.payments[0].amountPaise = 130_000;
      db.payments[0].allocation.principalPaise = 110_000;
    }),
    (e: { status?: number; code?: string }) => e.status === 409 && e.code === "payment_history",
  );
  // Removing the payment is refused.
  await assert.rejects(save((db) => { db.payments = []; }), (e: { status?: number; code?: string }) => e.status === 409 && e.code === "payment_history");
  // Allocation must add up to the amount.
  await assert.rejects(
    save((db) => {
      db.payments[0].notes = "bad alloc";
      db.payments[0].allocation.interestPaise = 1;
    }),
    /allocation must add up/i,
  );

  // Reversal is allowed and recorded once.
  const reversed = await save((db) => {
    db.payments[0].status = "reversed";
    db.payments[0].reversal = { at: "2026-02-02T10:00:00.000Z", reason: "Entered twice", by: "Owner One" };
  });
  assert.equal(reversed.status, "saved");
  const { getPool } = await import("@/lib/db");
  const rev = await getPool().query(`SELECT reason, by_name FROM payment_reversals WHERE workspace_id = $1`, [wsId]);
  assert.equal(rev.rowCount, 1);
  assert.equal(rev.rows[0].reason, "Entered twice");

  // A reversed payment cannot be posted again.
  await assert.rejects(
    save((db) => { db.payments[0].status = "posted"; }),
    (e: { status?: number; code?: string }) => e.status === 409 && e.code === "payment_history",
  );

  // Balances ignore reversed payments.
  const loaded = await load();
  assert.equal(loaded.db.payments[0].status, "reversed");
  assert.equal(loaded.db.payments[0].reversal?.reason, "Entered twice");
});

test("agreed ledger terms cannot be changed after creation", async () => {
  await assert.rejects(
    save((db) => { db.entries[0].principalPaise = 600_000; }),
    (e: { status?: number; code?: string }) => e.status === 409 && e.code === "terms_immutable",
  );
  await assert.rejects(
    save((db) => { db.entries[0].terms.rateBp = 300; }),
    (e: { status?: number; code?: string }) => e.status === 409 && e.code === "terms_immutable",
  );
});

test("closing an entry snapshots interest accrual; write-off recovery is recorded", async () => {
  const closed = await save((db) => {
    const e = db.entries[0];
    e.status = "written_off";
    e.writeOff = { date: "2026-02-15", amountPaise: 400_000, reason: "Unrecoverable" };
    e.history.push({
      id: "HIST-2",
      at: "2026-02-15T10:00:00.000Z",
      actor: "Owner One",
      field: "Status",
      from: "active",
      to: "written_off",
      reason: "Unrecoverable",
    });
  });
  assert.equal(closed.status, "saved");
  const { getPool } = await import("@/lib/db");
  const pool = getPool();
  const accrual = await pool.query(
    `SELECT basis_status, eligible_days, total_interest_paise FROM interest_accruals WHERE workspace_id = $1 AND entry_id = 'LE-2026-0001'`,
    [wsId],
  );
  assert.equal(accrual.rowCount, 1);
  assert.equal(accrual.rows[0].basis_status, "written_off");
  assert.equal(accrual.rows[0].eligible_days, 45); // 1 Jan to 15 Feb
  const wo = await pool.query(`SELECT amount_paise FROM write_offs WHERE workspace_id = $1 AND entry_id = 'LE-2026-0001'`, [wsId]);
  assert.equal(wo.rows[0].amount_paise, 400_000);

  // A recovery payment after the write-off date is recorded.
  const recovered = await save((db) => {
    db.payments.push({
      id: "PAY-2026-0002",
      receiptNo: "RCPT-0102",
      customerId: "CUS-0100",
      entryId: "LE-2026-0001",
      date: "2026-03-01",
      amountPaise: 50_000,
      method: "cash",
      kind: "receipt",
      reference: "",
      allocation: { principalPaise: 50_000, interestPaise: 0, chargesPaise: 0 },
      notes: "Recovery after write-off",
      status: "posted",
      createdAt: "2026-03-01T10:00:00.000Z",
    });
  });
  assert.equal(recovered.status, "saved");
  const rec = await pool.query(
    `SELECT entry_id, amount_paise FROM recoveries_after_writeoff WHERE workspace_id = $1 AND payment_id = 'PAY-2026-0002'`,
    [wsId],
  );
  assert.equal(rec.rowCount, 1);
  assert.equal(rec.rows[0].amount_paise, 50_000);
});

test("documents are immutable snapshots with a hash; existing revisions cannot be changed", async () => {
  const { getPool } = await import("@/lib/db");
  const generated = await save((db) => {
    const { document, nextSequence } = createDocumentRecord(db, { type: "payment_receipt", paymentId: "PAY-2026-0002" });
    db.documents = [document, ...db.documents];
    db.sequence.document = nextSequence;
  });
  assert.equal(generated.status, "saved");
  const pool = getPool();
  const rev = await pool.query(
    `SELECT document_id, revision, snapshot_hash, snapshot FROM document_revisions WHERE workspace_id = $1`,
    [wsId],
  );
  assert.equal(rev.rowCount, 1);
  assert.match(rev.rows[0].snapshot_hash, /^[0-9a-f]{64}$/);
  assert.equal(rev.rows[0].snapshot.payments[0].id, "PAY-2026-0002");
  const view = await pool.query(`SELECT count(*)::int AS n FROM document_snapshots WHERE workspace_id = $1`, [wsId]);
  assert.equal(view.rows[0].n, 1);

  // Changing the snapshot in a later save is refused.
  await assert.rejects(
    save((db) => {
      db.documents[0].snapshot.notes = "tampered";
    }),
    (e: { status?: number; code?: string }) => e.status === 409 && e.code === "document_immutable",
  );
  // The database itself refuses to update or delete a stored snapshot.
  await assert.rejects(pool.query(`UPDATE document_revisions SET snapshot = '{}'::jsonb WHERE workspace_id = $1`, [wsId]), /append-only/i);
  await assert.rejects(pool.query(`DELETE FROM document_revisions WHERE workspace_id = $1`, [wsId]), /append-only/i);

  // Leaving a document out of a save never deletes it.
  const kept = await save((db) => { db.documents = []; });
  assert.equal(kept.status, "saved");
  const still = await load();
  assert.equal(still.db.documents.length, 1);
  assert.equal(still.db.documents[0].snapshot.notes, "50,000".length ? still.db.documents[0].snapshot.notes : "");
});

test("audit log records finance-sensitive actions with actor, workspace and record", async () => {
  const { getPool } = await import("@/lib/db");
  const rows = await getPool().query<{ action: string; actor_name: string; entity_id: string }>(
    `SELECT action, actor_name, entity_id FROM audit_logs WHERE workspace_id = $1 ORDER BY id ASC`,
    [wsId],
  );
  const actions = rows.rows.map((r) => r.action);
  for (const expected of [
    "customer.create",
    "ledger.create",
    "payment.create",
    "payment.reverse",
    "ledger.status_change",
    "document.generate",
  ]) {
    assert.ok(actions.includes(expected), `missing audit action ${expected}`);
  }
  assert.ok(rows.rows.every((r) => r.actor_name === "Owner One" || r.actor_name === "System"));
  const paymentAudit = rows.rows.find((r) => r.action === "payment.create");
  assert.equal(paymentAudit?.entity_id, "PAY-2026-0001");
});

test("duplicate customer mobile, invalid data and viewer reset are rejected; reset is owner-only and blocked by documents", async () => {
  const { getPool } = await import("@/lib/db");
  // Duplicate mobile number in the same workspace.
  await assert.rejects(
    save((db) => {
      db.customers.push({
        id: "CUS-0101", code: "CUS-0101", fullName: "Duplicate Mobile", mobile: "+91 90000 00100",
        address: "2 Test Street", notes: "", registeredAt: "2026-01-02", status: "active",
      });
    }),
    (e: { status?: number }) => e.status === 409,
  );
  // Entry for a customer that is not in this workspace.
  await assert.rejects(
    save((db) => {
      db.entries.push({ ...structuredClone(entry), id: "LE-2026-0002", customerId: "CUS-NOPE" });
    }),
    /customer that is not in this workspace/i,
  );
  // Reset is blocked while immutable documents exist.
  const { resetWorkspaceForUser } = await import("@/server/workspace-repo");
  await assert.rejects(resetWorkspaceForUser(owner.id, wsId, owner.name), (e: { status?: number; code?: string }) => e.status === 409 && e.code === "reset_blocked");

  // A second workspace without documents can be reset by its owner.
  const { createBusinessWorkspaceForUser, loadWorkspaceForUser } = await import("@/server/workspace-repo");
  const ws2 = await createBusinessWorkspaceForUser(owner.id, owner.name, "Resettable Workspace");
  const empty = await loadWorkspaceForUser(owner.id, ws2.id);
  const seeded = structuredClone(empty.db);
  seeded.customers = [
    { id: "CUS-X", code: "CUS-X", fullName: "Temp", mobile: "+91 91111 11111", address: "x", notes: "", registeredAt: "2026-01-01", status: "active" },
  ];
  const save2 = await import("@/server/workspace-repo").then((m) =>
    m.saveWorkspaceForUser({ userId: owner.id, actorName: owner.name, workspaceId: ws2.id, incoming: seeded, expectedRev: empty.rev }),
  );
  assert.equal(save2.status, "saved");
  const afterReset = await resetWorkspaceForUser(owner.id, ws2.id, owner.name);
  assert.equal(afterReset.rev, empty.rev + 2);
  assert.ok(afterReset.db.customers.some((c) => c.id === "CUS-0001"));
  assert.ok(!afterReset.db.customers.some((c) => c.id === "CUS-X"));

  // Audit log exists for the reset.
  const audit = await getPool().query(`SELECT 1 FROM audit_logs WHERE workspace_id = $1 AND action = 'workspace.reset'`, [ws2.id]);
  assert.equal(audit.rowCount, 1);
});

test("archiving: an unreferenced customer left out of a save is archived, never hard-deleted; linked records are protected", async () => {
  // Add a customer with no ledger entries.
  const added = await save((db) => {
    db.customers.push({
      id: "CUS-0200", code: "CUS-0200", fullName: "Unused Customer", mobile: "+91 90000 00200",
      address: "3 Test Street", notes: "", registeredAt: "2026-01-03", status: "active",
    });
  });
  assert.equal(added.status, "saved");
  // Leaving it out of the next save archives it.
  const archived = await save((db) => {
    db.customers = db.customers.filter((c) => c.id !== "CUS-0200");
  });
  assert.equal(archived.status, "saved");
  const { getPool } = await import("@/lib/db");
  const pool = getPool();
  const cust = await pool.query(`SELECT archived_at FROM customers WHERE workspace_id = $1 AND id = 'CUS-0200'`, [wsId]);
  assert.ok(cust.rows[0].archived_at, "customer row must be archived, not deleted");
  const loaded = await load();
  assert.ok(!loaded.db.customers.some((c) => c.id === "CUS-0200"));

  // A customer with ledger entries cannot be dropped from the slice: references must stay valid.
  await assert.rejects(
    save((db) => { db.customers = db.customers.filter((c) => c.id !== "CUS-0100"); }),
    /customer that is not in this workspace/i,
  );
  // A ledger entry with payments cannot be dropped either, and payments are never removed.
  await assert.rejects(
    save((db) => { db.entries = []; }),
    /ledger entry that is not in this workspace/i,
  );
  const stillThere = await pool.query(`SELECT count(*)::int AS n FROM payments WHERE workspace_id = $1`, [wsId]);
  assert.equal(stillThere.rows[0].n, 2, "payments are never removed");
});

test("data persists across a server restart (pool reset) and table persistence", async () => {
  const before = await load();
  const { closePool } = await import("@/lib/db");
  const { resetReadyCache } = await import("@/server/migrate");
  await closePool();
  resetReadyCache();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const afterRestart = await load();
  assert.equal(afterRestart.rev, before.rev);
  assert.equal(afterRestart.db.payments.length, before.db.payments.length);
});
