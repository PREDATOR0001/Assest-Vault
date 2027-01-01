import { test } from "node:test";
import assert from "node:assert/strict";

import {
  formatGrams,
  formatPaise,
  formatRateBp,
  metalValuePaise,
  mgToGramInput,
  mulDiv,
  netWeightMg,
  paiseToRupeeInput,
  parseGramsToMg,
  parsePercentToBp,
  parseRateToBp,
  parseRupeesToPaise,
  roundHalfUp,
} from "@/lib/money";
import {
  baseInterestPaise,
  calculateInterest,
  eligibleDays,
  entryAccrualEndDate,
  summarizeEntry,
  thirty360Days,
} from "@/lib/interest";
import { addDays, daysBetween, todayISO } from "@/lib/dates";
import { valueAsset, summarizePortfolio } from "@/lib/analytics";
import { buildDocumentSnapshot } from "@/services/documents";
import { createSeedDatabase } from "@/services/mock-data";
import type { Asset, EntryStatus, LedgerEntry, MarketPrice, Payment } from "@/types";

test("roundHalfUp rounds exact halves up and handles negatives", () => {
  assert.equal(roundHalfUp(5, 2), 3);
  assert.equal(roundHalfUp(4, 2), 2);
  assert.equal(roundHalfUp(-5, 2), -3);
  assert.equal(roundHalfUp(1, 0), 0);
  assert.equal(mulDiv(1_000_000, 200, 10_000), 20_000);
});

test("money parsing and formatting stay in integer paise", () => {
  assert.equal(parseRupeesToPaise("1,250.50"), 125050);
  assert.equal(parseRupeesToPaise("₹100"), 10000);
  assert.equal(parseRupeesToPaise("12.345"), null);
  assert.equal(parseRupeesToPaise("abc"), null);
  assert.equal(paiseToRupeeInput(125050), "1250.50");
  assert.equal(paiseToRupeeInput(-505), "-5.05");
  assert.equal(parseRateToBp("2.5"), 250);
  assert.equal(parseRateToBp("2.555"), null);
  assert.equal(parsePercentToBp("91.6%"), 9160);
  assert.equal(parseGramsToMg("10.5"), 10500);
  assert.equal(parseGramsToMg("10.5005"), null);
  assert.equal(mgToGramInput(10500), "10.5");
  assert.equal(formatRateBp(250), "2.50");
  assert.match(formatPaise(150000), /1,500/);
  assert.match(formatGrams(10500), /10\.5 g/);
});

test("weight and value helpers use half-up integer math", () => {
  assert.equal(netWeightMg(24_000, 9160), 21984);
  assert.equal(metalValuePaise(1000, 7_450_00), 7_450_00);
  assert.equal(netWeightMg(0, 9160), 0);
});

test("day counts: actual, leap year, month boundaries, 30/360", () => {
  assert.equal(daysBetween("2024-02-28", "2024-03-01"), 2); // leap year
  assert.equal(daysBetween("2025-02-28", "2025-03-01"), 1);
  assert.equal(daysBetween("2026-01-31", "2026-02-01"), 1);
  assert.equal(daysBetween("2026-01-10", "2026-01-10"), 0);
  assert.equal(thirty360Days("2026-01-31", "2026-02-28"), 28);
  assert.equal(thirty360Days("2026-01-30", "2026-03-31"), 60);
  assert.equal(thirty360Days("2026-03-31", "2026-02-28"), 0); // negative clamps to 0
  assert.equal(addDays("2024-02-28", 2), "2024-03-01");
});

test("default method: actual eligible days / 30, rounded half up", () => {
  // ₹10,000 at 2% per month for 30 days = ₹200
  const exact = baseInterestPaise({
    principalPaise: 1_000_000,
    rateBp: 200,
    rateBasis: "monthly",
    method: "actual_days_30",
    days: 30,
  });
  assert.equal(exact, 20_000);
  // 15 days = half
  assert.equal(
    baseInterestPaise({ principalPaise: 1_000_000, rateBp: 200, rateBasis: "monthly", method: "actual_days_30", days: 15 }),
    10_000,
  );
  // half-up check: principal 1 paise, rate 100bp, 1 day -> 0.333 paise -> 0
  assert.equal(
    baseInterestPaise({ principalPaise: 1, rateBp: 100, rateBasis: "monthly", method: "actual_days_30", days: 1 }),
    0,
  );
  // zero values
  assert.equal(baseInterestPaise({ principalPaise: 0, rateBp: 200, rateBasis: "monthly", method: "actual_days_30", days: 30 }), 0);
  assert.equal(baseInterestPaise({ principalPaise: 1000, rateBp: 0, rateBasis: "monthly", method: "actual_days_30", days: 30 }), 0);
  assert.equal(baseInterestPaise({ principalPaise: 1000, rateBp: 200, rateBasis: "monthly", method: "actual_days_30", days: 0 }), 0);
});

