import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

import { todayISO } from "@/lib/dates";
import { canonicalJson } from "@/lib/canonical-json";
import { calculateLtv } from "@/lib/loans";
import { summarizeEntry } from "@/lib/interest";
import { isQuoteStale } from "@/server/market";
import { getTrialBalance } from "@/server/journal";
import { loadWorkspaceSlice } from "@/server/workspace-store";
import type { Workspace } from "@/types";

export interface ReconciliationIssue {
  severity: "error" | "warning";
  category:
    | "payment_allocation"
    | "journal_balance"
    | "journal_entry_unbalanced"
    | "workspace_separation"
    | "document_hash"
    | "ltv_margin_call"
    | "stale_price";
  entityId: string;
  message: string;
}

export interface ReconciliationReport {
  runId: string;
  checkedAt: string;
  workspaceId: string;
  ok: boolean;
  checkedPayments: number;
  checkedDocuments: number;
  checkedEntries: number;
  journalBalanced: boolean;
  issues: ReconciliationIssue[];
}

/**
 * Automated financial integrity check for a workspace.
 * Verifies:
 *  1. Every payment's allocation sums to its recorded amount.
 *  2. Double-entry journal debits === credits.
 *  3. Every document_revisions SHA-256 hash matches its stored snapshot.
 *  4. Secured open entries LTV ratios (flags >= 90% margin calls).
 *  5. Market quote freshness.
 */
