/**
 * MOCK DATA ONLY.
 * This module seeds a local, browser-held demo database. It is not connected to
 * PostgreSQL or any server. Every write happens in memory / localStorage.
 */

import { addDays, todayISO } from "@/lib/dates";
import { formatRateBp } from "@/lib/money";
import type {
  Asset,
  AssetCategory,
  BusinessProfile,
  CollateralItem,
  Customer,
  Database,
  DocumentRecord,
  EntryStatus,
  EntryType,
  InterestMethod,
  LedgerEntry,
  MaterialComponent,
  MarketPrice,
  MetalKey,
  Payment,
  PaymentMethod,
  PriceAlert,
  RateBasis,
} from "@/types";

const TODAY = todayISO();
const NOW = new Date().toISOString();

export function daysAgo(n: number): string {
  return addDays(TODAY, -n);
}

function isoAtDaysAgo(n: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString();
}

let componentCounter = 0;
function comp(metal: MetalKey, label: string, grossGrams: number, purityBp: number): MaterialComponent {
  componentCounter += 1;
  return {
    id: `MC-${String(componentCounter).padStart(4, "0")}`,
    metal,
    label,
    grossWeightMg: Math.round(grossGrams * 1000),
    purityBp,
  };
}

let collateralCounter = 0;
function collateral(cfg: {
  name: string;
  category: AssetCategory;
  description: string;
  components: MaterialComponent[];
  agreedValuePaise: number;
  condition?: CollateralItem["condition"];
  status?: CollateralItem["status"];
  submittedAgo: number;
  releasedAgo?: number;
}): CollateralItem {
  collateralCounter += 1;
  return {
    id: `COL-${String(collateralCounter).padStart(4, "0")}`,
    name: cfg.name,
    category: cfg.category,
    description: cfg.description,
    components: cfg.components,
    agreedValuePaise: cfg.agreedValuePaise,
    condition: cfg.condition ?? "good",
    photoCount: 1,
    status: cfg.status ?? "in_custody",
    submittedAt: daysAgo(cfg.submittedAgo),
    releasedAt: cfg.releasedAgo != null ? daysAgo(cfg.releasedAgo) : undefined,
  };
}

const customers: Customer[] = [
  {
    id: "CUS-0001",
    code: "CUS-0001",
    fullName: "Ramesh Kumar",
    mobile: "+91 98765 43210",
    address: "24, Gandhi Bazaar, Jayanagar, Bengaluru 560004",
    idType: "aadhaar",
    idNumber: "XXXX XXXX 4821",
    notes: "Long-standing customer. Refers new business regularly.",
    registeredAt: daysAgo(920),
    status: "active",
  },
  {
    id: "CUS-0002",
    code: "CUS-0002",
    fullName: "Sunita Devi",
    mobile: "+91 98220 11864",
    address: "Flat 3B, Shanti Apartments, MG Road, Pune 411001",
    idType: "pan",
    idNumber: "XXXXX 3921 F",
    notes: "Prefers cash payments at the branch.",
    registeredAt: daysAgo(760),
    status: "active",
  },
  {
    id: "CUS-0003",
    code: "CUS-0003",
    fullName: "Arjun Patel",
    mobile: "+91 99001 74532",
    address: "17, Ashram Road, Navrangpura, Ahmedabad 380009",
    idType: "aadhaar",
    idNumber: "XXXX XXXX 9017",
    notes: "Jewellery business owner. Secured facilities only.",
    registeredAt: daysAgo(640),
    status: "active",
  },
  {
    id: "CUS-0004",
    code: "CUS-0004",
    fullName: "Farhan Ali",
    mobile: "+91 97411 20384",
    address: "5/2, Park Street, Kolkata 700016",
    idType: "voter",
    idNumber: "WB/04/186/920",
    notes: "",
    registeredAt: daysAgo(410),
    status: "active",
  },
  {
    id: "CUS-0005",
    code: "CUS-0005",
    fullName: "Lakshmi Traders",
    mobile: "+91 94441 55820",
    address: "Old Market Compound, Trivandrum 695001",
    idType: "pan",
    idNumber: "XXXXX 7712 K",
    notes: "Trade advance against gold stock. Accounts contact: Meena Lakshmi.",
    registeredAt: daysAgo(1050),
    status: "active",
  },
  {
    id: "CUS-0006",
    code: "CUS-0006",
    fullName: "Deepak Sharma",
    mobile: "+91 98110 67432",
    address: "112, Karol Bagh, New Delhi 110005",
    idType: "aadhaar",
    idNumber: "XXXX XXXX 3374",
    notes: "Written-off balance on loan against copper utensils.",
    registeredAt: daysAgo(870),
    status: "inactive",
  },
  {
    id: "CUS-0007",
    code: "CUS-0007",
    fullName: "Priya Nair",
    mobile: "+91 98470 12209",
    address: "Villa 9, Kakkanad, Kochi 682030",
    idType: "other",
    idNumber: "Passport XXXXXXX",
    notes: "Salary-backed, monthly repayment preference.",
    registeredAt: daysAgo(290),
    status: "active",
  },
  {
    id: "CUS-0008",
    code: "CUS-0008",
    fullName: "Mohan Reddy",
    mobile: "+91 91004 88317",
    address: "Plot 42, Banjara Hills, Hyderabad 500034",
    idType: "aadhaar",
    idNumber: "XXXX XXXX 7715",
    notes: "",
    registeredAt: daysAgo(500),
    status: "active",
  },
  {
    id: "CUS-0009",
    code: "CUS-0009",
    fullName: "Kavita Joshi",
    mobile: "+91 98231 90018",
    address: "7, FC Road, Shivajinagar, Pune 411004",
    idType: "pan",
    idNumber: "XXXXX 2244 L",
    notes: "Closed all facilities in 2025.",
    registeredAt: daysAgo(1200),
    status: "inactive",
  },
  {
    id: "CUS-0010",
    code: "CUS-0010",
    fullName: "Imran Sheikh",
    mobile: "+91 96320 44771",
    address: "8, Residency Road, Bengaluru 560025",
    idType: "aadhaar",
    idNumber: "XXXX XXXX 6142",
    notes: "",
    registeredAt: daysAgo(210),
    status: "active",
  },
];

