import "server-only";

import type { PoolClient } from "pg";

import { getPool } from "@/lib/db";
import {
  BUSINESS_WORKSPACE_ID,
  DEMO_EMAIL,
  DEMO_NAME,
  DEMO_USER_ID,
  LEGACY_PERSONAL_WORKSPACE_ID,
  personalWorkspaceId,
} from "@/lib/workspaces";
import { MIGRATIONS } from "@/server/migrations";
import {
  defaultSettings,
  emptySlice,
  loadWorkspaceSlice,
  seedSlice,
  writeWorkspaceSlice,
  type WriteActor,
} from "@/server/workspace-store";
import { createSeedDatabase } from "@/services/mock-data";
import type { AppSettings, Database, Workspace } from "@/types";

/**
 * Database bootstrap: schema migrations, legacy JSONB migration and workspace
 * setup. Runs once per server process, inside a transaction guarded by an
 * advisory lock, so two requests (or two servers) never migrate at once.
 */

const SYSTEM_ACTOR: WriteActor = { userId: null, name: "System migration", role: "owner" };

const globalForReady = globalThis as typeof globalThis & {
  __assetvaultReady?: Promise<void>;
};

export function resetReadyCache(): void {
  globalForReady.__assetvaultReady = undefined;
}

export function ensureReady(): Promise<void> {
  if (!globalForReady.__assetvaultReady) {
    globalForReady.__assetvaultReady = bootstrap().catch((error) => {
      globalForReady.__assetvaultReady = undefined;
      throw error;
    });
  }
  return globalForReady.__assetvaultReady;
}

async function bootstrap(): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(727275)");
    await runMigrations(client);
    await importLegacyUsers(client);
    await ensureSystemPrices(client);
    await ensureBaseWorkspaces(client);
    await assignLegacyMemberships(client);
    await ensurePersonalWorkspaces(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function runMigrations(client: PoolClient, onlySql = false): Promise<string[]> {
  const applied: string[] = [];
  if (!onlySql) {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
  }
  for (const migration of MIGRATIONS) {
    if (!onlySql) {
      const done = await client.query(`SELECT 1 FROM schema_migrations WHERE version = $1`, [migration.version]);
      if (done.rowCount && done.rowCount > 0) continue;
    }
    await client.query(migration.sql);
    if (!onlySql) {
      await client.query(`INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING`, [migration.version]);
      applied.push(migration.version);
    }
  }
  return applied;
}

async function tableExists(client: PoolClient, name: string): Promise<boolean> {
  const res = await client.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [`public.${name}`]);
  return Boolean(res.rows[0]?.t);
}

/** Copy accounts from the old app_users table into users (idempotent). */
async function importLegacyUsers(client: PoolClient): Promise<void> {
  if (!(await tableExists(client, "app_users"))) return;
  await client.query(
    `INSERT INTO users (id, email, name, password_hash, is_demo, created_at)
     SELECT id, lower(email), name, password_hash, is_demo, created_at FROM app_users
     ON CONFLICT (id) DO NOTHING`,
  );
  // The demo account is created lazily by loginDemo; keep it stable if present.
  await client.query(
    `INSERT INTO users (id, email, name, password_hash, is_demo)
     VALUES ($1, $2, $3, 'demo$disabled', true) ON CONFLICT (id) DO NOTHING`,
    [DEMO_USER_ID, DEMO_EMAIL, DEMO_NAME],
  );
}

