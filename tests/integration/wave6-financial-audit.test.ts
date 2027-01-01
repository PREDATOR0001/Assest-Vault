import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { addDays } from "@/lib/dates";
import { businessMetrics } from "@/lib/analytics";
import { summarizeEntry } from "@/lib/interest";
import { personalWorkspaceId } from "@/lib/workspaces";
import type { Database, LedgerEntry, Payment } from "@/types";
import type { AuthUser } from "@/lib/auth-shared";

let testDb: TestDatabase;
let owner: AuthUser;
let wsBiz: string;
let wsBiz2: string;
let wsPersonal: string;

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const res = await setupOwner({
    name: "Wave6 Auditor",
    email: "w6@example.com",
    password: "StrongPassword123",
  });
  if (!res.ok) throw new Error(res.error);
  owner = res.user;
  wsPersonal = personalWorkspaceId(owner.id);
  const { createBusinessWorkspaceForUser } = await import("@/server/workspace-repo");
  const b1 = await createBusinessWorkspaceForUser(owner.id, owner.name, "Audit Branch 1");
  const b2 = await createBusinessWorkspaceForUser(owner.id, owner.name, "Audit Branch 2");
  wsBiz = b1.id;
  wsBiz2 = b2.id;
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

async function saveSlice(wsId: string, mutate: (db: Database) => void) {
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const cur = await loadWorkspaceForUser(owner.id, wsId);
  const next = structuredClone(cur.db);
  mutate(next);
  const out = await saveWorkspaceForUser({
    userId: owner.id,
    actorName: owner.name,
    workspaceId: wsId,
    incoming: next,
    expectedRev: cur.rev,
  });
  assert.equal(out.status, "saved");
  return out;
}

test("Wave 6 DB: journal_entries, journal_lines, and collateral_valuations are append-only", async () => {
  const { getPool, withWorkspaceTx } = await import("@/lib/db");
  const { postJournalEntry } = await import("@/server/journal");

  await withWorkspaceTx(wsBiz, async (client) => {
    const j = await postJournalEntry(client, {
      workspaceId: wsBiz,
      entryDate: "2026-01-01",
      sourceType: "audit_test_imm",
      sourceId: "IMM-1",
      memo: "Immutability test",
      lines: [
        { accountCode: "1100", accountName: "Loans Receivable", debitPaise: 100_000, creditPaise: 0 },
        { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 0, creditPaise: 100_000 },
      ],
    });
    assert.ok(j);

    await client.query(
      `INSERT INTO collateral_valuations (
         workspace_id, entry_id, collateral_id, gross_weight_mg, deduction_weight_mg,
         net_weight_mg, purity_bp, spot_price_paise_per_gram, spread_bp,
         effective_price_paise_per_gram, valuation_paise, ltv_bp, valued_by
       ) VALUES ($1,'LE-1','COL-1',25000,2500,20610,9160,745000,-200,730100,15047361,6645,'Auditor')`,
      [wsBiz],
    );
  });

  const pool = getPool();
  await assert.rejects(
    pool.query(`UPDATE journal_entries SET memo = 'tampered' WHERE workspace_id = $1 AND source_id = 'IMM-1'`, [wsBiz]),
    /append-only/i,
  );
  await assert.rejects(
    pool.query(`DELETE FROM journal_entries WHERE workspace_id = $1 AND source_id = 'IMM-1'`, [wsBiz]),
    /append-only/i,
  );
  await assert.rejects(
    pool.query(`UPDATE journal_lines SET debit_paise = 999 WHERE workspace_id = $1`, [wsBiz]),
    /append-only/i,
  );
  await assert.rejects(
    pool.query(`DELETE FROM journal_lines WHERE workspace_id = $1`, [wsBiz]),
    /append-only/i,
  );
  await assert.rejects(
    pool.query(`UPDATE collateral_valuations SET valuation_paise = 1 WHERE workspace_id = $1`, [wsBiz]),
    /append-only/i,
  );
  await assert.rejects(
    pool.query(`DELETE FROM collateral_valuations WHERE workspace_id = $1`, [wsBiz]),
    /append-only/i,
  );
});