interface EntrySeed {
  id: string;
  customerId: string;
  type: EntryType;
  principalPaise: number;
  rateBp: number;
  rateBasis?: RateBasis;
  method?: InterestMethod;
  durationDays: number;
  entryDaysAgo: number;
  graceDays?: number;
  charges?: number;
  notes?: string;
  status: EntryStatus;
  collateral?: CollateralItem[];
  createdAt?: string;
  closureDaysAgo?: number;
  closureReason?: string;
  reopenedDaysAgo?: number;
  reopeningReason?: string;
  writeOff?: { daysAgo: number; amountPaise: number; reason: string };
}

let historyCounter = 0;
function historyEvent(at: string, field: string, from: string, to: string, reason?: string) {
  historyCounter += 1;
  return {
    id: `HIST-${String(historyCounter).padStart(5, "0")}`,
    at,
    actor: "A. Menon",
    field,
    from,
    to,
    reason,
  };
}

function buildEntry(seed: EntrySeed): LedgerEntry {
  const entryDate = daysAgo(seed.entryDaysAgo);
  const dueDate = addDays(entryDate, seed.durationDays);
  const createdAt = seed.createdAt ?? isoAtDaysAgo(seed.entryDaysAgo, 11);
  const closures = [];
  if (seed.closureDaysAgo != null) {
    closures.push({
      at: isoAtDaysAgo(seed.closureDaysAgo, 16),
      by: "A. Menon",
      reason: seed.closureReason ?? "Facility settled in full.",
      priorStatus: "active" as EntryStatus,
      archivedInterestPaise: 0,
      archivedPrincipalPaise: 0,
    });
  }
  const reopenings = [];
  if (seed.reopenedDaysAgo != null) {
    reopenings.push({
      at: isoAtDaysAgo(seed.reopenedDaysAgo, 12),
      by: "A. Menon",
      reason: seed.reopeningReason ?? "Customer requested revised terms.",
    });
  }
  const history = [
    historyEvent(createdAt, "Entry", "—", "Created"),
    ...closures.map((c) =>
      historyEvent(c.at, "Status", "Active", "Closed", c.reason),
    ),
    ...reopenings.map((r) =>
      historyEvent(r.at, "Status", "Closed", "Reopened", r.reason),
    ),
  ];
  return {
    id: seed.id,
    customerId: seed.customerId,
    type: seed.type,
    entryDate,
    principalPaise: seed.principalPaise,
    rateBp: seed.rateBp,
    rateBasis: seed.rateBasis ?? "monthly",
    interestMethod: seed.method ?? "actual_days_30",
    durationDays: seed.durationDays,
    dueDate,
    graceDays: seed.graceDays ?? 5,
    additionalChargesPaise: seed.charges ?? 0,
    notes: seed.notes ?? "",
    status: seed.status,
    collateral: seed.collateral ?? [],
    terms: {
      principalPaise: seed.principalPaise,
      rateBp: seed.rateBp,
      rateBasis: seed.rateBasis ?? "monthly",
      interestMethod: seed.method ?? "actual_days_30",
      durationDays: seed.durationDays,
      dueDate,
      graceDays: seed.graceDays ?? 5,
      additionalChargesPaise: seed.charges ?? 0,
      recordedAt: createdAt,
    },
    history,
    closures,
    reopenings,
    writeOff: seed.writeOff
      ? {
          date: daysAgo(seed.writeOff.daysAgo),
          amountPaise: seed.writeOff.amountPaise,
          reason: seed.writeOff.reason,
        }
      : undefined,
    createdAt,
  };
}

