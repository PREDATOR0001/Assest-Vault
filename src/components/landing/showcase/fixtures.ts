/**
 * Strictly synthetic, illustrative showcase fixtures for the public landing page
 * and the client-only /demo sandbox.
 *
 * Intentionally distinct from src/services/mock-data.ts and never connected to
 * PostgreSQL, authentication, or any real customer record.
 */

export interface DemoVaultAsset {
  id: string;
  name: string;
  category: string;
  purity: string;
  grossWeightG: string;
  netWeightG: string;
  purchaseDate: string;
  purchaseCostInr: number;
  estimatedValueInr: number;
  photo: string;
  docs: string[];
  notes: string;
  status: "In Vault" | "Insured";
}

export const DEMO_VAULT_ASSETS: DemoVaultAsset[] = [
  {
    id: "PV-EX-01",
    name: "Heritage Temple Necklace",
    category: "Gold Jewellery",
    purity: "22K · 91.6%",
    grossWeightG: "48.60 g",
    netWeightG: "44.52 g",
    purchaseDate: "14 Nov 2022",
    purchaseCostInr: 268000,
    estimatedValueInr: 364000,
    photo: "/landing/vault-necklace.jpg",
    docs: ["Purchase Invoice", "Ownership Certificate"],
    notes: "Family heirloom piece stored in home safe locker.",
    status: "In Vault",
  },
  {
    id: "PV-EX-02",
    name: "Paired Solid Gold Bangles",
    category: "Gold Jewellery",
    purity: "22K · 91.6%",
    grossWeightG: "32.40 g",
    netWeightG: "29.68 g",
    purchaseDate: "03 Mar 2024",
    purchaseCostInr: 204000,
    estimatedValueInr: 242500,
    photo: "/landing/vault-bangles.jpg",
    docs: ["Purchase Invoice", "Valuation Certificate"],
    notes: "BIS hallmarked pair. Front & hallmark photos attached.",
    status: "Insured",
  },
  {
    id: "PV-EX-03",
    name: "Lotus Bullion Coin Set (×3)",
    category: "Gold Coins",
    purity: "24K · 99.9%",
    grossWeightG: "24.00 g",
    netWeightG: "23.98 g",
    purchaseDate: "19 Aug 2023",
    purchaseCostInr: 146500,
    estimatedValueInr: 196800,
    photo: "/landing/vault-coins.jpg",
    docs: ["Assay Card", "Purchase Invoice"],
    notes: "Three 8 g minted coins held separately from lending custody.",
    status: "In Vault",
  },
  {
    id: "PV-EX-04",
    name: "Solitaire Keepsake Ring",
    category: "Ring & Diamond",
    purity: "18K · 75.0%",
    grossWeightG: "6.80 g",
    netWeightG: "5.10 g",
    purchaseDate: "22 Jan 2025",
    purchaseCostInr: 98000,
    estimatedValueInr: 112000,
    photo: "/landing/vault-ring.jpg",
    docs: ["Purchase Invoice", "Grading Note"],
    notes: "Personal keepsake with stone certificate stored privately.",
    status: "Insured",
  },
];

export interface DemoLoanRecord {
  id: string;
  borrowerName: string;
  borrowerCode: string;
  city: string;
  startDate: string;
  dueDate: string;
  principalInr: number;
  monthlyRatePct: number;
  accruedInterestInr: number;
  repaidInr: number;
  outstandingInr: number;
  collateralTitle: string;
  collateralValueInr: number;
  status: "Active" | "Partially Repaid" | "Settled" | "Overdue";
  payments: {
    receiptNo: string;
    date: string;
    amountInr: number;
    method: string;
    split: string;
  }[];
}

