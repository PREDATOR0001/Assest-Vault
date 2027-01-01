/**
 * AssetVault — Phase 1B Demo Database Repair & Journal Backfill
 *
 * Usage:
 *   node --conditions=react-server --import tsx scripts/phase1b-apply-repair.mjs --dry-run
 *   node --conditions=react-server --import tsx scripts/phase1b-apply-repair.mjs --apply
 *
 * Safety invariants:
 * - Refuses to run against non-local database hosts.
 * - Verifies backup file exists and matches expected SHA-256 before any mutation.
 * - Explicit per-item collateral values from src/services/mock-data.ts (never a blind 100x multiplier).
 * - Uses canonical journal source_type values matching src/server/workspace-store.ts.
 * - Single PostgreSQL transaction per workspace with SET LOCAL app.workspace_id.
 * - Strictly idempotent: running --apply twice performs 0 updates and 0 inserts on the second run.
 * - Never modifies document_revisions, payments, ledger_entries, write_offs, or ledger_closures.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createSeedDatabase } from "../src/services/mock-data.ts";
import { addDays, todayISO } from "../src/lib/dates.ts";
import { summarizeEntry } from "../src/lib/interest.ts";
import { calculateLtv } from "../src/lib/loans.ts";
import { netWeightMg } from "../src/lib/money.ts";
import {
  buildPaymentJournalLines,
  postJournalEntry,
  reverseJournalEntry,
} from "../src/server/journal.ts";

const EXPECTED_BACKUP_PATH = path.resolve(
  process.cwd(),
  "backups/assetvault-phase1b-2026-12-30.dump",
);
const EXPECTED_BACKUP_SHA256 =
  "2a24abadfc256c6ea478ae54f88996a16068bcf94195e434d58ddc277b4ba8a8";
const TARGET_WORKSPACES = ["ws-business", "ws-demo-business"];

const args = new Set(process.argv.slice(2));
const isApply = args.has("--apply");
const isDryRun = args.has("--dry-run") || !isApply;
if (args.has("--apply") && args.has("--dry-run")) {
  console.error("Pass either --dry-run or --apply, not both.");
  process.exit(1);
}

// Load .env.local without printing secrets
const env = {};
const envFile = path.resolve(process.cwd(), ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
}
const databaseUrl = process.env.DATABASE_URL || env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Missing DATABASE_URL.");
  process.exit(1);
}

// 1. Refuse non-local hosts
const parsedUrl = new URL(databaseUrl);
if (!["127.0.0.1", "localhost", "::1"].includes(parsedUrl.hostname)) {
  console.error(`REFUSED: Non-local database host "${parsedUrl.hostname}".`);
  process.exit(1);
}

// 2. Verify backup file & SHA-256
if (!existsSync(EXPECTED_BACKUP_PATH)) {
  console.error(`REFUSED: Backup missing at ${EXPECTED_BACKUP_PATH}`);
  process.exit(1);
}
const actualSha256 = createHash("sha256")
  .update(readFileSync(EXPECTED_BACKUP_PATH))
  .digest("hex");
if (actualSha256 !== EXPECTED_BACKUP_SHA256) {
  console.error(
    `REFUSED: Backup SHA-256 mismatch (expected ${EXPECTED_BACKUP_SHA256}, got ${actualSha256}).`,
  );
  process.exit(1);
}

// Authoritative collateral map from src/services/mock-data.ts
const seed = createSeedDatabase();
const seedColMap = new Map();
for (const e of seed.entries) {
  for (const col of e.collateral) {
    seedColMap.set(`${e.id}:${col.id}`, {
      entryId: e.id,
      colId: col.id,
      name: col.name,
      targetPaise: col.agreedValuePaise,
    });
  }
}

const seedPaymentMap = new Map();
for (const p of seed.payments) {
  seedPaymentMap.set(p.id, p);
}

// Exact expected pre-repair values for optimistic idempotency guard
const EXPECTED_OLD_VALUES = new Map([
  ["LE-2025-0031:COL-0001", 1_450_000], // 10x exception!
  ["LE-2026-0042:COL-0002", 48_000],
  ["LE-2026-0042:COL-0003", 78_000],
  ["LE-2026-0044:COL-0004", 480_000],
  ["LE-2026-0044:COL-0005", 92_000],
  ["LE-2026-0046:COL-0006", 310_000],
  ["LE-2026-0047:COL-0007", 16_000],
  ["LE-2026-0049:COL-0008", 22_000],
  ["LE-2026-0052:COL-0009", 2_000],
  ["LE-2026-0053:COL-0010", 30_000],
  ["LE-2026-0056:COL-0011", 55_000],
]);

const req = createRequire(path.resolve(process.cwd(), "package.json"));
const { Client } = req("pg");

const asOf = todayISO();
console.log(
  `Phase 1B Repair — mode=${isDryRun ? "DRY_RUN (will ROLLBACK)" : "APPLY (will COMMIT)"} db=${parsedUrl.hostname}:${parsedUrl.port}${parsedUrl.pathname} asOf=${asOf}`,
);
console.log(`Backup verified: SHA-256 ${actualSha256}`);

const client = new Client({ connectionString: databaseUrl });
await client.connect();

const docHashBeforeRes = await client.query(
  `SELECT workspace_id, document_id, revision, snapshot_hash
     FROM document_revisions
    ORDER BY workspace_id, document_id, revision`,
);
const docHashesBefore = JSON.stringify(docHashBeforeRes.rows);

const overall = {
  collateralUpdated: 0,
  valuationsInserted: 0,
  paymentReversalsInserted: 0,
  journalsInserted: 0,
  auditLogsInserted: 0,
};

try {
  for (const wsId of TARGET_WORKSPACES) {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [wsId]);

    let wsColUpdated = 0;
    let wsValInserted = 0;
    let wsRevInserted = 0;
    let wsJrnInserted = 0;

    // Load workspace settings
    const sRes = await client.query(
      "SELECT overdue_rate_bp FROM app_settings WHERE workspace_id = $1",
      [wsId],
    );
    const overdueRateBp = Number(sRes.rows[0]?.overdue_rate_bp ?? 100);

    // Load entries, terms, collateral, components, payments, write-offs, closures, reopenings
    const eRes = await client.query(
      `SELECT id, customer_id, type, status,
              to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              principal_paise, rate_bp, rate_basis, interest_method,
              duration_days, grace_days, additional_charges_paise, created_at
         FROM ledger_entries
        WHERE workspace_id = $1
        ORDER BY id`,
      [wsId],
    );
    const tRes = await client.query(
      `SELECT entry_id, principal_paise, rate_bp, rate_basis, interest_method,
              duration_days, to_char(due_date, 'YYYY-MM-DD') AS due_date,
              grace_days, additional_charges_paise, recorded_at
         FROM ledger_terms
        WHERE workspace_id = $1`,
      [wsId],
    );
    const cRes = await client.query(
      `SELECT id, entry_id, name, category, description, agreed_value_paise,
              condition, photo_count, status,
              to_char(submitted_at, 'YYYY-MM-DD') AS submitted_at,
              to_char(released_at, 'YYYY-MM-DD') AS released_at
         FROM collateral_items
        WHERE workspace_id = $1
        ORDER BY entry_id, id`,
      [wsId],
    );
    const compRes = await client.query(
      `SELECT id, collateral_id, metal, label, gross_weight_mg, purity_bp
         FROM collateral_components
        WHERE workspace_id = $1
        ORDER BY collateral_id, id`,
      [wsId],
    );
    const pRes = await client.query(
      `SELECT p.id, p.receipt_no, p.customer_id, p.entry_id,
              to_char(p.date, 'YYYY-MM-DD') AS date,
              p.amount_paise, p.method, p.kind, p.reference, p.notes, p.status,
              a.principal_paise AS alloc_p, a.interest_paise AS alloc_i, a.charges_paise AS alloc_c
         FROM payments p
         LEFT JOIN payment_allocations a
           ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
        WHERE p.workspace_id = $1
        ORDER BY p.date, p.id`,
      [wsId],
    );
    const woRes = await client.query(
      `SELECT entry_id, to_char(date, 'YYYY-MM-DD') AS date, amount_paise, reason
         FROM write_offs
        WHERE workspace_id = $1`,
      [wsId],
    );
    const clRes = await client.query(
      `SELECT entry_id, at, by_name, reason, prior_status,
              archived_interest_paise, archived_principal_paise
         FROM ledger_closures
        WHERE workspace_id = $1
        ORDER BY at`,
      [wsId],
    );
    const roRes = await client.query(
      `SELECT entry_id, at, by_name, reason
         FROM ledger_reopenings
        WHERE workspace_id = $1
        ORDER BY at`,
      [wsId],
    );

    const termsByEntry = new Map(tRes.rows.map((t) => [t.entry_id, t]));
    const woByEntry = new Map(woRes.rows.map((w) => [w.entry_id, w]));
    const compsByCol = new Map();
    for (const cmp of compRes.rows) {
      const list = compsByCol.get(cmp.collateral_id) ?? [];
      list.push({
        id: cmp.id,
        metal: cmp.metal,
        label: cmp.label,
        grossWeightMg: Number(cmp.gross_weight_mg),
        deductionWeightMg: Number(cmp.deduction_weight_mg ?? 0),
        purityBp: Number(cmp.purity_bp),
      });
      compsByCol.set(cmp.collateral_id, list);
    }

    // Step 1: Update collateral_items.agreed_value_paise using explicit seed target values
    const beforeColMap = new Map();
    for (const col of cRes.rows) {
      const key = `${col.entry_id}:${col.id}`;
      const curVal = Number(col.agreed_value_paise);
      beforeColMap.set(key, curVal);
      const spec = seedColMap.get(key);
      const expectedOld = EXPECTED_OLD_VALUES.get(key);
      if (!spec || expectedOld === undefined) {
        throw new Error(`Unexpected collateral item ${wsId}:${key} — aborting.`);
      }
      if (curVal === spec.targetPaise) {
        // Already repaired (idempotent re-run)
        continue;
      }
      if (curVal !== expectedOld) {
        throw new Error(
          `Collateral ${wsId}:${key} has unexpected value ${curVal} (expected ${expectedOld} or ${spec.targetPaise}).`,
        );
      }
      const upd = await client.query(
        `UPDATE collateral_items
            SET agreed_value_paise = $1
          WHERE workspace_id = $2 AND entry_id = $3 AND id = $4 AND agreed_value_paise = $5`,
        [spec.targetPaise, wsId, col.entry_id, col.id, expectedOld],
      );
      wsColUpdated += upd.rowCount ?? 0;
    }

    // Rebuild domain entry & payment objects with repaired collateral values for exact LTV calc
    const paymentsDomain = pRes.rows.map((p) => ({
      id: p.id,
      receiptNo: p.receipt_no,
      customerId: p.customer_id,
      entryId: p.entry_id,
      date: p.date,
      amountPaise: Number(p.amount_paise),
      method: p.method,
      kind: p.kind ?? "receipt",
      reference: p.reference,
      allocation: {
        principalPaise: Number(p.alloc_p ?? 0),
        interestPaise: Number(p.alloc_i ?? 0),
        chargesPaise: Number(p.alloc_c ?? 0),
      },
      notes: p.notes ?? "",
      status: p.status,
      createdAt: p.date,
    }));

    const entriesDomain = eRes.rows.map((e) => {
      const t = termsByEntry.get(e.id);
      const wo = woByEntry.get(e.id);
      const cols = cRes.rows
        .filter((c) => c.entry_id === e.id)
        .map((c) => {
          const spec = seedColMap.get(`${e.id}:${c.id}`);
          return {
            id: c.id,
            name: c.name,
            category: c.category,
            description: c.description,
            components: compsByCol.get(c.id) ?? [],
            agreedValuePaise: spec.targetPaise,
            condition: c.condition,
            photoCount: Number(c.photo_count),
            status: c.status,
            submittedAt: c.submitted_at,
            releasedAt: c.released_at ?? undefined,
          };
        });
      return {
        id: e.id,
        customerId: e.customer_id,
        type: e.type,
        entryDate: e.entry_date,
        principalPaise: Number(e.principal_paise),
        rateBp: Number(e.rate_bp),
        rateBasis: e.rate_basis,
        interestMethod: e.interest_method,
        durationDays: Number(e.duration_days),
        dueDate: e.due_date,
        graceDays: Number(e.grace_days),
        additionalChargesPaise: Number(e.additional_charges_paise),
        notes: "",
        status: e.status,
        collateral: cols,
        terms: {
          principalPaise: Number(t.principal_paise),
          rateBp: Number(t.rate_bp),
          rateBasis: t.rate_basis,
          interestMethod: t.interest_method,
          durationDays: Number(t.duration_days),
          dueDate: t.due_date,
          graceDays: Number(t.grace_days),
          additionalChargesPaise: Number(t.additional_charges_paise),
          recordedAt: new Date(t.recorded_at).toISOString(),
        },
        history: [],
        closures: clRes.rows
          .filter((cl) => cl.entry_id === e.id)
          .map((cl) => ({
            at: new Date(cl.at).toISOString(),
            by: cl.by_name,
            reason: cl.reason,
            priorStatus: cl.prior_status,
            archivedInterestPaise: Number(cl.archived_interest_paise),
            archivedPrincipalPaise: Number(cl.archived_principal_paise),
          })),
        reopenings: roRes.rows
          .filter((ro) => ro.entry_id === e.id)
          .map((ro) => ({
            at: new Date(ro.at).toISOString(),
            by: ro.by_name,
            reason: ro.reason,
          })),
        writeOff: wo
          ? {
              date: wo.date,
              amountPaise: Number(wo.amount_paise),
              reason: wo.reason,
            }
          : undefined,
        createdAt: new Date(e.created_at).toISOString(),
      };
    });

    const entryMap = new Map(entriesDomain.map((e) => [e.id, e]));

    // Step 2: Insert 44 collateral_valuations rows (22 pre-repair baseline + 22 post-repair corrected)
    for (const col of cRes.rows) {
      const key = `${col.entry_id}:${col.id}`;
      const spec = seedColMap.get(key);
      const oldVal = EXPECTED_OLD_VALUES.get(key);
      const factor = Math.round(spec.targetPaise / oldVal);
      const comps = compsByCol.get(col.id) ?? [];
      const grossMg = comps.reduce((s, cmp) => s + cmp.grossWeightMg, 0);
      const dedMg = comps.reduce((s, cmp) => s + cmp.deductionWeightMg, 0);
      const totalNetMg = comps.reduce(
        (s, cmp) => s + netWeightMg(cmp.grossWeightMg - cmp.deductionWeightMg, cmp.purityBp),
        0,
      );
      const purityBp = comps.length === 1 ? comps[0].purityBp : 0;

      const entryObj = entryMap.get(col.entry_id);
      const summary = summarizeEntry(entryObj, paymentsDomain, asOf, overdueRateBp);

      const oldCols = entryObj.collateral.map((c) => ({
        ...c,
        agreedValuePaise: EXPECTED_OLD_VALUES.get(`${entryObj.id}:${c.id}`),
      }));
      const ltvBefore = calculateLtv(entryObj, summary.totalDuePaise, oldCols);
      const ltvAfter = calculateLtv(entryObj, summary.totalDuePaise, entryObj.collateral);

      const baselineReason = `Phase 1B pre-repair baseline: stored under-scaled value ${oldVal} paise (${factor}x below seed)`;
      const correctedReason = `Phase 1B demo repair: corrected from ${oldVal} to ${spec.targetPaise} paise (${factor}x) matching src/services/mock-data.ts`;

      for (const row of [
        { val: oldVal, ltvBp: ltvBefore.ltvBp, reason: baselineReason },
        { val: spec.targetPaise, ltvBp: ltvAfter.ltvBp, reason: correctedReason },
      ]) {
        const ins = await client.query(
          `INSERT INTO collateral_valuations (
             workspace_id, entry_id, collateral_id,
             gross_weight_mg, deduction_weight_mg, net_weight_mg, purity_bp,
             spot_price_paise_per_gram, spread_bp, effective_price_paise_per_gram,
             override_price_paise, override_reason, valuation_paise, ltv_bp, valued_by
           )
           SELECT $1, $2, $3, $4, $5, $6, $7, 0, 0, 0, $8, $9, $8, $10, 'phase1b-repair'
           WHERE NOT EXISTS (
             SELECT 1 FROM collateral_valuations
              WHERE workspace_id = $1 AND entry_id = $2
                AND collateral_id = $3 AND override_reason = $9
           )`,
          [
            wsId,
            col.entry_id,
            col.id,
            grossMg,
            dedMg,
            totalNetMg,
            purityBp,
            row.val,
            row.reason,
            row.ltvBp,
          ],
        );
        wsValInserted += ins.rowCount ?? 0;
      }
    }

    // Step 3: Backfill missing payment_reversals metadata rows (PAY-2026-0035)
    for (const p of paymentsDomain) {
      if (p.status !== "reversed") continue;
      const seedPay = seedPaymentMap.get(p.id);
      const revDate = addDays(p.date, 1);
      const revAt = `${revDate}T14:15:00.000Z`;
      const revReason =
        seedPay?.reversal?.reason ??
        p.notes ??
        "Reversed payment backfilled during Phase 1B.";
      const revBy = seedPay?.reversal?.by ?? "A. Menon";
      const insRev = await client.query(
        `INSERT INTO payment_reversals (workspace_id, payment_id, at, reason, by_name)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, payment_id) DO NOTHING`,
        [wsId, p.id, revAt, revReason, revBy],
      );
      wsRevInserted += insRev.rowCount ?? 0;
    }

    // Step 4: Backfill canonical double-entry journal entries & lines (36 per workspace)
    let accruedChargesOpen = 0;
    for (const e of entriesDomain) {
      if (e.status === "draft" || e.status === "cancelled") continue;

      const disb = await postJournalEntry(client, {
        workspaceId: wsId,
        entryDate: e.entryDate,
        sourceType: "ledger_disbursement",
        sourceId: e.id,
        memo: `Phase 1B backfill: disbursement for ${e.id}`,
        createdBy: "phase1b-repair",
        lines: [
          {
            accountCode: "1100",
            accountName: "Loans Receivable",
            debitPaise: e.terms.principalPaise,
            creditPaise: 0,
          },
          {
            accountCode: "1000",
            accountName: "Cash & Bank",
            debitPaise: 0,
            creditPaise: e.terms.principalPaise,
          },
        ],
      });
      if (disb) wsJrnInserted += 1;

      if (e.terms.additionalChargesPaise > 0) {
        accruedChargesOpen += e.terms.additionalChargesPaise;
        const chg = await postJournalEntry(client, {
          workspaceId: wsId,
          entryDate: e.entryDate,
          sourceType: "ledger_charges",
          sourceId: e.id,
          memo: `Phase 1B backfill: additional charges for ${e.id}`,
          createdBy: "phase1b-repair",
          lines: [
            {
              accountCode: "1200",
              accountName: "Accrued Charges Receivable",
              debitPaise: e.terms.additionalChargesPaise,
              creditPaise: 0,
            },
            {
              accountCode: "4100",
              accountName: "Fee & Charges Income",
              debitPaise: 0,
              creditPaise: e.terms.additionalChargesPaise,
            },
          ],
        });
        if (chg) wsJrnInserted += 1;
      }
    }

    for (const p of paymentsDomain) {
      const lines = buildPaymentJournalLines({
        kind: p.kind === "adjustment" ? "adjustment" : "receipt",
        amountPaise: p.amountPaise,
        principalPaise: p.allocation.principalPaise,
        interestPaise: p.allocation.interestPaise,
        chargesPaise: p.allocation.chargesPaise,
        accruedChargesAvailablePaise: accruedChargesOpen,
      });
      const posted = await postJournalEntry(client, {
        workspaceId: wsId,
        entryDate: p.date,
        sourceType: "payment_posted",
        sourceId: p.id,
        memo:
          p.kind === "adjustment"
            ? `Phase 1B backfill: non-cash adjustment ${p.id} for ${p.entryId}`
            : `Phase 1B backfill: payment receipt ${p.id} (${p.receiptNo}) for ${p.entryId}`,
        createdBy: "phase1b-repair",
        lines,
      });
      if (posted) {
        wsJrnInserted += 1;
        for (const l of lines) {
          if (l.accountCode === "1200") {
            accruedChargesOpen += l.debitPaise - l.creditPaise;
          }
        }
      }

      if (p.status === "reversed") {
        const revDate = addDays(p.date, 1);
        const revEntry = await reverseJournalEntry(client, {
          workspaceId: wsId,
          originalSourceType: "payment_posted",
          originalSourceId: p.id,
          reversalSourceType: "payment_reversal",
          reversalSourceId: p.id,
          entryDate: revDate,
          memo: `Phase 1B backfill: reversal of ${p.id} (${p.receiptNo})`,
          createdBy: "phase1b-repair",
        });
        if (revEntry) wsJrnInserted += 1;
      }
    }

    for (const e of entriesDomain) {
      if (!e.writeOff) continue;
      const woJrn = await postJournalEntry(client, {
        workspaceId: wsId,
        entryDate: e.writeOff.date,
        sourceType: "ledger_write_off",
        sourceId: e.id,
        memo: `Phase 1B backfill: write-off for ${e.id}`,
        createdBy: "phase1b-repair",
        lines: [
          {
            accountCode: "5000",
            accountName: "Bad Debt Expense / Write-Off",
            debitPaise: e.writeOff.amountPaise,
            creditPaise: 0,
          },
          {
            accountCode: "1100",
            accountName: "Loans Receivable",
            debitPaise: 0,
            creditPaise: e.writeOff.amountPaise,
          },
        ],
      });
      if (woJrn) wsJrnInserted += 1;
    }

    // Step 5: Hard accounting assertions BEFORE commit
    const tbRes = await client.query(
      `SELECT account_code,
              COALESCE(SUM(debit_paise), 0)::bigint AS dr,
              COALESCE(SUM(credit_paise), 0)::bigint AS cr
         FROM journal_lines
        WHERE workspace_id = $1
        GROUP BY account_code
        ORDER BY account_code`,
      [wsId],
    );
    let totalDr = 0;
    let totalCr = 0;
    const byAcct = new Map();
    for (const r of tbRes.rows) {
      const dr = Number(r.dr);
      const cr = Number(r.cr);
      totalDr += dr;
      totalCr += cr;
      byAcct.set(r.account_code, { dr, cr, net: dr - cr });
    }
    if (totalDr !== totalCr) {
      throw new Error(`${wsId}: Trial balance out of balance (Dr=${totalDr}, Cr=${totalCr})`);
    }
    const validSums = entriesDomain
      .filter((e) => e.status !== "draft" && e.status !== "cancelled")
      .map((e) => summarizeEntry(e, paymentsDomain, asOf, overdueRateBp));
    const expectedNet1100 = validSums.reduce(
      (s, x) => s + Math.max(0, x.outstandingPrincipalPaise - (x.entry.writeOff?.amountPaise ?? 0)),
      0,
    );
    const actualNet1100 = byAcct.get("1100")?.net ?? 0;
    if (actualNet1100 !== expectedNet1100) {
      throw new Error(
        `${wsId}: GL 1100 mismatch (actual=${actualNet1100}, subledger=${expectedNet1100})`,
      );
    }
    const expectedIntReceived = validSums.reduce((s, x) => s + x.interestReceivedPaise, 0);
    const actualNet4000 = -(byAcct.get("4000")?.net ?? 0);
    if (actualNet4000 !== expectedIntReceived) {
      throw new Error(
        `${wsId}: GL 4000 mismatch (actual=${actualNet4000}, subledger=${expectedIntReceived})`,
      );
    }

    // Check LE-2026-0044 and LE-2026-0056 repaired LTVs
    const ltv44 = calculateLtv(
      entryMap.get("LE-2026-0044"),
      summarizeEntry(entryMap.get("LE-2026-0044"), paymentsDomain, asOf, overdueRateBp).totalDuePaise,
    );
    const ltv56 = calculateLtv(
      entryMap.get("LE-2026-0056"),
      summarizeEntry(entryMap.get("LE-2026-0056"), paymentsDomain, asOf, overdueRateBp).totalDuePaise,
    );
    if (ltv44.status !== "safe" || ltv56.status !== "watch") {
      throw new Error(
        `${wsId}: Unexpected repaired LTV status (LE-2026-0044=${ltv44.status}/${ltv44.ltvBp}, LE-2026-0056=${ltv56.status}/${ltv56.ltvBp})`,
      );
    }

    const didChange =
      wsColUpdated > 0 || wsValInserted > 0 || wsRevInserted > 0 || wsJrnInserted > 0;
    let wsAuditInserted = 0;
    if (didChange) {
      await client.query(
        "UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1",
        [wsId],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, NULL, 'phase1b-repair', 'phase1b_repair', 'workspace', $1, $2::jsonb)`,
        [
          wsId,
          JSON.stringify({
            backupSha256: actualSha256,
            collateralUpdated: wsColUpdated,
            valuationsInserted: wsValInserted,
            paymentReversalsInserted: wsRevInserted,
            journalsInserted: wsJrnInserted,
            trialBalanceDrPaise: totalDr,
            trialBalanceCrPaise: totalCr,
            gl1100NetPaise: actualNet1100,
            gl4000CreditPaise: actualNet4000,
            ltv44Bp: ltv44.ltvBp,
            ltv56Bp: ltv56.ltvBp,
          }),
        ],
      );
      wsAuditInserted = 1;
    }

    if (isDryRun) {
      await client.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
    }

    overall.collateralUpdated += wsColUpdated;
    overall.valuationsInserted += wsValInserted;
    overall.paymentReversalsInserted += wsRevInserted;
    overall.journalsInserted += wsJrnInserted;
    overall.auditLogsInserted += wsAuditInserted;

    console.log(
      `  [${wsId}] ${isDryRun ? "ROLLED BACK" : "COMMITTED"} — colUpdated=${wsColUpdated} valuationsInserted=${wsValInserted} reversalsInserted=${wsRevInserted} journalsInserted=${wsJrnInserted} auditInserted=${wsAuditInserted} | Dr=Cr=${totalDr} | GL1100=${actualNet1100} (OK) | GL4000=${actualNet4000} (OK) | LTV44=${(ltv44.ltvBp / 100).toFixed(2)}% (${ltv44.status}) | LTV56=${(ltv56.ltvBp / 100).toFixed(2)}% (${ltv56.status})`,
    );
  }

  // Verify document_revisions untouched
  const docHashAfterRes = await client.query(
    `SELECT workspace_id, document_id, revision, snapshot_hash
       FROM document_revisions
      ORDER BY workspace_id, document_id, revision`,
  );
  if (JSON.stringify(docHashAfterRes.rows) !== docHashesBefore) {
    throw new Error("CRITICAL: document_revisions hash changed!");
  }
  console.log("document_revisions integrity: UNCHANGED (OK)");
  console.log("SUMMARY:", JSON.stringify({ mode: isDryRun ? "dry-run" : "apply", ...overall }));
} finally {
  await client.end();
}