const entries: LedgerEntry[] = [
  buildEntry({
    id: "LE-2025-0031",
    customerId: "CUS-0001",
    type: "secured",
    principalPaise: 15_000_000,
    rateBp: 200,
    durationDays: 180,
    entryDaysAgo: 400,
    status: "closed",
    closureDaysAgo: 215,
    closureReason: "Principal and interest settled. Gold chain returned to customer.",
    collateral: [
      collateral({
        name: "Gold chain, 22K",
        category: "jewellery",
        description: "Handmade chain, 22K, hallmarked.",
        components: [comp("gold", "Gold", 24, 9160)],
        agreedValuePaise: 145_000_00,
        condition: "good",
        status: "released",
        submittedAgo: 400,
        releasedAgo: 215,
      }),
    ],
    notes: "First secured facility for this customer.",
  }),
  buildEntry({
    id: "LE-2026-0042",
    customerId: "CUS-0001",
    type: "secured",
    principalPaise: 20_000_000,
    rateBp: 180,
    durationDays: 90,
    entryDaysAgo: 60,
    status: "active",
    collateral: [
      collateral({
        name: "Silver articles set",
        category: "silver",
        description: "Two silver bowls and one plate, 92.5% purity.",
        components: [comp("silver", "Silver", 640, 9250)],
        agreedValuePaise: 48_000_00,
        condition: "good",
        submittedAgo: 60,
      }),
      collateral({
        name: "Gold bangle, 22K",
        category: "jewellery",
        description: "Single bangle, minor wear on clasp.",
        components: [comp("gold", "Gold", 12, 9160)],
        agreedValuePaise: 78_000_00,
        condition: "fair",
        submittedAgo: 60,
      }),
    ],
    notes: "Working capital for shop renovation.",
  }),
  buildEntry({
    id: "LE-2026-0043",
    customerId: "CUS-0002",
    type: "unsecured",
    principalPaise: 8_000_000,
    rateBp: 250,
    durationDays: 120,
    entryDaysAgo: 200,
    status: "active",
    notes: "Family medical expenses. Two reminders sent.",
  }),
  buildEntry({
    id: "LE-2026-0044",
    customerId: "CUS-0003",
    type: "secured",
    principalPaise: 35_000_000,
    rateBp: 150,
    durationDays: 180,
    entryDaysAgo: 150,
    status: "active",
    collateral: [
      collateral({
        name: "Gold necklace and earrings",
        category: "jewellery",
        description: "Bridal set, 22K, stored in sealed packet.",
        components: [comp("gold", "Gold", 68, 9160), comp("diamond", "Stones", 1.2, 10000)],
        agreedValuePaise: 480_000_00,
        condition: "excellent",
        submittedAgo: 150,
      }),
      collateral({
        name: "Silver giftware",
        category: "silver",
        description: "Five silver bowls, 90% purity.",
        components: [comp("silver", "Silver", 1200, 9000)],
        agreedValuePaise: 92_000_00,
        condition: "good",
        submittedAgo: 150,
      }),
    ],
    notes: "Stock purchase for festive season.",
  }),
  buildEntry({
    id: "LE-2026-0045",
    customerId: "CUS-0004",
    type: "unsecured",
    principalPaise: 5_000_000,
    rateBp: 300,
    durationDays: 60,
    entryDaysAgo: 20,
    status: "active",
    notes: "Short bridge facility.",
  }),
  buildEntry({
    id: "LE-2026-0046",
    customerId: "CUS-0005",
    type: "secured",
    principalPaise: 50_000_000,
    rateBp: 125,
    durationDays: 365,
    entryDaysAgo: 300,
    graceDays: 15,
    status: "at_risk",
    collateral: [
      collateral({
        name: "Gold biscuits, 50g",
        category: "gold",
        description: "Two 25g biscuits, 99.9% purity, assay certificate held.",
        components: [comp("gold", "Gold", 50, 9990)],
        agreedValuePaise: 310_000_00,
        condition: "excellent",
        submittedAgo: 300,
      }),
    ],
    notes: "Trade advance. Two instalments missed; mark for review.",
  }),
  buildEntry({
    id: "LE-2026-0047",
    customerId: "CUS-0006",
    type: "secured",
    principalPaise: 12_000_000,
    rateBp: 200,
    durationDays: 90,
    entryDaysAgo: 240,
    status: "written_off",
    writeOff: {
      daysAgo: 90,
      amountPaise: 6_000_000,
      reason: "Unrecoverable after collateral disposal. Board approval dated 15 Sep.",
    },
    collateral: [
      collateral({
        name: "Copper utensils",
        category: "copper",
        description: "Approximately 18 kg of copper utensils.",
        components: [comp("copper", "Copper", 18_000, 10000)],
        agreedValuePaise: 16_000_00,
        condition: "poor",
        status: "forfeited",
        submittedAgo: 240,
        releasedAgo: 95,
      }),
    ],
    notes: "Collateral value was insufficient. Partial recovery only.",
  }),
  buildEntry({
    id: "LE-2026-0048",
    customerId: "CUS-0007",
    type: "unsecured",
    principalPaise: 2_500_000,
    rateBp: 200,
    durationDays: 30,
    entryDaysAgo: 10,
    status: "active",
    notes: "Salary advance.",
  }),
  buildEntry({
    id: "LE-2026-0049",
    customerId: "CUS-0008",
    type: "secured",
    principalPaise: 7_500_000,
    rateBp: 175,
    durationDays: 180,
    entryDaysAgo: 100,
    status: "active",
    charges: 50_000,
    collateral: [
      collateral({
        name: "Platinum band",
        category: "platinum",
        description: "PT950 band, 8g.",
        components: [comp("platinum", "Platinum", 8, 9500)],
        agreedValuePaise: 22_000_00,
        condition: "excellent",
        submittedAgo: 100,
      }),
    ],
    notes: "Additional processing charge of ₹500 applied.",
  }),
  buildEntry({
    id: "LE-2026-0050",
    customerId: "CUS-0002",
    type: "unsecured",
    principalPaise: 4_000_000,
    rateBp: 200,
    durationDays: 90,
    entryDaysAgo: 350,
    status: "settled",
    closureDaysAgo: 240,
    closureReason: "Settled at full value; no write-off applied.",
  }),
  buildEntry({
    id: "LE-2026-0051",
    customerId: "CUS-0001",
    type: "unsecured",
    principalPaise: 6_000_000,
    rateBp: 225,
    durationDays: 45,
    entryDaysAgo: 5,
    status: "draft",
    notes: "Awaiting KYC refresh before activation.",
  }),
  buildEntry({
    id: "LE-2026-0052",
    customerId: "CUS-0003",
    type: "secured",
    principalPaise: 9_000_000,
    rateBp: 200,
    durationDays: 120,
    entryDaysAgo: 500,
    status: "cancelled",
    collateral: [
      collateral({
        name: "Silver plate",
        category: "silver",
        description: "Cancelled before disbursement.",
        components: [comp("silver", "Silver", 300, 9000)],
        agreedValuePaise: 2_000_00,
        condition: "good",
        status: "released",
        submittedAgo: 500,
        releasedAgo: 499,
      }),
    ],
    notes: "Customer withdrew the request.",
  }),
  buildEntry({
    id: "LE-2026-0053",
    customerId: "CUS-0007",
    type: "secured",
    principalPaise: 6_500_000,
    rateBp: 190,
    durationDays: 60,
    entryDaysAgo: 30,
    status: "reopened",
    closureDaysAgo: 12,
    closureReason: "Closed after principal repayment; interest waiver approved.",
    reopenedDaysAgo: 5,
    reopeningReason: "Interest waiver reversed by management. Entry reopened for interest recovery only.",
    collateral: [
      collateral({
        name: "Gold ring, 18K",
        category: "jewellery",
        description: "Single ring, 18K, 5.4g.",
        components: [comp("gold", "Gold", 5.4, 7500)],
        agreedValuePaise: 30_000_00,
        condition: "good",
        submittedAgo: 30,
      }),
    ],
    notes: "Interest remains due. Accrual continues from the original entry date.",
  }),
  buildEntry({
    id: "LE-2026-0054",
    customerId: "CUS-0005",
    type: "unsecured",
    principalPaise: 11_000_000,
    rateBp: 160,
    durationDays: 90,
    entryDaysAgo: 45,
    status: "active",
    notes: "Short-term trade facility.",
  }),
  buildEntry({
    id: "LE-2026-0055",
    customerId: "CUS-0009",
    type: "unsecured",
    principalPaise: 3_000_000,
    rateBp: 200,
    durationDays: 60,
    entryDaysAgo: 620,
    status: "closed",
    closureDaysAgo: 540,
    closureReason: "Fully settled. Customer account later deactivated.",
  }),
  buildEntry({
    id: "LE-2026-0056",
    customerId: "CUS-0010",
    type: "secured",
    principalPaise: 4_200_000,
    rateBp: 200,
    durationDays: 90,
    entryDaysAgo: 120,
    graceDays: 7,
    status: "overdue",
    method: "thirty_360",
    collateral: [
      collateral({
        name: "Diamond ring",
        category: "diamond",
        description: "0.8 ct solitaire, certificate held.",
        components: [comp("diamond", "Diamond", 0.16, 10000), comp("gold", "Gold", 3.5, 7500)],
        agreedValuePaise: 55_000_00,
        condition: "excellent",
        submittedAgo: 120,
      }),
    ],
    notes: "Overdue. Customer requested one week extension.",
  }),
];