export const DEMO_LOANS: DemoLoanRecord[] = [
  {
    id: "LN-EX-104",
    borrowerName: "Aarav Deshmukh",
    borrowerCode: "BR-EX-014",
    city: "Pune",
    startDate: "12 Sep 2026",
    dueDate: "12 Mar 2027",
    principalInr: 180000,
    monthlyRatePct: 1.75,
    accruedInterestInr: 10500,
    repaidInr: 45500,
    outstandingInr: 145000,
    collateralTitle: "22K Gold Link Chain (34.20 g gross)",
    collateralValueInr: 234500,
    status: "Partially Repaid",
    payments: [
      { receiptNo: "RCP-EX-041", date: "14 Nov 2026", amountInr: 25500, method: "Bank transfer", split: "₹20,000 principal · ₹5,500 interest" },
      { receiptNo: "RCP-EX-032", date: "15 Oct 2026", amountInr: 20000, method: "UPI", split: "₹15,000 principal · ₹5,000 interest" },
    ],
  },
  {
    id: "LN-EX-109",
    borrowerName: "Meera Iyer",
    borrowerCode: "BR-EX-019",
    city: "Chennai",
    startDate: "04 Nov 2026",
    dueDate: "04 May 2027",
    principalInr: 120000,
    monthlyRatePct: 1.5,
    accruedInterestInr: 3600,
    repaidInr: 0,
    outstandingInr: 123600,
    collateralTitle: "22K Paired Gold Bangles (22.80 g gross)",
    collateralValueInr: 158000,
    status: "Active",
    payments: [],
  },
  {
    id: "LN-EX-098",
    borrowerName: "Rohan Kulkarni",
    borrowerCode: "BR-EX-009",
    city: "Bengaluru",
    startDate: "10 May 2026",
    dueDate: "10 Nov 2026",
    principalInr: 95000,
    monthlyRatePct: 1.5,
    accruedInterestInr: 8550,
    repaidInr: 103550,
    outstandingInr: 0,
    collateralTitle: "24K Gold Coins (16.00 g gross) — Released",
    collateralValueInr: 128000,
    status: "Settled",
    payments: [
      { receiptNo: "RCP-EX-038", date: "08 Nov 2026", amountInr: 68550, method: "Bank transfer", split: "₹65,000 principal · ₹3,550 interest" },
      { receiptNo: "RCP-EX-021", date: "11 Aug 2026", amountInr: 35000, method: "Cash", split: "₹30,000 principal · ₹5,000 interest" },
    ],
  },
  {
    id: "LN-EX-091",
    borrowerName: "Neha Verma",
    borrowerCode: "BR-EX-004",
    city: "Jaipur",
    startDate: "02 Jun 2026",
    dueDate: "02 Dec 2026",
    principalInr: 75000,
    monthlyRatePct: 2.0,
    accruedInterestInr: 9000,
    repaidInr: 6000,
    outstandingInr: 78000,
    collateralTitle: "22K Gold Ring & Chain (14.60 g gross)",
    collateralValueInr: 99800,
    status: "Overdue",
    payments: [
      { receiptNo: "RCP-EX-019", date: "04 Sep 2026", amountInr: 6000, method: "Cash", split: "₹6,000 interest" },
    ],
  },
];

export interface DemoCollateralItem {
  id: string;
  name: string;
  category: string;
  linkedLoanId: string;
  borrowerName: string;
  grossWeightG: number;
  stoneDeductionG: number;
  netWeightG: number;
  purityLabel: string;
  valuationInr: number;
  custodyStatus: "In Custody" | "Released";
  photo: string;
}

