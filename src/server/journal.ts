import "server-only";

import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

/**
 * Balanced double-entry accounting journal backbone.
 *
 * Canonical Chart of Accounts:
 *  - 1000 Cash & Bank (asset)
 *  - 1100 Loans Receivable (asset)
 *  - 1200 Accrued Charges Receivable (asset)
 *  - 2100 Auction Surplus Payable (liability)
 *  - 4000 Interest Income (income)
 *  - 4100 Fee & Charges Income (income)
 *  - 4200 Bad Debt Recovery Income (income)
 *  - 5000 Bad Debt Expense / Write-Off (expense)
 *  - 5100 Waivers & Adjustments (expense)
 */

export interface JournalLineInput {
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
}

export async function postJournalEntry(
  client: PoolClient,
  input: {
    workspaceId: string;
    entryDate: string;
    sourceType: string;
    sourceId: string;
    memo: string;
    createdBy?: string | null;
    lines: JournalLineInput[];
  },
): Promise<{ id: string } | null> {
  const validLines = input.lines.filter((l) => l.debitPaise > 0 || l.creditPaise > 0);
  if (validLines.length < 2) return null;
  const totalDebit = validLines.reduce((s, l) => s + l.debitPaise, 0);
  const totalCredit = validLines.reduce((s, l) => s + l.creditPaise, 0);
  if (totalDebit !== totalCredit) {
    throw new Error(`Unbalanced journal entry (${totalDebit} debit vs ${totalCredit} credit) for ${input.sourceType}:${input.sourceId}`);
  }
  const id = `JRN-${randomUUID().slice(0, 12).toUpperCase()}`;
  const inserted = await client.query(
    `INSERT INTO journal_entries (workspace_id, id, entry_date, source_type, source_id, memo, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (workspace_id, source_type, source_id) DO NOTHING`,
    [input.workspaceId, id, input.entryDate, input.sourceType, input.sourceId, input.memo, input.createdBy ?? "system"],
  );
  if (!inserted.rowCount) return null;
  for (const line of validLines) {
    await client.query(
      `INSERT INTO journal_lines (workspace_id, journal_id, account_code, account_name, debit_paise, credit_paise)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [input.workspaceId, id, line.accountCode, line.accountName, line.debitPaise, line.creditPaise],
    );
  }
  return { id };
}

/**
 * Build canonical double-entry lines for a payment or non-cash adjustment.
 *
 * - Cash receipt (`kind = "receipt"`): debits 1000 Cash & Bank.
 *   Credits 1100 Loans Receivable (principal), 4000 Interest Income (interest),
 *   and 1200 Accrued Charges Receivable (accrued portion of charges) or 4100 Fee & Charges Income.
 * - Non-cash adjustment (`kind = "adjustment"`): NEVER touches 1000 Cash & Bank.
 *   Debits 5100 Waivers & Adjustments for principal/unaccrued interest waivers and
 *   4100 Fee & Charges Income for accrued fee waivers.
 */
export function buildPaymentJournalLines(input: {
  kind: "receipt" | "adjustment";
  amountPaise: number;
  principalPaise: number;
  interestPaise: number;
  chargesPaise: number;
  accruedChargesAvailablePaise?: number;
}): JournalLineInput[] {
  const accruedAvailable = Math.max(0, input.accruedChargesAvailablePaise ?? 0);
  const accruedPortion = Math.min(input.chargesPaise, accruedAvailable);
  const unaccruedCharges = input.chargesPaise - accruedPortion;
  const lines: JournalLineInput[] = [];

  if (input.kind === "adjustment") {
    const waiverExpense = input.principalPaise + input.interestPaise + unaccruedCharges;
    if (waiverExpense > 0) {
      lines.push({ accountCode: "5100", accountName: "Waivers & Adjustments", debitPaise: waiverExpense, creditPaise: 0 });
    }
    if (accruedPortion > 0) {
      lines.push({ accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: accruedPortion, creditPaise: 0 });
      lines.push({ accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: 0, creditPaise: accruedPortion });
    }
    if (input.principalPaise > 0) {
      lines.push({ accountCode: "1100", accountName: "Loans Receivable", debitPaise: 0, creditPaise: input.principalPaise });
    }
    if (input.interestPaise > 0) {
      lines.push({ accountCode: "4000", accountName: "Interest Income", debitPaise: 0, creditPaise: input.interestPaise });
    }
    if (unaccruedCharges > 0) {
      lines.push({ accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: 0, creditPaise: unaccruedCharges });
    }
    return lines;
  }

  lines.push({ accountCode: "1000", accountName: "Cash & Bank", debitPaise: input.amountPaise, creditPaise: 0 });
  if (input.principalPaise > 0) {
    lines.push({ accountCode: "1100", accountName: "Loans Receivable", debitPaise: 0, creditPaise: input.principalPaise });
  }
  if (input.interestPaise > 0) {
    lines.push({ accountCode: "4000", accountName: "Interest Income", debitPaise: 0, creditPaise: input.interestPaise });
  }
  if (accruedPortion > 0) {
    lines.push({ accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: 0, creditPaise: accruedPortion });
  }
  if (unaccruedCharges > 0) {
    lines.push({ accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: 0, creditPaise: unaccruedCharges });
  }
  return lines;
}

/**
 * Determine how much accrued fee receivable (account 1200) is currently open
 * in a workspace for avoiding double-recognition of fee income when collecting
 * charges that were previously accrued via late_fee_post or ledger_charges.
 */
export async function getOpenAccruedChargesPaise(client: PoolClient, workspaceId: string): Promise<number> {
  const res = await client.query<{ net: string }>(
    `SELECT COALESCE(sum(debit_paise - credit_paise), 0)::text AS net
     FROM journal_lines WHERE workspace_id = $1 AND account_code = '1200'`,
    [workspaceId],
  );
  return Math.max(0, Number(res.rows[0]?.net ?? 0));
}

/**
 * Create a symmetric compensating journal entry by flipping the exact lines of
 * an existing posted journal entry. Guarantees perfect reversal symmetry for
 * receipts, non-cash adjustments, and accrued fees.
 */
export async function reverseJournalEntry(
  client: PoolClient,
  input: {
    workspaceId: string;
    originalSourceType: string;
    originalSourceId: string;
    reversalSourceType: string;
    reversalSourceId: string;
    entryDate: string;
    memo: string;
    createdBy?: string | null;
    fallbackLines?: JournalLineInput[];
  },
): Promise<{ id: string } | null> {
  const orig = await client.query<{
    account_code: string;
    account_name: string;
    debit_paise: string | number;
    credit_paise: string | number;
  }>(
    `SELECT jl.account_code, jl.account_name, jl.debit_paise, jl.credit_paise
     FROM journal_entries je
     JOIN journal_lines jl ON jl.workspace_id = je.workspace_id AND jl.journal_id = je.id
     WHERE je.workspace_id = $1 AND je.source_type = $2 AND je.source_id = $3
     ORDER BY jl.id ASC`,
    [input.workspaceId, input.originalSourceType, input.originalSourceId],
  );
  const lines: JournalLineInput[] =
    orig.rows.length > 0
      ? orig.rows.map((r) => ({
          accountCode: r.account_code,
          accountName: r.account_name,
          debitPaise: Number(r.credit_paise),
          creditPaise: Number(r.debit_paise),
        }))
      : (input.fallbackLines ?? []);
  return postJournalEntry(client, {
    workspaceId: input.workspaceId,
    entryDate: input.entryDate,
    sourceType: input.reversalSourceType,
    sourceId: input.reversalSourceId,
    memo: input.memo,
    createdBy: input.createdBy,
    lines,
  });
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
  netPaise: number;
}

export async function getTrialBalance(client: PoolClient, workspaceId: string): Promise<{
  rows: TrialBalanceRow[];
  totalDebitPaise: number;
  totalCreditPaise: number;
  balanced: boolean;
}> {
  const res = await client.query<{
    account_code: string;
    account_name: string;
    debit: string;
    credit: string;
  }>(
    `SELECT account_code, max(account_name) AS account_name,
            COALESCE(sum(debit_paise), 0)::text AS debit,
            COALESCE(sum(credit_paise), 0)::text AS credit
     FROM journal_lines WHERE workspace_id = $1
     GROUP BY account_code ORDER BY account_code`,
    [workspaceId],
  );
  const rows: TrialBalanceRow[] = res.rows.map((r) => {
    const debitPaise = Number(r.debit);
    const creditPaise = Number(r.credit);
    return {
      accountCode: r.account_code,
      accountName: r.account_name,
      debitPaise,
      creditPaise,
      netPaise: debitPaise - creditPaise,
    };
  });
  const totalDebitPaise = rows.reduce((s, r) => s + r.debitPaise, 0);
  const totalCreditPaise = rows.reduce((s, r) => s + r.creditPaise, 0);
  return { rows, totalDebitPaise, totalCreditPaise, balanced: totalDebitPaise === totalCreditPaise };
}