/** Insert the system (shared, simulated) market feed once. */
export async function ensureSystemPrices(client: PoolClient): Promise<void> {
  const existing = await client.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM market_prices WHERE workspace_id IS NULL AND custom = false`,
  );
  if (Number(existing.rows[0]?.n ?? 0) > 0) return;
  const seed = createSeedDatabase();
  for (const p of seed.prices.filter((x) => !x.custom)) {
    await client.query(
      `INSERT INTO market_prices (workspace_id, metal, label, symbol, unit, price_paise_per_gram,
          previous_close_paise_per_gram, source, data_kind, custom, updated_at)
       VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, 'simulated', false, $8)
       ON CONFLICT (metal) WHERE workspace_id IS NULL AND custom = false DO NOTHING`,
      [
        p.metal,
        p.label,
        p.symbol,
        p.unit,
        p.pricePaisePerGram,
        p.previousClosePaisePerGram,
        "AssetVault simulated feed (not live)",
        p.updatedAt,
      ],
    );
    for (const h of p.history) {
      await client.query(
        `INSERT INTO market_price_history (workspace_id, metal, date, price_paise_per_gram)
         VALUES (NULL, $1, $2, $3)
         ON CONFLICT (workspace_id, metal, date) DO UPDATE SET price_paise_per_gram = EXCLUDED.price_paise_per_gram`,
        [p.metal, h.date, h.pricePaisePerGram],
      );
    }
  }
}

async function insertSettingsRow(client: PoolClient, workspaceId: string, settings: AppSettings): Promise<void> {
  await client.query(
    `INSERT INTO app_settings (workspace_id, business, default_rate_bp, default_rate_basis, default_interest_method,
        default_grace_days, overdue_rate_bp, estimated_resale_pct, business_workspace_label, personal_workspace_label)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (workspace_id) DO NOTHING`,
    [
      workspaceId,
      JSON.stringify(settings.business ?? {}),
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
     VALUES ($1, 'workspace', $2, $3, $4, $5, $6)
     ON CONFLICT (workspace_id) WHERE scope = 'workspace' DO NOTHING`,
    [
      workspaceId,
      settings.defaultRateBp,
      settings.overdueRateBp,
      settings.defaultRateBasis,
      settings.defaultInterestMethod,
      settings.defaultGraceDays,
    ],
  );
}

