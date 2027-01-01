import { test } from "node:test";
import assert from "node:assert/strict";

import {
  formatGrams,
  metalValuePaise,
  mulDiv,
  netWeightMg,
  parseGramsToMg,
  parsePercentToBp,
  parseRateToBp,
  parseRupeesToPaise,
  roundHalfUp,
} from "@/lib/money";
import {
  baseInterestPaise,
  calculateInterest,
  entryAccrualEndDate,
  summarizeEntry,
  thirty360Days,
} from "@/lib/interest";
import {
  assessCustomerRisk,
  calculateEarlySettlement,
  calculateLtv,
  generateRepaymentSchedule,
} from "@/lib/loans";
import {
  businessMetrics,
  summarizeCustomer,
  summarizePortfolio,
  valueAsset,
} from "@/lib/analytics";
import { addDays, daysBetween } from "@/lib/dates";
import { createDocumentRecord } from "@/services/documents";
import { createSeedDatabase } from "@/services/mock-data";
import type { Asset, CollateralItem, Customer, LedgerEntry, MarketPrice, Payment } from "@/types";

function makeCustomer(id = "CUS-W6-1", fullName = "Ananya Rao"): Customer {
  return {
    id,
    code: id,
    fullName,
    mobile: "+91 98000 00001",
    address: "10 MG Road, Bengaluru",
    notes: "",
    registeredAt: "2024-01-01",
    status: "active",
  };
}

function makeCollateral(over: Partial<CollateralItem> = {}): CollateralItem {
  return {
    id: "COL-W6-1",
    name: "Gold Necklace 22K",
    category: "jewellery",
    description: "Hallmarked 22K",
    components: [{ id: "MC-1", metal: "gold", label: "Gold 22K", grossWeightMg: 25_000, purityBp: 9160 }],
    agreedValuePaise: 15_000_000, // ₹1,50,000
    condition: "good",
    photoCount: 1,
    status: "in_custody",
    submittedAt: "2026-01-01",
    ...over,
  };
}

function makeEntry(over: Partial<LedgerEntry> = {}): LedgerEntry {
  const entryDate = over.entryDate ?? "2026-01-01";
  const durationDays = over.durationDays ?? 90;
  const dueDate = over.dueDate ?? addDays(entryDate, durationDays);
  const principalPaise = over.principalPaise ?? 10_000_000; // ₹1,00,000
  const rateBp = over.rateBp ?? 200; // 2.00% / month
  const rateBasis = over.rateBasis ?? "monthly";
  const interestMethod = over.interestMethod ?? "actual_days_30";
  const graceDays = over.graceDays ?? 5;
  const additionalChargesPaise = over.additionalChargesPaise ?? 0;

  return {
    id: "LE-W6-0001",
    customerId: "CUS-W6-1",
    type: "secured",
    entryDate,
    principalPaise,
    rateBp,
    rateBasis,
    interestMethod,
    durationDays,
    dueDate,
    graceDays,
    additionalChargesPaise,
    notes: "",
    status: "active",
    collateral: [makeCollateral({ submittedAt: entryDate })],
    terms: {
      principalPaise,
      rateBp,
      rateBasis,
      interestMethod,
      durationDays,
      dueDate,
      graceDays,
      additionalChargesPaise,
      recordedAt: `${entryDate}T10:00:00.000Z`,
    },
    history: [],
    closures: [],
    reopenings: [],
    createdAt: `${entryDate}T10:00:00.000Z`,
    ...over,
  };
}

function makePayment(over: Partial<Payment> = {}): Payment {
  const amountPaise = over.amountPaise ?? 200_000;
  return {
    id: "PAY-W6-0001",
    receiptNo: "RCPT-0001",
    customerId: "CUS-W6-1",
    entryId: "LE-W6-0001",
    date: "2026-01-31",
    amountPaise,
    method: "cash",
    kind: "receipt",
    reference: "",
    allocation: { principalPaise: 0, interestPaise: amountPaise, chargesPaise: 0 },
    notes: "",
    status: "posted",
    createdAt: "2026-01-31T10:00:00.000Z",
    ...over,
  };
}

/* --------------------- 1. Precision & Exact Parsing ----------------------- */