test("Wave 6 DB: initial charges accrue to 1200, receipt clears 1200 without double-counting 4100, non-cash waiver skips 1000", async () => {
  const { withWorkspaceTx } = await import("@/lib/db");
  const { getTrialBalance } = await import("@/server/journal");

  const entry: LedgerEntry = {
    id: "LE-W6-ACC-1",
    customerId: "CUS-W6-ACC",
    type: "secured",
    entryDate: "2026-01-01",
    principalPaise: 10_000_000, // ₹1,00,000
    rateBp: 200,
    rateBasis: "monthly",
    interestMethod: "actual_days_30",
    durationDays: 90,
    dueDate: "2026-04-01",
    graceDays: 5,
    additionalChargesPaise: 50_000, // ₹500
    notes: "",
    status: "active",
    collateral: [
      {
        id: "COL-ACC-1",
        name: "Gold Chain",
        category: "gold",
        description: "22K",
        components: [{ id: "MC-1", metal: "gold", label: "Gold", grossWeightMg: 25_000, purityBp: 9160 }],
        agreedValuePaise: 15_000_000,
        condition: "good",
        photoCount: 0,
        status: "in_custody",
        submittedAt: "2026-01-01",
      },
    ],
    terms: {
      principalPaise: 10_000_000,
      rateBp: 200,
      rateBasis: "monthly",
      interestMethod: "actual_days_30",
      durationDays: 90,
      dueDate: "2026-04-01",
      graceDays: 5,
      additionalChargesPaise: 50_000,
      recordedAt: "2026-01-01T10:00:00.000Z",
    },
    history: [],
    closures: [],
    reopenings: [],
    createdAt: "2026-01-01T10:00:00.000Z",
  };

  await saveSlice(wsBiz2, (db) => {
    db.customers = [
      {
        id: "CUS-W6-ACC",
        code: "CUS-W6-ACC",
        fullName: "Accountant Test",
        mobile: "+91 99111 22334",
        address: "1 Ledger Lane",
        notes: "",
        registeredAt: "2026-01-01",
        status: "active",
      },
    ];
    db.entries = [entry];
  });

  // Check after disbursement + initial charges
  const tb1 = await withWorkspaceTx(wsBiz2, (c) => getTrialBalance(c, wsBiz2));
  assert.equal(tb1.balanced, true);
  assert.equal(tb1.rows.find((r) => r.accountCode === "1200")?.debitPaise, 50_000);
  assert.equal(tb1.rows.find((r) => r.accountCode === "4100")?.creditPaise, 50_000);

  // Pay ₹500 charges + ₹1,500 interest + ₹20,000 principal in CASH
  const cashPay: Payment = {
    id: "PAY-W6-ACC-1",
    receiptNo: "RCPT-ACC-1",
    customerId: "CUS-W6-ACC",
    entryId: "LE-W6-ACC-1",
    date: "2026-01-31",
    amountPaise: 2_200_000,
    method: "cash",
    kind: "receipt",
    reference: "",
    allocation: { principalPaise: 2_000_000, interestPaise: 150_000, chargesPaise: 50_000 },
    notes: "",
    status: "posted",
    createdAt: "2026-01-31T10:00:00.000Z",
  };
  await saveSlice(wsBiz2, (db) => {
    db.payments.push(cashPay);
  });

  const tb2 = await withWorkspaceTx(wsBiz2, (c) => getTrialBalance(c, wsBiz2));
  assert.equal(tb2.balanced, true);
  // 1200 Accrued Charges Receivable MUST be cleared to 0 net!
  assert.equal(tb2.rows.find((r) => r.accountCode === "1200")?.netPaise, 0);
  // 4100 Fee & Charges Income MUST be EXACTLY ₹500 (50_000p), NOT ₹1,000 (double-counted)!
  assert.equal(tb2.rows.find((r) => r.accountCode === "4100")?.creditPaise, 50_000);
  // 1000 Cash & Bank net = -10,000,000 + 2,200,000 = -7,800,000
  assert.equal(tb2.rows.find((r) => r.accountCode === "1000")?.netPaise, -7_800_000);

  // Post a NON-CASH adjustment (₹500 interest waiver) -> MUST NOT touch 1000 Cash & Bank!
  const waiver: Payment = {
    id: "PAY-W6-ACC-ADJ",
    receiptNo: "RCPT-ACC-2",
    customerId: "CUS-W6-ACC",
    entryId: "LE-W6-ACC-1",
    date: "2026-01-31",
    amountPaise: 50_000,
    method: "other",
    kind: "adjustment",
    reference: "WAIVER-1",
    allocation: { principalPaise: 0, interestPaise: 50_000, chargesPaise: 0 },
    notes: "Interest waiver",
    status: "posted",
    createdAt: "2026-01-31T11:00:00.000Z",
  };
  await saveSlice(wsBiz2, (db) => {
    db.payments.push(waiver);
  });

  const tb3 = await withWorkspaceTx(wsBiz2, (c) => getTrialBalance(c, wsBiz2));
  assert.equal(tb3.balanced, true);
  assert.equal(tb3.rows.find((r) => r.accountCode === "1000")?.netPaise, -7_800_000); // UNCHANGED!
  assert.equal(tb3.rows.find((r) => r.accountCode === "5100")?.debitPaise, 50_000); // Waivers & Adjustments!

  // Reverse the non-cash adjustment -> MUST STILL NOT touch 1000 Cash & Bank!
  await saveSlice(wsBiz2, (db) => {
    const target = db.payments.find((p) => p.id === "PAY-W6-ACC-ADJ")!;
    target.status = "reversed";
    target.reversal = { at: "2026-02-01T10:00:00.000Z", reason: "Waiver withdrawn", by: owner.name };
  });

  const tb4 = await withWorkspaceTx(wsBiz2, (c) => getTrialBalance(c, wsBiz2));
  assert.equal(tb4.balanced, true);
  assert.equal(tb4.rows.find((r) => r.accountCode === "1000")?.netPaise, -7_800_000); // STILL UNCHANGED!
  assert.equal(tb4.rows.find((r) => r.accountCode === "5100")?.netPaise, 0); // Symmetric reversal!

  // Reverse the cash payment -> restores 1100, 1200, 4000, 1000 symmetrically!
  await saveSlice(wsBiz2, (db) => {
    const target = db.payments.find((p) => p.id === "PAY-W6-ACC-1")!;
    target.status = "reversed";
    target.reversal = { at: "2026-02-02T10:00:00.000Z", reason: "Cheque bounced", by: owner.name };
  });

  const tb5 = await withWorkspaceTx(wsBiz2, (c) => getTrialBalance(c, wsBiz2));
  assert.equal(tb5.balanced, true);
  assert.equal(tb5.rows.find((r) => r.accountCode === "1000")?.netPaise, -10_000_000); // Back to disbursement!
  assert.equal(tb5.rows.find((r) => r.accountCode === "1100")?.netPaise, 10_000_000); // Principal restored!
  assert.equal(tb5.rows.find((r) => r.accountCode === "1200")?.netPaise, 50_000); // Charges receivable restored!
  assert.equal(tb5.rows.find((r) => r.accountCode === "4000")?.netPaise, 0); // Interest income reversed!
  assert.equal(tb5.rows.find((r) => r.accountCode === "4100")?.netPaise, -50_000); // Initial fee accrual preserved once!

  // Verify unrelated workspace wsBiz was NOT affected by reversals in wsBiz2!
  const biz1 = await withWorkspaceTx(wsBiz, (c) => getTrialBalance(c, wsBiz));
  assert.equal(biz1.totalDebitPaise, 100_000); // Only IMM-1 from test 1
});