interface PaymentSeed {
  id: string;
  entryId: string;
  customerId: string;
  daysAgo: number;
  amountPaise: number;
  principalPaise: number;
  interestPaise: number;
  chargesPaise?: number;
  method: PaymentMethod;
  kind?: "receipt" | "adjustment";
  reference: string;
  notes?: string;
  reversed?: { daysAgo: number; reason: string };
}

const paymentSeeds: PaymentSeed[] = [
  { id: "PAY-2025-0118", entryId: "LE-2025-0031", customerId: "CUS-0001", daysAgo: 300, amountPaise: 5_000_000, principalPaise: 0, interestPaise: 5_000_000, method: "bank_transfer", reference: "NEFT 88213047", notes: "Interest for first half." },
  { id: "PAY-2025-0131", entryId: "LE-2025-0031", customerId: "CUS-0001", daysAgo: 215, amountPaise: 1_63_00_000, principalPaise: 1_50_00_000, interestPaise: 13_00_000, method: "bank_transfer", reference: "RTGS 552910", notes: "Full and final settlement." },
  { id: "PAY-2025-0146", entryId: "LE-2026-0050", customerId: "CUS-0002", daysAgo: 260, amountPaise: 1_80_000, principalPaise: 0, interestPaise: 1_80_000, method: "upi", reference: "UPI/4471209", notes: "" },
  { id: "PAY-2025-0152", entryId: "LE-2026-0050", customerId: "CUS-0002", daysAgo: 240, amountPaise: 4_00_000, principalPaise: 4_00_000, interestPaise: 0, method: "cash", reference: "CASH-0912", notes: "Principal settled; interest waived." },
  { id: "PAY-2025-0161", entryId: "LE-2026-0055", customerId: "CUS-0009", daysAgo: 560, amountPaise: 3_18_000, principalPaise: 3_00_000, interestPaise: 18_000, method: "bank_transfer", reference: "NEFT 77120934", notes: "" },
  { id: "PAY-2026-0007", entryId: "LE-2026-0043", customerId: "CUS-0002", daysAgo: 150, amountPaise: 50_000, principalPaise: 0, interestPaise: 50_000, method: "cash", reference: "CASH-1120", notes: "Partial interest." },
  { id: "PAY-2026-0011", entryId: "LE-2026-0043", customerId: "CUS-0002", daysAgo: 90, amountPaise: 2_00_000, principalPaise: 2_00_000, interestPaise: 0, method: "upi", reference: "UPI/8830112", notes: "Partial principal." },
  { id: "PAY-2026-0016", entryId: "LE-2026-0044", customerId: "CUS-0003", daysAgo: 100, amountPaise: 6_00_000, principalPaise: 5_00_000, interestPaise: 1_00_000, method: "bank_transfer", reference: "NEFT 99014322", notes: "" },
  { id: "PAY-2026-0019", entryId: "LE-2026-0044", customerId: "CUS-0003", daysAgo: 40, amountPaise: 6_20_000, principalPaise: 5_00_000, interestPaise: 1_20_000, method: "cheque", reference: "CHQ 442019 / HDFC", notes: "Cheque cleared on 08 Nov." },
  { id: "PAY-2026-0023", entryId: "LE-2026-0046", customerId: "CUS-0005", daysAgo: 200, amountPaise: 15_00_000, principalPaise: 12_00_000, interestPaise: 3_00_000, method: "bank_transfer", reference: "RTGS 1209312", notes: "First instalment." },
  { id: "PAY-2026-0027", entryId: "LE-2026-0046", customerId: "CUS-0005", daysAgo: 130, amountPaise: 8_00_000, principalPaise: 6_00_000, interestPaise: 2_00_000, method: "bank_transfer", reference: "NEFT 55019123", notes: "Second instalment, short by 20%." },
  { id: "PAY-2026-0031", entryId: "LE-2026-0047", customerId: "CUS-0006", daysAgo: 200, amountPaise: 5_60_000, principalPaise: 5_00_000, interestPaise: 60_000, method: "cash", reference: "CASH-2201", notes: "" },
  { id: "PAY-2026-0034", entryId: "LE-2026-0047", customerId: "CUS-0006", daysAgo: 120, amountPaise: 1_10_000, principalPaise: 1_00_000, interestPaise: 10_000, method: "cash", reference: "CASH-2610", notes: "Collateral sale proceeds applied." },
  { id: "PAY-2026-0038", entryId: "LE-2026-0049", customerId: "CUS-0008", daysAgo: 40, amountPaise: 2_60_000, principalPaise: 2_00_000, interestPaise: 60_000, method: "upi", reference: "UPI/9012214", notes: "" },
  { id: "PAY-2026-0041", entryId: "LE-2026-0053", customerId: "CUS-0007", daysAgo: 14, amountPaise: 7_10_000, principalPaise: 6_50_000, interestPaise: 60_000, method: "bank_transfer", reference: "NEFT 67112294", notes: "Principal and part interest before closure." },
  { id: "PAY-2026-0044", entryId: "LE-2026-0048", customerId: "CUS-0007", daysAgo: 3, amountPaise: 50_000, principalPaise: 0, interestPaise: 50_000, method: "upi", reference: "UPI/9120555", notes: "Small interest top-up." },
  { id: "PAY-2026-0046", entryId: "LE-2026-0042", customerId: "CUS-0001", daysAgo: 7, amountPaise: 3_60_000, principalPaise: 0, interestPaise: 3_60_000, method: "bank_transfer", reference: "NEFT 77102388", notes: "First interest payment." },
  { id: "PAY-2026-0035", entryId: "LE-2026-0044", customerId: "CUS-0003", daysAgo: 118, amountPaise: 1_10_000, principalPaise: 0, interestPaise: 1_10_000, method: "upi", reference: "UPI/7744012", notes: "Recorded in error, refunded.", reversed: { daysAgo: 117, reason: "Duplicate entry. Refunded to customer on the same day." } },
  { id: "PAY-2026-0047", entryId: "LE-2026-0046", customerId: "CUS-0005", daysAgo: 60, amountPaise: 15_000, principalPaise: 0, interestPaise: 15_000, method: "other", reference: "ADJ-0001", notes: "Approved interest waiver. Recorded as a non-cash adjustment.", kind: "adjustment" },
];