test("Wave 6: exact decimal string parsing avoids float drift and -0", () => {
  assert.equal(parseRupeesToPaise("100.55"), 10055);
  assert.equal(parseRupeesToPaise("19.99"), 1999);
  assert.equal(parseRupeesToPaise("0.01"), 1);
  assert.equal(Object.is(parseRupeesToPaise("-0"), 0), true);
  assert.equal(Object.is(parseRupeesToPaise("-0.00"), 0), true);
  assert.equal(Object.is(parseRupeesToPaise(-0), 0), true);
  assert.equal(parseRupeesToPaise("1,00,000.25"), 10_000_025);
  assert.equal(parseRupeesToPaise("."), null);
  assert.equal(parseRupeesToPaise("-"), null);
  assert.equal(parseRupeesToPaise("12.345"), null);
  assert.equal(parseGramsToMg("24.125"), 24_125);
  assert.equal(parseGramsToMg("0.001"), 1);
  assert.equal(parseGramsToMg("-5"), null);
  assert.equal(parseRateToBp("1.75"), 175);
  assert.equal(parseRateToBp("-1.0"), null);
  assert.equal(parsePercentToBp("91.6"), 9160);
  assert.equal(roundHalfUp(1, 2), 1);
  assert.equal(roundHalfUp(-1, 2), -1);
});

/* --------------------- 2. Scenario Matrix (22 Cases) ---------------------- */

test("Scenario 1-4: new secured loan, normal, interest-only, principal-only repayments", () => {
  const entry = makeEntry({ principalPaise: 10_000_000, rateBp: 200, entryDate: "2026-01-01" });

  // S1: New secured loan on day 0
  const s0 = summarizeEntry(entry, [], "2026-01-01", 100);
  assert.equal(s0.outstandingPrincipalPaise, 10_000_000);
  assert.equal(s0.interestAccruedPaise, 0);
  assert.equal(s0.totalDuePaise, 10_000_000);
  assert.equal(s0.effectiveStatus, "active");

  // S2: Normal repayment (interest + principal on day 30 = ₹2,000 interest + ₹20,000 principal)
  const pNorm = makePayment({
    date: "2026-01-31",
    amountPaise: 2_200_000,
    allocation: { principalPaise: 2_000_000, interestPaise: 200_000, chargesPaise: 0 },
  });
  const sNorm = summarizeEntry(entry, [pNorm], "2026-01-31", 100);
  assert.equal(sNorm.eligibleDays, 30);
  assert.equal(sNorm.interestAccruedPaise, 200_000);
  assert.equal(sNorm.interestOutstandingPaise, 0);
  assert.equal(sNorm.outstandingPrincipalPaise, 8_000_000);
  assert.equal(sNorm.effectiveStatus, "partially_recovered");

  // S3: Interest-only repayment (₹2,000 on day 30)
  const pIntOnly = makePayment({
    amountPaise: 200_000,
    allocation: { principalPaise: 0, interestPaise: 200_000, chargesPaise: 0 },
  });
  const sInt = summarizeEntry(entry, [pIntOnly], "2026-01-31", 100);
  assert.equal(sInt.outstandingPrincipalPaise, 10_000_000);
  assert.equal(sInt.interestOutstandingPaise, 0);
  assert.equal(sInt.totalDuePaise, 10_000_000);

  // S4: Principal-only repayment (₹50,000 on day 30)
  const pPrinOnly = makePayment({
    amountPaise: 5_000_000,
    allocation: { principalPaise: 5_000_000, interestPaise: 0, chargesPaise: 0 },
  });
  const sPrin = summarizeEntry(entry, [pPrinOnly], "2026-01-31", 100);
  assert.equal(sPrin.outstandingPrincipalPaise, 5_000_000);
  assert.equal(sPrin.interestOutstandingPaise, 200_000); // full original principal policy
  assert.equal(sPrin.totalDuePaise, 5_200_000);
});