test("other interest methods: 30/360, actual/365, fixed period, daily rate", () => {
  const params = { principalPaise: 1_000_000, rateBp: 200, rateBasis: "monthly" as const };
  // actual_365 annualises the monthly rate: 2% * 12 = 24% a year
  assert.equal(baseInterestPaise({ ...params, method: "actual_365", days: 365 }), 240_000);
  assert.equal(baseInterestPaise({ ...params, method: "actual_365", days: 30 }), 19_726); // 1e6*2400*30/(10000*365)=19726.02
  assert.equal(baseInterestPaise({ ...params, method: "thirty_360", days: 30 }), 20_000);
  // fixed_period uses the full duration regardless of the date gap
  assert.equal(eligibleDays("2026-01-01", "2026-01-10", "fixed_period", 90), 90);
  assert.equal(eligibleDays("2026-01-01", "2026-06-01", "fixed_period", 90, true), 90);
  // daily rate basis: 0.5% per day for 10 days on ₹10,000 = ₹500
  assert.equal(
    baseInterestPaise({ principalPaise: 1_000_000, rateBp: 50, rateBasis: "daily", method: "actual_days_30", days: 10 }),
    50_000,
  );
});

test("interest: overdue interest is added on top of regular interest after grace days", () => {
  const asOf = todayISO();
  const start = addDays(asOf, -60);
  const due = addDays(asOf, -10);
  const result = calculateInterest({
    principalPaise: 1_000_000,
    rateBp: 200,
    rateBasis: "monthly",
    method: "actual_days_30",
    startDate: start,
    asOfDate: asOf,
    durationDays: 50,
    graceDays: 5,
    dueDate: due,
    overdueRateBp: 100,
    overdueBasePaise: 1_000_000,
  });
  assert.equal(result.eligibleDays, 60);
  assert.equal(result.baseInterestPaise, 40_000); // 2 months at 2% on ₹10,000
  assert.equal(result.overdueDays, 5);
  // overdue base is principal: 1e6 * 100 * 5 / (10000*30) = 1666.66 -> 1667
  assert.equal(result.overdueInterestPaise, 1667);
  assert.equal(result.totalInterestPaise, 41_667);
  // without overdue rate, only regular interest
  const noOverdue = calculateInterest({
    principalPaise: 1_000_000,
    rateBp: 200,
    rateBasis: "monthly",
    method: "actual_days_30",
    startDate: start,
    asOfDate: asOf,
    durationDays: 50,
    graceDays: 5,
    dueDate: due,
    overdueRateBp: 0,
  });
  assert.equal(noOverdue.overdueInterestPaise, 0);
  assert.equal(noOverdue.totalInterestPaise, 40_000);
});

function makeEntry(over: Partial<LedgerEntry> = {}): LedgerEntry {
  const entryDate = "2026-01-01";
  return {
    id: "LE-TEST-0001",
    customerId: "CUS-TEST",
    type: "unsecured",
    entryDate,
    principalPaise: 1_000_000,
    rateBp: 200,
    rateBasis: "monthly",
    interestMethod: "actual_days_30",
    durationDays: 90,
    dueDate: "2026-04-01",
    graceDays: 5,
    additionalChargesPaise: 0,
    notes: "",
    status: "active",
    collateral: [],
    terms: {
      principalPaise: 1_000_000,
      rateBp: 200,
      rateBasis: "monthly",
      interestMethod: "actual_days_30",
      durationDays: 90,
      dueDate: "2026-04-01",
      graceDays: 5,
      additionalChargesPaise: 0,
      recordedAt: "2026-01-01T10:00:00.000Z",
    },
    history: [],
    closures: [],
    reopenings: [],
    createdAt: "2026-01-01T10:00:00.000Z",
    ...over,
  };
}

