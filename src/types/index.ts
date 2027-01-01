/**
 * Shared domain types for AssetVault.
 *
 * Money is stored as integer paise. Weights are stored as integer milligrams.
 * Rates are stored as basis points of percent (250 = 2.50 %).
 * This keeps all financial arithmetic decimal-safe.
 */

export type Workspace = "business" | "personal";

/** Role of a member inside one workspace. */
export type WorkspaceRole = "owner" | "admin" | "staff" | "viewer";

export type MetalKey =
  | "gold"
  | "silver"
  | "platinum"
  | "copper"
  | "diamond"
  | "precious_stone"
  | "other";

export interface MaterialComponent {
  id: string;
  metal: MetalKey;
  label: string;
  /** Gross weight in milligrams. */
  grossWeightMg: number;
  /** Purity in basis points of percent (6000 = 60.00 %). */
  purityBp: number;
}

export type AssetCategory =
  | "gold"
  | "silver"
  | "platinum"
  | "copper"
  | "jewellery"
  | "diamond"
  | "precious_stone"
  | "custom";

export type ValuationMethod = "market_rate" | "agreed" | "appraisal" | "manual";

export type AssetStatus = "in_vault" | "pledged" | "sold";

export interface Asset {
  id: string;
  code: string;
  name: string;
  category: AssetCategory;
  components: MaterialComponent[];
  purchasePaise: number;
  purchaseDate: string;
  sellerName?: string;
  invoiceNumber?: string;
  photos: string[];
  notes: string;
  valuationMethod: ValuationMethod;
  manualValuePaise?: number;
  estimatedResalePct: number;
  status: AssetStatus;
  sale?: { date: string; proceedsPaise: number; notes: string };
  createdAt: string;
}

export interface Customer {
  id: string;
  code: string;
  fullName: string;
  mobile: string;
  address: string;
  idType?: "aadhaar" | "pan" | "voter" | "driving_licence" | "other";
  idNumber?: string;
  notes: string;
  registeredAt: string;
  status: "active" | "inactive";
}

export type EntryType = "secured" | "unsecured";

export type InterestMethod =
  | "actual_days_30"
  | "thirty_360"
  | "actual_365"
  | "fixed_period";

export type RateBasis = "monthly" | "daily";

export type EntryStatus =
  | "draft"
  | "active"
  | "partially_recovered"
  | "overdue"
  | "at_risk"
  | "settled"
  | "closed"
  | "reopened"
  | "written_off"
  | "cancelled";

export interface CollateralItem {
  id: string;
  name: string;
  category: AssetCategory;
  description: string;
  components: MaterialComponent[];
  agreedValuePaise: number;
  condition: "excellent" | "good" | "fair" | "poor";
  photoCount: number;
  status: "in_custody" | "released" | "forfeited";
  submittedAt: string;
  releasedAt?: string;
}

export interface LedgerHistoryEvent {
  id: string;
  at: string;
  actor: string;
  field: string;
  from: string;
  to: string;
  reason?: string;
}

export interface ClosureInfo {
  at: string;
  by: string;
  reason: string;
  priorStatus: EntryStatus;
  archivedInterestPaise: number;
  archivedPrincipalPaise: number;
}

export interface ReopeningInfo {
  at: string;
  by: string;
  reason: string;
}

export interface LedgerEntry {
  id: string;
  customerId: string;
  type: EntryType;
  entryDate: string;
  principalPaise: number;
  /** Agreed rate in basis points of percent, per rateBasis period. */
  rateBp: number;
  rateBasis: RateBasis;
  interestMethod: InterestMethod;
  durationDays: number;
  dueDate: string;
  graceDays: number;
  additionalChargesPaise: number;
  notes: string;
  status: EntryStatus;
  collateral: CollateralItem[];
  /** Optional broker / third-party guarantor standing behind the loan. */
  broker?: { name: string; mobile?: string; notes?: string };
  /** Original agreed terms. Never overwritten. */
  terms: {
    principalPaise: number;
    rateBp: number;
    rateBasis: RateBasis;
    interestMethod: InterestMethod;
    durationDays: number;
    dueDate: string;
    graceDays: number;
    additionalChargesPaise: number;
    recordedAt: string;
  };
  history: LedgerHistoryEvent[];
  closures: ClosureInfo[];
  reopenings: ReopeningInfo[];
  writeOff?: { date: string; amountPaise: number; reason: string };
  createdAt: string;
}

