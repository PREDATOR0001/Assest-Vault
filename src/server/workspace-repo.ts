import "server-only";

import type { PoolClient } from "pg";

import { getPool, setWorkspaceRls } from "@/lib/db";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import { ensureReady, ensureSystemPrices } from "@/server/migrate";
import {
  WorkspaceWriteError,
  emptySlice,
  loadWorkspaceSlice,
  seedSlice,
  writeWorkspaceSlice,
  type WriteActor,
} from "@/server/workspace-store";
import type { Database, Workspace, WorkspaceRole } from "@/types";

export class WorkspaceAccessError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 1, staff: 2, admin: 3, owner: 4 };

export interface WorkspaceSummary {
  id: string;
  name: string;
  kind: Workspace;
  role: WorkspaceRole;
}

export interface WorkspaceData {
  workspace: WorkspaceSummary;
  rev: number;
  db: Database;
}

/** All active workspaces that the user is a member of. */
export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  await ensureReady();
  const res = await getPool().query<{ id: string; name: string; kind: Workspace; role: WorkspaceRole }>(
    `SELECT w.id, w.name, w.kind, m.role
     FROM workspace_members m
     JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = $1 AND w.archived_at IS NULL
     ORDER BY CASE w.kind WHEN 'business' THEN 0 ELSE 1 END, w.created_at ASC`,
    [userId],
  );
  return res.rows;
}

/** The role of a user in one workspace, or null when not a member. */
export async function getMembership(userId: string, workspaceId: string): Promise<WorkspaceRole | null> {
  await ensureReady();
  const res = await getPool().query<{ role: WorkspaceRole }>(
    `SELECT m.role FROM workspace_members m
     JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.workspace_id = $1 AND m.user_id = $2 AND w.archived_at IS NULL`,
    [workspaceId, userId],
  );
  return res.rows[0]?.role ?? null;
}

/** Throw 403 unless the user is a member with at least `minRole`. */
export async function assertMembership(
  userId: string,
  workspaceId: string,
  minRole: WorkspaceRole = "viewer",
): Promise<WorkspaceRole> {
  const role = await getMembership(userId, workspaceId);
  if (!role) {
    throw new WorkspaceAccessError(403, "not_a_member", "You do not have access to this workspace.");
  }
  if (ROLE_RANK[role] < ROLE_RANK[minRole]) {
    throw new WorkspaceAccessError(403, "forbidden", `This action needs the ${minRole} role or higher.`);
  }
  return role;
}

/**
 * Pick the workspace a session should work in. The session stores the active
 * workspace id; the server re-checks membership every time. If the stored id
 * is missing or no longer allowed, fall back to the first allowed workspace.
 */
export async function resolveActiveWorkspace(
  userId: string,
  activeWorkspaceId: string | null,
): Promise<WorkspaceSummary | null> {
  const workspaces = await listUserWorkspaces(userId);
  if (workspaces.length === 0) return null;
  if (activeWorkspaceId) {
    const match = workspaces.find((w) => w.id === activeWorkspaceId);
    if (match) return match;
  }
  return workspaces[0];
}

