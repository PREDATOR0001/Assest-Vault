import { daysBetween, lastNMonths, monthKey } from "@/lib/dates";
import { mulDiv, netWeightMg, metalValuePaise } from "@/lib/money";
import { summarizeEntry, type EntrySummary } from "@/lib/interest";
import type {
  Asset,
  AssetCategory,
  Customer,
  EntryStatus,
  LedgerEntry,
  MarketPrice,
  MetalKey,
  Payment,
  RateBasis,
  Workspace,
} from "@/types";

export function priceByMetal(prices: MarketPrice[], metal: MetalKey): MarketPrice | undefined {
  return prices.find((p) => p.metal === metal && !p.custom);
}

export function metalLabels(): Record<MetalKey, string> {
  return {
    gold: "Gold",
    silver: "Silver",
    platinum: "Platinum",
    copper: "Copper",
    diamond: "Diamond",
    precious_stone: "Precious stone",
    other: "Other",
  };
}

export function categoryLabels(): Record<AssetCategory, string> {
  return {
    gold: "Gold",
    silver: "Silver",
    platinum: "Platinum",
    copper: "Copper",
    jewellery: "Jewellery",
    diamond: "Diamond",
    precious_stone: "Precious stone",
    custom: "Custom",
  };
}

export interface AssetValuation {
  asset: Asset;
  netWeightMg: number;
  metallicValuePaise: number;
  marketValuePaise: number;
  resaleValuePaise: number;
  unrealizedPaise: number;
  unrealizedPctBp: number;
  metalBreakdown: {
    metal: MetalKey;
    label: string;
    netWeightMg: number;
    valuePaise: number;
    shareBp: number;
  }[];
}

export function valueComponents(
  components: Asset["components"],
  prices: MarketPrice[],
): { netWeightMg: number; valuePaise: number; breakdown: AssetValuation["metalBreakdown"] } {
  let totalNet = 0;
  let totalValue = 0;
  const byMetal = new Map<MetalKey, { net: number; value: number }>();
  for (const c of components) {
    const net = netWeightMg(c.grossWeightMg, c.purityBp);
    const price = priceByMetal(prices, c.metal)?.pricePaisePerGram ?? 0;
    const value = metalValuePaise(net, price);
    totalNet += net;
    totalValue += value;
    const cur = byMetal.get(c.metal) ?? { net: 0, value: 0 };
    byMetal.set(c.metal, { net: cur.net + net, value: cur.value + value });
  }
  const labels = metalLabels();
  const breakdown = Array.from(byMetal.entries())
    .map(([metal, v]) => ({
      metal,
      label: labels[metal],
      netWeightMg: v.net,
      valuePaise: v.value,
      shareBp: totalValue > 0 ? mulDiv(v.value, 10000, totalValue) : 0,
    }))
    .sort((a, b) => b.valuePaise - a.valuePaise);
  return { netWeightMg: totalNet, valuePaise: totalValue, breakdown };
}

export function valueAsset(asset: Asset, prices: MarketPrice[], fallbackResalePct = 9200): AssetValuation {
  const { netWeightMg: net, valuePaise: metallic, breakdown } = valueComponents(asset.components, prices);
  const marketValue =
    asset.valuationMethod === "manual" && typeof asset.manualValuePaise === "number"
      ? asset.manualValuePaise
      : metallic;
  const resalePct = asset.estimatedResalePct || fallbackResalePct;
  const resale = mulDiv(marketValue, resalePct, 10000);
  const unrealized = marketValue - asset.purchasePaise;
  return {
    asset,
    netWeightMg: net,
    metallicValuePaise: metallic,
    marketValuePaise: marketValue,
    resaleValuePaise: resale,
    unrealizedPaise: unrealized,
    unrealizedPctBp: asset.purchasePaise > 0 ? mulDiv(unrealized, 10000, asset.purchasePaise) : 0,
    metalBreakdown: breakdown,
  };
}