export type PaymentMethod = "cash" | "upi" | "bank_transfer" | "cheque" | "other";
export type PaymentStatus = "posted" | "reversed";
export type PaymentKind = "receipt" | "adjustment";

export interface PaymentAllocation {
  principalPaise: number;
  interestPaise: number;
  chargesPaise: number;
}

export interface Payment {
  id: string;
  receiptNo: string;
  customerId: string;
  entryId: string;
  date: string;
  amountPaise: number;
  method: PaymentMethod;
  /** Adjustment entries are non-cash credits (waivers, rounding). */
  kind?: PaymentKind;
  reference: string;
  allocation: PaymentAllocation;
  notes: string;
  status: PaymentStatus;
  reversal?: { at: string; reason: string; by: string };
  createdAt: string;
}

export interface MarketPrice {
  metal: MetalKey;
  label: string;
  symbol: string;
  unit: string;
  pricePaisePerGram: number;
  previousClosePaisePerGram: number;
  source: string;
  dataKind?: "simulated" | "live" | "manual";
  updatedAt: string;
  /** True for user-entered demo commodities. Not used for asset valuation. */
  custom?: boolean;
  history: { date: string; pricePaisePerGram: number }[];
}

export type AlertCondition =
  | "price_above"
  | "price_below"
  | "pct_up"
  | "pct_down"
  | "portfolio_above"
  | "portfolio_below";

export interface PriceAlert {
  id: string;
  metal: MetalKey;
  condition: AlertCondition;
  threshold: number;
  active: boolean;
  createdAt: string;
  lastTriggeredAt?: string;
}

export type NotificationKind = "due" | "overdue" | "payment" | "price" | "system" | "document";

export interface AppNotification {
  id: string;
  workspace: Workspace;
  kind: NotificationKind;
  title: string;
  message: string;
  at: string;
  read: boolean;
  href?: string;
}

export type DocumentType =
  | "submission_slip"
  | "clearance_slip"
  | "payment_receipt"
  | "customer_statement"
  | "outstanding_statement"
  | "collateral_inventory";

export interface DocumentRecord {
  id: string;
  number: string;
  type: DocumentType;
  revision: number;
  createdAt: string;
  customerId?: string;
  entryId?: string;
  assetIds?: string[];
  /** Grouping key used to build revision numbers. */
  key?: string;
  /** Immutable snapshot of the data printed on the document. */
  snapshot: DocumentSnapshot;
}

export interface DocumentSnapshot {
  business: BusinessProfile;
  generatedAt: string;
  title: string;
  customer?: Pick<Customer, "code" | "fullName" | "mobile" | "address" | "idType" | "idNumber">;
  entry?: {
    id: string;
    type: EntryType;
    entryDate: string;
    dueDate: string;
    principalPaise: number;
    rateBp: number;
    rateBasis: RateBasis;
    interestMethod: InterestMethod;
    status: EntryStatus;
    collateral: Pick<CollateralItem, "name" | "category" | "components" | "agreedValuePaise" | "condition">[];
  };
  figures?: { label: string; valuePaise: number; format?: "money" | "count" }[];
  lines?: { label: string; value: string }[];
  payments?: {
    id: string;
    date: string;
    amountPaise: number;
    method: PaymentMethod;
    allocation: PaymentAllocation;
    status: PaymentStatus;
  }[];
  notes?: string;
}

export interface BusinessProfile {
  legalName: string;
  tradingName: string;
  address: string;
  phone: string;
  email: string;
  gstin?: string;
  licence?: string;
  currency: "INR";
}

export interface AppSettings {
  business: BusinessProfile;
  defaultRateBp: number;
  defaultRateBasis: RateBasis;
  defaultInterestMethod: InterestMethod;
  defaultGraceDays: number;
  overdueRateBp: number;
  /** Whether overdue penalty rate is applied per month (default) or per day. */
  overdueRateBasis?: RateBasis;
  estimatedResalePct: number;
  businessWorkspaceLabel: string;
  personalWorkspaceLabel: string;
}

export interface Database {
  version: number;
  customers: Customer[];
  entries: LedgerEntry[];
  payments: Payment[];
  assets: Asset[];
  prices: MarketPrice[];
  alerts: PriceAlert[];
  notifications: AppNotification[];
  documents: DocumentRecord[];
  settings: AppSettings;
  sequence: Record<string, number>;
}