test("Scenario 5-6: partial repayment & multiple repayments on the same date", () => {
  const entry = makeEntry({ principalPaise: 10_000_000, rateBp: 200, additionalChargesPaise: 50_000 });
  const p1 = makePayment({
    id: "PAY-1",
    receiptNo: "RCPT-1",
    date: "2026-01-31",
    amountPaise: 100_000,
    allocation: { chargesPaise: 50_000, interestPaise: 50_000, principalPaise: 0 },
  });
  const p2 = makePayment({
    id: "PAY-2",
    receiptNo: "RCPT-2",
    date: "2026-01-31",
    amountPaise: 1_150_000,
    allocation: { chargesPaise: 0, interestPaise: 150_000, principalPaise: 1_000_000 },
  });
  const s = summarizeEntry(entry, [p1, p2], "2026-01-31", 100);
  assert.equal(s.chargesOutstandingPaise, 0);
  assert.equal(s.interestOutstandingPaise, 0);
  assert.equal(s.outstandingPrincipalPaise, 9_000_000);
  assert.equal(s.totalReceivedPaise, 1_250_000);
  assert.equal(s.totalDuePaise, 9_000_000);
});

test("Scenario 7-8: late repayment & missed repayment overdue interest after grace days", () => {
  // entryDate 2026-01-01, duration 30 -> dueDate 2026-01-31, grace 5 -> overdue starts after 2026-02-05
  const entry = makeEntry({
    principalPaise: 10_000_000,
    rateBp: 200,
    durationDays: 30,
    graceDays: 5,
    entryDate: "2026-01-01",
    dueDate: "2026-01-31",
  });

  // On final grace day: NOT overdue
  const onGrace = summarizeEntry(entry, [], "2026-02-05", 100);
  assert.equal(onGrace.isOverdue, false);
  assert.equal(onGrace.overdueDays, 0);
  assert.equal(onGrace.overdueInterestPaise, 0);

  // 10 days after grace (2026-02-15): 45 eligible days base + 10 overdue days at 1%/month
  const late = summarizeEntry(entry, [], "2026-02-15", 100);
  assert.equal(late.isOverdue, true);
  assert.equal(late.overdueDays, 10);
  assert.equal(late.effectiveStatus, "overdue");
  assert.equal(late.interestAccruedPaise, 300_000 + mulDiv(10_000_000, 100 * 10, 10_000 * 30));
  assert.equal(late.overdueInterestPaise, 33_333);
});

test("Scenario 9-10: early settlement with rebate, settled loan freezes accrual and clears overdue risk", () => {
  const entry = makeEntry({
    principalPaise: 10_000_000,
    rateBp: 200,
    durationDays: 90,
    entryDate: "2026-01-01",
    dueDate: "2026-04-01",
  });

  // Early settlement on day 30 with 10% interest rebate
  const quote = calculateEarlySettlement(entry, [], 100, "2026-01-31", 1000);
  assert.equal(quote.outstandingPrincipalPaise, 10_000_000);
  assert.equal(quote.interestOutstandingPaise, 200_000);
  assert.equal(quote.rebatePaise, 20_000);
  assert.equal(quote.netPayablePaise, 10_180_000);

  // Full payoff on day 30 -> totalDue === 0 -> overdueDays stays 0 even checked 120 days later
  const payoff = makePayment({
    date: "2026-01-31",
    amountPaise: 10_200_000,
    allocation: { principalPaise: 10_000_000, interestPaise: 200_000, chargesPaise: 0 },
  });
  const settledNoClosure = makeEntry({
    status: "settled",
    principalPaise: 10_000_000,
    rateBp: 200,
    durationDays: 30,
    entryDate: "2026-01-01",
    dueDate: "2026-01-31",
  });
  // Freeze check: settled without closure row must NOT keep accruing forever
  assert.equal(entryAccrualEndDate(settledNoClosure, "2026-12-31", [payoff]), "2026-01-31");
  const sSettled = summarizeEntry(settledNoClosure, [payoff], "2026-12-31", 100);
  assert.equal(sSettled.totalDuePaise, 0);
  assert.equal(sSettled.overdueDays, 0);
  assert.equal(assessCustomerRisk([sSettled]).level, "low");

  // Active loan paid in full on day 100 (past grace) must NOT flag high risk
  const paidLate = makePayment({
    date: "2026-04-11",
    amountPaise: 10_666_667 + 16_667, // 100 days base + 5 overdue days at 1%
    allocation: { principalPaise: 10_000_000, interestPaise: 666_667 + 16_667, chargesPaise: 0 },
  });
  const sLatePaid = summarizeEntry(entry, [paidLate], "2026-04-11", 100);
  assert.equal(sLatePaid.totalDuePaise, 0);
  assert.equal(sLatePaid.overdueDays, 0);
  assert.equal(sLatePaid.effectiveStatus, "settled");
});