export const DEMO_COLLATERAL: DemoCollateralItem[] = [
  {
    id: "COL-EX-21",
    name: "22K Gold Link Chain",
    category: "Chains",
    linkedLoanId: "LN-EX-104",
    borrowerName: "Aarav Deshmukh",
    grossWeightG: 34.2,
    stoneDeductionG: 0.4,
    netWeightG: 30.96,
    purityLabel: "22K · 91.6%",
    valuationInr: 234500,
    custodyStatus: "In Custody",
    photo: "/landing/collateral-chain.jpg",
  },
  {
    id: "COL-EX-24",
    name: "Paired Gold Bangles",
    category: "Bangles",
    linkedLoanId: "LN-EX-109",
    borrowerName: "Meera Iyer",
    grossWeightG: 22.8,
    stoneDeductionG: 0.0,
    netWeightG: 20.88,
    purityLabel: "22K · 91.6%",
    valuationInr: 158000,
    custodyStatus: "In Custody",
    photo: "/landing/vault-bangles.jpg",
  },
  {
    id: "COL-EX-17",
    name: "24K Bullion Coins (×2)",
    category: "Coins",
    linkedLoanId: "LN-EX-098",
    borrowerName: "Rohan Kulkarni",
    grossWeightG: 16.0,
    stoneDeductionG: 0.0,
    netWeightG: 15.98,
    purityLabel: "24K · 99.9%",
    valuationInr: 128000,
    custodyStatus: "Released",
    photo: "/landing/vault-coins.jpg",
  },
  {
    id: "COL-EX-12",
    name: "18K Solitaire Ring",
    category: "Rings",
    linkedLoanId: "LN-EX-091",
    borrowerName: "Neha Verma",
    grossWeightG: 6.4,
    stoneDeductionG: 0.5,
    netWeightG: 4.43,
    purityLabel: "18K · 75.0%",
    valuationInr: 68500,
    custodyStatus: "In Custody",
    photo: "/landing/vault-ring.jpg",
  },
];

export const DEMO_GENERATED_DOCS = [
  {
    code: "RCP-EX-041",
    title: "Payment Receipt",
    subtitle: "Interest & principal allocation",
    meta: "LN-EX-104 · Aarav Deshmukh · ₹25,500",
    tag: "Rev 1 · PDF",
  },
  {
    code: "SUB-EX-104",
    title: "Submission Slip",
    subtitle: "Collateral deposit & loan terms",
    meta: "22K Link Chain · 34.20 g gross",
    tag: "Rev 1 · PDF",
  },
  {
    code: "CLR-EX-098",
    title: "Clearance Slip",
    subtitle: "Settlement & collateral release",
    meta: "LN-EX-098 · Rohan Kulkarni · Released",
    tag: "Rev 1 · PDF",
  },
  {
    code: "STM-EX-014",
    title: "Customer Statement",
    subtitle: "Full borrower account history",
    meta: "All facilities & posted receipts",
    tag: "Rev 2 · PDF",
  },
  {
    code: "OUT-EX-Q4",
    title: "Outstanding Statement",
    subtitle: "Open principal, interest & charges",
    meta: "3 open facilities · As of today",
    tag: "Rev 1 · PDF",
  },
  {
    code: "INV-EX-COL",
    title: "Collateral Inventory",
    subtitle: "Items currently held in custody",
    meta: "3 items · Tracked separately",
    tag: "Rev 1 · PDF",
  },
];

export const DEMO_ATTACHMENTS = [
  {
    title: "Purchase Invoice",
    detail: "Store bill attached to Personal Vault asset",
    format: "PDF / JPG",
  },
  {
    title: "Ownership Certificate",
    detail: "Stored privately outside public web paths",
    format: "PDF / PNG",
  },
  {
    title: "Valuation Certificate",
    detail: "Independent appraisal & hallmark evidence",
    format: "PDF / WEBP",
  },
];

export const DEMO_SERIES_PERSONAL = [
  { month: "Jul", value: 780000, cost: 690000 },
  { month: "Aug", value: 805000, cost: 705000 },
  { month: "Sep", value: 832000, cost: 716500 },
  { month: "Oct", value: 864000, cost: 716500 },
  { month: "Nov", value: 889000, cost: 716500 },
  { month: "Dec", value: 915300, cost: 716500 },
];

export const DEMO_SERIES_LENDING = [
  { month: "Jul", value: 245000, cost: 18500 },
  { month: "Aug", value: 290000, cost: 24200 },
  { month: "Sep", value: 365000, cost: 31500 },
  { month: "Oct", value: 390000, cost: 39800 },
  { month: "Nov", value: 346600, cost: 48600 },
  { month: "Dec", value: 346600, cost: 54100 },
];

export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}
