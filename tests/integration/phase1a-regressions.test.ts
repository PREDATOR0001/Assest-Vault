import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { canonicalJson, canonicalSame } from "@/lib/canonical-json";
import { businessMetrics, portfolioTotals, summarizeCustomers } from "@/lib/analytics";
import { todayISO } from "@/lib/dates";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import { createDocumentRecord } from "@/services/documents";

let testDb: TestDatabase;
let ownerId = "";

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const res = await setupOwner({
    name: "Phase1A Owner",
    email: "p1a@example.com",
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

test("B-02 canonicalSame handles key order and undefined while catching real edits", () => {
  assert.equal(canonicalSame({ b: 2, a: 1, c: undefined }, { a: 1, b: 2 }), true);
  assert.equal(canonicalSame({ nested: { z: 9, y: 8 } }, { nested: { y: 8, z: 9 } }), true);
  assert.equal(canonicalSame({ a: 1, b: 2 }, { a: 1, b: 3 }), false);
  assert.equal(canonicalSame([1, 2], [2, 1]), false);
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test("B-02 document survives PostgreSQL jsonb key reordering; real tampering still throws 409", async () => {
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const { getPool } = await import("@/lib/db");
  const { runReconciliation } = await import("@/server/reconciliation");

  const loaded = await loadWorkspaceForUser(ownerId, BUSINESS_WORKSPACE_ID);
  const { document, nextSequence } = createDocumentRecord(loaded.db, {
    type: "submission_slip",
    entryId: loaded.db.entries[0].id,
    customerId: loaded.db.entries[0].customerId,
  });

  const savedDoc = await saveWorkspaceForUser({
    userId: ownerId,
    actorName: "Phase1A Owner",
    workspaceId: BUSINESS_WORKSPACE_ID,
    expectedRev: loaded.rev,
    incoming: {
      ...loaded.db,
      documents: [document, ...loaded.db.documents],
      sequence: { ...loaded.db.sequence, document: nextSequence },
    },
  });
  assert.equal(savedDoc.status, "saved");

  // Reload from PG jsonb (keys are reordered by length/alpha and undefined stripped).
  const reloaded = await loadWorkspaceForUser(ownerId, BUSINESS_WORKSPACE_ID);
  const storedDoc = reloaded.db.documents.find((d) => d.id === document.id);
  assert.ok(storedDoc);

  // Reverse top-level key order and inject an undefined field — must NOT false-conflict.
  const scrambledSnapshot = Object.fromEntries(Object.entries(storedDoc.snapshot).reverse());
  (scrambledSnapshot as Record<string, unknown>).optionalGhost = undefined;

  const unrelatedEdit = await saveWorkspaceForUser({
    userId: ownerId,
    actorName: "Phase1A Owner",
    workspaceId: BUSINESS_WORKSPACE_ID,
    expectedRev: reloaded.rev,
    incoming: {
      ...reloaded.db,
      customers: reloaded.db.customers.map((c, idx) =>
        idx === 0 ? { ...c, notes: "Updated after doc creation" } : c,
      ),
      documents: reloaded.db.documents.map((d) =>
        d.id === document.id ? { ...d, snapshot: scrambledSnapshot as typeof d.snapshot } : d,
      ),
    },
  });
  assert.equal(unrelatedEdit.status, "saved", "PG jsonb key order must never trigger 409 document_immutable");

  // Real tampering (even changing title) MUST still be blocked with 409 document_immutable.
  const reloaded2 = await loadWorkspaceForUser(ownerId, BUSINESS_WORKSPACE_ID);
  await assert.rejects(
    saveWorkspaceForUser({
      userId: ownerId,
      actorName: "Phase1A Owner",
      workspaceId: BUSINESS_WORKSPACE_ID,
      expectedRev: reloaded2.rev,
      incoming: {
        ...reloaded2.db,
        documents: reloaded2.db.documents.map((d) =>
          d.id === document.id ? { ...d, snapshot: { ...d.snapshot, title: "TAMPERED TITLE" } } : d,
        ),
      },
    }),
    /immutable/i,
  );

  // Reconciliation hash check must pass for canonical snapshots.
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const rec = await runReconciliation(client, BUSINESS_WORKSPACE_ID, "Tester");
    const docHashIssues = rec.issues.filter((i) => i.category === "document_hash");
    assert.equal(docHashIssues.length, 0, JSON.stringify(docHashIssues));
    await client.query("COMMIT");
  } finally {
    client.release();
  }
});

test("B-03 sequential saves succeed and stale rev still triggers conflict", async () => {
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const { generateReminders } = await import("@/server/notifications");

  const start = await loadWorkspaceForUser(ownerId, BUSINESS_WORKSPACE_ID);
  const r1 = await saveWorkspaceForUser({
    userId: ownerId,
    actorName: "Phase1A Owner",
    workspaceId: BUSINESS_WORKSPACE_ID,
    expectedRev: start.rev,
    incoming: {
      ...start.db,
      customers: start.db.customers.map((c, idx) => (idx === 0 ? { ...c, notes: "Seq 1" } : c)),
    },
  });
  assert.equal(r1.status, "saved");
  if (r1.status !== "saved") return;

  // Stale rev must still be rejected as conflict (never silently overwrite).
  const stale = await saveWorkspaceForUser({
    userId: ownerId,
    actorName: "Phase1A Owner",
    workspaceId: BUSINESS_WORKSPACE_ID,
    expectedRev: start.rev,
    incoming: start.db,
  });
  assert.equal(stale.status, "conflict");

  // generateReminders returns updated rev when it creates notifications.
  const gen = await generateReminders(BUSINESS_WORKSPACE_ID);
  if (gen.created > 0) {
    assert.equal(typeof gen.rev, "number");
    assert.ok((gen.rev ?? 0) > r1.rev);
  }
});

test("B-04 Dashboard, Ledger and Borrower open totals reconcile to the exact paise", async () => {
  const { loadWorkspaceForUser } = await import("@/server/workspace-repo");
  const loaded = await loadWorkspaceForUser(ownerId, BUSINESS_WORKSPACE_ID);
  const today = todayISO();

  const metrics = businessMetrics(
    loaded.db.customers,
    loaded.db.entries,
    loaded.db.payments,
    today,
    loaded.db.settings.overdueRateBp,
  );
  const ledgerTotals = portfolioTotals(metrics.summaries);
  const customerSummaries = summarizeCustomers(
    loaded.db.customers,
    loaded.db.entries,
    loaded.db.payments,
    today,
    loaded.db.settings.overdueRateBp,
  );

  const sumBorrowerOpenDue = customerSummaries.reduce((s, c) => s + c.totals.openTotalDuePaise, 0);
  const sumBorrowerOpenPrincipal = customerSummaries.reduce(
    (s, c) => s + c.totals.openPrincipalOutstandingPaise,
    0,
  );
  const sumBorrowerWrittenOff = customerSummaries.reduce((s, c) => s + c.totals.writtenOffBalancePaise, 0);

  assert.equal(metrics.totals.openTotalDuePaise, ledgerTotals.openTotalDuePaise);
  assert.equal(sumBorrowerOpenDue, ledgerTotals.openTotalDuePaise);
  assert.equal(metrics.totals.openPrincipalOutstandingPaise, ledgerTotals.openPrincipalOutstandingPaise);
  assert.equal(sumBorrowerOpenPrincipal, ledgerTotals.openPrincipalOutstandingPaise);
  assert.equal(sumBorrowerWrittenOff, ledgerTotals.writtenOffBalancePaise);
  assert.ok(metrics.totals.writtenOffBalancePaise > 0 || ledgerTotals.writtenOffCount === 0);
  assert.equal(
    ledgerTotals.openPrincipalOutstandingPaise +
      ledgerTotals.openInterestOutstandingPaise +
      ledgerTotals.openChargesOutstandingPaise,
    ledgerTotals.openTotalDuePaise,
  );
});