let paymentCounter = 100;
const payments: Payment[] = paymentSeeds.map((s) => {
  paymentCounter += 1;
  return {
    id: s.id,
    receiptNo: `RCPT-${String(paymentCounter).padStart(4, "0")}`,
    customerId: s.customerId,
    entryId: s.entryId,
    date: daysAgo(s.daysAgo),
    amountPaise: s.amountPaise,
    method: s.method,
    kind: s.kind,
    reference: s.reference,
    allocation: {
      principalPaise: s.principalPaise,
      interestPaise: s.interestPaise,
      chargesPaise: s.chargesPaise ?? 0,
    },
    notes: s.notes ?? "",
    status: s.reversed ? "reversed" : "posted",
    reversal: s.reversed
      ? { at: isoAtDaysAgo(s.reversed.daysAgo, 14), reason: s.reversed.reason, by: "A. Menon" }
      : undefined,
    createdAt: isoAtDaysAgo(s.daysAgo, 12),
  };
});

let assetCounter = 0;
function buildAsset(cfg: {
  name: string;
  category: AssetCategory;
  components: MaterialComponent[];
  purchasePaise: number;
  purchaseDaysAgo: number;
  notes?: string;
  valuationMethod?: Asset["valuationMethod"];
  manualValuePaise?: number;
  estimatedResalePct?: number;
  status?: Asset["status"];
  sale?: Asset["sale"];
}): Asset {
  assetCounter += 1;
  return {
    id: `AST-${String(assetCounter).padStart(4, "0")}`,
    code: `AV-P-${String(assetCounter).padStart(4, "0")}`,
    name: cfg.name,
    category: cfg.category,
    components: cfg.components,
    purchasePaise: cfg.purchasePaise,
    purchaseDate: daysAgo(cfg.purchaseDaysAgo),
    photos: [],
    notes: cfg.notes ?? "",
    valuationMethod: cfg.valuationMethod ?? "market_rate",
    manualValuePaise: cfg.manualValuePaise,
    estimatedResalePct: cfg.estimatedResalePct ?? 9200,
    status: cfg.status ?? "in_vault",
    sale: cfg.sale,
    createdAt: isoAtDaysAgo(cfg.purchaseDaysAgo, 9),
  };
}

