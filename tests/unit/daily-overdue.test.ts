import { test } from "node:test";
import assert from "node:assert/strict";

import { calculateInterest } from "@/lib/interest";

test("overdue penalty supports both monthly (default) and daily basis accurately", () => {
  // ₹1,00,000 = 10,000,000 paise, 10 overdue days after due date + grace.
  const monthly = calculateInterest({
    principalPaise: 10_000_000,
    rateBp: 0,
    rateBasis: "monthly",
    method: "actual_days_30",
    startDate: "2027-01-01",
    dueDate: "2027-01-10",
    graceDays: 0,
    asOfDate: "2027-01-20",
    durationDays: 9,
    overdueRateBp: 300, // 3% per month
    overdueRateBasis: "monthly",
  });
  // 100000 * 3% * (10 / 30) = ₹1,000 = 100,000 paise
  assert.equal(monthly.overdueDays, 10);
  assert.equal(monthly.overdueInterestPaise, 100_000);

  const daily = calculateInterest({
    principalPaise: 10_000_000,
    rateBp: 0,
    rateBasis: "monthly",
    method: "actual_days_30",
    startDate: "2027-01-01",
    dueDate: "2027-01-10",
    graceDays: 0,
    asOfDate: "2027-01-20",
    durationDays: 9,
    overdueRateBp: 50, // 0.50% per day
    overdueRateBasis: "daily",
  });
  // 100000 * 0.50% * 10 = ₹5,000 = 500,000 paise
  assert.equal(daily.overdueDays, 10);
  assert.equal(daily.overdueInterestPaise, 500_000);

  // Omitting overdueRateBasis defaults to monthly (backward compatible).
  const defaultBasis = calculateInterest({
    principalPaise: 10_000_000,
    rateBp: 0,
    rateBasis: "monthly",
    method: "actual_days_30",
    startDate: "2027-01-01",
    dueDate: "2027-01-10",
    graceDays: 0,
    asOfDate: "2027-01-20",
    durationDays: 9,
    overdueRateBp: 300,
  });
  assert.equal(defaultBasis.overdueInterestPaise, 100_000);
});