export async function runReconciliation(
  client: PoolClient,
  workspaceId: string,
  actorName = "System",
): Promise<ReconciliationReport> {
  const issues: ReconciliationIssue[] = [];
  const wsRes = await client.query<{ kind: Workspace }>(`SELECT kind FROM workspaces WHERE id = $1`, [workspaceId]);
  const kind: Workspace = wsRes.rows[0]?.kind ?? "business";

  let checkedPayments = 0;
  let checkedDocuments = 0;
  let checkedEntries = 0;

  if (kind === "business") {
    // 1. Payment allocation sums
    const payRes = await client.query<{
      id: string;
      amount_paise: string | number;
      principal_paise: string | number;
      interest_paise: string | number;
      charges_paise: string | number;
    }>(
      `SELECT p.id, p.amount_paise,
              COALESCE(a.principal_paise, 0) AS principal_paise,
              COALESCE(a.interest_paise, 0) AS interest_paise,
              COALESCE(a.charges_paise, 0) AS charges_paise
       FROM payments p
       LEFT JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
       WHERE p.workspace_id = $1`,
      [workspaceId],
    );
    checkedPayments = payRes.rowCount ?? 0;
    for (const p of payRes.rows) {
      const sum = Number(p.principal_paise) + Number(p.interest_paise) + Number(p.charges_paise);
      const amt = Number(p.amount_paise);
      if (sum !== amt) {
        issues.push({
          severity: "error",
          category: "payment_allocation",
          entityId: p.id,
          message: `Allocation sum (${sum}p) does not equal payment amount (${amt}p).`,
        });
      }
    }

    // 2. Document revision SHA-256 hashes
    const docRes = await client.query<{ document_id: string; revision: number; snapshot: unknown; snapshot_hash: string }>(
      `SELECT document_id, revision, snapshot, snapshot_hash FROM document_revisions WHERE workspace_id = $1`,
      [workspaceId],
    );
    checkedDocuments = docRes.rowCount ?? 0;
    for (const d of docRes.rows) {
      const canonicalDigest = createHash("sha256").update(canonicalJson(d.snapshot)).digest("hex");
      const legacyDigest = createHash("sha256").update(JSON.stringify(d.snapshot)).digest("hex");
      if (canonicalDigest !== d.snapshot_hash && legacyDigest !== d.snapshot_hash) {
        issues.push({
          severity: "error",
          category: "document_hash",
          entityId: `${d.document_id}@rev${d.revision}`,
          message: "Stored snapshot hash does not match computed SHA-256 digest.",
        });
      }
    }

    // 3. LTV margin-call checks on open secured entries
    const slice = await loadWorkspaceSlice(client, workspaceId, "business");
    const today = todayISO();
    const openSecured = slice.entries.filter(
      (e) => e.type === "secured" && !["draft", "cancelled", "closed", "settled", "written_off"].includes(e.status),
    );
    checkedEntries = openSecured.length;
    for (const entry of openSecured) {
      const summary = summarizeEntry(entry, slice.payments, today, slice.settings.overdueRateBp, slice.settings.overdueRateBasis ?? "monthly");
      const ltv = calculateLtv(entry, summary.totalDuePaise);
      if (ltv.status === "margin_call") {
        issues.push({
          severity: "warning",
          category: "ltv_margin_call",
          entityId: entry.id,
          message: `LTV is ${(ltv.ltvBp / 100).toFixed(1)}% (margin call >= 90%). Due ₹${Math.round(summary.totalDuePaise / 100).toLocaleString("en-IN")} vs collateral ₹${Math.round(ltv.collateralValuePaise / 100).toLocaleString("en-IN")}.`,
        });
      }
    }
  }

  // 4. Double-entry trial balance (overall and per-journal)
  const trial = await getTrialBalance(client, workspaceId);
  if (!trial.balanced) {
    issues.push({
      severity: "error",
      category: "journal_balance",
      entityId: workspaceId,
      message: `Journal trial balance mismatch: debit ${trial.totalDebitPaise}p vs credit ${trial.totalCreditPaise}p.`,
    });
  }
  const unbalancedEntries = await client.query<{
    journal_id: string;
    debit: string;
    credit: string;
  }>(
    `SELECT journal_id, COALESCE(sum(debit_paise), 0)::text AS debit, COALESCE(sum(credit_paise), 0)::text AS credit
     FROM journal_lines WHERE workspace_id = $1
     GROUP BY journal_id
     HAVING COALESCE(sum(debit_paise), 0) <> COALESCE(sum(credit_paise), 0)`,
    [workspaceId],
  );
  for (const row of unbalancedEntries.rows) {
    issues.push({
      severity: "error",
      category: "journal_entry_unbalanced",
      entityId: row.journal_id,
      message: `Journal entry ${row.journal_id} is unbalanced: debit ${row.debit}p vs credit ${row.credit}p.`,
    });
  }

  // 4b. Workspace accounting & ownership separation invariant
  if (kind === "personal") {
    const bizCount = await client.query<{ n: string }>(
      `SELECT (
         (SELECT count(*) FROM customers WHERE workspace_id = $1) +
         (SELECT count(*) FROM ledger_entries WHERE workspace_id = $1) +
         (SELECT count(*) FROM payments WHERE workspace_id = $1)
       )::text AS n`,
      [workspaceId],
    );
    if (Number(bizCount.rows[0]?.n ?? 0) > 0) {
      issues.push({
        severity: "error",
        category: "workspace_separation",
        entityId: workspaceId,
        message: "Personal workspace contains business lending records.",
      });
    }
  } else {
    const assetCount = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM personal_assets WHERE workspace_id = $1`,
      [workspaceId],
    );
    if (Number(assetCount.rows[0]?.n ?? 0) > 0) {
      issues.push({
        severity: "error",
        category: "workspace_separation",
        entityId: workspaceId,
        message: "Business workspace contains personal vault assets.",
      });
    }
  }

  // 5. Stale system market quotes
  const priceRes = await client.query<{ metal: string; updated_at: string }>(
    `SELECT metal, updated_at FROM market_prices WHERE workspace_id IS NULL AND custom = false`,
  );
  for (const row of priceRes.rows) {
    if (isQuoteStale(row.updated_at, 60 * 24)) {
      issues.push({
        severity: "warning",
        category: "stale_price",
        entityId: row.metal,
        message: `${row.metal} quote has not been refreshed in over 24 hours.`,
      });
    }
  }

  const ok = !issues.some((i) => i.severity === "error");
  const runId = `REC-${randomUUID().slice(0, 10).toUpperCase()}`;
  const checkedAt = new Date().toISOString();

  await client.query(
    `INSERT INTO reconciliation_runs (workspace_id, id, ok, checked_payments, checked_documents, checked_entries, journal_balanced, issues, run_by, checked_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
    [
      workspaceId,
      runId,
      ok,
      checkedPayments,
      checkedDocuments,
      checkedEntries,
      trial.balanced,
      JSON.stringify(issues),
      actorName,
      checkedAt,
    ],
  );

  return {
    runId,
    checkedAt,
    workspaceId,
    ok,
    checkedPayments,
    checkedDocuments,
    checkedEntries,
    journalBalanced: trial.balanced,
    issues,
  };
}