export interface PortfolioSummary {
  acquisitionPaise: number;
  marketValuePaise: number;
  resaleValuePaise: number;
  unrealizedPaise: number;
  realizedPaise: number;
  assetCount: number;
  goldWeightMg: number;
  silverWeightMg: number;
  goldValuePaise: number;
  silverValuePaise: number;
  otherValuePaise: number;
  valuations: AssetValuation[];
}

export function summarizePortfolio(
  assets: Asset[],
  prices: MarketPrice[],
  fallbackResalePct = 9200,
): PortfolioSummary {
  const valuations = assets.map((a) => valueAsset(a, prices, fallbackResalePct));
  const held = valuations.filter((v) => v.asset.status !== "sold");
  const sold = valuations.filter((v) => v.asset.status === "sold" && v.asset.sale);
  const acquisition = held.reduce((s, v) => s + v.asset.purchasePaise, 0);
  const market = held.reduce((s, v) => s + v.marketValuePaise, 0);
  const resale = held.reduce((s, v) => s + v.resaleValuePaise, 0);
  const realized = sold.reduce(
    (s, v) => s + ((v.asset.sale?.proceedsPaise ?? 0) - v.asset.purchasePaise),
    0,
  );
  let goldWeight = 0;
  let silverWeight = 0;
  let goldValue = 0;
  let silverValue = 0;
  let otherValue = 0;
  for (const v of held) {
    for (const b of v.metalBreakdown) {
      if (b.metal === "gold") {
        goldWeight += b.netWeightMg;
        goldValue += b.valuePaise;
      } else if (b.metal === "silver") {
        silverWeight += b.netWeightMg;
        silverValue += b.valuePaise;
      } else {
        otherValue += b.valuePaise;
      }
    }
  }
  return {
    acquisitionPaise: acquisition,
    marketValuePaise: market,
    resaleValuePaise: resale,
    unrealizedPaise: market - acquisition,
    realizedPaise: realized,
    assetCount: assets.length,
    goldWeightMg: goldWeight,
    silverWeightMg: silverWeight,
    goldValuePaise: goldValue,
    silverValuePaise: silverValue,
    otherValuePaise: otherValue,
    valuations,
  };
}

export interface PortfolioTotals {
  openCount: number;
  openPrincipalOutstandingPaise: number;
  openInterestOutstandingPaise: number;
  openChargesOutstandingPaise: number;
  openTotalDuePaise: number;
  writtenOffCount: number;
  writtenOffBalancePaise: number;
  closedResidualCount: number;
  closedResidualPaise: number;
  allEntriesTotalDuePaise: number;
}

/**
 * Single authoritative definition of portfolio receivables across Dashboard,
 * Ledger, Borrower Profiles and Reports. Separates open active dues from
 * written-off balances and closed/settled residuals so screens always agree.
 */
export function portfolioTotals(summaries: EntrySummary[]): PortfolioTotals {
  let openCount = 0;
  let openPrincipalOutstandingPaise = 0;
  let openInterestOutstandingPaise = 0;
  let openChargesOutstandingPaise = 0;
  let openTotalDuePaise = 0;
  let writtenOffCount = 0;
  let writtenOffBalancePaise = 0;
  let closedResidualCount = 0;
  let closedResidualPaise = 0;
  let allEntriesTotalDuePaise = 0;

  for (const s of summaries) {
    if (s.entry.status === "draft" || s.entry.status === "cancelled") continue;
    allEntriesTotalDuePaise += s.totalDuePaise;
    if (isOpen(s.effectiveStatus)) {
      openCount += 1;
      openPrincipalOutstandingPaise += s.outstandingPrincipalPaise;
      openInterestOutstandingPaise += s.interestOutstandingPaise;
      openChargesOutstandingPaise += s.chargesOutstandingPaise;
      openTotalDuePaise += s.totalDuePaise;
    } else if (s.entry.status === "written_off") {
      writtenOffCount += 1;
      writtenOffBalancePaise += s.entry.writeOff?.amountPaise ?? s.outstandingPrincipalPaise;
    } else if (s.entry.status === "closed" || s.entry.status === "settled") {
      if (s.totalDuePaise > 0) {
        closedResidualCount += 1;
        closedResidualPaise += s.totalDuePaise;
      }
    }
  }

  return {
    openCount,
    openPrincipalOutstandingPaise,
    openInterestOutstandingPaise,
    openChargesOutstandingPaise,
    openTotalDuePaise,
    writtenOffCount,
    writtenOffBalancePaise,
    closedResidualCount,
    closedResidualPaise,
    allEntriesTotalDuePaise,
  };
}

