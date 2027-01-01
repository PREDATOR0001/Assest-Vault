import { formatDate, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, formatRateBp } from "@/lib/money";
import { interestMethodLabel, statusLabel, summarizeEntry } from "@/lib/interest";
import type {
  Database,
  DocumentRecord,
  DocumentSnapshot,
  DocumentType,
  LedgerEntry,
} from "@/types";

export const documentTypeLabels: Record<DocumentType, string> = {
  submission_slip: "Submission slip",
  clearance_slip: "Clearance slip",
  payment_receipt: "Payment receipt",
  customer_statement: "Customer statement",
  outstanding_statement: "Outstanding statement",
  collateral_inventory: "Collateral inventory",
};

export const documentTypeDescriptions: Record<DocumentType, string> = {
  submission_slip: "Acknowledges collateral received and the facility terms.",
  clearance_slip: "Records collateral released after settlement.",
  payment_receipt: "Confirms an individual payment and its allocation.",
  customer_statement: "Full lifetime account statement for one customer.",
  outstanding_statement: "Open principal, interest and charges as of today.",
  collateral_inventory: "Lists physical collateral held by the business.",
};

export function nextDocumentNumber(db: Database): string {
  const n = (db.sequence.document ?? 0) + 1;
  return `DOC-${new Date().getFullYear()}-${String(n).padStart(4, "0")}`;
}

export interface GenerateDocumentInput {
  type: DocumentType;
  customerId?: string;
  entryId?: string;
  paymentId?: string;
  asOf?: string;
}