test("Wave 6 DB: multi-year (36 months, leap year 2024-2027) simulation reconciles cleanly and isolates personal workspace", async () => {
  const { createBusinessWorkspaceForUser, loadWorkspaceForUser } = await import("@/server/workspace-repo");
  const { withWorkspaceTx } = await import("@/lib/db");
  const { getTrialBalance } = await import("@/server/journal");
  const { runReconciliation } = await import("@/server/reconciliation");

  const wsSim = (await createBusinessWorkspaceForUser(owner.id, owner.name, "36-Month Sim")).id;
  const start = "2024-01-15"; // includes leap day 2024-02-29

  await saveSlice(wsSim, (db) => {
    db.customers = [];
    db.entries = [];
    db.payments = [];
    for (let m = 0; m < 36; m++) {
      const cusId = `MY-CUS-${String(m + 1).padStart(2, "0")}`;
      const entryDate = addDays(start, m * 30);
      db.customers.push({
        id: cusId,
        code: cusId,
        fullName: `Borrower ${m + 1}`,
        mobile: `+91 97${String(10000000 + m * 137)}`,
        address: "Sim Street",
        notes: "",
        registeredAt: entryDate,
        status: "active",
      });
      const principalPaise = (25_000 + m * 1_500) * 100;
      const e: LedgerEntry = {
        id: `MY-LN-${String(m + 1).padStart(2, "0")}`,
        customerId: cusId,
        type: m % 2 === 0 ? "secured" : "unsecured",
        entryDate,
        principalPaise,
        rateBp: m % 3 === 0 ? 150 : 200,
        rateBasis: "monthly",
        interestMethod: m % 4 === 0 ? "actual_365" : m % 4 === 1 ? "thirty_360" : "actual_days_30",
        durationDays: 90,
        dueDate: addDays(entryDate, 90),
        graceDays: 5,
        additionalChargesPaise: m % 6 === 0 ? 25_000 : 0,
        notes: "",
        status: "active",
        collateral:
          m % 2 === 0
            ? [
                {
                  id: `MY-COL-${m + 1}`,
                  name: "Gold Ornament",
                  category: "gold",
                  description: "22K",
                  components: [{ id: `MY-MC-${m + 1}`, metal: "gold", label: "Gold", grossWeightMg: 30_000, purityBp: 9160 }],
                  agreedValuePaise: principalPaise * 2,
                  condition: "good",
                  photoCount: 0,
                  status: "in_custody",
                  submittedAt: entryDate,
                },
              ]
            : [],
        terms: {
          principalPaise,
          rateBp: m % 3 === 0 ? 150 : 200,
          rateBasis: "monthly",
          interestMethod: m % 4 === 0 ? "actual_365" : m % 4 === 1 ? "thirty_360" : "actual_days_30",
          durationDays: 90,
          dueDate: addDays(entryDate, 90),
          graceDays: 5,
          additionalChargesPaise: m % 6 === 0 ? 25_000 : 0,
          recordedAt: `${entryDate}T10:00:00.000Z`,
        },
        history: [],
        closures: [],
        reopenings: [],
        createdAt: `${entryDate}T10:00:00.000Z`,
      };
      db.entries.push(e);

      if (m < 24) {
        const settleDate = addDays(entryDate, 60);
        const s = summarizeEntry(e, [], settleDate, 100);
        db.payments.push({
          id: `MY-PAY-${m + 1}`,
          receiptNo: `RCPT-MY-${String(m + 1).padStart(3, "0")}`,
          customerId: cusId,
          entryId: e.id,
          date: settleDate,
          amountPaise: s.totalDuePaise,
          method: "bank_transfer",
          kind: "receipt",
          reference: `SETTLE-${m + 1}`,
          allocation: {
            principalPaise: s.outstandingPrincipalPaise,
            interestPaise: s.interestOutstandingPaise,
            chargesPaise: s.chargesOutstandingPaise,
          },
          notes: "",
          status: "posted",
          createdAt: `${settleDate}T12:00:00.000Z`,
        });
        e.status = "settled";
        e.closures = [
          {
            at: `${settleDate}T12:00:00.000Z`,
            by: owner.name,
            reason: "Settled in full",
            priorStatus: "active",
            archivedInterestPaise: 0,
            archivedPrincipalPaise: 0,
          },
        ];
      }
    }
  });

  const { report, trial, loaded } = await withWorkspaceTx(wsSim, async (client) => {
    const r = await runReconciliation(client, wsSim, "Wave6Sim");
    const t = await getTrialBalance(client, wsSim);
    const l = await loadWorkspaceForUser(owner.id, wsSim);
    return { report: r, trial: t, loaded: l };
  });

  assert.equal(report.ok, true, JSON.stringify(report.issues));
  assert.equal(trial.balanced, true);
  // Subledger net receivable MUST match GL 1100 Loans Receivable exactly!
  const metrics = businessMetrics(loaded.db.customers, loaded.db.entries, loaded.db.payments, "2026-12-29", 100);
  const gl1100 = trial.rows.find((r) => r.accountCode === "1100")?.netPaise ?? 0;
  assert.equal(metrics.netReceivablePrincipalPaise, gl1100);

  // Personal workspace must remain 100% isolated from business lending records
  const personal = await loadWorkspaceForUser(owner.id, wsPersonal);
  assert.equal(personal.db.customers.length, 0);
  assert.equal(personal.db.entries.length, 0);
  assert.equal(personal.db.payments.length, 0);
});