export async function loadWorkspaceForUser(userId: string, workspaceId: string): Promise<WorkspaceData> {
  await ensureReady();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspaceId);
    const res = await client.query<{ id: string; name: string; kind: Workspace; role: WorkspaceRole; rev: string }>(
      `SELECT w.id, w.name, w.kind, m.role, w.rev
       FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
       WHERE w.id = $1 AND m.user_id = $2 AND w.archived_at IS NULL`,
      [workspaceId, userId],
    );
    const row = res.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      throw new WorkspaceAccessError(403, "not_a_member", "You do not have access to this workspace.");
    }
    const db = await loadWorkspaceSlice(client, row.id, row.kind);
    await client.query("COMMIT");
    return {
      workspace: { id: row.id, name: row.name, kind: row.kind, role: row.role },
      rev: Number(row.rev),
      db,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function getWorkspaceRev(userId: string, workspaceId: string): Promise<number> {
  await ensureReady();
  const res = await getPool().query<{ rev: string }>(
    `SELECT w.rev FROM workspaces w
     JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $2
     WHERE w.id = $1 AND w.archived_at IS NULL`,
    [workspaceId, userId],
  );
  if (!res.rows[0]) throw new WorkspaceAccessError(403, "not_a_member", "You do not have access to this workspace.");
  return Number(res.rows[0].rev);
}

export type SaveOutcome =
  | { status: "saved"; rev: number }
  | { status: "conflict"; rev: number; db: Database };

/**
 * Save a workspace slice.
 *
 * - The workspace row is locked, so concurrent saves are serialised.
 * - Membership and role are checked inside the transaction.
 * - `expectedRev` must equal the current version, otherwise the caller gets
 *   a conflict with the newest data (nothing is overwritten).
 * - An optional Idempotency-Key makes a repeated request return the first
 *   result instead of saving twice.
 */
export async function saveWorkspaceForUser(input: {
  userId: string;
  actorName: string;
  workspaceId: string;
  incoming: Database;
  expectedRev: number | null;
  idempotencyKey?: string | null;
}): Promise<SaveOutcome> {
  await ensureReady();
  if (
    input.expectedRev !== null &&
    (typeof input.expectedRev !== "number" || !Number.isInteger(input.expectedRev) || input.expectedRev < 0)
  ) {
    throw new WorkspaceAccessError(400, "rev_required", "A valid rev is required to save.");
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, input.workspaceId);
    const ws = await client.query<{ id: string; kind: Workspace; rev: string; role: WorkspaceRole }>(
      `SELECT w.id, w.kind, w.rev, m.role
       FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $2
       WHERE w.id = $1 AND w.archived_at IS NULL
       FOR UPDATE OF w`,
      [input.workspaceId, input.userId],
    );
    const row = ws.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      throw new WorkspaceAccessError(403, "not_a_member", "You do not have access to this workspace.");
    }
    if (input.idempotencyKey) {
      const prior = await client.query<{ response: { rev: number } }>(
        `SELECT response FROM idempotency_keys WHERE workspace_id = $1 AND key = $2`,
        [input.workspaceId, input.idempotencyKey],
      );
      if (prior.rows[0]) {
        await client.query("ROLLBACK");
        return { status: "saved", rev: Number(prior.rows[0].response.rev) };
      }
    }
    const currentRev = Number(row.rev);
    const revOk = input.expectedRev === currentRev || (input.expectedRev === null && currentRev === 0);
    if (!revOk) {
      const db = await loadWorkspaceSlice(client, input.workspaceId, row.kind);
      await client.query("ROLLBACK");
      return { status: "conflict", rev: currentRev, db };
    }
    const before = await loadWorkspaceSlice(client, input.workspaceId, row.kind);
    const actor: WriteActor = { userId: input.userId, name: input.actorName, role: row.role };
    await writeWorkspaceSlice(client, input.workspaceId, row.kind, input.incoming, before, actor);
    const nextRev = currentRev + 1;
    await client.query(`UPDATE workspaces SET rev = $2, updated_at = now() WHERE id = $1`, [input.workspaceId, nextRev]);
    if (input.idempotencyKey) {
      await client.query(
        `INSERT INTO idempotency_keys (workspace_id, key, response) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (workspace_id, key) DO NOTHING`,
        [input.workspaceId, input.idempotencyKey, JSON.stringify({ rev: nextRev })],
      );
    }
    await client.query("COMMIT");
    return { status: "saved", rev: nextRev };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof WorkspaceWriteError) {
      throw new WorkspaceAccessError(error.status, error.code, error.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Replace one workspace's records with fresh sample data. Owner only. This is
 * the "reset demo data" action; it is never run automatically on existing data.
 */
export async function resetWorkspaceForUser(
  userId: string,
  workspaceId: string,
  actorName: string,
): Promise<WorkspaceData> {
  await ensureReady();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspaceId);
    const ws = await client.query<{ id: string; name: string; kind: Workspace; rev: string; role: WorkspaceRole }>(
      `SELECT w.id, w.name, w.kind, w.rev, m.role
       FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $2
       WHERE w.id = $1 AND w.archived_at IS NULL FOR UPDATE OF w`,
      [workspaceId, userId],
    );
    const row = ws.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      throw new WorkspaceAccessError(403, "not_a_member", "You do not have access to this workspace.");
    }
    if (row.role !== "owner") {
      await client.query("ROLLBACK");
      throw new WorkspaceAccessError(403, "forbidden", "Only a workspace owner can reset the data.");
    }
    await clearWorkspaceRecords(client, workspaceId);
    const seed = seedSlice(row.kind);
    const actor: WriteActor = { userId, name: actorName, role: row.role };
    await writeWorkspaceSlice(client, workspaceId, row.kind, seed, emptySlice(row.kind), actor);
    const nextRev = Number(row.rev) + 1;
    await client.query(`UPDATE workspaces SET rev = $2, updated_at = now() WHERE id = $1`, [workspaceId, nextRev]);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id)
       VALUES ($1, $2, $3, 'workspace.reset', 'workspace', $1)`,
      [workspaceId, userId, actorName],
    );
    await client.query("COMMIT");
    await ensureSystemPrices(client as unknown as PoolClient);
    return {
      workspace: { id: row.id, name: row.name, kind: row.kind, role: row.role },
      rev: nextRev,
      db: await loadWorkspaceSlice(client, row.id, row.kind),
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof WorkspaceWriteError) {
      throw new WorkspaceAccessError(error.status, error.code, error.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Remove the replaceable records of a workspace (settings, alerts and sequences are reset too). */
async function clearWorkspaceRecords(client: PoolClient, workspaceId: string): Promise<void> {
  // Order matters because of foreign keys. Documents revisions are immutable
  // snapshots, so the reset refuses to run once any document exists.
  const docs = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM documents WHERE workspace_id = $1`, [workspaceId]);
  if (Number(docs.rows[0]?.n ?? 0) > 0) {
    throw new WorkspaceAccessError(
      409,
      "reset_blocked",
      "This workspace has issued documents. Immutable document history cannot be reset. Create a new workspace instead.",
    );
  }
  await client.query(`DELETE FROM recoveries_after_writeoff WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM payment_reversals WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM payment_allocations WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM payments WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM collateral_components WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM collateral_items WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM interest_accruals WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM ledger_status_history WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM ledger_closures WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM ledger_reopenings WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM write_offs WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM ledger_disbursements WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM ledger_terms WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM interest_rules WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM ledger_entries WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM customer_contacts WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM customer_addresses WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM customers WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM asset_valuations WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM asset_transactions WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM asset_components WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM personal_assets WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM price_alerts WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM notifications WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM market_price_history WHERE workspace_id = $1`, [workspaceId]);
  await client.query(`DELETE FROM market_prices WHERE workspace_id = $1 AND custom = true`, [workspaceId]);
  await client.query(`DELETE FROM sequences WHERE workspace_id = $1`, [workspaceId]);
}