/** Create a workspace with its default settings and optional seed data. */
export async function createWorkspace(
  client: PoolClient,
  input: { id: string; name: string; kind: Workspace; ownerUserId?: string | null; data?: Database | null; rev?: number },
): Promise<void> {
  const settings = input.data?.settings ?? defaultSettings();
  await client.query(
    `INSERT INTO workspaces (id, name, kind, owner_user_id) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
    [input.id, input.name, input.kind, input.ownerUserId ?? null],
  );
  await insertSettingsRow(client, input.id, settings);
  if (input.data) {
    await writeWorkspaceSlice(client, input.id, input.kind, input.data, emptySlice(input.kind, settings), SYSTEM_ACTOR);
  }
  if (input.rev && input.rev > 0) {
    await client.query(`UPDATE workspaces SET rev = $2 WHERE id = $1`, [input.id, input.rev]);
  }
}

/**
 * Make sure the shared business workspace exists. If the old single-row
 * app_database JSONB record exists and was never migrated, move it into
 * ws-business (business records) and ws-legacy-personal (personal assets).
 * The old table is left untouched as a backup.
 */
async function ensureBaseWorkspaces(client: PoolClient): Promise<void> {
  const migrated = await client.query<{ value: string }>(`SELECT value FROM app_meta WHERE key = 'legacy_jsonb_migrated'`);
  const legacyExists = await tableExists(client, "app_database");
  let legacy: { db: Database; rev: number } | null = null;
  if (legacyExists) {
    const res = await client.query<{ data: Database; rev: string }>(`SELECT data, rev FROM app_database WHERE id = 1`);
    if (res.rows[0]?.data) legacy = { db: res.rows[0].data, rev: Number(res.rows[0].rev) };
  }

  if (legacy && migrated.rowCount === 0) {
    const settings = legacy.db.settings ?? defaultSettings();
    // Repair legacy payments whose allocation did not add up to the recorded
    // amount (a defect in the old sample data). The allocation is kept, so
    // balances stay the same; the total amount is set to the allocation sum.
    let repairedPayments = 0;
    const legacyPayments = (legacy.db.payments ?? []).map((p) => {
      const sum = p.allocation.principalPaise + p.allocation.interestPaise + p.allocation.chargesPaise;
      if (sum === p.amountPaise) return p;
      repairedPayments += 1;
      return { ...p, amountPaise: sum };
    });
    const businessSlice: Database = {
      ...emptySlice("business", settings),
      customers: legacy.db.customers ?? [],
      entries: legacy.db.entries ?? [],
      payments: legacyPayments,
      documents: legacy.db.documents ?? [],
      prices: legacy.db.prices ?? [],
      alerts: legacy.db.alerts ?? [],
      notifications: (legacy.db.notifications ?? []).filter((n) => n.workspace === "business"),
      settings,
      sequence: {
        customer: legacy.db.sequence?.customer ?? 0,
        entry2025: legacy.db.sequence?.entry2025 ?? 0,
        entry2026: legacy.db.sequence?.entry2026 ?? 0,
        payment: legacy.db.sequence?.payment ?? 0,
        document: legacy.db.sequence?.document ?? 0,
        alert: legacy.db.sequence?.alert ?? 0,
        notification: legacy.db.sequence?.notification ?? 0,
      },
    };
    const personalSlice: Database = {
      ...emptySlice("personal", settings),
      assets: legacy.db.assets ?? [],
      prices: legacy.db.prices ?? [],
      alerts: legacy.db.alerts ?? [],
      notifications: (legacy.db.notifications ?? []).filter((n) => n.workspace === "personal"),
      settings,
      sequence: {
        asset: legacy.db.sequence?.asset ?? 0,
        alert: legacy.db.sequence?.alert ?? 0,
        notification: legacy.db.sequence?.notification ?? 0,
      },
    };
    await createWorkspace(client, {
      id: BUSINESS_WORKSPACE_ID,
      name: "Business workspace",
      kind: "business",
      data: businessSlice,
      rev: Math.max(1, legacy.rev),
    });
    await createWorkspace(client, {
      id: LEGACY_PERSONAL_WORKSPACE_ID,
      name: "Personal workspace",
      kind: "personal",
      data: personalSlice,
      rev: Math.max(1, legacy.rev),
    });
    await client.query(
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('legacy_jsonb_migrated', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [new Date().toISOString()],
    );
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, 'System migration', 'legacy.migrate', 'workspace', $1, $2::jsonb)`,
      [
        BUSINESS_WORKSPACE_ID,
        JSON.stringify({
          customers: businessSlice.customers.length,
          entries: businessSlice.entries.length,
          payments: businessSlice.payments.length,
          assets: personalSlice.assets.length,
          documents: businessSlice.documents.length,
          legacyRev: legacy.rev,
          repairedPaymentAllocations: repairedPayments,
        }),
      ],
    );
    return;
  }

  // Fresh install (or already migrated): make sure ws-business exists with data.
  const ws = await client.query(`SELECT 1 FROM workspaces WHERE id = $1`, [BUSINESS_WORKSPACE_ID]);
  if (ws.rowCount === 0) {
    await createWorkspace(client, {
      id: BUSINESS_WORKSPACE_ID,
      name: "Business workspace",
      kind: "business",
      data: seedSlice("business"),
      rev: 1,
    });
  }
}

/**
 * Link real accounts that existed before the upgrade to workspaces:
 * the first real owner owns ws-business and the migrated personal workspace;
 * other accounts become staff members of ws-business.
 */