test("Wave 6 DB: reconciliation catches workspace separation contamination", async () => {
  const { withWorkspaceTx } = await import("@/lib/db");
  const { runReconciliation } = await import("@/server/reconciliation");

  const cleanPersonal = await withWorkspaceTx(wsPersonal, (c) => runReconciliation(c, wsPersonal, "Audit"));
  assert.equal(cleanPersonal.ok, true);

  // Inject a rogue customer into personal workspace via superuser and verify reconciliation flags it!
  await withWorkspaceTx(wsPersonal, async (c) => {
    await c.query(
      `INSERT INTO customers (workspace_id, id, code, full_name, mobile)
       VALUES ($1, 'CUS-ROGUE', 'CUS-ROGUE', 'Rogue Customer', '+91 90000 99999')`,
      [wsPersonal],
    );
  });
  const dirtyPersonal = await withWorkspaceTx(wsPersonal, (c) => runReconciliation(c, wsPersonal, "Audit"));
  assert.equal(dirtyPersonal.ok, false);
  assert.ok(dirtyPersonal.issues.some((i) => i.category === "workspace_separation"));

  // Cleanup rogue test row so teardown is tidy
  await withWorkspaceTx(wsPersonal, async (c) => {
    await c.query(`DELETE FROM customers WHERE workspace_id = $1 AND id = 'CUS-ROGUE'`, [wsPersonal]);
  });
});