function makePayment(over: Partial<Payment> = {}): Payment {
  return {
    id: "PAY-TEST-0001",
    receiptNo: "RCPT-9001",
    customerId: "CUS-TEST",
    entryId: "LE-TEST-0001",
    date: "2026-02-01",
    amountPaise: 500_000,
    method: "cash",
    reference: "",
    allocation: { principalPaise: 500_000, interestPaise: 0, chargesPaise: 0 },
    notes: "",
    status: "posted",
    createdAt: "2026-02-01T10:00:00.000Z",
    ...over,
  };
}

test("partial payment reduces outstanding principal and accrual base stays original principal", () => {
  const entry = makeEntry();
  const payment = makePayment();
  const summary = summarizeEntry(entry, [payment], "2026-02-01", 100);
  assert.equal(summary.outstandingPrincipalPaise, 500_000);
  assert.equal(summary.principalRecoveredPaise, 500_000);
  // Interest for 31 days on the original ₹10,000 principal, not the reduced ₹5,000.
  assert.equal(summary.eligibleDays, 31);
  assert.equal(summary.interestAccruedPaise, 20_667); // 1e6*200*31/(10000*30) = 20666.67
  assert.equal(summary.effectiveStatus, "partially_recovered");
  assert.equal(summary.totalDuePaise, 500_000 + 20_667);
});

test("reversed payments are ignored in balances", () => {
  const entry = makeEntry();
  const reversed = makePayment({
    status: "reversed",
    reversal: { at: "2026-02-02T10:00:00.000Z", reason: "Duplicate", by: "Owner" },
  });
  const summary = summarizeEntry(entry, [reversed], "2026-02-01", 100);
  assert.equal(summary.principalRecoveredPaise, 0);
  assert.equal(summary.outstandingPrincipalPaise, 1_000_000);
  assert.equal(summary.totalReceivedPaise, 0);
});

test("closed entries stop accruing at the closure date", () => {
  const closed = makeEntry({
    status: "closed",
    closures: [
      {
        at: "2026-02-15T16:00:00.000Z",
        by: "Owner",
        reason: "Settled",
        priorStatus: "active",
        archivedInterestPaise: 0,
        archivedPrincipalPaise: 0,
      },
    ],
  });
  const projection = makeEntry();
  assert.equal(entryAccrualEndDate(closed, "2026-06-01"), "2026-02-15");
  const closedSummary = summarizeEntry(closed, [], "2026-06-01", 100);
  const activeSummary = summarizeEntry(projection, [], "2026-02-15", 100);
  assert.equal(closedSummary.eligibleDays, 45);
  assert.equal(activeSummary.eligibleDays, 45);
  assert.equal(closedSummary.interestAccruedPaise, activeSummary.interestAccruedPaise);
  assert.notEqual(closedSummary.interestAccruedPaise, summarizeEntry(projection, [], "2026-06-01", 100).interestAccruedPaise);
  assert.equal(closedSummary.isOverdue, false);
});

test("written-off entries stop accruing at the write-off date and are never marked overdue", () => {
  const entry = makeEntry({
    status: "written_off",
    writeOff: { date: "2026-03-01", amountPaise: 1_000_000, reason: "Unrecoverable" },
  });
  const summary = summarizeEntry(entry, [], "2026-06-01", 100);
  assert.equal(summary.eligibleDays, 59); // 2026-01-01 to 2026-03-01
  assert.equal(summary.isOverdue, false);
  assert.equal(summary.effectiveStatus, "written_off");
});

test("draft and cancelled entries accrue no interest", () => {
  for (const status of ["draft", "cancelled"] as EntryStatus[]) {
    const summary = summarizeEntry(makeEntry({ status }), [], "2026-06-01", 100);
    assert.equal(summary.interestAccruedPaise, 0);
    assert.equal(summary.eligibleDays, 0);
  }
});

test("grace days delay overdue status; overdue interest applies after them", () => {
  // due 2026-04-01 + 5 grace days = 2026-04-06
  const before = summarizeEntry(makeEntry(), [], "2026-04-06", 100);
  assert.equal(before.overdueDays, 0);
  assert.equal(before.isOverdue, false);
  const after = summarizeEntry(makeEntry(), [], "2026-04-16", 100);
  assert.equal(after.overdueDays, 10);
  assert.equal(after.isOverdue, true);
  assert.equal(after.effectiveStatus, "overdue");
  assert.ok(after.overdueInterestPaise > 0);
  // overdue base is the outstanding principal at that time
  const partial = summarizeEntry(makeEntry(), [makePayment()], "2026-04-16", 100);
  assert.equal(partial.outstandingPrincipalPaise, 500_000);
  assert.ok(partial.overdueInterestPaise < after.overdueInterestPaise);
});