async function assignLegacyMemberships(client: PoolClient): Promise<void> {
  const users = await client.query<{ id: string }>(
    `SELECT id FROM users WHERE NOT is_demo ORDER BY created_at ASC, id ASC`,
  );
  if (users.rows.length === 0) return;
  const legacyPersonal = await client.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM workspace_members WHERE workspace_id = $1`,
    [LEGACY_PERSONAL_WORKSPACE_ID],
  );
  let first = true;
  for (const user of users.rows) {
    const biz = await client.query(`SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [
      BUSINESS_WORKSPACE_ID,
      user.id,
    ]);
    if (biz.rowCount === 0) {
      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [BUSINESS_WORKSPACE_ID, user.id, first ? "owner" : "staff"],
      );
    }
    if (first) {
      await client.query(`UPDATE workspaces SET owner_user_id = COALESCE(owner_user_id, $2) WHERE id = $1`, [
        BUSINESS_WORKSPACE_ID,
        user.id,
      ]);
      if (Number(legacyPersonal.rows[0]?.n ?? 0) === 0) {
        const hasLegacyPersonal = await client.query(`SELECT 1 FROM workspaces WHERE id = $1`, [LEGACY_PERSONAL_WORKSPACE_ID]);
        if (hasLegacyPersonal.rowCount) {
          await client.query(
            `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
            [LEGACY_PERSONAL_WORKSPACE_ID, user.id],
          );
          await client.query(`UPDATE workspaces SET owner_user_id = $2 WHERE id = $1`, [
            LEGACY_PERSONAL_WORKSPACE_ID,
            user.id,
          ]);
        }
      }
    }
    first = false;
  }
}

/** Every real user gets a private personal workspace that no other user can open. */
export async function ensurePersonalWorkspaces(client: PoolClient): Promise<void> {
  const users = await client.query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE NOT is_demo`);
  for (const user of users.rows) {
    const existing = await client.query(
      `SELECT w.id FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $1
       WHERE w.kind = 'personal' AND w.archived_at IS NULL LIMIT 1`,
      [user.id],
    );
    if (existing.rowCount && existing.rowCount > 0) continue;
    await createWorkspace(client, {
      id: personalWorkspaceId(user.id),
      name: "Personal workspace",
      kind: "personal",
      ownerUserId: user.id,
    });
    await client.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
      [personalWorkspaceId(user.id), user.id],
    );
  }
}

/**
 * Create the demo account's isolated workspaces with sample data. The demo
 * account is never a member of any real workspace.
 */
export async function ensureDemoWorkspaces(client: PoolClient): Promise<void> {
  const demoBusiness = await client.query(`SELECT 1 FROM workspaces WHERE id = $1`, ["ws-demo-business"]);
  if (demoBusiness.rowCount === 0) {
    await createWorkspace(client, {
      id: "ws-demo-business",
      name: "Demo business workspace",
      kind: "business",
      ownerUserId: DEMO_USER_ID,
      data: seedSlice("business"),
      rev: 1,
    });
  }
  const demoPersonal = await client.query(`SELECT 1 FROM workspaces WHERE id = $1`, ["ws-demo-personal"]);
  if (demoPersonal.rowCount === 0) {
    await createWorkspace(client, {
      id: "ws-demo-personal",
      name: "Demo personal workspace",
      kind: "personal",
      ownerUserId: DEMO_USER_ID,
      data: seedSlice("personal"),
      rev: 1,
    });
  }
  await client.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('ws-demo-business', $1, 'owner') ON CONFLICT DO NOTHING`,
    [DEMO_USER_ID],
  );
  await client.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('ws-demo-personal', $1, 'owner') ON CONFLICT DO NOTHING`,
    [DEMO_USER_ID],
  );
}

/** Utility for tests and scripts: reload a workspace slice outside a request. */
export async function readWorkspace(workspaceId: string): Promise<{ kind: Workspace; rev: number; db: Database }> {
  await ensureReady();
  const pool = getPool();
  const ws = await pool.query<{ kind: Workspace; rev: string }>(`SELECT kind, rev FROM workspaces WHERE id = $1`, [workspaceId]);
  if (!ws.rows[0]) throw new Error(`Workspace ${workspaceId} not found`);
  const db = await loadWorkspaceSlice(pool, workspaceId, ws.rows[0].kind);
  return { kind: ws.rows[0].kind, rev: Number(ws.rows[0].rev), db };
}