const assets: Asset[] = [
  buildAsset({
    name: "Silver Payal",
    category: "jewellery",
    components: [comp("silver", "Silver", 10, 6000)],
    purchasePaise: 80_000,
    purchaseDaysAgo: 380,
    notes: "Example valuation: 10g gross at 60% purity gives 6g net silver.",
    estimatedResalePct: 8800,
  }),
  buildAsset({
    name: "Gold Chain 22K",
    category: "gold",
    components: [comp("gold", "Gold", 18.5, 9160)],
    purchasePaise: 98_000_00,
    purchaseDaysAgo: 640,
    notes: "Hallmarked, purchased from family jeweller.",
  }),
  buildAsset({
    name: "Diamond Ring",
    category: "diamond",
    components: [comp("diamond", "Diamond", 0.16, 10000), comp("gold", "Gold", 3.2, 7500)],
    purchasePaise: 42_000_00,
    purchaseDaysAgo: 500,
    notes: "0.80 ct solitaire with 18K band.",
    estimatedResalePct: 7000,
  }),
  buildAsset({
    name: "Gold Coin 10g",
    category: "gold",
    components: [comp("gold", "Gold", 10, 9990)],
    purchasePaise: 62_000_00,
    purchaseDaysAgo: 300,
    notes: "999.9 purity, sealed assay card.",
    estimatedResalePct: 9500,
  }),
  buildAsset({
    name: "Silver Idol",
    category: "silver",
    components: [comp("silver", "Silver", 250, 9250)],
    purchasePaise: 22_000_00,
    purchaseDaysAgo: 900,
    notes: "Antique finish, 92.5% purity.",
    estimatedResalePct: 8500,
  }),
  buildAsset({
    name: "Platinum Band",
    category: "platinum",
    components: [comp("platinum", "Platinum", 6, 9500)],
    purchasePaise: 18_500_00,
    purchaseDaysAgo: 420,
    notes: "PT950, unisex band.",
  }),
  buildAsset({
    name: "Copper Vessel Set",
    category: "copper",
    components: [comp("copper", "Copper", 450, 10000)],
    purchasePaise: 1_200_00,
    purchaseDaysAgo: 200,
    notes: "Hand-hammered copper vessels, 450g.",
    estimatedResalePct: 7500,
  }),
  buildAsset({
    name: "Ruby Pendant",
    category: "precious_stone",
    components: [comp("precious_stone", "Ruby", 4, 10000), comp("gold", "Gold", 2, 7500)],
    purchasePaise: 26_500_00,
    purchaseDaysAgo: 260,
    notes: "Unheated ruby, 2.4 ct, 18K setting.",
    estimatedResalePct: 6200,
  }),
  buildAsset({
    name: "Silver Anklet (sold)",
    category: "jewellery",
    components: [comp("silver", "Silver", 45, 8500)],
    purchasePaise: 3_400_00,
    purchaseDaysAgo: 760,
    notes: "Sold in the local market.",
    status: "sold",
    sale: { date: daysAgo(240), proceedsPaise: 4_600_00, notes: "Sold to a repeat buyer. Proceeds settled in cash." },
    estimatedResalePct: 9000,
  }),
  buildAsset({
    name: "Heritage Wristwatch",
    category: "custom",
    components: [comp("other", "Mixed materials", 80, 10000)],
    purchasePaise: 35_000_00,
    purchaseDaysAgo: 1100,
    notes: "Custom asset. Value is based on a recent independent appraisal, not metal weight.",
    valuationMethod: "manual",
    manualValuePaise: 48_000_00,
    estimatedResalePct: 8000,
  }),
  buildAsset({
    name: "Gold Bangles (pledged)",
    category: "jewellery",
    components: [comp("gold", "Gold", 32, 9160)],
    purchasePaise: 1_40_000_00,
    purchaseDaysAgo: 1500,
    notes: "Temporarily pledged with a bank for a personal loan. Still owned by the family.",
    status: "pledged",
  }),
];

