import "server-only";

import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

import { todayISO } from "@/lib/dates";
import { canonicalJson, canonicalSame } from "@/lib/canonical-json";
import { summarizeEntry } from "@/lib/interest";
import { valueAsset } from "@/lib/analytics";
import { buildRedactedDiff, sanitizeAuditMetadata } from "@/lib/audit-sanitize";
import { decryptField, encryptField } from "@/server/crypto";
import {
  buildPaymentJournalLines,
  getOpenAccruedChargesPaise,
  postJournalEntry,
  reverseJournalEntry,
} from "@/server/journal";
import { createSeedDatabase } from "@/services/mock-data";
import type {
  AppNotification,
  AppSettings,
  Asset,
  Customer,
  Database,
  DocumentRecord,
  LedgerEntry,
  MarketPrice,
  Payment,
  PriceAlert,
  Workspace,
} from "@/types";

/**
 * Relational storage for one workspace.
 *
 * Each workspace owns its own rows in every business table (customers, ledger,
 * payments, assets, alerts, documents, notifications, settings). The existing
 * screen/store code still works with a `Database` object; this module maps that
 * object to and from the normalised tables, always filtered by workspace_id.
 */

export type Queryable = Pick<PoolClient, "query">;

export class WorkspaceWriteError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "WorkspaceWriteError";
    this.status = status;
    this.code = code;
  }
}

export interface WriteActor {
  userId: string | null;
  name: string;
  role: "owner" | "admin" | "staff" | "viewer";
}