test("charges are tracked separately; unpaid interest keeps an entry open after principal is paid", () => {
  const entry = makeEntry({ additionalChargesPaise: 50_000 });
  const settle: Payment = makePayment({
    amountPaise: 1_000_000 + 18_000 + 50_000,
    allocation: { principalPaise: 1_000_000, interestPaise: 18_000, chargesPaise: 50_000 },
    date: "2026-02-01",
  });
  const summary = summarizeEntry(entry, [settle], "2026-02-01", 100);
  assert.equal(summary.outstandingPrincipalPaise, 0);
  assert.equal(summary.chargesOutstandingPaise, 0);
  // 31 days interest = 20,667 which is more than the 18,000 paid
  assert.equal(summary.interestOutstandingPaise, 20_667 - 18_000);
  assert.equal(summary.effectiveStatus, "partially_recovered");
});

function price(metal: MarketPrice["metal"], paise: number): MarketPrice {
  return {
    metal,
    label: metal,
    symbol: metal,
    unit: "per gram",
    pricePaisePerGram: paise,
    previousClosePaisePerGram: paise,
    source: "test simulated",
    updatedAt: "2026-01-01T00:00:00.000Z",
    history: [],
  };
}

function asset(over: Partial<Asset> = {}): Asset {
  return {
    id: "AST-0001",
    code: "AV-P-0001",
    name: "Gold chain",
    category: "gold",
    components: [{ id: "c1", metal: "gold", label: "Gold", grossWeightMg: 10_000, purityBp: 9160 }],
    purchasePaise: 6_000_00,
    purchaseDate: "2025-01-01",
    photos: [],
    notes: "",
    valuationMethod: "market_rate",
    estimatedResalePct: 9200,
    status: "in_vault",
    createdAt: "2025-01-01T00:00:00.000Z",
    ...over,
  };
}

test("asset valuation supports market rate and manual value; resale percent applies to market value", () => {
  const prices = [price("gold", 7_450_00)];
  const valued = valueAsset(asset(), prices);
  assert.equal(valued.netWeightMg, 9160);
  assert.equal(valued.marketValuePaise, 6_824_200); // 9.16 g * ₹7,450 = ₹68,242 in paise
  assert.equal(valued.resaleValuePaise, mulDiv(6_824_200, 9200, 10000));
  assert.equal(valued.unrealizedPaise, 6_824_200 - 6_000_00);

  const manual = valueAsset(asset({ valuationMethod: "manual", manualValuePaise: 5_000_00 }), prices);
  assert.equal(manual.marketValuePaise, 5_000_00);
  assert.equal(manual.resaleValuePaise, mulDiv(5_000_00, 9200, 10000));

  // missing price must not invent a value
  const noPrice = valueAsset(asset(), []);
  assert.equal(noPrice.marketValuePaise, 0);
});

test("portfolio summary separates held and sold assets", () => {
  const prices = [price("gold", 7_450_00)];
  const held = asset();
  const sold = asset({
    id: "AST-0002",
    code: "AV-P-0002",
    status: "sold",
    purchasePaise: 5_000_00,
    sale: { date: "2026-01-01", proceedsPaise: 6_000_00, notes: "" },
  });
  const summary = summarizePortfolio([held, sold], prices);
  assert.equal(summary.assetCount, 2);
  assert.equal(summary.acquisitionPaise, 6_000_00);
  assert.equal(summary.marketValuePaise, 6_824_200);
  assert.equal(summary.realizedPaise, 1_000_00);
});

test("collateral inventory marks item count figure with format=count (not money)", () => {
  const seed = createSeedDatabase();
  const snap = buildDocumentSnapshot(seed, { type: "collateral_inventory" });
  const countFig = snap.figures?.find((f) => f.label === "Collateral items in custody");
  const valueFig = snap.figures?.find((f) => f.label === "Total agreed value held");
  assert.ok(countFig);
  assert.equal(countFig.format, "count");
  assert.ok(countFig.valuePaise > 0);
  assert.ok(valueFig);
  assert.equal(valueFig.format, "money");
});
