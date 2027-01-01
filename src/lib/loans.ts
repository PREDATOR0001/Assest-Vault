/**
 * Pure domain helpers for Loan-to-Value (LTV), repayment schedules,
 * early settlement quotes and customer risk indicators.
 * All money values are integer paise; rates are basis points of percent.
 */
import { addDays, daysBetween, todayISO } from "@/lib/dates";
import { mulDiv } from "@/lib/money";
import { summarizeEntry, calculateInterest } from "@/lib/interest";
import type { EntrySummary } from "@/lib/interest";
import type { CollateralItem, LedgerEntry, Payment } from "@/types";

export interface LtvReport {
  collateralValuePaise: number;
  exposurePaise: number;
  ltvBp: number; // 7500 = 75.00%
  status: "safe" | "watch" | "margin_call" | "unsecured";
}

export function calculateLtv(
  entry: Pick<LedgerEntry, "type" | "collateral">,
  totalDuePaise: number,
  collateralItems: CollateralItem[] = entry.collateral,
): LtvReport {
  if (entry.type !== "secured") {
    return { collateralValuePaise: 0, exposurePaise: totalDuePaise, ltvBp: 0, status: "unsecured" };
  }
  const activeCollateralValue = collateralItems
    .filter((c) => c.status === "in_custody")
    .reduce((s, c) => s + c.agreedValuePaise, 0);
  if (activeCollateralValue <= 0) {
    return {
      collateralValuePaise: 0,
      exposurePaise: totalDuePaise,
      ltvBp: totalDuePaise > 0 ? 10000 : 0,
      status: totalDuePaise > 0 ? "margin_call" : "safe",
    };
  }
  const ltvBp = mulDiv(totalDuePaise, 10000, activeCollateralValue);
  const status: LtvReport["status"] =
    ltvBp >= 9000 ? "margin_call" : ltvBp >= 7500 ? "watch" : "safe";
  return { collateralValuePaise: activeCollateralValue, exposurePaise: totalDuePaise, ltvBp, status };
}

export interface ScheduleInstalment {
  instalmentNo: number;
  dueDate: string;
  principalDuePaise: number;
  interestDuePaise: number;
  totalDuePaise: number;
}

export function generateRepaymentSchedule(
  entry: LedgerEntry,
  mode: "bullet" | "monthly_interest" | "equal_instalments",
  instalments = 3,
): ScheduleInstalment[] {
  const count = Math.max(1, Math.min(36, Math.round(instalments)));
  if (mode === "bullet") {
    const interest = calculateInterest({
      principalPaise: entry.terms.principalPaise,
      rateBp: entry.terms.rateBp,
      rateBasis: entry.terms.rateBasis,
      method: entry.terms.interestMethod,
      startDate: entry.entryDate,
      asOfDate: entry.terms.dueDate,
      durationDays: entry.terms.durationDays,
      graceDays: entry.terms.graceDays,
      dueDate: entry.terms.dueDate,
    });
    return [
      {
        instalmentNo: 1,
        dueDate: entry.terms.dueDate,
        principalDuePaise: entry.terms.principalPaise,
        interestDuePaise: interest.baseInterestPaise,
        totalDuePaise: entry.terms.principalPaise + interest.baseInterestPaise,
      },
    ];
  }

  const totalDays = Math.max(count, daysBetween(entry.entryDate, entry.terms.dueDate) || entry.terms.durationDays);
  const stepDays = Math.max(1, Math.floor(totalDays / count));
  const result: ScheduleInstalment[] = [];
  let principalAllocated = 0;

  for (let i = 1; i <= count; i++) {
    const dueDate = i === count ? entry.terms.dueDate : addDays(entry.entryDate, stepDays * i);
    const prevDate = i === 1 ? entry.entryDate : addDays(entry.entryDate, stepDays * (i - 1));
    const periodDays = Math.max(1, daysBetween(prevDate, dueDate));
    const principalBase = mode === "monthly_interest" ? entry.terms.principalPaise : entry.terms.principalPaise - principalAllocated;
    const interest = calculateInterest({
      principalPaise: Math.max(0, principalBase),
      rateBp: entry.terms.rateBp,
      rateBasis: entry.terms.rateBasis,
      method: entry.terms.interestMethod,
      startDate: prevDate,
      asOfDate: dueDate,
      durationDays: periodDays,
      graceDays: 0,
      dueDate,
    }).baseInterestPaise;

    let principalDue = 0;
    if (mode === "monthly_interest") {
      principalDue = i === count ? entry.terms.principalPaise : 0;
    } else {
      principalDue =
        i === count
          ? entry.terms.principalPaise - principalAllocated
          : Math.floor(entry.terms.principalPaise / count);
      principalAllocated += principalDue;
    }

    result.push({
      instalmentNo: i,
      dueDate,
      principalDuePaise: principalDue,
      interestDuePaise: interest,
      totalDuePaise: principalDue + interest,
    });
  }
  return result;
}

export interface EarlySettlementQuote {
  asOfDate: string;
  outstandingPrincipalPaise: number;
  interestAccruedThroughDatePaise: number;
  interestOutstandingPaise: number;
  chargesOutstandingPaise: number;
  rebatePaise: number;
  netPayablePaise: number;
}

export function calculateEarlySettlement(
  entry: LedgerEntry,
  payments: Payment[],
  overdueRateBp: number,
  asOfDate = todayISO(),
  rebateBp = 0,
): EarlySettlementQuote {
  const s = summarizeEntry(entry, payments, asOfDate, overdueRateBp);
  const clampedRebateBp = Math.max(0, Math.min(10000, rebateBp));
  const rebatePaise = clampedRebateBp > 0 ? mulDiv(s.interestOutstandingPaise, clampedRebateBp, 10000) : 0;
  return {
    asOfDate,
    outstandingPrincipalPaise: s.outstandingPrincipalPaise,
    interestAccruedThroughDatePaise: s.interestAccruedPaise,
    interestOutstandingPaise: s.interestOutstandingPaise,
    chargesOutstandingPaise: s.chargesOutstandingPaise,
    rebatePaise,
    netPayablePaise: Math.max(0, s.totalDuePaise - rebatePaise),
  };
}

export type RiskLevel = "low" | "medium" | "high";

export function assessCustomerRisk(summaries: EntrySummary[]): {
  level: RiskLevel;
  score: number;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];
  const writtenOff = summaries.filter((s) => s.entry.status === "written_off").length;
  const atRisk = summaries.filter((s) => s.effectiveStatus === "at_risk").length;
  const maxOverdue = summaries.reduce((m, s) => Math.max(m, s.overdueDays), 0);
  const overdueCount = summaries.filter((s) => s.isOverdue).length;

  if (writtenOff > 0) {
    score += 60;
    reasons.push(`${writtenOff} written-off entr${writtenOff === 1 ? "y" : "ies"}`);
  }
  if (atRisk > 0) {
    score += 35;
    reasons.push(`${atRisk} marked at risk`);
  }
  if (maxOverdue >= 60) {
    score += 40;
    reasons.push(`${maxOverdue} days overdue`);
  } else if (maxOverdue >= 30) {
    score += 25;
    reasons.push(`${maxOverdue} days overdue`);
  } else if (overdueCount > 0) {
    score += 15;
    reasons.push(`${overdueCount} overdue entr${overdueCount === 1 ? "y" : "ies"}`);
  }
  if (reasons.length === 0) reasons.push("No overdue or defaulted history");
  const level: RiskLevel = score >= 50 ? "high" : score >= 20 ? "medium" : "low";
  return { level, score: Math.min(100, score), reasons };
}