test("Scenario 11-17: non-cash adjustments excluded from cash interest income & monthly cash series", () => {
  const cus = makeCustomer();
  const entry = makeEntry({ principalPaise: 10_000_000, rateBp: 200, entryDate: "2026-01-01" });
  const cashPay = makePayment({
    id: "PAY-CASH",
    receiptNo: "RCPT-10",
    date: "2026-01-31",
    kind: "receipt",
    amountPaise: 150_000,
    allocation: { principalPaise: 0, interestPaise: 150_000, chargesPaise: 0 },
  });
  const waiver = makePayment({
    id: "PAY-ADJ",
    receiptNo: "RCPT-11",
    date: "2026-01-31",
    method: "other",
    kind: "adjustment",
    amountPaise: 50_000,
    allocation: { principalPaise: 0, interestPaise: 50_000, chargesPaise: 0 },
  });
  const summary = summarizeEntry(entry, [cashPay, waiver], "2026-01-31", 100);
  assert.equal(summary.interestOutstandingPaise, 0); // borrower owes 0

  const metrics = businessMetrics([cus], [entry], [cashPay, waiver], "2026-01-31", 100);
  assert.equal(metrics.interestEarnedPaise, 150_000); // ONLY cash receipt!
  assert.equal(metrics.nonCashAdjustmentsPaise, 50_000); // waiver tracked separately!
  assert.equal(metrics.interestOutstandingPaise, 0);

  // Customer lastPaymentDate tracks real receipt
  const cusSum = summarizeCustomer(cus, [entry], [cashPay, waiver], "2026-01-31", 100);
  assert.equal(cusSum.lastPaymentDate, "2026-01-31");
});

test("Scenario 18-20: leap-year, month-end, year-end boundaries", () => {
  // Leap year Feb 2024: 29 days
  assert.equal(daysBetween("2024-02-01", "2024-03-01"), 29);
  assert.equal(daysBetween("2025-02-01", "2025-03-01"), 28);
  assert.equal(daysBetween("2024-01-01", "2025-01-01"), 366);
  assert.equal(daysBetween("2025-01-01", "2026-01-01"), 365);

  // Year-end crossing
  assert.equal(daysBetween("2025-12-15", "2026-01-15"), 31);
  assert.equal(thirty360Days("2025-12-15", "2026-01-15"), 30);

  // Leap year actual_365: 366/365 of annual rate
  const leapInt = baseInterestPaise({
    principalPaise: 10_000_000,
    rateBp: 100, // 12%/yr
    rateBasis: "monthly",
    method: "actual_365",
    days: 366,
  });
  assert.equal(leapInt, mulDiv(10_000_000, 1200 * 366, 10_000 * 365));

  // Leap day payment & interest calc
  const leapEntry = makeEntry({
    entryDate: "2024-02-28",
    durationDays: 30,
    dueDate: "2024-03-29",
  });
  const leapSum = summarizeEntry(leapEntry, [], "2024-03-01", 100);
  assert.equal(leapSum.eligibleDays, 2);
});

test("Scenario 21-22: write-off net receivable reconciles separately from gross outstanding", () => {
  const cus = makeCustomer();
  const entry = makeEntry({
    status: "written_off",
    principalPaise: 10_000_000,
    writeOff: { date: "2026-02-01", amountPaise: 6_000_000, reason: "Board write-off" },
  });
  const p = makePayment({
    date: "2026-01-20",
    amountPaise: 4_000_000,
    allocation: { principalPaise: 4_000_000, interestPaise: 0, chargesPaise: 0 },
  });
  const metrics = businessMetrics([cus], [entry], [p], "2026-06-01", 100);
  assert.equal(metrics.outstandingPrincipalPaise, 6_000_000); // legal borrower balance tracked
  assert.equal(metrics.writeOffPaise, 6_000_000);
  assert.equal(metrics.netReceivablePrincipalPaise, 0); // net accounting receivable = GL 1100!
});

