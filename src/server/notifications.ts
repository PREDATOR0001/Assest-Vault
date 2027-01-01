import "server-only";

import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

import { addDays, todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { summarizeEntry } from "@/lib/interest";
import { loadWorkspaceSlice } from "@/server/workspace-store";
import type { Workspace } from "@/types";

/**
 * Notification channels and in-app reminders.
 *
 * In-app notifications are stored in PostgreSQL per workspace. External
 * channels (email, SMS, push) are interfaces only: without provider
 * credentials they report `delivered: false, reason: "not_configured"` and
 * never pretend a message was sent.
 */

export interface OutboundMessage {
  workspaceId: string;
  title: string;
  body: string;
  to?: string;
}

export interface DeliveryResult {
  channel: string;
  delivered: boolean;
  reason?: string;
}

export interface NotificationChannel {
  name: "email" | "sms" | "push";
  isConfigured(): boolean;
  send(message: OutboundMessage): Promise<DeliveryResult>;
}

class UnconfiguredChannel implements NotificationChannel {
  constructor(public name: "email" | "sms" | "push", private envKey: string) {}
  isConfigured(): boolean {
    return Boolean(process.env[this.envKey]?.trim());
  }
  async send(): Promise<DeliveryResult> {
    if (!this.isConfigured()) {
      return { channel: this.name, delivered: false, reason: "not_configured" };
    }
    // A real provider adapter must be added here (for example an email API
    // client). Until then the channel does not claim delivery.
    return { channel: this.name, delivered: false, reason: "provider_not_implemented" };
  }
}

export function notificationChannels(): NotificationChannel[] {
  return [
    new UnconfiguredChannel("email", "EMAIL_PROVIDER_KEY"),
    new UnconfiguredChannel("sms", "SMS_PROVIDER_KEY"),
    new UnconfiguredChannel("push", "PUSH_PROVIDER_KEY"),
  ];
}

/** Try every configured external channel. Returns per-channel results only. */
export async function deliverExternal(message: OutboundMessage): Promise<DeliveryResult[]> {
  const results: DeliveryResult[] = [];
  for (const channel of notificationChannels()) {
    try {
      results.push(await channel.send(message));
    } catch (error) {
      results.push({
        channel: channel.name,
        delivered: false,
        reason: error instanceof Error ? error.message : "send_failed",
      });
    }
  }
  return results;
}

/* -------------------------------------------------------------------------- */
/* In-app reminders (due soon / overdue)                                       */
/* -------------------------------------------------------------------------- */

/**
 * Create due-date and overdue reminders for one workspace. The dedupe key
 * contains the entry id, the reminder kind and the date, so a second run on
 * the same day creates nothing new. Returns the number of new notifications.
 */
export async function generateReminders(
  workspaceId: string,
  options: { dueWithinDays?: number; client?: PoolClient; kind?: Workspace } = {},
): Promise<{ created: number; rev?: number; dueWithinDays: number; skippedDue: boolean; skippedOverdue: boolean }> {
  const client = options.client ?? (await getPool().connect());
  const ownClient = !options.client;
  try {
    if (ownClient) await client.query("BEGIN");
    await setWorkspaceRls(client, workspaceId);
    const wsRes = await client.query<{ kind: Workspace }>(
      `SELECT kind FROM workspaces WHERE id = $1 AND archived_at IS NULL`,
      [workspaceId],
    );
    if (!wsRes.rows[0] || wsRes.rows[0].kind !== "business") {
      if (ownClient) await client.query("COMMIT");
      return { created: 0, dueWithinDays: options.dueWithinDays ?? 7, skippedDue: false, skippedOverdue: false };
    }
    const prefsRes = await client.query<{
      role: string;
      due_reminders: boolean;
      overdue_reminders: boolean;
      due_within_days: number;
    }>(
      `SELECT m.role, p.due_reminders, p.overdue_reminders, p.due_within_days
       FROM notification_preferences p
       JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = p.user_id
       WHERE p.workspace_id = $1`,
      [workspaceId],
    );
    const hasPrefs = prefsRes.rows.length > 0;
    const allowDue = !hasPrefs || prefsRes.rows.some((r) => r.due_reminders);
    const allowOverdue = !hasPrefs || prefsRes.rows.some((r) => r.overdue_reminders);
    const ownerPref = prefsRes.rows.find((r) => r.role === "owner");
    const derivedWithin = ownerPref
      ? Number(ownerPref.due_within_days)
      : hasPrefs
        ? Math.max(...prefsRes.rows.map((r) => Number(r.due_within_days)))
        : 7;
    const within = Math.min(60, Math.max(1, Math.round(options.dueWithinDays ?? derivedWithin)));

    if (!allowDue && !allowOverdue) {
      if (ownClient) await client.query("COMMIT");
      return { created: 0, dueWithinDays: within, skippedDue: true, skippedOverdue: true };
    }

    const db = await loadWorkspaceSlice(client, workspaceId, "business");
    const today = todayISO();
    let created = 0;
    let skippedDue = false;
    let skippedOverdue = false;
    for (const entry of db.entries) {
      if (["draft", "cancelled", "closed", "settled", "written_off"].includes(entry.status)) continue;
      const summary = summarizeEntry(entry, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
      const customer = db.customers.find((c) => c.id === entry.customerId);
      const customerName = customer?.fullName ?? entry.customerId;
      let kind: "due" | "overdue" | null = null;
      let title = "";
      let message = "";
      if (summary.isOverdue && summary.overdueDays > 0) {
        if (!allowOverdue) {
          skippedOverdue = true;
          continue;
        }
        kind = "overdue";
        title = `Entry ${entry.id} is overdue`;
        message = `${customerName} is ${summary.overdueDays} day${summary.overdueDays === 1 ? "" : "s"} past the due date. Total due ₹${Math.round(summary.totalDuePaise / 100).toLocaleString("en-IN")}.`;
      } else if (entry.dueDate >= today && entry.dueDate <= addDays(today, within)) {
        if (!allowDue) {
          skippedDue = true;
          continue;
        }
        kind = "due";
        title = `Entry ${entry.id} is due soon`;
        message = `${customerName}: due on ${entry.dueDate}. Total due ₹${Math.round(summary.totalDuePaise / 100).toLocaleString("en-IN")}.`;
      }
      if (!kind) continue;
      const dedupeKey = `${kind}:${entry.id}:${today}`;
      const id = `NTF-R-${createHash("sha1").update(`${workspaceId}:${dedupeKey}`).digest("hex").slice(0, 10)}`;
      const inserted = await client.query(
        `INSERT INTO notifications (workspace_id, id, kind, title, message, at, read, href, dedupe_key)
         VALUES ($1, $2, $3, $4, $5, now(), false, $6, $7)
         ON CONFLICT (workspace_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
        [workspaceId, id, kind, title, message, `/ledger/${entry.id}`, dedupeKey],
      );
      if (inserted.rowCount) created += 1;
    }

    // Document expiry reminders (within 30 days or already expired).
    const expiringDocs = await client.query<{
      id: string;
      original_name: string;
      entity_type: string;
      entity_id: string;
      expiry_date: string;
    }>(
      `SELECT id, original_name, entity_type, entity_id, expiry_date::text
       FROM document_files
       WHERE workspace_id = $1 AND expiry_date IS NOT NULL AND expiry_date <= $2::date`,
      [workspaceId, addDays(today, 30)],
    );
    for (const doc of expiringDocs.rows) {
      const expired = doc.expiry_date < today;
      const dedupeKey = `doc-expiry:${doc.id}:${today}`;
      const nid = `NTF-D-${createHash("sha1").update(`${workspaceId}:${dedupeKey}`).digest("hex").slice(0, 10)}`;
      const href =
        doc.entity_type === "customer" || doc.entity_type === "kyc"
          ? `/customers/${doc.entity_id}`
          : doc.entity_type === "ledger_entry"
            ? `/ledger/${doc.entity_id}`
            : doc.entity_type === "asset"
              ? `/vault`
              : `/documents`;
      const inserted = await client.query(
        `INSERT INTO notifications (workspace_id, id, kind, title, message, at, read, href, dedupe_key)
         VALUES ($1,$2,'document',$3,$4,now(),false,$5,$6)
         ON CONFLICT (workspace_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
        [
          workspaceId,
          nid,
          expired ? `Document expired: ${doc.original_name}` : `Document expiring soon: ${doc.original_name}`,
          expired
            ? `${doc.original_name} expired on ${doc.expiry_date}. Please upload a renewed copy.`
            : `${doc.original_name} expires on ${doc.expiry_date}.`,
          href,
          dedupeKey,
        ],
      );
      if (inserted.rowCount) created += 1;
    }

    let nextRev: number | undefined;
    if (created > 0) {
      const revRes = await client.query<{ rev: string }>(
        `UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev`,
        [workspaceId],
      );
      if (revRes.rows[0]) nextRev = Number(revRes.rows[0].rev);
    }
    if (ownClient) await client.query("COMMIT");
    return { created, rev: nextRev, dueWithinDays: within, skippedDue, skippedOverdue };
  } catch (error) {
    if (ownClient) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    if (ownClient) client.release();
  }
}