/** Create a new, empty business workspace owned by the user. */
export async function createBusinessWorkspaceForUser(
  userId: string,
  actorName: string,
  name: string,
): Promise<WorkspaceSummary> {
  await ensureReady();
  const clean = name.trim();
  if (clean.length < 2 || clean.length > 80) {
    throw new WorkspaceAccessError(400, "invalid_name", "Workspace name must have 2 to 80 characters.");
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const id = `ws-${crypto.randomUUID()}`;
    await setWorkspaceRls(client, id);
    await client.query(
      `INSERT INTO workspaces (id, name, kind, owner_user_id) VALUES ($1, $2, 'business', $3)`,
      [id, clean, userId],
    );
    await client.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [id, userId],
    );
    const settings = emptySlice("business").settings;
    await client.query(
      `INSERT INTO app_settings (workspace_id, business, default_rate_bp, default_rate_basis, default_interest_method,
          default_grace_days, overdue_rate_bp, estimated_resale_pct, business_workspace_label, personal_workspace_label)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        JSON.stringify(settings.business),
        settings.defaultRateBp,
        settings.defaultRateBasis,
        settings.defaultInterestMethod,
        settings.defaultGraceDays,
        settings.overdueRateBp,
        settings.estimatedResalePct,
        settings.businessWorkspaceLabel,
        settings.personalWorkspaceLabel,
      ],
    );
    await client.query(
      `INSERT INTO interest_rules (workspace_id, scope, rate_bp, overdue_rate_bp, rate_basis, interest_method, grace_days)
       VALUES ($1, 'workspace', $2, $3, $4, $5, $6)`,
      [id, settings.defaultRateBp, settings.overdueRateBp, settings.defaultRateBasis, settings.defaultInterestMethod, settings.defaultGraceDays],
    );
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, 'workspace.create', 'workspace', $1, '{}'::jsonb)`,
      [id, userId, actorName],
    );
    await client.query("COMMIT");
    return { id, name: clean, kind: "business", role: "owner" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Audit trail for a workspace with optional filters and pagination. Owner and admin only. */
export async function listAuditLogsForUser(
  userId: string,
  workspaceId: string,
  options: number | { limit?: number; offset?: number; sort?: "newest" | "oldest"; action?: string; actor?: string; entityType?: string; search?: string; from?: string; to?: string } = 100,
): Promise<{ id: number; action: string; entityType: string; entityId: string; actorName: string; at: string; metadata: Record<string, unknown> }[]> {
  await assertMembership(userId, workspaceId, "admin");
  const opts = typeof options === "number" ? { limit: options } : options;
  const limit = Math.min(Math.max(1, opts.limit ?? 100), 500);
  const offset = Math.max(0, opts.offset ?? 0);
  const orderDir = opts.sort === "oldest" ? "ASC" : "DESC";
  const where: string[] = ["workspace_id = $1"];
  const params: unknown[] = [workspaceId];

  if (opts.action?.trim()) {
    params.push(opts.action.trim());
    where.push(`action = $${params.length}`);
  }
  if (opts.entityType?.trim()) {
    params.push(opts.entityType.trim());
    where.push(`entity_type = $${params.length}`);
  }
  if (opts.actor?.trim()) {
    params.push(`%${opts.actor.trim()}%`);
    where.push(`actor_name ILIKE $${params.length}`);
  }
  if (opts.from?.trim()) {
    params.push(opts.from.trim());
    where.push(`at >= $${params.length}::date`);
  }
  if (opts.to?.trim()) {
    params.push(opts.to.trim());
    where.push(`at < ($${params.length}::date + interval '1 day')`);
  }
  if (opts.search?.trim()) {
    params.push(`%${opts.search.trim()}%`);
    where.push(`(action ILIKE $${params.length} OR entity_id ILIKE $${params.length} OR actor_name ILIKE $${params.length} OR entity_type ILIKE $${params.length})`);
  }

  params.push(limit, offset);
  const res = await getPool().query(
    `SELECT id, action, entity_type, entity_id, actor_name, at, metadata
     FROM audit_logs WHERE ${where.join(" AND ")} ORDER BY id ${orderDir} LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    actorName: r.actor_name,
    at: r.at,
    metadata: r.metadata ?? {},
  }));
}

export async function countAuditLogsForUser(
  userId: string,
  workspaceId: string,
  opts: { action?: string; actor?: string; entityType?: string; search?: string; from?: string; to?: string } = {},
): Promise<number> {
  await assertMembership(userId, workspaceId, "admin");
  const where: string[] = ["workspace_id = $1"];
  const params: unknown[] = [workspaceId];
  if (opts.action?.trim()) {
    params.push(opts.action.trim());
    where.push(`action = $${params.length}`);
  }
  if (opts.entityType?.trim()) {
    params.push(opts.entityType.trim());
    where.push(`entity_type = $${params.length}`);
  }
  if (opts.actor?.trim()) {
    params.push(`%${opts.actor.trim()}%`);
    where.push(`actor_name ILIKE $${params.length}`);
  }
  if (opts.from?.trim()) {
    params.push(opts.from.trim());
    where.push(`at >= $${params.length}::date`);
  }
  if (opts.to?.trim()) {
    params.push(opts.to.trim());
    where.push(`at < ($${params.length}::date + interval '1 day')`);
  }
  if (opts.search?.trim()) {
    params.push(`%${opts.search.trim()}%`);
    where.push(`(action ILIKE $${params.length} OR entity_id ILIKE $${params.length} OR actor_name ILIKE $${params.length} OR entity_type ILIKE $${params.length})`);
  }
  const res = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM audit_logs WHERE ${where.join(" AND ")}`,
    params,
  );
  return Number(res.rows[0]?.n ?? 0);
}

/** Import an existing JSONB database into a workspace (used by migration tests). */
export async function importDatabaseIntoWorkspace(
  client: PoolClient,
  workspaceId: string,
  kind: Workspace,
  data: Database,
  actor: WriteActor,
): Promise<void> {
  const before = await loadWorkspaceSlice(client, workspaceId, kind);
  await writeWorkspaceSlice(client, workspaceId, kind, data, before, actor);
  await client.query(`UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1`, [workspaceId]);
}

export { BUSINESS_WORKSPACE_ID };
