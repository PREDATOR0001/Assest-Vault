/** Decimal-safe money helpers. All amounts are integer paise. */

export const PAISE_PER_RUPEE = 100;

export function roundHalfUp(numerator: number | bigint, denominator: number | bigint): number {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  if (d === BigInt(0)) return 0;
  const negative = n < BigInt(0);
  const abs = negative ? -n : n;
  const q = (abs * BigInt(2) + d) / (d * BigInt(2));
  return Number(negative ? -q : q);
}

/** Multiply two integers and divide by a third, rounding half up. */
export function mulDiv(a: number, b: number, c: number): number {
  return roundHalfUp(BigInt(a) * BigInt(b), c);
}

/** Parse a fixed-point decimal string into integer minor units without float math. */
function parseScaledInt(raw: string, decimals: number): number | null {
  const m = new RegExp(`^(-?)(\\d*)(?:\\.(\\d{0,${decimals}}))?$`).exec(raw);
  if (!m) return null;
  const [, sign, intPart, fracPart = ""] = m;
  if (intPart === "" && fracPart === "") return null;
  const whole = intPart === "" ? BigInt(0) : BigInt(intPart);
  const scale = BigInt(10) ** BigInt(decimals);
  const frac = BigInt(fracPart.padEnd(decimals, "0"));
  const total = whole * scale + frac;
  const signed = sign === "-" ? -total : total;
  const asNum = Number(signed);
  if (!Number.isSafeInteger(asNum)) return null;
  return asNum === 0 ? 0 : asNum;
}

/** Parse a rupee string ("1,250.50") to integer paise, or null. */
export function parseRupeesToPaise(value: string | number): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value * PAISE_PER_RUPEE);
    return rounded === 0 ? 0 : rounded;
  }
  const cleaned = value.replace(/[₹,\s]/g, "");
  return parseScaledInt(cleaned, 2);
}

export function paiseToRupeeInput(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / PAISE_PER_RUPEE);
  const rest = abs % PAISE_PER_RUPEE;
  return rest === 0 ? `${sign}${rupees}` : `${sign}${rupees}.${String(rest).padStart(2, "0")}`;
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const inr2 = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format paise as Indian rupees. Whole rupees by default. */
export function formatPaise(paise: number, opts: { decimals?: boolean } = {}): string {
  const rupees = paise / PAISE_PER_RUPEE;
  if (opts.decimals) return inr2.format(rupees);
  return inr.format(rupees);
}

export function formatRupeesShort(paise: number): string {
  const rupees = paise / PAISE_PER_RUPEE;
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? "-" : "";
  if (abs >= 1_00_00_000) return `${sign}₹${(abs / 1_00_00_000).toFixed(2)} Cr`;
  if (abs >= 1_00_000) return `${sign}₹${(abs / 1_00_000).toFixed(2)} L`;
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(1)}K`;
  return `${sign}₹${abs.toFixed(0)}`;
}

export function formatSignedPaise(paise: number): string {
  if (paise > 0) return `+${formatPaise(paise)}`;
  if (paise < 0) return `−${formatPaise(Math.abs(paise))}`;
  return formatPaise(0);
}

/** Rate basis points to a display percent, e.g. 250 -> "2.50". */
export function formatRateBp(bp: number): string {
  return (bp / 100).toFixed(2);
}

/** Parse "2.5" percent to basis points. */
export function parseRateToBp(value: string): number | null {
  const cleaned = value.replace(/[%\s]/g, "");
  if (cleaned.startsWith("-")) return null;
  return parseScaledInt(cleaned, 2);
}

export const MG_PER_GRAM = 1000;

/** Parse grams ("10.5") to milligrams. */
export function parseGramsToMg(value: string): number | null {
  const cleaned = value.replace(/[,\s]/g, "");
  if (cleaned.startsWith("-")) return null;
  return parseScaledInt(cleaned, 3);
}

export function mgToGramInput(mg: number): string {
  const grams = mg / MG_PER_GRAM;
  return Number.isInteger(grams) ? String(grams) : grams.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

export function formatGrams(mg: number, decimals = 3): string {
  const value = mg / MG_PER_GRAM;
  return `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: decimals }).format(value)} g`;
}

/** Net metal weight in milligrams: (gross - deduction) × purity / 100. */
export function netWeightMg(grossMg: number, purityBp: number, deductionMg = 0): number {
  const effectiveGross = Math.max(0, grossMg - Math.max(0, deductionMg));
  return mulDiv(effectiveGross, purityBp, 10000);
}

/** Value of a net weight at a price per gram, rounded to paise. */
export function metalValuePaise(netMg: number, pricePaisePerGram: number): number {
  return mulDiv(netMg, pricePaisePerGram, 1000);
}

/** Parse a percent string to basis points. */
export function parsePercentToBp(value: string): number | null {
  const cleaned = value.replace(/[%\s]/g, "");
  if (cleaned.startsWith("-")) return null;
  return parseScaledInt(cleaned, 2);
}

export function formatPercent(bp: number, decimals = 2): string {
  return `${(bp / 100).toFixed(decimals)}%`;
}