function makeHistory(base: number, drift: number, noise: number, days = 210): { date: string; pricePaisePerGram: number }[] {
  const points: { date: string; pricePaisePerGram: number }[] = [];
  for (let i = days; i >= 0; i -= 7) {
    const wave = Math.sin((days - i) / 11) * noise + Math.cos((days - i) / 23) * noise * 0.4;
    points.push({
      date: daysAgo(i),
      pricePaisePerGram: Math.max(1, Math.round(base + drift * (days - i) + wave)),
    });
  }
  return points;
}

function makeprice(metal: MetalKey, label: string, symbol: string, basePaise: number, prevPaise: number, drift: number, noise: number): MarketPrice {
  const history = makeHistory(basePaise, drift, noise);
  history[history.length - 1] = { date: TODAY, pricePaisePerGram: basePaise };
  return {
    metal,
    label,
    symbol,
    unit: "per gram",
    pricePaisePerGram: basePaise,
    previousClosePaisePerGram: prevPaise,
    source: "AssetVault demo feed",
    updatedAt: isoAtDaysAgo(0, 10),
    history,
  };
}

const prices: MarketPrice[] = [
  makeprice("gold", "Gold", "XAU", 7_450_00, 7_410_00, 42, 9000),
  makeprice("silver", "Silver", "XAG", 100_00, 101_20, -1, 320),
  makeprice("platinum", "Platinum", "XPT", 3_240_00, 3_255_00, 8, 2200),
  makeprice("copper", "Copper", "XCU", 86, 85, 0, 2),
  makeprice("diamond", "Diamond", "CAR", 4_500_00, 4_520_00, -4, 3500),
  makeprice("precious_stone", "Precious stone", "GEM", 1_200_00, 1_195_00, 2, 900),
  makeprice("other", "Other / appraisal", "OTH", 500_00, 500_00, 0, 0),
];

