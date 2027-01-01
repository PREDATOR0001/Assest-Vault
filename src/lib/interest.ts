/**
 * Centralised interest calculation service.
 *
 * Default convention: simple interest, actual eligible days over a 30-day month.
 *   Interest = Principal × Rate × Eligible Days / (100 × 30)
 *
 * Rates are basis points of percent per month (unless the entry uses a daily rate).
 * All results are integer paise, rounded half up.
 */

import { addDays, daysBetween, toDateOnly } from "@/lib/dates";
import { mulDiv } from "@/lib/money";
import type { EntryStatus, InterestMethod, LedgerEntry, Payment, RateBasis } from "@/types";

export interface InterestParams {
  principalPaise: number;
  rateBp: number;
  rateBasis: RateBasis;
  method: InterestMethod;
  startDate: string;
  asOfDate: string;
  durationDays: number;
  graceDays?: number;
  dueDate?: string;
  overdueRateBp?: number;
  overdueRateBasis?: RateBasis;
  overdueBasePaise?: number;
}

export interface InterestBreakdown {
  eligibleDays: number;
  baseInterestPaise: number;
  overdueDays: number;
  overdueInterestPaise: number;
  totalInterestPaise: number;
  accrualThrough: string;
}

/** 30/360 day count used by the thirty_360 convention. */
export function thirty360Days(startISO: string, endISO: string): number {
  const start = toDateOnly(startISO);
  const end = toDateOnly(endISO);
  let d1 = start.getDate();
  const d2 = end.getDate();
  if (d1 === 31) d1 = 30;
  let d2Adjusted = d2;
  if (d1 === 30 && d2 === 31) d2Adjusted = 30;
  return Math.max(
    0,
    (end.getFullYear() - start.getFullYear()) * 360 +
      (end.getMonth() - start.getMonth()) * 30 +
      (d2Adjusted - d1),
  );
}

export function eligibleDays(
  startISO: string,
  endISO: string,
  method: InterestMethod,
  durationDays: number,
  capAtDuration = false,
): number {
  let days: number;
  if (method === "thirty_360") days = thirty360Days(startISO, endISO);
  else if (method === "fixed_period") days = durationDays;
  else days = daysBetween(startISO, endISO);
  if (capAtDuration) days = Math.min(days, durationDays);
  return Math.max(0, days);
}

export function baseInterestPaise(params: {
  principalPaise: number;
  rateBp: number;
  rateBasis: RateBasis;
  method: InterestMethod;
  days: number;
}): number {
  const { principalPaise, rateBp, rateBasis, method, days } = params;
  if (principalPaise <= 0 || rateBp <= 0 || days <= 0) return 0;
  if (rateBasis === "daily") {
    return mulDiv(principalPaise, rateBp * days, 10000);
  }
  switch (method) {
    case "actual_365":
      // Annualise the monthly rate: rate × 12 × days / 365.
      return mulDiv(principalPaise, rateBp * 12 * days, 10000 * 365);
    case "fixed_period":
    case "thirty_360":
    case "actual_days_30":
    default:
      // rate(percent/month) / 100 × days / 30
      return mulDiv(principalPaise, rateBp * days, 10000 * 30);
  }
}

export function calculateInterest(params: InterestParams): InterestBreakdown {
  const days = eligibleDays(
    params.startDate,
    params.asOfDate,
    params.method,
    params.durationDays,
    params.method === "fixed_period",
  );
  const base = baseInterestPaise({
    principalPaise: params.principalPaise,
    rateBp: params.rateBp,
    rateBasis: params.rateBasis,
    method: params.method,
    days,
  });

  const due = params.dueDate ?? addDays(params.startDate, params.durationDays);
  const overdueStart = addDays(due, params.graceDays ?? 0);
  const overdueDays = Math.max(0, daysBetween(overdueStart, params.asOfDate));
  const overdueRate = params.overdueRateBp ?? 0;
  const overdueBase = params.overdueBasePaise ?? params.principalPaise;
  const overdue =
    overdueDays > 0 && overdueRate > 0
      ? baseInterestPaise({
          principalPaise: overdueBase,
          rateBp: overdueRate,
          rateBasis: params.overdueRateBasis ?? "monthly",
          method: "actual_days_30",
          days: overdueDays,
        })
      : 0;

  return {
    eligibleDays: days,
    baseInterestPaise: base,
    overdueDays,
    overdueInterestPaise: overdue,
    totalInterestPaise: base + overdue,
    accrualThrough: params.asOfDate,
  };
}

export interface EntrySummary {
  entry: LedgerEntry;
  principalPaise: number;
  interestAccruedPaise: number;
  overdueInterestPaise: number;
  interestReceivedPaise: number;
  interestOutstandingPaise: number;
  principalRecoveredPaise: number;
  outstandingPrincipalPaise: number;
  chargesTotalPaise: number;
  chargesReceivedPaise: number;
  chargesOutstandingPaise: number;
  totalReceivedPaise: number;
  totalDuePaise: number;
  overdueDays: number;
  eligibleDays: number;
  effectiveStatus: EntryStatus;
  isOverdue: boolean;
  utilizingClosed: boolean;
}

const CLOSED_STATUSES: EntryStatus[] = ["closed", "settled", "written_off", "cancelled"];