export interface AuditChange {
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

/* -------------------------------------------------------------------------- */
/* Defaults and seed slices                                                    */
/* -------------------------------------------------------------------------- */

export function defaultSettings(): AppSettings {
  return createSeedDatabase().settings;
}

/** A valid, empty database for the given workspace kind. */
export function emptySlice(kind: Workspace, settings: AppSettings = defaultSettings()): Database {
  return {
    version: 1,
    customers: [],
    entries: [],
    payments: [],
    assets: [],
    prices: [],
    alerts: [],
    notifications: [],
    documents: [],
    settings,
    sequence: {},
  };
}

/** The sample data for one workspace kind. Never shared across workspaces. */
export function seedSlice(kind: Workspace): Database {
  const seed = createSeedDatabase();
  const settings = seed.settings;
  if (kind === "business") {
    return {
      version: 1,
      customers: seed.customers,
      entries: seed.entries,
      payments: seed.payments,
      assets: [],
      prices: seed.prices,
      alerts: seed.alerts,
      notifications: seed.notifications.filter((n) => n.workspace === "business"),
      documents: seed.documents,
      settings,
      sequence: {
        customer: seed.sequence.customer ?? 0,
        entry2025: seed.sequence.entry2025 ?? 0,
        entry2026: seed.sequence.entry2026 ?? 0,
        payment: seed.sequence.payment ?? 0,
        document: seed.sequence.document ?? 0,
        alert: seed.sequence.alert ?? 0,
        notification: seed.sequence.notification ?? 0,
      },
    };
  }
  return {
    version: 1,
    customers: [],
    entries: [],
    payments: [],
    assets: seed.assets,
    prices: seed.prices,
    alerts: seed.alerts,
    notifications: seed.notifications.filter((n) => n.workspace === "personal"),
    documents: [],
    settings,
    sequence: {
      asset: seed.sequence.asset ?? 0,
      alert: seed.sequence.alert ?? 0,
      notification: seed.sequence.notification ?? 0,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                  */
/* -------------------------------------------------------------------------- */

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function fail(message: string, status = 400): never {
  throw new WorkspaceWriteError(status, "invalid_data", message);
}

/** Check the shape and financial invariants of a slice before any write. */
export function validateSlice(db: Database, kind: Workspace): void {
  const customerIds = new Set<string>();
  const mobiles = new Set<string>();
  const codes = new Set<string>();
  for (const c of db.customers) {
    if (!c.id || !c.fullName || !c.mobile) fail("Every customer needs an id, name and mobile number.");
    if (customerIds.has(c.id)) fail(`Duplicate customer id ${c.id}.`);
    customerIds.add(c.id);
    const mobileKey = c.mobile.replace(/\s+/g, "").toLowerCase();
    if (mobiles.has(mobileKey)) fail(`Duplicate customer mobile number ${c.mobile}. Two active customers cannot share a mobile number.`, 409);
    mobiles.add(mobileKey);
    if (codes.has(c.code)) fail(`Duplicate customer code ${c.code}.`, 409);
    codes.add(c.code);
  }

  const entryIds = new Set<string>();
  for (const e of db.entries) {
    if (!e.id) fail("Every ledger entry needs an id.");
    if (entryIds.has(e.id)) fail(`Duplicate ledger entry id ${e.id}.`);
    entryIds.add(e.id);
    if (!customerIds.has(e.customerId)) fail(`Ledger entry ${e.id} refers to a customer that is not in this workspace.`);
    if (!isInt(e.principalPaise) || e.principalPaise <= 0) fail(`Ledger entry ${e.id} needs a positive integer principal.`);
    if (!isInt(e.rateBp) || e.rateBp < 0) fail(`Ledger entry ${e.id} has an invalid rate.`);
    if (!isInt(e.graceDays) || e.graceDays < 0) fail(`Ledger entry ${e.id} has invalid grace days.`);
    if (!isInt(e.durationDays) || e.durationDays <= 0) fail(`Ledger entry ${e.id} has an invalid duration.`);
    if (!isInt(e.additionalChargesPaise) || e.additionalChargesPaise < 0) fail(`Ledger entry ${e.id} has invalid charges.`);
    if (kind === "personal") fail("Ledger entries belong to the business workspace only.");
  }

  const paymentIds = new Set<string>();
  const receipts = new Set<string>();
  for (const p of db.payments) {
    if (!p.id || paymentIds.has(p.id)) fail(`Duplicate or missing payment id ${p.id}.`);
    paymentIds.add(p.id);
    if (receipts.has(p.receiptNo)) fail(`Duplicate receipt number ${p.receiptNo}.`, 409);
    receipts.add(p.receiptNo);
    if (kind === "personal") fail("Payments belong to the business workspace only.");
    const entry = db.entries.find((e) => e.id === p.entryId);
    if (!entry) fail(`Payment ${p.id} refers to a ledger entry that is not in this workspace.`);
    if (entry.customerId !== p.customerId) fail(`Payment ${p.id} customer does not match its ledger entry.`);
    if (!isInt(p.amountPaise) || p.amountPaise <= 0) fail(`Payment ${p.id} needs a positive amount.`);
    const a = p.allocation;
    if (!a || !isInt(a.principalPaise) || !isInt(a.interestPaise) || !isInt(a.chargesPaise)) {
      fail(`Payment ${p.id} has an invalid allocation.`);
    }
    if (a.principalPaise < 0 || a.interestPaise < 0 || a.chargesPaise < 0) fail(`Payment ${p.id} allocation cannot be negative.`);
    if (a.principalPaise + a.interestPaise + a.chargesPaise !== p.amountPaise) {
      fail(`Payment ${p.id} allocation must add up to the payment amount.`);
    }
  }

  for (const asset of db.assets) {
    if (!asset.id) fail("Every asset needs an id.");
    if (kind === "business") fail("Personal assets belong to the personal workspace only.");
    if (!isInt(asset.purchasePaise) || asset.purchasePaise < 0) fail(`Asset ${asset.id} has an invalid purchase price.`);
    if (!Array.isArray(asset.components) || asset.components.length === 0) fail(`Asset ${asset.id} needs at least one component.`);
    for (const c of asset.components) {
      if (!isInt(c.grossWeightMg) || c.grossWeightMg < 0) fail(`Asset ${asset.id} has an invalid component weight.`);
      if (!isInt(c.purityBp) || c.purityBp < 0 || c.purityBp > 10000) fail(`Asset ${asset.id} has an invalid purity.`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Load                                                                        */
/* -------------------------------------------------------------------------- */

function dateStr(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function tsStr(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function num(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0);
}

export async function loadWorkspaceSlice(
  client: Queryable,
  workspaceId: string,
  kind: Workspace,
): Promise<Database> {
  const db = emptySlice(kind);

  /* settings */
  const settingsRes = await client.query(`SELECT * FROM app_settings WHERE workspace_id = $1`, [workspaceId]);
  const s = settingsRes.rows[0];
  if (s) {
    db.settings = {
      business: (s.business ?? defaultSettings().business) as AppSettings["business"],
      defaultRateBp: num(s.default_rate_bp),
      defaultRateBasis: s.default_rate_basis,
      defaultInterestMethod: s.default_interest_method,
      defaultGraceDays: num(s.default_grace_days),
      overdueRateBp: num(s.overdue_rate_bp),
      overdueRateBasis: s.overdue_rate_basis === "daily" ? "daily" : "monthly",
      estimatedResalePct: num(s.estimated_resale_pct),
      businessWorkspaceLabel: s.business_workspace_label,
      personalWorkspaceLabel: s.personal_workspace_label,
    };
  }

  /* sequences */
  const seqRes = await client.query(`SELECT name, value FROM sequences WHERE workspace_id = $1`, [workspaceId]);
  const sequence: Record<string, number> = {};
  for (const row of seqRes.rows) sequence[row.name] = num(row.value);
  db.sequence = sequence;

  /* notifications */
  const notifRes = await client.query(
    `SELECT id, kind, title, message, at, read, href FROM notifications WHERE workspace_id = $1 ORDER BY at DESC`,
    [workspaceId],
  );
  db.notifications = notifRes.rows.map(
    (n): AppNotification => ({
      id: n.id,
      workspace: kind,
      kind: n.kind,
      title: n.title,
      message: n.message,
      at: tsStr(n.at),
      read: Boolean(n.read),
      href: n.href ?? undefined,
    }),
  );

  /* market prices: shared system feed + this workspace's custom entries */
  const priceRes = await client.query(
    `SELECT * FROM market_prices WHERE (workspace_id IS NULL AND custom = false) OR (workspace_id = $1 AND custom = true) ORDER BY id`,
    [workspaceId],
  );
  const historyRes = await client.query(
    `SELECT workspace_id, metal, date, price_paise_per_gram FROM market_price_history
     WHERE workspace_id IS NULL OR workspace_id = $1 ORDER BY date ASC`,
    [workspaceId],
  );
  const historyByKey = new Map<string, { date: string; pricePaisePerGram: number }[]>();
  for (const h of historyRes.rows) {
    const key = h.workspace_id === null ? `sys:${h.metal}` : `ws:${h.metal}`;
    (historyByKey.get(key) ?? historyByKey.set(key, []).get(key)!).push({
      date: dateStr(h.date),
      pricePaisePerGram: num(h.price_paise_per_gram),
    });
  }
  db.prices = priceRes.rows.map((p): MarketPrice => {
    const custom = Boolean(p.custom);
    const hKey = custom ? `ws:custom:${p.label}` : `sys:${p.metal}`;
    const row: MarketPrice = {
      metal: p.metal,
      label: p.label,
      symbol: p.symbol,
      unit: p.unit,
      pricePaisePerGram: num(p.price_paise_per_gram),
      previousClosePaisePerGram: num(p.previous_close_paise_per_gram),
      source: p.source,
      dataKind: p.data_kind === "live" || p.data_kind === "manual" ? p.data_kind : "simulated",
      updatedAt: tsStr(p.updated_at),
      history: historyByKey.get(hKey) ?? [],
    };
    if (custom) row.custom = true;
    return row;
  });

  /* alerts */
  const alertRes = await client.query(
    `SELECT id, metal, condition, threshold, active, created_at, last_triggered_at
     FROM price_alerts WHERE workspace_id = $1 ORDER BY created_at DESC`,
    [workspaceId],
  );
  db.alerts = alertRes.rows.map(
    (a): PriceAlert => ({
      id: a.id,
      metal: a.metal,
      condition: a.condition,
      threshold: num(a.threshold),
      active: Boolean(a.active),
      createdAt: tsStr(a.created_at),
      lastTriggeredAt: a.last_triggered_at ? tsStr(a.last_triggered_at) : undefined,
    }),
  );

  if (kind === "business") {
    /* customers */
    const custRes = await client.query(
      `SELECT * FROM customers WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY registered_at ASC, id ASC`,
      [workspaceId],
    );
    db.customers = custRes.rows.map(
      (c): Customer => ({
        id: c.id,
        code: c.code,
        fullName: c.full_name,
        mobile: c.mobile,
        address: c.address,
        idType: c.id_type ?? undefined,
        idNumber: decryptField(c.id_number),
        notes: c.notes,
        registeredAt: dateStr(c.registered_at),
        status: c.status,
      }),
    );

    /* ledger entries */
    const entryRes = await client.query(
      `SELECT * FROM ledger_entries WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY entry_date DESC, id DESC`,
      [workspaceId],
    );
    const termsRes = await client.query(`SELECT * FROM ledger_terms WHERE workspace_id = $1`, [workspaceId]);
    const histRes = await client.query(
      `SELECT * FROM ledger_status_history WHERE workspace_id = $1 ORDER BY at ASC`,
      [workspaceId],
    );
    const closeRes = await client.query(`SELECT * FROM ledger_closures WHERE workspace_id = $1 ORDER BY at ASC`, [workspaceId]);
    const reopenRes = await client.query(`SELECT * FROM ledger_reopenings WHERE workspace_id = $1 ORDER BY at ASC`, [workspaceId]);
    const woRes = await client.query(`SELECT * FROM write_offs WHERE workspace_id = $1`, [workspaceId]);
    const colRes = await client.query(`SELECT * FROM collateral_items WHERE workspace_id = $1 ORDER BY created_at ASC, id ASC`, [workspaceId]);
    const colCompRes = await client.query(`SELECT * FROM collateral_components WHERE workspace_id = $1 ORDER BY id ASC`, [workspaceId]);

    const termsByEntry = new Map(termsRes.rows.map((t) => [t.entry_id, t]));
    const histByEntry = groupBy(histRes.rows, "entry_id");
    const closeByEntry = groupBy(closeRes.rows, "entry_id");
    const reopenByEntry = groupBy(reopenRes.rows, "entry_id");
    const woByEntry = new Map(woRes.rows.map((w) => [w.entry_id, w]));
    const compsByCollateral = groupBy(colCompRes.rows, "collateral_id");
    const colByEntry = groupBy(colRes.rows, "entry_id");

    db.entries = entryRes.rows.map((e): LedgerEntry => {
      const t = termsByEntry.get(e.id);
      const terms = t
        ? {
            principalPaise: num(t.principal_paise),
            rateBp: num(t.rate_bp),
            rateBasis: t.rate_basis,
            interestMethod: t.interest_method,
            durationDays: num(t.duration_days),
            dueDate: dateStr(t.due_date),
            graceDays: num(t.grace_days),
            additionalChargesPaise: num(t.additional_charges_paise),
            recordedAt: tsStr(t.recorded_at),
          }
        : {
            principalPaise: num(e.principal_paise),
            rateBp: num(e.rate_bp),
            rateBasis: e.rate_basis,
            interestMethod: e.interest_method,
            durationDays: num(e.duration_days),
            dueDate: dateStr(e.due_date),
            graceDays: num(e.grace_days),
            additionalChargesPaise: num(e.additional_charges_paise),
            recordedAt: tsStr(e.created_at),
          };
      const w = woByEntry.get(e.id);
      return {
        id: e.id,
        customerId: e.customer_id,
        type: e.type,
        entryDate: dateStr(e.entry_date),
        principalPaise: num(e.principal_paise),
        rateBp: num(e.rate_bp),
        rateBasis: e.rate_basis,
        interestMethod: e.interest_method,
        durationDays: num(e.duration_days),
        dueDate: dateStr(e.due_date),
        graceDays: num(e.grace_days),
        additionalChargesPaise: num(e.additional_charges_paise),
        notes: e.notes,
        status: e.status,
        broker:
          e.broker_name && String(e.broker_name).trim()
            ? {
                name: String(e.broker_name).trim(),
                mobile: e.broker_mobile ? String(e.broker_mobile).trim() : undefined,
                notes: e.broker_notes ? String(e.broker_notes).trim() : undefined,
              }
            : undefined,
        collateral: (colByEntry.get(e.id) ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          category: c.category,
          description: c.description,
          components: (compsByCollateral.get(c.id) ?? []).map((mc) => ({
            id: String(mc.id),
            metal: mc.metal,
            label: mc.label,
            grossWeightMg: num(mc.gross_weight_mg),
            purityBp: num(mc.purity_bp),
          })),
          agreedValuePaise: num(c.agreed_value_paise),
          condition: c.condition,
          photoCount: num(c.photo_count),
          status: c.status,
          submittedAt: dateStr(c.submitted_at),
          releasedAt: c.released_at ? dateStr(c.released_at) : undefined,
        })),
        terms,
        history: (histByEntry.get(e.id) ?? []).map((h) => ({
          id: h.id,
          at: tsStr(h.at),
          actor: h.actor,
          field: h.field,
          from: h.from_value,
          to: h.to_value,
          reason: h.reason ?? undefined,
        })),
        closures: (closeByEntry.get(e.id) ?? []).map((c) => ({
          at: tsStr(c.at),
          by: c.by_name,
          reason: c.reason,
          priorStatus: c.prior_status,
          archivedInterestPaise: num(c.archived_interest_paise),
          archivedPrincipalPaise: num(c.archived_principal_paise),
        })),
        reopenings: (reopenByEntry.get(e.id) ?? []).map((r) => ({
          at: tsStr(r.at),
          by: r.by_name,
          reason: r.reason,
        })),
        writeOff: w
          ? { date: dateStr(w.date), amountPaise: num(w.amount_paise), reason: w.reason }
          : undefined,
        createdAt: tsStr(e.created_at),
      };
    });

    /* payments */
    const payRes = await client.query(
      `SELECT p.*, a.principal_paise AS a_principal, a.interest_paise AS a_interest, a.charges_paise AS a_charges,
              r.at AS rev_at, r.reason AS rev_reason, r.by_name AS rev_by
       FROM payments p
       LEFT JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
       LEFT JOIN payment_reversals r ON r.workspace_id = p.workspace_id AND r.payment_id = p.id
       WHERE p.workspace_id = $1
       ORDER BY p.created_at DESC, p.id DESC`,
      [workspaceId],
    );
    db.payments = payRes.rows.map(
      (p): Payment => ({
        id: p.id,
        receiptNo: p.receipt_no,
        customerId: p.customer_id,
        entryId: p.entry_id,
        date: dateStr(p.date),
        amountPaise: num(p.amount_paise),
        method: p.method,
        kind: p.kind,
        reference: p.reference,
        allocation: {
          principalPaise: num(p.a_principal),
          interestPaise: num(p.a_interest),
          chargesPaise: num(p.a_charges),
        },
        notes: p.notes,
        status: p.status,
        reversal: p.rev_at
          ? { at: tsStr(p.rev_at), reason: p.rev_reason ?? "", by: p.rev_by ?? "" }
          : undefined,
        createdAt: tsStr(p.created_at),
      }),
    );

    /* documents + immutable snapshots */
    const docRes = await client.query(
      `SELECT d.*, r.snapshot
       FROM documents d
       JOIN document_revisions r
         ON r.workspace_id = d.workspace_id AND r.document_id = d.id AND r.revision = d.revision
       WHERE d.workspace_id = $1
       ORDER BY d.created_at DESC, d.id DESC`,
      [workspaceId],
    );
    db.documents = docRes.rows.map(
      (d): DocumentRecord => ({
        id: d.id,
        number: d.number,
        type: d.type,
        revision: num(d.revision),
        createdAt: tsStr(d.created_at),
        customerId: d.customer_id ?? undefined,
        entryId: d.entry_id ?? undefined,
        key: d.doc_key ?? undefined,
        snapshot: d.snapshot,
      }),
    );
  } else {
    /* personal assets */
    const assetRes = await client.query(
      `SELECT * FROM personal_assets WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at DESC, id DESC`,
      [workspaceId],
    );
    const compRes = await client.query(`SELECT * FROM asset_components WHERE workspace_id = $1 ORDER BY id ASC`, [workspaceId]);
    const compsByAsset = groupBy(compRes.rows, "asset_id");
    db.assets = assetRes.rows.map(
      (a): Asset => ({
        id: a.id,
        code: a.code,
        name: a.name,
        category: a.category,
        components: (compsByAsset.get(a.id) ?? []).map((mc) => ({
          id: String(mc.id),
          metal: mc.metal,
          label: mc.label,
          grossWeightMg: num(mc.gross_weight_mg),
          purityBp: num(mc.purity_bp),
        })),
        purchasePaise: num(a.purchase_paise),
        purchaseDate: dateStr(a.purchase_date),
        sellerName: a.seller_name ? String(a.seller_name) : undefined,
        invoiceNumber: a.invoice_number ? String(a.invoice_number) : undefined,
        photos: Array.isArray(a.photos) ? a.photos : [],
        notes: a.notes,
        valuationMethod: a.valuation_method,
        manualValuePaise: a.manual_value_paise === null || a.manual_value_paise === undefined ? undefined : num(a.manual_value_paise),
        estimatedResalePct: num(a.estimated_resale_pct),
        status: a.status,
        sale: a.sale_date
          ? { date: dateStr(a.sale_date), proceedsPaise: num(a.sale_proceeds_paise), notes: a.sale_notes ?? "" }
          : undefined,
        createdAt: tsStr(a.created_at),
      }),
    );
  }

  return db;
}

function groupBy<T extends Record<string, unknown>>(rows: T[], key: string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const value = String(row[key]);
    const list = map.get(value);
    if (list) list.push(row);
    else map.set(value, [row]);
  }
  return map;
}

/* -------------------------------------------------------------------------- */
/* Save                                                                        */
/* -------------------------------------------------------------------------- */

function same(a: unknown, b: unknown): boolean {
  return canonicalSame(a, b);
}

/** Fields of a recorded payment that must never change after posting. */
function immutablePaymentFields(p: Payment) {
  return {
    receiptNo: p.receiptNo,
    customerId: p.customerId,
    entryId: p.entryId,
    date: p.date,
    amountPaise: p.amountPaise,
    method: p.method,
    kind: p.kind ?? "receipt",
    reference: p.reference,
    allocation: p.allocation,
    createdAt: p.createdAt,
  };
}

export interface WriteResult {
  changes: AuditChange[];
  settingsChanged: boolean;
}

/**
 * Save one workspace slice to the normalised tables.
 *
 * The caller must already hold a row lock on the workspace and have checked
 * the workspace version. This function validates the slice, refuses changes
 * to financial history, and records audit rows for every changed record.
 */
export async function writeWorkspaceSlice(
  client: Queryable,
  workspaceId: string,
  kind: Workspace,
  incoming: Database,
  before: Database,
  actor: WriteActor,
): Promise<WriteResult> {
  if (actor.role === "viewer") {
    throw new WorkspaceWriteError(403, "forbidden", "Viewers can read this workspace but cannot change it.");
  }
  validateSlice(incoming, kind);

  const settingsChanged = !same(incoming.settings, before.settings);
  if (settingsChanged && actor.role !== "owner" && actor.role !== "admin") {
    throw new WorkspaceWriteError(403, "forbidden", "Only a workspace owner or admin can change settings.");
  }

  const changes: AuditChange[] = [];
  const settings = incoming.settings;

  /* ---------------------------- settings ---------------------------------- */
  if (settingsChanged) {
    await client.query(
      `INSERT INTO app_settings (workspace_id, business, default_rate_bp, default_rate_basis, default_interest_method,
          default_grace_days, overdue_rate_bp, overdue_rate_basis, estimated_resale_pct, business_workspace_label, personal_workspace_label, updated_at)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
       ON CONFLICT (workspace_id) DO UPDATE SET
         business = EXCLUDED.business, default_rate_bp = EXCLUDED.default_rate_bp,
         default_rate_basis = EXCLUDED.default_rate_basis, default_interest_method = EXCLUDED.default_interest_method,
         default_grace_days = EXCLUDED.default_grace_days, overdue_rate_bp = EXCLUDED.overdue_rate_bp,
         overdue_rate_basis = EXCLUDED.overdue_rate_basis,
         estimated_resale_pct = EXCLUDED.estimated_resale_pct,
         business_workspace_label = EXCLUDED.business_workspace_label,
         personal_workspace_label = EXCLUDED.personal_workspace_label, updated_at = now()`,
      [
        workspaceId,
        JSON.stringify(settings.business ?? {}),
        settings.defaultRateBp,
        settings.defaultRateBasis,
        settings.defaultInterestMethod,
        settings.defaultGraceDays,
        settings.overdueRateBp,
        settings.overdueRateBasis === "daily" ? "daily" : "monthly",
        settings.estimatedResalePct,
        settings.businessWorkspaceLabel,
        settings.personalWorkspaceLabel,
      ],
    );
    await client.query(
      `INSERT INTO interest_rules (workspace_id, scope, rate_bp, overdue_rate_bp, rate_basis, interest_method, grace_days)
       VALUES ($1, 'workspace', $2, $3, $4, $5, $6)
       ON CONFLICT (workspace_id) WHERE scope = 'workspace' DO UPDATE SET
         rate_bp = EXCLUDED.rate_bp, overdue_rate_bp = EXCLUDED.overdue_rate_bp,
         rate_basis = EXCLUDED.rate_basis, interest_method = EXCLUDED.interest_method,
         grace_days = EXCLUDED.grace_days`,
      [
        workspaceId,
        settings.defaultRateBp,
        settings.overdueRateBp,
        settings.defaultRateBasis,
        settings.defaultInterestMethod,
        settings.defaultGraceDays,
      ],
    );
    changes.push({ action: "settings.update", entityType: "settings", entityId: workspaceId });
  }

  /* ---------------------------- sequences --------------------------------- */
  for (const [name, value] of Object.entries(incoming.sequence ?? {})) {
    if (!isInt(value)) continue;
    await client.query(
      `INSERT INTO sequences (workspace_id, name, value) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, name) DO UPDATE SET value = GREATEST(sequences.value, EXCLUDED.value)`,
      [workspaceId, name, value],
    );
  }

  /* ---------------------------- notifications ----------------------------- */
  const beforeNotif = new Map(before.notifications.map((n) => [n.id, n]));
  for (const n of incoming.notifications) {
    if (!beforeNotif.has(n.id)) {
      await client.query(
        `INSERT INTO notifications (workspace_id, id, kind, title, message, at, read, href)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (workspace_id, id) DO NOTHING`,
        [workspaceId, n.id, n.kind, n.title, n.message, n.at || new Date().toISOString(), n.read, n.href ?? null],
      );
    } else if (n.read) {
      await client.query(`UPDATE notifications SET read = true WHERE workspace_id = $1 AND id = $2 AND read = false`, [
        workspaceId,
        n.id,
      ]);
    }
  }

  /* ---------------------------- price alerts ------------------------------ */
  const incomingAlertIds = new Set(incoming.alerts.map((a) => a.id));
  const beforeAlert = new Map(before.alerts.map((a) => [a.id, a]));
  for (const a of incoming.alerts) {
    await client.query(
      `INSERT INTO price_alerts (workspace_id, id, metal, condition, threshold, active, created_at, last_triggered_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (workspace_id, id) DO UPDATE SET
         metal = EXCLUDED.metal, condition = EXCLUDED.condition, threshold = EXCLUDED.threshold,
         active = EXCLUDED.active, last_triggered_at = EXCLUDED.last_triggered_at`,
      [
        workspaceId,
        a.id,
        a.metal,
        a.condition,
        Math.round(a.threshold),
        a.active,
        a.createdAt || new Date().toISOString(),
        a.lastTriggeredAt ?? null,
      ],
    );
    const prev = beforeAlert.get(a.id);
    if (!prev) changes.push({ action: "alert.create", entityType: "price_alert", entityId: a.id });
    else if (!same(prev, a)) changes.push({ action: "alert.update", entityType: "price_alert", entityId: a.id });
  }
  const removedAlertIds = before.alerts.filter((a) => !incomingAlertIds.has(a.id)).map((a) => a.id);
  if (removedAlertIds.length > 0) {
    await client.query(`DELETE FROM price_alerts WHERE workspace_id = $1 AND id = ANY($2::text[])`, [
      workspaceId,
      removedAlertIds,
    ]);
    for (const id of removedAlertIds) changes.push({ action: "alert.delete", entityType: "price_alert", entityId: id });
  }

  /* ----------------------- custom market prices --------------------------- */
  const customIncoming = incoming.prices.filter((p) => p.custom);
  const customLabels = customIncoming.map((p) => p.label);
  const beforeCustom = new Map(before.prices.filter((p) => p.custom).map((p) => [p.label, p]));
  // Remove custom commodities that the user deleted (custom items are not financial history).
  await client.query(
    `DELETE FROM market_prices WHERE workspace_id = $1 AND custom = true AND NOT (label = ANY($2::text[]))`,
    [workspaceId, customLabels],
  );
  await client.query(
    `DELETE FROM market_price_history WHERE workspace_id = $1 AND metal LIKE 'custom:%'
       AND NOT (metal = ANY($2::text[]))`,
    [workspaceId, customLabels.map((l) => `custom:${l}`)],
  );
  for (const p of customIncoming) {
    if (!isInt(p.pricePaisePerGram) || p.pricePaisePerGram < 0) fail(`Custom price ${p.label} is invalid.`);
    await client.query(
      `INSERT INTO market_prices (workspace_id, metal, label, symbol, unit, price_paise_per_gram,
          previous_close_paise_per_gram, source, data_kind, custom, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'manual', true, $9)
       ON CONFLICT (workspace_id, label) WHERE custom = true DO UPDATE SET
         metal = EXCLUDED.metal, symbol = EXCLUDED.symbol, unit = EXCLUDED.unit,
         price_paise_per_gram = EXCLUDED.price_paise_per_gram,
         previous_close_paise_per_gram = EXCLUDED.previous_close_paise_per_gram,
         source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
      [
        workspaceId,
        p.metal,
        p.label,
        p.symbol ?? "",
        p.unit ?? "per gram",
        p.pricePaisePerGram,
        p.previousClosePaisePerGram ?? 0,
        p.source ?? "Manual entry",
        p.updatedAt || new Date().toISOString(),
      ],
    );
    for (const h of p.history ?? []) {
      if (!h.date || !isInt(h.pricePaisePerGram)) continue;
      await client.query(
        `INSERT INTO market_price_history (workspace_id, metal, date, price_paise_per_gram)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (workspace_id, metal, date) DO UPDATE SET price_paise_per_gram = EXCLUDED.price_paise_per_gram`,
        [workspaceId, `custom:${p.label}`, h.date, h.pricePaisePerGram],
      );
    }
    if (!beforeCustom.has(p.label)) {
      changes.push({ action: "market.custom_price_added", entityType: "market_price", entityId: p.label });
    }
  }
  // Commodity settings for the price feed used by this workspace.
  for (const p of incoming.prices.filter((x) => !x.custom)) {
    const kind = p.dataKind === "live" || p.dataKind === "manual" ? p.dataKind : "simulated";
    await client.query(
      `INSERT INTO commodity_settings (workspace_id, metal, currency, unit, price_source, updated_at)
       VALUES ($1, $2, 'INR', 'gram', $3, now())
       ON CONFLICT (workspace_id, metal) DO UPDATE SET price_source = EXCLUDED.price_source, updated_at = now()`,
      [workspaceId, p.metal, kind],
    );
  }

  if (kind === "business") {
    await writeBusinessRecords(client, workspaceId, incoming, before, actor, changes);
  } else {
    await writePersonalRecords(client, workspaceId, incoming, before, changes);
  }

  for (const change of changes) {
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        workspaceId,
        actor.userId,
        actor.name,
        change.action,
        change.entityType,
        change.entityId,
        JSON.stringify(sanitizeAuditMetadata(change.metadata ?? {})),
      ],
    );
  }

  return { changes, settingsChanged };
}

async function writeBusinessRecords(
  client: Queryable,
  workspaceId: string,
  incoming: Database,
  before: Database,
  actor: WriteActor,
  changes: AuditChange[],
): Promise<void> {
  /* ---------------------------- customers --------------------------------- */
  const beforeCustomers = new Map(before.customers.map((c) => [c.id, c]));
  const incomingCustomerIds = new Set(incoming.customers.map((c) => c.id));
  for (const c of incoming.customers) {
    const prev = beforeCustomers.get(c.id);
    if (!prev || !same(prev, c)) {
      await client.query(
        `INSERT INTO customers (workspace_id, id, code, full_name, mobile, address, id_type, id_number, notes, registered_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (workspace_id, id) DO UPDATE SET
           code = EXCLUDED.code, full_name = EXCLUDED.full_name, mobile = EXCLUDED.mobile,
           address = EXCLUDED.address, id_type = EXCLUDED.id_type, id_number = EXCLUDED.id_number,
           notes = EXCLUDED.notes, status = EXCLUDED.status, updated_at = now(), archived_at = NULL`,
        [
          workspaceId,
          c.id,
          c.code,
          c.fullName,
          c.mobile,
          c.address ?? "",
          c.idType ?? null,
          encryptField(c.idNumber ?? null),
          c.notes ?? "",
          c.registeredAt || todayISO(),
          c.status,
        ],
      );
      if (!prev || prev.mobile !== c.mobile) {
        await client.query(`DELETE FROM customer_contacts WHERE workspace_id = $1 AND customer_id = $2`, [workspaceId, c.id]);
        await client.query(
          `INSERT INTO customer_contacts (workspace_id, customer_id, kind, value, is_primary) VALUES ($1, $2, 'mobile', $3, true)`,
          [workspaceId, c.id, c.mobile],
        );
      }
      if (!prev || prev.address !== c.address) {
        await client.query(`DELETE FROM customer_addresses WHERE workspace_id = $1 AND customer_id = $2`, [workspaceId, c.id]);
        if (c.address) {
          await client.query(
            `INSERT INTO customer_addresses (workspace_id, customer_id, line1, is_primary) VALUES ($1, $2, $3, true)`,
            [workspaceId, c.id, c.address],
          );
        }
      }
      if (!prev) changes.push({ action: "customer.create", entityType: "customer", entityId: c.id });
      else {
        const diff = buildRedactedDiff(
          prev as unknown as Record<string, unknown>,
          c as unknown as Record<string, unknown>,
          ["fullName", "mobile", "address", "idType", "idNumber", "notes", "status"],
        );
        changes.push({ action: "customer.update", entityType: "customer", entityId: c.id, metadata: { diff } });
      }
    }
  }
  const archiveCustomers = before.customers.filter((c) => !incomingCustomerIds.has(c.id)).map((c) => c.id);
  if (archiveCustomers.length > 0) {
    await client.query(`UPDATE customers SET archived_at = now(), updated_at = now() WHERE workspace_id = $1 AND id = ANY($2::text[])`, [
      workspaceId,
      archiveCustomers,
    ]);
    for (const id of archiveCustomers) changes.push({ action: "customer.archive", entityType: "customer", entityId: id });
  }

  /* ---------------------------- ledger entries ---------------------------- */
  const beforeEntries = new Map(before.entries.map((e) => [e.id, e]));
  const incomingEntryIds = new Set(incoming.entries.map((e) => e.id));
  for (const e of incoming.entries) {
    const prev = beforeEntries.get(e.id);
    if (prev) {
      // Terms and principal are fixed when an entry is created. Only notes,
      // status, collateral and append-only history may change later.
      const fixedChanged =
        !same(prev.terms, e.terms) ||
        prev.principalPaise !== e.principalPaise ||
        prev.rateBp !== e.rateBp ||
        prev.rateBasis !== e.rateBasis ||
        prev.interestMethod !== e.interestMethod ||
        prev.durationDays !== e.durationDays ||
        prev.dueDate !== e.dueDate ||
        prev.graceDays !== e.graceDays ||
        prev.additionalChargesPaise !== e.additionalChargesPaise ||
        prev.entryDate !== e.entryDate ||
        prev.customerId !== e.customerId ||
        prev.type !== e.type;
      if (fixedChanged) {
        throw new WorkspaceWriteError(
          409,
          "terms_immutable",
          `Ledger entry ${e.id}: agreed terms, customer and principal cannot be changed after creation.`,
        );
      }
    }
    await client.query(
      `INSERT INTO ledger_entries (workspace_id, id, customer_id, type, entry_date, principal_paise, rate_bp, rate_basis,
          interest_method, duration_days, due_date, grace_days, additional_charges_paise, notes, status,
          broker_name, broker_mobile, broker_notes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       ON CONFLICT (workspace_id, id) DO UPDATE SET
         notes = EXCLUDED.notes, status = EXCLUDED.status,
         broker_name = EXCLUDED.broker_name, broker_mobile = EXCLUDED.broker_mobile, broker_notes = EXCLUDED.broker_notes,
         updated_at = now(), archived_at = NULL`,
      [
        workspaceId,
        e.id,
        e.customerId,
        e.type,
        e.entryDate,
        e.principalPaise,
        e.rateBp,
        e.rateBasis,
        e.interestMethod,
        e.durationDays,
        e.dueDate,
        e.graceDays,
        e.additionalChargesPaise,
        e.notes ?? "",
        e.status,
        e.broker?.name?.trim() ?? "",
        e.broker?.mobile?.trim() ?? "",
        e.broker?.notes?.trim() ?? "",
        e.createdAt || new Date().toISOString(),
      ],
    );
    await client.query(
      `INSERT INTO ledger_terms (workspace_id, entry_id, principal_paise, rate_bp, rate_basis, interest_method,
          duration_days, due_date, grace_days, additional_charges_paise, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (workspace_id, entry_id) DO NOTHING`,
      [
        workspaceId,
        e.id,
        e.terms.principalPaise,
        e.terms.rateBp,
        e.terms.rateBasis,
        e.terms.interestMethod,
        e.terms.durationDays,
        e.terms.dueDate,
        e.terms.graceDays,
        e.terms.additionalChargesPaise,
        e.terms.recordedAt || e.createdAt || new Date().toISOString(),
      ],
    );
    await client.query(
      `INSERT INTO ledger_disbursements (workspace_id, entry_id, amount_paise, date, method, reference)
       VALUES ($1, $2, $3, $4, 'disbursement', '')
       ON CONFLICT (workspace_id, entry_id) DO UPDATE SET amount_paise = EXCLUDED.amount_paise, date = EXCLUDED.date`,
      [workspaceId, e.id, e.terms.principalPaise, e.entryDate],
    );
    await client.query(
      `INSERT INTO interest_rules (workspace_id, scope, entry_id, rate_bp, overdue_rate_bp, rate_basis, interest_method, grace_days, effective_from)
       VALUES ($1, 'entry', $2, $3, 0, $4, $5, $6, $7)
       ON CONFLICT (workspace_id, entry_id) WHERE scope = 'entry' DO UPDATE SET
         rate_bp = EXCLUDED.rate_bp, rate_basis = EXCLUDED.rate_basis,
         interest_method = EXCLUDED.interest_method, grace_days = EXCLUDED.grace_days`,
      [workspaceId, e.id, e.terms.rateBp, e.terms.rateBasis, e.terms.interestMethod, e.terms.graceDays, e.entryDate],
    );

    /* collateral items and components */
    const incomingCollateralIds = new Set<string>();
    for (const c of e.collateral) {
      incomingCollateralIds.add(c.id);
      await client.query(
        `INSERT INTO collateral_items (workspace_id, id, entry_id, name, category, description, agreed_value_paise,
            condition, photo_count, status, submitted_at, released_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (workspace_id, id) DO UPDATE SET
           name = EXCLUDED.name, category = EXCLUDED.category, description = EXCLUDED.description,
           agreed_value_paise = EXCLUDED.agreed_value_paise, condition = EXCLUDED.condition,
           photo_count = EXCLUDED.photo_count, status = EXCLUDED.status, released_at = EXCLUDED.released_at,
           updated_at = now()`,
        [
          workspaceId,
          c.id,
          e.id,
          c.name,
          c.category,
          c.description ?? "",
          c.agreedValuePaise,
          c.condition,
          c.photoCount ?? 0,
          c.status,
          c.submittedAt || e.entryDate,
          c.releasedAt ?? null,
        ],
      );
      const prevCol = prev?.collateral.find((pc) => pc.id === c.id);
      if (!prevCol || !same(prevCol.components, c.components)) {
        await client.query(`DELETE FROM collateral_components WHERE workspace_id = $1 AND collateral_id = $2`, [workspaceId, c.id]);
        for (const mc of c.components) {
          await client.query(
            `INSERT INTO collateral_components (workspace_id, collateral_id, metal, label, gross_weight_mg, purity_bp)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [workspaceId, c.id, mc.metal, mc.label ?? "", mc.grossWeightMg, mc.purityBp],
          );
        }
      }
    }
    if (prev) {
      // A collateral item that stayed on the entry is kept. One removed from
      // the entry is kept too but marked released, so custody history is not lost.
      const removed = prev.collateral.filter((c) => !incomingCollateralIds.has(c.id) && c.status === "in_custody");
      for (const c of removed) {
        await client.query(
          `UPDATE collateral_items SET status = 'released', released_at = $3, updated_at = now()
           WHERE workspace_id = $1 AND id = $2`,
          [workspaceId, c.id, todayISO()],
        );
      }
    }

    /* append-only status history */
    for (const h of e.history) {
      await client.query(
        `INSERT INTO ledger_status_history (workspace_id, id, entry_id, at, actor, field, from_value, to_value, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (workspace_id, id) DO NOTHING`,
        [workspaceId, h.id, e.id, h.at, h.actor, h.field, h.from, h.to, h.reason ?? null],
      );
    }
    for (const c of e.closures) {
      await client.query(
        `INSERT INTO ledger_closures (workspace_id, entry_id, at, by_name, reason, prior_status, archived_interest_paise, archived_principal_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (workspace_id, entry_id, at) DO NOTHING`,
        [workspaceId, e.id, c.at, c.by, c.reason, c.priorStatus, c.archivedInterestPaise, c.archivedPrincipalPaise],
      );
    }
    for (const r of e.reopenings) {
      await client.query(
        `INSERT INTO ledger_reopenings (workspace_id, entry_id, at, by_name, reason)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, entry_id, at) DO NOTHING`,
        [workspaceId, e.id, r.at, r.by, r.reason],
      );
    }
    if (e.writeOff) {
      await client.query(
        `INSERT INTO write_offs (workspace_id, entry_id, date, amount_paise, reason)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, entry_id) DO UPDATE SET
           date = EXCLUDED.date, amount_paise = EXCLUDED.amount_paise, reason = EXCLUDED.reason`,
        [workspaceId, e.id, e.writeOff.date, e.writeOff.amountPaise, e.writeOff.reason],
      );
    }

    /* interest accrual snapshot for entries that no longer accrue */
    if (["closed", "settled", "written_off"].includes(e.status)) {
      const asOf =
        e.writeOff?.date ??
        e.closures[e.closures.length - 1]?.at.slice(0, 10) ??
        todayISO();
      const summary = summarizeEntry(e, incoming.payments, asOf, incoming.settings.overdueRateBp, incoming.settings.overdueRateBasis ?? "monthly");
      await client.query(
        `INSERT INTO interest_accruals (workspace_id, entry_id, as_of_date, basis_status, eligible_days,
            base_interest_paise, overdue_days, overdue_interest_paise, total_interest_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (workspace_id, entry_id, as_of_date, basis_status) DO NOTHING`,
        [
          workspaceId,
          e.id,
          asOf,
          e.status,
          summary.eligibleDays,
          summary.interestAccruedPaise - summary.overdueInterestPaise,
          summary.overdueDays,
          summary.overdueInterestPaise,
          summary.interestAccruedPaise,
        ],
      );
    }

    if (!prev) {
      changes.push({ action: "ledger.create", entityType: "ledger_entry", entityId: e.id });
      if (e.status !== "draft" && e.status !== "cancelled" && e.principalPaise > 0) {
        await postJournalEntry(client as PoolClient, {
          workspaceId,
          entryDate: e.entryDate,
          sourceType: "ledger_disbursement",
          sourceId: e.id,
          memo: `Disbursement for ${e.id}`,
          createdBy: actor.name,
          lines: [
            { accountCode: "1100", accountName: "Loans Receivable", debitPaise: e.principalPaise, creditPaise: 0 },
            { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 0, creditPaise: e.principalPaise },
          ],
        });
        if (e.additionalChargesPaise > 0) {
          await postJournalEntry(client as PoolClient, {
            workspaceId,
            entryDate: e.entryDate,
            sourceType: "ledger_charges",
            sourceId: e.id,
            memo: `Initial charges for ${e.id}`,
            createdBy: actor.name,
            lines: [
              { accountCode: "1200", accountName: "Accrued Charges Receivable", debitPaise: e.additionalChargesPaise, creditPaise: 0 },
              { accountCode: "4100", accountName: "Fee & Charges Income", debitPaise: 0, creditPaise: e.additionalChargesPaise },
            ],
          });
        }
      }
    } else if (prev.status !== e.status) {
      changes.push({
        action: "ledger.status_change",
        entityType: "ledger_entry",
        entityId: e.id,
        metadata: { from: prev.status, to: e.status },
      });
      if (e.writeOff && !prev.writeOff && e.writeOff.amountPaise > 0) {
        await postJournalEntry(client as PoolClient, {
          workspaceId,
          entryDate: e.writeOff.date,
          sourceType: "ledger_write_off",
          sourceId: e.id,
          memo: `Write-off for ${e.id}: ${e.writeOff.reason}`,
          createdBy: actor.name,
          lines: [
            { accountCode: "5000", accountName: "Bad Debt Expense", debitPaise: e.writeOff.amountPaise, creditPaise: 0 },
            { accountCode: "1100", accountName: "Loans Receivable", debitPaise: 0, creditPaise: e.writeOff.amountPaise },
          ],
        });
      }
    } else if (!same(prev, e)) {
      changes.push({ action: "ledger.update", entityType: "ledger_entry", entityId: e.id });
    }
  }
  const archiveEntries = before.entries.filter((e) => !incomingEntryIds.has(e.id)).map((e) => e.id);
  if (archiveEntries.length > 0) {
    await client.query(`UPDATE ledger_entries SET archived_at = now(), updated_at = now() WHERE workspace_id = $1 AND id = ANY($2::text[])`, [
      workspaceId,
      archiveEntries,
    ]);
    for (const id of archiveEntries) changes.push({ action: "ledger.archive", entityType: "ledger_entry", entityId: id });
  }

  /* ------------------------------- payments ------------------------------- */
  const beforePayments = new Map(before.payments.map((p) => [p.id, p]));
  const incomingPayments = new Map(incoming.payments.map((p) => [p.id, p]));
  // Payment rows are append-only: an existing payment must still exist and keep
  // its original amount, allocation, entry and receipt details.
  for (const old of before.payments) {
    const now = incomingPayments.get(old.id);
    if (!now) {
      throw new WorkspaceWriteError(
        409,
        "payment_history",
        `Payment ${old.id} cannot be removed. Record a reversal instead.`,
      );
    }
    if (!same(immutablePaymentFields(old), immutablePaymentFields(now))) {
      throw new WorkspaceWriteError(
        409,
        "payment_history",
        `Payment ${old.id} cannot be edited after posting. Record a reversal and a new payment instead.`,
      );
    }
    if (old.status === "reversed" && now.status !== "reversed") {
      throw new WorkspaceWriteError(409, "payment_history", `Payment ${old.id} was reversed and cannot be posted again.`);
    }
  }
  const writtenOffEntries = new Map(
    incoming.entries.filter((e) => e.writeOff).map((e) => [e.id, e.writeOff!]),
  );
  for (const p of incoming.payments) {
    const prev = beforePayments.get(p.id);
    if (!prev) {
      await client.query(
        `INSERT INTO payments (workspace_id, id, receipt_no, customer_id, entry_id, date, amount_paise, method, kind,
            reference, notes, status, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          workspaceId,
          p.id,
          p.receiptNo,
          p.customerId,
          p.entryId,
          p.date,
          p.amountPaise,
          p.method,
          p.kind ?? "receipt",
          p.reference ?? "",
          p.notes ?? "",
          p.status,
          actor.name,
          p.createdAt || new Date().toISOString(),
        ],
      );
      await client.query(
        `INSERT INTO payment_allocations (workspace_id, payment_id, principal_paise, interest_paise, charges_paise)
         VALUES ($1, $2, $3, $4, $5)`,
        [workspaceId, p.id, p.allocation.principalPaise, p.allocation.interestPaise, p.allocation.chargesPaise],
      );
      if (p.status === "posted" && p.amountPaise > 0) {
        const payKind = p.kind === "adjustment" ? "adjustment" : "receipt";
        const accruedAvailable =
          p.allocation.chargesPaise > 0
            ? await getOpenAccruedChargesPaise(client as PoolClient, workspaceId)
            : 0;
        await postJournalEntry(client as PoolClient, {
          workspaceId,
          entryDate: p.date,
          sourceType: "payment_posted",
          sourceId: p.id,
          memo: `${payKind === "adjustment" ? "Adjustment" : "Payment"} ${p.receiptNo} (${p.method}) for ${p.entryId}`,
          createdBy: actor.name,
          lines: buildPaymentJournalLines({
            kind: payKind,
            amountPaise: p.amountPaise,
            principalPaise: p.allocation.principalPaise,
            interestPaise: p.allocation.interestPaise,
            chargesPaise: p.allocation.chargesPaise,
            accruedChargesAvailablePaise: accruedAvailable,
          }),
        });
      }
      changes.push({
        action: p.kind === "adjustment" ? "payment.adjustment" : "payment.create",
        entityType: "payment",
        entityId: p.id,
        metadata: { entryId: p.entryId, amountPaise: p.amountPaise },
      });
    } else if (prev.status === "posted" && p.status === "reversed") {
      await client.query(`UPDATE payments SET status = 'reversed', updated_at = now() WHERE workspace_id = $1 AND id = $2`, [
        workspaceId,
        p.id,
      ]);
      await client.query(
        `INSERT INTO payment_reversals (workspace_id, payment_id, at, reason, by_name)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, payment_id) DO NOTHING`,
        [workspaceId, p.id, p.reversal?.at ?? new Date().toISOString(), p.reversal?.reason ?? "", p.reversal?.by ?? actor.name],
      );
      const revKind = p.kind === "adjustment" ? "adjustment" : "receipt";
      const fallback = buildPaymentJournalLines({
        kind: revKind,
        amountPaise: p.amountPaise,
        principalPaise: p.allocation.principalPaise,
        interestPaise: p.allocation.interestPaise,
        chargesPaise: p.allocation.chargesPaise,
      }).map((l) => ({ ...l, debitPaise: l.creditPaise, creditPaise: l.debitPaise }));
      await reverseJournalEntry(client as PoolClient, {
        workspaceId,
        originalSourceType: "payment_posted",
        originalSourceId: p.id,
        reversalSourceType: "payment_reversal",
        reversalSourceId: p.id,
        entryDate: (p.reversal?.at ?? new Date().toISOString()).slice(0, 10),
        memo: `Reversal of ${p.receiptNo}: ${p.reversal?.reason ?? ""}`,
        createdBy: actor.name,
        fallbackLines: fallback,
      });
      changes.push({ action: "payment.reverse", entityType: "payment", entityId: p.id, metadata: { entryId: p.entryId } });
    }
    if (p.status === "posted") {
      const wo = writtenOffEntries.get(p.entryId);
      if (wo && p.date >= wo.date) {
        await client.query(
          `INSERT INTO recoveries_after_writeoff (workspace_id, entry_id, payment_id, amount_paise, date)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (workspace_id, payment_id) DO NOTHING`,
          [workspaceId, p.entryId, p.id, p.amountPaise, p.date],
        );
      }
    }
  }

  /* ------------------------------- documents ------------------------------ */
  const beforeDocs = new Map(before.documents.map((d) => [d.id, d]));
  for (const d of incoming.documents) {
    const prev = beforeDocs.get(d.id);
    if (prev) {
      if (!same(prev.snapshot, d.snapshot)) {
        throw new WorkspaceWriteError(
          409,
          "document_immutable",
          `Document ${d.number} is an immutable snapshot and cannot be changed. Generate a new revision instead.`,
        );
      }
      continue;
    }
    const hash = createHash("sha256").update(canonicalJson(d.snapshot)).digest("hex");
    await client.query(
      `INSERT INTO documents (workspace_id, id, number, type, revision, doc_key, customer_id, entry_id, created_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        workspaceId,
        d.id,
        d.number,
        d.type,
        d.revision,
        d.key ?? null,
        d.customerId ?? null,
        d.entryId ?? null,
        d.createdAt || new Date().toISOString(),
        actor.name,
      ],
    );
    await client.query(
      `INSERT INTO document_revisions (workspace_id, document_id, revision, snapshot, snapshot_hash, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [workspaceId, d.id, d.revision, JSON.stringify(d.snapshot), hash, d.createdAt || new Date().toISOString()],
    );
    changes.push({ action: "document.generate", entityType: "document", entityId: d.id, metadata: { type: d.type } });
  }
  // Existing documents are never deleted or archived by a save.
}

async function writePersonalRecords(
  client: Queryable,
  workspaceId: string,
  incoming: Database,
  before: Database,
  changes: AuditChange[],
): Promise<void> {
  const beforeAssets = new Map(before.assets.map((a) => [a.id, a]));
  const incomingIds = new Set(incoming.assets.map((a) => a.id));
  for (const a of incoming.assets) {
    const prev = beforeAssets.get(a.id);
    await client.query(
      `INSERT INTO personal_assets (workspace_id, id, code, name, category, purchase_paise, purchase_date, seller_name, invoice_number, photos, notes,
          valuation_method, manual_value_paise, estimated_resale_pct, status, sale_date, sale_proceeds_paise, sale_notes, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (workspace_id, id) DO UPDATE SET
         code = EXCLUDED.code, name = EXCLUDED.name, category = EXCLUDED.category,
         purchase_paise = EXCLUDED.purchase_paise, purchase_date = EXCLUDED.purchase_date,
         seller_name = EXCLUDED.seller_name, invoice_number = EXCLUDED.invoice_number,
         photos = EXCLUDED.photos, notes = EXCLUDED.notes, valuation_method = EXCLUDED.valuation_method,
         manual_value_paise = EXCLUDED.manual_value_paise, estimated_resale_pct = EXCLUDED.estimated_resale_pct,
         status = EXCLUDED.status, sale_date = EXCLUDED.sale_date, sale_proceeds_paise = EXCLUDED.sale_proceeds_paise,
         sale_notes = EXCLUDED.sale_notes, updated_at = now(), archived_at = NULL`,
      [
        workspaceId,
        a.id,
        a.code,
        a.name,
        a.category,
        a.purchasePaise,
        a.purchaseDate,
        a.sellerName ?? "",
        a.invoiceNumber ?? "",
        JSON.stringify(a.photos ?? []),
        a.notes ?? "",
        a.valuationMethod,
        a.manualValuePaise ?? null,
        a.estimatedResalePct,
        a.status,
        a.sale?.date ?? null,
        a.sale?.proceedsPaise ?? null,
        a.sale?.notes ?? null,
        a.createdAt || new Date().toISOString(),
      ],
    );
    if (!prev || !same(prev.components, a.components)) {
      await client.query(`DELETE FROM asset_components WHERE workspace_id = $1 AND asset_id = $2`, [workspaceId, a.id]);
      for (const c of a.components) {
        await client.query(
          `INSERT INTO asset_components (workspace_id, asset_id, metal, label, gross_weight_mg, purity_bp) VALUES ($1,$2,$3,$4,$5,$6)`,
          [workspaceId, a.id, c.metal, c.label ?? "", c.grossWeightMg, c.purityBp],
        );
      }
    }
    await client.query(
      `INSERT INTO asset_transactions (workspace_id, asset_id, kind, date, amount_paise, notes)
       VALUES ($1, $2, 'acquisition', $3, $4, $5)
       ON CONFLICT (workspace_id, asset_id, kind) DO UPDATE SET date = EXCLUDED.date, amount_paise = EXCLUDED.amount_paise, notes = EXCLUDED.notes`,
      [workspaceId, a.id, a.purchaseDate, a.purchasePaise, a.notes ?? ""],
    );
    if (a.sale) {
      await client.query(
        `INSERT INTO asset_transactions (workspace_id, asset_id, kind, date, amount_paise, notes)
         VALUES ($1, $2, 'sale', $3, $4, $5)
         ON CONFLICT (workspace_id, asset_id, kind) DO UPDATE SET date = EXCLUDED.date, amount_paise = EXCLUDED.amount_paise, notes = EXCLUDED.notes`,
        [workspaceId, a.id, a.sale.date, a.sale.proceedsPaise, a.sale.notes ?? ""],
      );
    }
    if (!prev || !same(prev.sale, a.sale)) {
      const valuation = valueAsset(a, incoming.prices, incoming.settings.estimatedResalePct);
      const hasLive = incoming.prices.some((p) => !p.custom && p.dataKind === "live");
      await client.query(
        `INSERT INTO asset_valuations (workspace_id, asset_id, method, source, value_paise, resale_value_paise, net_weight_mg)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          workspaceId,
          a.id,
          a.valuationMethod,
          a.valuationMethod === "manual" ? "manual" : hasLive ? "live_market" : "simulated_market",
          valuation.marketValuePaise,
          valuation.resaleValuePaise,
          valuation.netWeightMg,
        ],
      );
    }
    if (!prev) changes.push({ action: "asset.create", entityType: "asset", entityId: a.id });
    else if (prev.status !== a.status || !same(prev.sale, a.sale)) {
      changes.push({ action: "asset.sale", entityType: "asset", entityId: a.id, metadata: { status: a.status } });
    } else if (!same(prev, a)) changes.push({ action: "asset.update", entityType: "asset", entityId: a.id });
  }
  const archiveAssets = before.assets.filter((a) => !incomingIds.has(a.id)).map((a) => a.id);
  if (archiveAssets.length > 0) {
    await client.query(`UPDATE personal_assets SET archived_at = now(), updated_at = now() WHERE workspace_id = $1 AND id = ANY($2::text[])`, [
      workspaceId,
      archiveAssets,
    ]);
    for (const id of archiveAssets) changes.push({ action: "asset.archive", entityType: "asset", entityId: id });
  }
}