const alerts: PriceAlert[] = [
  {
    id: "ALR-0001",
    metal: "gold",
    condition: "price_above",
    threshold: 7_500_00,
    active: true,
    createdAt: isoAtDaysAgo(40),
  },
  {
    id: "ALR-0002",
    metal: "silver",
    condition: "price_below",
    threshold: 95_00,
    active: true,
    createdAt: isoAtDaysAgo(22),
  },
  {
    id: "ALR-0003",
    metal: "gold",
    condition: "pct_down",
    threshold: 200,
    active: false,
    createdAt: isoAtDaysAgo(65),
    lastTriggeredAt: isoAtDaysAgo(31),
  },
];

const notifications: Database["notifications"] = [
  {
    id: "NTF-0001",
    workspace: "business",
    kind: "overdue",
    title: "Entry LE-2026-0046 is at risk",
    message: "Lakshmi Traders has missed two instalments. Outstanding principal is ₹3,20,000.",
    at: isoAtDaysAgo(1, 9),
    read: false,
    href: "/ledger/LE-2026-0046",
  },
  {
    id: "NTF-0002",
    workspace: "business",
    kind: "overdue",
    title: "Entry LE-2026-0056 is overdue",
    message: "Imran Sheikh's secured entry is 30 days past the grace period.",
    at: isoAtDaysAgo(2, 11),
    read: false,
    href: "/ledger/LE-2026-0056",
  },
  {
    id: "NTF-0003",
    workspace: "business",
    kind: "payment",
    title: "Payment received",
    message: "₹3,600 interest received from Ramesh Kumar for LE-2026-0042.",
    at: isoAtDaysAgo(7, 12),
    read: true,
    href: "/ledger/LE-2026-0042",
  },
  {
    id: "NTF-0004",
    workspace: "personal",
    kind: "price",
    title: "Gold is near your alert",
    message: "Demo gold price is ₹7,450/g. Your alert triggers at ₹7,500/g.",
    at: isoAtDaysAgo(0, 10),
    read: false,
    href: "/market",
  },
  {
    id: "NTF-0005",
    workspace: "personal",
    kind: "system",
    title: "Demo data notice",
    message: "Market prices are simulated. Valuation figures are illustrative, not live quotes.",
    at: isoAtDaysAgo(3, 8),
    read: true,
    href: "/settings",
  },
  {
    id: "NTF-0006",
    workspace: "business",
    kind: "due",
    title: "Upcoming due date",
    message: "LE-2026-0042 from Ramesh Kumar is due in 30 days.",
    at: isoAtDaysAgo(3, 9),
    read: false,
    href: "/ledger/LE-2026-0042",
  },
  {
    id: "NTF-0007",
    workspace: "personal",
    kind: "price",
    title: "Silver moved lower",
    message: "Demo silver price is down 1.2% since the previous demo close.",
    at: isoAtDaysAgo(1, 16),
    read: false,
    href: "/market",
  },
];

const business: BusinessProfile = {
  legalName: "Shree Lakshmi Finance & Jewellers Pvt. Ltd.",
  tradingName: "Shree Lakshmi Finance",
  address: "First Floor, 14 Market Road, Bengaluru 560001, Karnataka",
  phone: "+91 80 4123 8890",
  email: "accounts@shreelakshmi.example",
  gstin: "29ABCDE1234F1Z5",
  licence: "NBFC registration (demo): N-29-00412",
  currency: "INR",
};

const documents: DocumentRecord[] = [];

const db: Database = {
  version: 1,
  customers,
  entries,
  payments,
  assets,
  prices,
  alerts,
  notifications,
  documents,
  settings: {
    business,
    defaultRateBp: 200,
    defaultRateBasis: "monthly",
    defaultInterestMethod: "actual_days_30",
    defaultGraceDays: 5,
    overdueRateBp: 100,
    estimatedResalePct: 9200,
    businessWorkspaceLabel: "Business",
    personalWorkspaceLabel: "Personal",
  },
  sequence: {
    customer: 10,
    entry2026: 56,
    entry2025: 31,
    payment: 46,
    asset: 11,
    document: 0,
    alert: 3,
    notification: 7,
  },
};

export function createSeedDatabase(): Database {
  return structuredClone(db);
}

export const mockMeta = {
  isMock: true,
  label: "Demo data",
  note: "All records are mock data stored in this browser only.",
  generatedAt: NOW,
  defaultRateLabel: formatRateBp(200),
};