export function buildDocumentSnapshot(db: Database, input: GenerateDocumentInput): DocumentSnapshot {
  const asOf = input.asOf ?? todayISO();
  const customer = input.customerId ? db.customers.find((c) => c.id === input.customerId) : undefined;
  const entry = input.entryId ? db.entries.find((e) => e.id === input.entryId) : undefined;
  const payment = input.paymentId ? db.payments.find((p) => p.id === input.paymentId) : undefined;
  const customerOfEntry = entry ? db.customers.find((c) => c.id === entry.customerId) : undefined;
  const resolvedCustomer = customer ?? customerOfEntry ?? (payment ? db.customers.find((c) => c.id === payment.customerId) : undefined);

  const base: DocumentSnapshot = {
    business: db.settings.business,
    generatedAt: new Date().toISOString(),
    title: documentTypeLabels[input.type],
    customer: resolvedCustomer
      ? {
          code: resolvedCustomer.code,
          fullName: resolvedCustomer.fullName,
          mobile: resolvedCustomer.mobile,
          address: resolvedCustomer.address,
          idType: resolvedCustomer.idType,
          idNumber: resolvedCustomer.idNumber,
        }
      : undefined,
  };

  const entrySnapshot = entry
    ? {
        id: entry.id,
        type: entry.type,
        entryDate: entry.entryDate,
        dueDate: entry.dueDate,
        principalPaise: entry.principalPaise,
        rateBp: entry.rateBp,
        rateBasis: entry.rateBasis,
        interestMethod: entry.interestMethod,
        status: entry.status,
        collateral: entry.collateral.map((c) => ({
          name: c.name,
          category: c.category,
          components: c.components,
          agreedValuePaise: c.agreedValuePaise,
          condition: c.condition,
        })),
      }
    : undefined;

  switch (input.type) {
    case "payment_receipt": {
      if (!payment) throw new Error("Select a payment for a receipt.");
      return {
        ...base,
        entry: entrySnapshot,
        payments: [
          {
            id: payment.id,
            date: payment.date,
            amountPaise: payment.amountPaise,
            method: payment.method,
            allocation: payment.allocation,
            status: payment.status,
          },
        ],
        figures: [
          { label: "Payment amount", valuePaise: payment.amountPaise },
          { label: "Principal allocation", valuePaise: payment.allocation.principalPaise },
          { label: "Interest allocation", valuePaise: payment.allocation.interestPaise },
          { label: "Charges allocation", valuePaise: payment.allocation.chargesPaise },
        ],
        lines: [
          { label: "Receipt number", value: payment.receiptNo },
          { label: "Payment ID", value: payment.id },
          { label: "Payment method", value: payment.method.replace("_", " ") },
          { label: "Reference", value: payment.reference || "—" },
          { label: "Entry number", value: payment.entryId },
          { label: "Payment status", value: payment.status },
        ],
        notes: payment.notes,
      };
    }
    case "submission_slip": {
      if (!entry) throw new Error("Select a ledger entry.");
      return {
        ...base,
        entry: entrySnapshot,
        lines: [
          { label: "Entry number", value: entry.id },
          { label: "Transaction type", value: entry.type === "secured" ? "Secured lending" : "Unsecured lending" },
          { label: "Entry date", value: formatDate(entry.entryDate) },
          { label: "Due date", value: formatDate(entry.dueDate) },
          { label: "Interest terms", value: `${formatRateBp(entry.rateBp)}% ${entry.rateBasis === "monthly" ? "per month" : "per day"} · ${interestMethodLabel(entry.interestMethod)}` },
          { label: "Collateral items", value: String(entry.collateral.length) },
        ],
        figures: [
          { label: "Principal disbursed", valuePaise: entry.principalPaise },
          { label: "Additional charges", valuePaise: entry.additionalChargesPaise },
          {
            label: "Agreed collateral value",
            valuePaise: entry.collateral.reduce((s, c) => s + c.agreedValuePaise, 0),
          },
        ],
        notes: entry.notes,
      };
    }
    case "clearance_slip": {
      if (!entry) throw new Error("Select a ledger entry.");
      const summary = summarizeEntry(entry, db.payments, asOf, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
      return {
        ...base,
        entry: entrySnapshot,
        lines: [
          { label: "Entry number", value: entry.id },
          { label: "Entry status", value: statusLabel(entry.status) },
          { label: "Items released", value: String(entry.collateral.filter((c) => c.status !== "in_custody").length) },
          { label: "Release date", value: formatDate(asOf) },
        ],
        figures: [
          { label: "Principal recovered", valuePaise: summary.principalRecoveredPaise },
          { label: "Interest received", valuePaise: summary.interestReceivedPaise },
          { label: "Outstanding balance", valuePaise: summary.totalDuePaise },
        ],
        notes: "The customer confirms that all items listed above were received in good condition.",
      };
    }
    case "customer_statement": {
      if (!resolvedCustomer) throw new Error("Select a customer.");
      const entries = db.entries.filter(
        (e) => e.customerId === resolvedCustomer.id && !["draft", "cancelled"].includes(e.status),
      );
      const summaries = entries.map((e) => summarizeEntry(e, db.payments, asOf, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly"));
      const payments = db.payments.filter(
        (p) => p.customerId === resolvedCustomer.id && p.status === "posted",
      );
      return {
        ...base,
        figures: [
          { label: "Principal given", valuePaise: summaries.reduce((s, x) => s + x.principalPaise, 0) },
          { label: "Principal recovered", valuePaise: summaries.reduce((s, x) => s + x.principalRecoveredPaise, 0) },
          { label: "Outstanding principal", valuePaise: summaries.reduce((s, x) => s + x.outstandingPrincipalPaise, 0) },
          { label: "Interest received", valuePaise: summaries.reduce((s, x) => s + x.interestReceivedPaise, 0) },
          { label: "Interest outstanding", valuePaise: summaries.reduce((s, x) => s + x.interestOutstandingPaise, 0) },
          { label: "Total due", valuePaise: summaries.reduce((s, x) => s + x.totalDuePaise, 0) },
        ],
        lines: summaries.map((s) => ({
          label: `${s.entry.id} · ${formatDate(s.entry.entryDate)} · ${statusLabel(s.effectiveStatus)}`,
          value: `${formatPaise(s.entry.principalPaise)} principal · ${formatPaise(s.totalDuePaise)} due`,
        })),
        payments: payments.map((p) => ({
          id: p.id,
          date: p.date,
          amountPaise: p.amountPaise,
          method: p.method,
          allocation: p.allocation,
          status: p.status,
        })),
      };
    }
    case "outstanding_statement": {
      const entries = db.entries.filter(
        (e) =>
          !["draft", "cancelled"].includes(e.status) &&
          (!resolvedCustomer || e.customerId === resolvedCustomer.id),
      );
      const summaries = entries
        .map((e) => summarizeEntry(e, db.payments, asOf, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly"))
        .filter((s) => s.totalDuePaise > 0);
      return {
        ...base,
        figures: [
          { label: "Outstanding principal", valuePaise: summaries.reduce((s, x) => s + x.outstandingPrincipalPaise, 0) },
          { label: "Interest outstanding", valuePaise: summaries.reduce((s, x) => s + x.interestOutstandingPaise, 0) },
          { label: "Charges outstanding", valuePaise: summaries.reduce((s, x) => s + x.chargesOutstandingPaise, 0) },
          { label: "Total outstanding", valuePaise: summaries.reduce((s, x) => s + x.totalDuePaise, 0) },
        ],
        lines: summaries.map((s) => ({
          label: `${s.entry.id} · ${formatDate(s.entry.terms.dueDate)} · ${statusLabel(s.effectiveStatus)}`,
          value: `${formatPaise(s.totalDuePaise)} due${s.overdueDays > 0 ? ` · ${s.overdueDays} days overdue` : ""}`,
        })),
        notes: "Unpaid amounts are shown as outstanding. They are not treated as realised losses.",
      };
    }
    case "collateral_inventory": {
      const entries = db.entries.filter(
        (e) =>
          !["draft", "cancelled"].includes(e.status) &&
          e.collateral.some((c) => c.status === "in_custody") &&
          (!entry || e.id === entry.id) &&
          (!resolvedCustomer || e.customerId === resolvedCustomer.id),
      );
      const lines = entries.flatMap((e) =>
        e.collateral
          .filter((c) => c.status === "in_custody")
          .map((c) => ({
            label: `${e.id} · ${c.name} · ${db.customers.find((x) => x.id === e.customerId)?.fullName ?? ""}`,
            value: `${c.components.map((x) => formatGrams(x.grossWeightMg)).join(" + ")} · ${formatPaise(c.agreedValuePaise)} agreed · ${c.condition}`,
          })),
      );
      return {
        ...base,
        lines,
        figures: [
          {
            label: "Collateral items in custody",
            valuePaise: entries.reduce((s, e) => s + e.collateral.filter((c) => c.status === "in_custody").length, 0),
            format: "count",
          },
          {
            label: "Total agreed value held",
            valuePaise: entries.reduce(
              (s, e) =>
                s + e.collateral.filter((c) => c.status === "in_custody").reduce((x, c) => x + c.agreedValuePaise, 0),
              0,
            ),
            format: "money",
          },
        ],
        notes: "Physical verification is required against this list at each month end.",
      };
    }
    default:
      return base;
  }
}

export function documentKey(input: GenerateDocumentInput, entry?: LedgerEntry): string {
  if (input.type === "payment_receipt") {
    return `${input.type}:${input.paymentId ?? input.entryId ?? ""}`;
  }
  if (input.type === "submission_slip" || input.type === "clearance_slip") {
    return `${input.type}:${input.entryId ?? input.paymentId ?? ""}`;
  }
  if (input.type === "collateral_inventory") return `${input.type}:${input.entryId ?? "all"}`;
  return `${input.type}:${input.customerId ?? "all"}`;
}

export function createDocumentRecord(
  db: Database,
  input: GenerateDocumentInput,
): { document: DocumentRecord; nextSequence: number } {
  const snapshot = buildDocumentSnapshot(db, input);
  const entry = input.entryId ? db.entries.find((e) => e.id === input.entryId) : undefined;
  const key = documentKey(input, entry);
  const prior = db.documents.filter((d) => d.snapshot && d.key === key);
  const revision = prior.reduce((max, d) => Math.max(max, d.revision), 0) + 1;
  const sequence = (db.sequence.document ?? 0) + 1;
  const record: DocumentRecord & { key?: string } = {
    id: `DOC-${String(sequence).padStart(5, "0")}`,
    number: nextDocumentNumber(db),
    type: input.type,
    revision,
    createdAt: new Date().toISOString(),
    customerId: input.customerId ?? (entry ? entry.customerId : undefined),
    entryId: input.entryId,
    snapshot,
  };
  (record as DocumentRecord & { key?: string }).key = key;
  return { document: record, nextSequence: sequence };
}