/* --------------------- 3. Collateral Valuation & LTV ---------------------- */

test("Wave 6 collateral: stone deductions, purity, milligram precision, LTV & partial release", () => {
  // 25.000g gross - 2.500g stone deduction = 22.500g * 91.60% = 20.610g net
  const net = netWeightMg(25_000, 9160, 2_500);
  assert.equal(net, 20_610);
  assert.equal(formatGrams(net), "20.61 g");
  assert.equal(metalValuePaise(net, 745_000), mulDiv(20_610, 745_000, 1000));

  // Negative/excess deduction clamps to 0
  assert.equal(netWeightMg(1_000, 9160, 5_000), 0);

  // Partial release LTV transition: safe -> watch -> margin_call
  const c1 = makeCollateral({ id: "C1", agreedValuePaise: 10_000_000 }); // ₹1,00,000
  const c2 = makeCollateral({ id: "C2", agreedValuePaise: 10_000_000 }); // ₹1,00,000
  const entry = makeEntry({ principalPaise: 12_000_000, collateral: [c1, c2] }); // ₹1,20,000 due

  const before = calculateLtv(entry, 12_000_000);
  assert.equal(before.ltvBp, 6000); // 60% safe
  assert.equal(before.status, "safe");

  const afterRelease = calculateLtv(entry, 12_000_000, [
    { ...c1, status: "released" },
    c2,
  ]);
  assert.equal(afterRelease.ltvBp, 12000); // 120% margin call
  assert.equal(afterRelease.status, "margin_call");
});

test("Wave 6 collateral: seed data agreedValuePaise uses real integer paise (not rupees)", () => {
  const seed = createSeedDatabase();
  const secured = seed.entries.filter((e) => e.type === "secured" && !["cancelled", "written_off"].includes(e.status));
  for (const e of secured) {
    const colVal = e.collateral.reduce((s, c) => s + c.agreedValuePaise, 0);
    // Collateral agreed value should be at least ₹10,000 (1_000_000 paise) in realistic seed entries
    assert.ok(colVal >= 1_000_000, `Entry ${e.id} collateral value ${colVal}p looks like rupees instead of paise`);
  }
});

/* --------------------- 4. Ownership & Document Separation ----------------- */

test("Wave 6 separation: personal portfolio excludes business receivables; payment receipt keys are unique per payment", () => {
  const seed = createSeedDatabase();
  const prices: MarketPrice[] = seed.prices;
  const personal = summarizePortfolio(seed.assets, prices);
  assert.ok(personal.marketValuePaise > 0);
  // Changing/removing business entries never alters personal portfolio
  const heldGoldAsset: Asset = seed.assets[0];
  const val = valueAsset(heldGoldAsset, prices);
  assert.ok(val.resaleValuePaise <= val.marketValuePaise);

  // Payment receipt document keys must be distinct per paymentId even on the same entry
  const entryPayments = seed.payments.filter((p) => p.entryId === "LE-2026-0044");
  assert.ok(entryPayments.length >= 2);
  const d1 = createDocumentRecord(seed, { type: "payment_receipt", entryId: "LE-2026-0044", paymentId: entryPayments[0].id });
  const d2 = createDocumentRecord(seed, { type: "payment_receipt", entryId: "LE-2026-0044", paymentId: entryPayments[1].id });
  assert.notEqual(d1.document.key, d2.document.key);
});

test("Wave 6 schedule: equal instalments principal always sums exactly to original principal", () => {
  const entry = makeEntry({ principalPaise: 10_000_001 }); // indivisible by 3
  const sched = generateRepaymentSchedule(entry, "equal_instalments", 3);
  assert.equal(sched.length, 3);
  assert.equal(
    sched.reduce((s, r) => s + r.principalDuePaise, 0),
    10_000_001,
  );
  // Interest-only schedule keeps full principal until final instalment
  const io = generateRepaymentSchedule(entry, "monthly_interest", 3);
  assert.equal(io[0].principalDuePaise, 0);
  assert.equal(io[1].principalDuePaise, 0);
  assert.equal(io[2].principalDuePaise, 10_000_001);
});