export interface CustomerSummary {
  customer: Customer;
  totalPrincipalPaise: number;
  principalRecoveredPaise: number;
  outstandingPrincipalPaise: number;
  interestReceivedPaise: number;
  interestOutstandingPaise: number;
  totalDuePaise: number;
  totals: PortfolioTotals;
  activeEntries: number;
  overdueEntries: number;
  closedEntries: number;
  totalEntries: number;
  entries: EntrySummary[];
  lastPaymentDate?: string;
}

const OPEN_STATUSES: EntryStatus[] = ["active", "partially_recovered", "overdue", "at_risk", "reopened"];

export function isOpen(status: EntryStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

export function summarizeCustomer(
  customer: Customer,
  entries: LedgerEntry[],
  payments: Payment[],
  asOfISO: string,
  overdueRateBp = 0,
  overdueRateBasis: RateBasis = "monthly",
): CustomerSummary {
  const own = entries.filter((e) => e.customerId === customer.id && e.status !== "cancelled");
  const summaries = own.map((e) => summarizeEntry(e, payments, asOfISO, overdueRateBp, overdueRateBasis));
  // Drafts are not disbursed yet, so they must not add to money totals.
  const counted = summaries.filter((x) => x.entry.status !== "draft");
  const totals = portfolioTotals(counted);
  const ownPayments = payments.filter(
    (p) => p.customerId === customer.id && p.status === "posted" && (p.kind ?? "receipt") === "receipt",
  );
  const lastPaymentDate = ownPayments
    .map((p) => p.date)
    .sort()
    .at(-1);
  return {
    customer,
    totalPrincipalPaise: counted.reduce((s, x) => s + x.principalPaise, 0),
    principalRecoveredPaise: counted.reduce((s, x) => s + x.principalRecoveredPaise, 0),
    outstandingPrincipalPaise: totals.openPrincipalOutstandingPaise,
    interestReceivedPaise: counted.reduce((s, x) => s + x.interestReceivedPaise, 0),
    interestOutstandingPaise: totals.openInterestOutstandingPaise,
    totalDuePaise: totals.openTotalDuePaise,
    totals,
    activeEntries: totals.openCount,
    overdueEntries: summaries.filter((x) => x.isOverdue).length,
    closedEntries: summaries.filter((x) =>
      ["closed", "settled", "written_off"].includes(x.entry.status),
    ).length,
    totalEntries: summaries.length,
    entries: summaries.sort((a, b) => b.entry.entryDate.localeCompare(a.entry.entryDate)),
    lastPaymentDate,
  };
}

export function summarizeCustomers(
  customers: Customer[],
  entries: LedgerEntry[],
  payments: Payment[],
  asOfISO: string,
  overdueRateBp = 0,
  overdueRateBasis: RateBasis = "monthly",
): CustomerSummary[] {
  return customers.map((c) => summarizeCustomer(c, entries, payments, asOfISO, overdueRateBp, overdueRateBasis));
}

export interface BusinessMetrics {
  totalPrincipalPaise: number;
  principalRecoveredPaise: number;
  outstandingPrincipalPaise: number;
  netReceivablePrincipalPaise: number;
  interestEarnedPaise: number;
  interestOutstandingPaise: number;
  chargesCollectedPaise: number;
  nonCashAdjustmentsPaise: number;
  overdueAmountPaise: number;
  atRiskExposurePaise: number;
  writeOffPaise: number;
  activeCustomers: number;
  activeEntries: number;
  closedEntries: number;
  totalDuePaise: number;
  securedPrincipalPaise: number;
  unsecuredPrincipalPaise: number;
  totals: PortfolioTotals;
  summaries: EntrySummary[];
}

export function businessMetrics(
  customers: Customer[],
  entries: LedgerEntry[],
  payments: Payment[],
  asOfISO: string,
  overdueRateBp = 0,
  overdueRateBasis: RateBasis = "monthly",
): BusinessMetrics {
  const valid = entries.filter((e) => !["draft", "cancelled"].includes(e.status));
  const summaries = valid.map((e) => summarizeEntry(e, payments, asOfISO, overdueRateBp, overdueRateBasis));
  const openSummaries = summaries.filter((s) => isOpen(s.effectiveStatus));
  const activeCustomerIds = new Set(openSummaries.map((s) => s.entry.customerId));
  const overdue = summaries.filter((s) => s.isOverdue);
  const atRisk = summaries.filter((s) => s.effectiveStatus === "at_risk" && s.entry.status !== "written_off");
  const writeOff = valid.reduce((s, e) => s + (e.writeOff?.amountPaise ?? 0), 0);
  const postedReceipts = payments.filter((p) => p.status === "posted" && (p.kind ?? "receipt") === "receipt");
  const postedAdjustments = payments.filter((p) => p.status === "posted" && p.kind === "adjustment");
  const validIds = new Set(valid.map((e) => e.id));
  const interestEarnedCash = postedReceipts
    .filter((p) => validIds.has(p.entryId))
    .reduce((s, p) => s + p.allocation.interestPaise, 0);
  const chargesCollectedCash = postedReceipts
    .filter((p) => validIds.has(p.entryId))
    .reduce((s, p) => s + p.allocation.chargesPaise, 0);
  const nonCashAdjustments = postedAdjustments
    .filter((p) => validIds.has(p.entryId))
    .reduce((s, p) => s + p.amountPaise, 0);
  const totals = portfolioTotals(summaries);
  const netReceivablePrincipal = summaries.reduce(
    (s, x) => s + Math.max(0, x.outstandingPrincipalPaise - (x.entry.writeOff?.amountPaise ?? 0)),
    0,
  );
  return {
    totalPrincipalPaise: summaries.reduce((s, x) => s + x.principalPaise, 0),
    principalRecoveredPaise: summaries.reduce((s, x) => s + x.principalRecoveredPaise, 0),
    // Legacy gross legal borrower balances (includes written-off; use `totals.open*` for UI parity).
    outstandingPrincipalPaise: summaries.reduce((s, x) => s + x.outstandingPrincipalPaise, 0),
    netReceivablePrincipalPaise: netReceivablePrincipal,
    interestEarnedPaise: interestEarnedCash,
    interestOutstandingPaise: summaries.reduce((s, x) => s + x.interestOutstandingPaise, 0),
    chargesCollectedPaise: chargesCollectedCash,
    nonCashAdjustmentsPaise: nonCashAdjustments,
    overdueAmountPaise: overdue.reduce((s, x) => s + x.totalDuePaise, 0),
    atRiskExposurePaise: atRisk.reduce((s, x) => s + x.outstandingPrincipalPaise, 0),
    writeOffPaise: writeOff,
    activeCustomers: customers.filter((c) => activeCustomerIds.has(c.id) && c.status === "active").length,
    activeEntries: totals.openCount,
    closedEntries: summaries.filter((s) =>
      ["closed", "settled", "written_off"].includes(s.entry.status),
    ).length,
    totalDuePaise: summaries.reduce((s, x) => s + x.totalDuePaise, 0),
    securedPrincipalPaise: summaries
      .filter((s) => s.entry.type === "secured")
      .reduce((s, x) => s + x.principalPaise, 0),
    unsecuredPrincipalPaise: summaries
      .filter((s) => s.entry.type === "unsecured")
      .reduce((s, x) => s + x.principalPaise, 0),
    totals,
    summaries,
  };
}

export function monthlyBusinessSeries(entries: LedgerEntry[], payments: Payment[], months = 6) {
  const buckets = lastNMonths(months);
  return buckets.map((b) => {
    const disbursed = entries
      .filter((e) => !["draft", "cancelled"].includes(e.status))
      .filter((e) => e.entryDate >= b.start && e.entryDate <= b.end)
      .reduce((s, e) => s + e.principalPaise, 0);
    const monthPayments = payments.filter(
      (p) => p.status === "posted" && (p.kind ?? "receipt") === "receipt" && p.date >= b.start && p.date <= b.end,
    );
    return {
      key: b.key,
      month: b.label,
      disbursedPaise: disbursed,
      principalRecoveredPaise: monthPayments.reduce((s, p) => s + p.allocation.principalPaise, 0),
      interestCollectedPaise: monthPayments.reduce((s, p) => s + p.allocation.interestPaise, 0),
    };
  });
}

export function portfolioSeries(
  assets: Asset[],
  prices: MarketPrice[],
  months = 6,
): { month: string; valuePaise: number; costPaise: number; key: string }[] {
  const buckets = lastNMonths(months);
  return buckets.map((b) => {
    let value = 0;
    let cost = 0;
    for (const asset of assets) {
      if (asset.purchaseDate > b.end) continue;
      if (asset.sale && asset.sale.date <= b.end) continue;
      let assetValue = 0;
      for (const c of asset.components) {
        const price = priceByMetal(prices, c.metal);
        if (!price) continue;
        const candidates = price.history.filter((h) => h.date <= b.end);
        const rate = (candidates.at(-1)?.pricePaisePerGram ?? price.pricePaisePerGram);
        assetValue += metalValuePaise(netWeightMg(c.grossWeightMg, c.purityBp), rate);
      }
      if (asset.valuationMethod === "manual" && asset.manualValuePaise) {
        assetValue = asset.manualValuePaise;
      }
      value += assetValue;
      cost += asset.purchasePaise;
    }
    return { key: b.key, month: b.label, valuePaise: value, costPaise: cost };
  });
}

export function topOverdueEntries(summaries: EntrySummary[], limit = 5): EntrySummary[] {
  return summaries
    .filter((s) => s.isOverdue)
    .sort((a, b) => b.overdueDays - a.overdueDays)
    .slice(0, limit);
}

export function upcomingDueEntries(
  summaries: EntrySummary[],
  asOfISO: string,
  withinDays = 30,
): EntrySummary[] {
  return summaries
    .filter((s) => isOpen(s.effectiveStatus) && s.totalDuePaise > 0)
    .filter((s) => {
      const d = s.entry.terms.dueDate;
      if (d < asOfISO) return false;
      return daysBetween(asOfISO, d) <= withinDays;
    })
    .sort((a, b) => a.entry.terms.dueDate.localeCompare(b.entry.terms.dueDate));
}

export function workspaceLabel(workspace: Workspace): string {
  return workspace === "business" ? "Business" : "Personal";
}

export function monthlyPaymentSeries(payments: Payment[], months = 6) {
  const buckets = lastNMonths(months);
  return buckets.map((b) => {
    const list = payments.filter((p) => p.status === "posted" && p.date >= b.start && p.date <= b.end);
    return {
      key: b.key,
      month: b.label,
      totalPaise: list.reduce((s, p) => s + p.amountPaise, 0),
      count: list.length,
    };
  });
}

export function entriesByMonthKey(entries: LedgerEntry[]): Record<string, LedgerEntry[]> {
  const map: Record<string, LedgerEntry[]> = {};
  for (const e of entries) {
    const key = monthKey(e.entryDate);
    (map[key] ??= []).push(e);
  }
  return map;
}