export function entryAccrualEndDate(entry: LedgerEntry, asOfISO: string, postedPayments?: Payment[]): string {
  if (entry.status === "cancelled") return entry.entryDate;
  if (entry.status === "draft") return entry.entryDate;
  if (entry.status === "written_off" && entry.writeOff) return entry.writeOff.date;
  const lastClosure = entry.closures[entry.closures.length - 1];
  if (entry.status === "closed" || entry.status === "settled") {
    if (lastClosure) return lastClosure.at.slice(0, 10);
    // Settled/closed without an explicit closure row: freeze at last payment date or due date
    // so closed loans never continue accruing ghost interest indefinitely.
    const lastPayDate = postedPayments?.map((p) => p.date).sort().at(-1);
    return lastPayDate && lastPayDate >= entry.entryDate ? lastPayDate : entry.terms.dueDate;
  }
  return asOfISO;
}

export function summarizeEntry(
  entry: LedgerEntry,
  payments: Payment[],
  asOfISO: string,
  overdueRateBp = 0,
  overdueRateBasis: RateBasis = "monthly",
): EntrySummary {
  const posted = payments.filter(
    (p) => p.entryId === entry.id && p.status === "posted",
  );
  const principalRecovered = posted.reduce((s, p) => s + p.allocation.principalPaise, 0);
  const interestReceived = posted.reduce((s, p) => s + p.allocation.interestPaise, 0);
  const chargesReceived = posted.reduce((s, p) => s + p.allocation.chargesPaise, 0);

  const outstandingPrincipal = Math.max(0, entry.principalPaise - principalRecovered);
  const accrualThrough = entryAccrualEndDate(entry, asOfISO, posted);

  const interest =
    entry.status === "draft" || entry.status === "cancelled"
      ? {
          eligibleDays: 0,
          baseInterestPaise: 0,
          overdueInterestPaise: 0,
          totalInterestPaise: 0,
          overdueDays: 0,
          accrualThrough,
        }
      : calculateInterest({
          principalPaise: entry.terms.principalPaise,
          rateBp: entry.terms.rateBp,
          rateBasis: entry.terms.rateBasis,
          method: entry.terms.interestMethod,
          startDate: entry.entryDate,
          asOfDate: accrualThrough,
          durationDays: entry.terms.durationDays,
          graceDays: entry.terms.graceDays,
          dueDate: entry.terms.dueDate,
          overdueRateBp,
          overdueRateBasis,
          overdueBasePaise: outstandingPrincipal,
        });

  const interestOutstanding = Math.max(0, interest.totalInterestPaise - interestReceived);
  const chargesOutstanding = Math.max(0, entry.additionalChargesPaise - chargesReceived);
  const totalDue = outstandingPrincipal + interestOutstanding + chargesOutstanding;

  const graceEnd = addDays(entry.terms.dueDate, entry.terms.graceDays);
  const overdueDays =
    !CLOSED_STATUSES.includes(entry.status) && entry.status !== "draft" && totalDue > 0
      ? Math.max(0, daysBetween(graceEnd, asOfISO))
      : 0;

  let effective: EntryStatus = entry.status;
  if (["draft", "cancelled", "written_off", "closed", "settled"].includes(entry.status)) {
    effective = entry.status;
  } else if (totalDue <= 0) {
    effective = "settled";
  } else if (overdueDays > 0) {
    effective = "overdue";
  } else if (entry.status === "at_risk") {
    effective = "at_risk";
  } else if (principalRecovered > 0 || interestReceived > 0) {
    effective = "partially_recovered";
  } else if (entry.status === "reopened") {
    effective = "reopened";
  } else {
    effective = "active";
  }

  return {
    entry,
    principalPaise: entry.principalPaise,
    interestAccruedPaise: interest.totalInterestPaise,
    overdueInterestPaise: interest.overdueInterestPaise,
    interestReceivedPaise: interestReceived,
    interestOutstandingPaise: interestOutstanding,
    principalRecoveredPaise: principalRecovered,
    outstandingPrincipalPaise: outstandingPrincipal,
    chargesTotalPaise: entry.additionalChargesPaise,
    chargesReceivedPaise: chargesReceived,
    chargesOutstandingPaise: chargesOutstanding,
    totalReceivedPaise: principalRecovered + interestReceived + chargesReceived,
    totalDuePaise: totalDue,
    overdueDays,
    eligibleDays: interest.eligibleDays,
    effectiveStatus: effective,
    isOverdue: !CLOSED_STATUSES.includes(entry.status) && overdueDays > 0 && totalDue > 0,
    utilizingClosed: entry.status === "closed" || entry.status === "settled",
  };
}

export function interestMethodLabel(method: InterestMethod): string {
  switch (method) {
    case "actual_days_30":
      return "Simple · actual days / 30";
    case "thirty_360":
      return "Simple · 30/360";
    case "actual_365":
      return "Simple · actual / 365";
    case "fixed_period":
      return "Simple · fixed period";
    default:
      return method;
  }
}

export function statusLabel(status: EntryStatus): string {
  const map: Record<EntryStatus, string> = {
    draft: "Draft",
    active: "Active",
    partially_recovered: "Partially recovered",
    overdue: "Overdue",
    at_risk: "At risk",
    settled: "Settled",
    closed: "Closed",
    reopened: "Reopened",
    written_off: "Written off",
    cancelled: "Cancelled",
  };
  return map[status];
}

export function statusTone(status: EntryStatus): "neutral" | "success" | "warning" | "danger" | "info" {
  switch (status) {
    case "active":
    case "settled":
      return "success";
    case "partially_recovered":
    case "reopened":
      return "info";
    case "overdue":
    case "at_risk":
      return "danger";
    case "draft":
      return "neutral";
    case "closed":
      return "neutral";
    case "written_off":
      return "warning";
    case "cancelled":
      return "neutral";
    default:
      return "neutral";
  }
}

export function expectedDueDate(entryISO: string, durationDays: number): string {
  return addDays(entryISO, durationDays);
}
