import "server-only";

import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { cookies } from "next/headers";

import { getPool, isDatabaseConfigured } from "@/lib/db";
import {
  SESSION_COOKIE,
  SESSION_DAYS,
  normalizeEmail,
  normalizeRole,
  type AuthUser,
  type WorkspaceRole,
} from "@/lib/auth-shared";
import {
  BUSINESS_WORKSPACE_ID,
  DEMO_EMAIL,
  DEMO_NAME,
  DEMO_USER_ID,
  LEGACY_PERSONAL_WORKSPACE_ID,
  personalWorkspaceId,
} from "@/lib/workspaces";
import { ensureDemoWorkspaces, ensureReady, resetReadyCache } from "@/server/migrate";
import { assertMembership } from "@/server/workspace-repo";
import { createSeedDatabase } from "@/services/mock-data";
import type { Workspace } from "@/types";

/**
 * Accounts, sessions and workspace membership in PostgreSQL.
 *
 * - Passwords are stored only as salted scrypt hashes, never as plain text.
 * - A session is a random token kept in an httpOnly cookie. The database
 *   stores only its SHA-256 hash, an expiry date, the active workspace and a
 *   revocation time. Signing out revokes it.
 * - Roles live on workspace membership: owner, admin, staff, viewer.
 *   The owner of the business workspace can manage accounts.
 * - The demo account is password-free and only a member of its own isolated
 *   demo workspaces. It never sees real workspace data.
 */

export type { AuthUser, WorkspaceRole };
export { DEMO_EMAIL, DEMO_NAME, DEMO_USER_ID };

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const RESET_TOKEN_MINUTES = 60;

export function isAuthRequired(): boolean {
  return isDatabaseConfigured();
}

export function isDemoEnabled(): boolean {
  return process.env.ENABLE_DEMO_ACCOUNT?.trim().toLowerCase() !== "false";
}

/** Public self-registration is off by default; opt in with ALLOW_PUBLIC_SIGNUP=true. */
export function isPublicSignupEnabled(): boolean {
  return process.env.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase() === "true";
}

export class AuthSetupError extends Error {}

/* -------------------------------------------------------------------------- */
/* Passwords                                                                   */
/* -------------------------------------------------------------------------- */

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password.normalize("NFKC"),
      salt,
      KEY_LENGTH,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/** Hash format: scrypt$N$r$p$salt$hash (salt and hash in base64). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (n !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P) return false;
    const salt = Buffer.from(parts[4], "base64");
    const expected = Buffer.from(parts[5], "base64");
    if (salt.length === 0 || expected.length !== KEY_LENGTH) return false;
    const derived = await scryptAsync(password, salt);
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// Spend the same work when the email does not exist, so a wrong email and a
// wrong password take the same time.
let dummyHash: Promise<string> | null = null;
async function burnPasswordTime(password: string): Promise<void> {
  if (!dummyHash) dummyHash = hashPassword(randomBytes(16).toString("hex"));
  await verifyPassword(password, await dummyHash);
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                    */
/* -------------------------------------------------------------------------- */

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Pick the workspace a new session starts in: business if allowed, else personal. */
async function defaultWorkspaceId(client: Pick<PoolClient, "query">, userId: string, preferId?: string | null): Promise<string | null> {
  if (preferId) {
    const allowed = await client.query<{ id: string }>(
      `SELECT w.id FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = $1 AND m.workspace_id = $2 AND w.archived_at IS NULL`,
      [userId, preferId],
    );
    if (allowed.rows[0]) return allowed.rows[0].id;
  }
  const res = await client.query<{ id: string }>(
    `SELECT w.id FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = $1 AND w.archived_at IS NULL
     ORDER BY CASE w.kind WHEN 'business' THEN 0 ELSE 1 END, w.created_at ASC LIMIT 1`,
    [userId],
  );
  return res.rows[0]?.id ?? null;
}

async function insertSession(
  client: PoolClient | ReturnType<typeof getPool>,
  userId: string,
  activeWorkspaceId: string | null,
  userAgent?: string | null,
): Promise<string> {
  const token = newSessionToken();
  const ua = (userAgent ?? "").trim().slice(0, 200);
  await client.query(
    `INSERT INTO user_sessions (token_hash, user_id, active_workspace_id, expires_at, user_agent)
     VALUES ($1, $2, $3, now() + make_interval(days => $4), $5)`,
    [hashToken(token), userId, activeWorkspaceId, SESSION_DAYS, ua],
  );
  return token;
}

/** Create a session for a user and return the raw cookie token and active workspace id. */
export async function createSessionWithWorkspace(
  userId: string,
  workspaceId?: string | null,
  userAgent?: string | null,
): Promise<{ token: string; activeWorkspaceId: string | null }> {
  await ensureReady();
  const pool = getPool();
  await pool.query(`DELETE FROM user_sessions WHERE expires_at < now() OR revoked_at IS NOT NULL`);
  const active = await defaultWorkspaceId(pool, userId, workspaceId);
  const token = await insertSession(pool, userId, active, userAgent);
  return { token, activeWorkspaceId: active };
}

/** Create a session for a user and return the raw cookie token. */
export async function createSession(userId: string, workspaceId?: string | null): Promise<string> {
  const { token } = await createSessionWithWorkspace(userId, workspaceId);
  return token;
}

export async function deleteSessionByToken(token: string): Promise<void> {
  if (!token) return;
  await ensureReady();
  await getPool().query(`UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [
    hashToken(token),
  ]);
}

/** Revoke every session of a user. Optionally keep the current token signed in. */
export async function revokeUserSessions(userId: string, keepToken?: string): Promise<number> {
  await ensureReady();
  const res = keepToken
    ? await getPool().query(
        `UPDATE user_sessions SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL AND token_hash <> $2`,
        [userId, hashToken(keepToken)],
      )
    : await getPool().query(
        `UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
  return res.rowCount ?? 0;
}

interface SessionUserRow {
  id: string;
  name: string;
  email: string;
  is_demo: boolean;
  role: WorkspaceRole | null;
  active_workspace_id: string | null;
  avatar_storage_key?: string | null;
  avatar_updated_at?: string | null;
}

function toAuthUser(row: {
  id: string;
  name: string;
  email: string;
  is_demo?: boolean;
  role?: string | null;
  avatar_storage_key?: string | null;
  avatar_updated_at?: string | null;
}): AuthUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: normalizeRole(row.role),
    isDemo: Boolean(row.is_demo),
    avatarUrl:
      row.avatar_storage_key && row.avatar_updated_at
        ? `/api/auth/profile/avatar?v=${new Date(row.avatar_updated_at).getTime()}`
        : null,
  };
}

async function sessionRow(token: string): Promise<SessionUserRow | null> {
  if (!token) return null;
  await ensureReady();
  const result = await getPool().query<SessionUserRow>(
    `SELECT u.id, u.name, u.email, u.is_demo, u.avatar_storage_key, u.avatar_updated_at, m.role, s.active_workspace_id
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN workspace_members m ON m.workspace_id = s.active_workspace_id AND m.user_id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND s.revoked_at IS NULL AND u.status = 'active'`,
    [hashToken(token)],
  );
  const row = result.rows[0] ?? null;
  if (row?.is_demo && !isDemoEnabled()) return null;
  return row;
}

export async function getUserBySessionToken(token: string): Promise<AuthUser | null> {
  const row = await sessionRow(token);
  return row ? toAuthUser(row) : null;
}

/** Session details for route handlers: the user and the active workspace. */
export async function getSessionByToken(
  token: string,
): Promise<{ user: AuthUser; activeWorkspaceId: string | null } | null> {
  const row = await sessionRow(token);
  if (!row) return null;
  return { user: toAuthUser(row), activeWorkspaceId: row.active_workspace_id };
}

/** Read the signed-in user from the request cookie. Server components and route handlers. */
export async function getCurrentUser(): Promise<AuthUser | null> {
  if (!isAuthRequired()) return null;
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return getUserBySessionToken(token);
}

/** Cookie attributes for the session cookie. Secure is on whenever the site runs on HTTPS. */
export function sessionCookieOptions(request: Request, maxAgeSeconds: number) {
  const forwarded = request.headers.get("x-forwarded-proto");
  let secure = false;
  if (forwarded) {
    secure = forwarded.split(",")[0].trim() === "https";
  } else {
    try {
      secure = new URL(request.url).protocol === "https:";
    } catch {
      secure = false;
    }
  }
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export const SESSION_MAX_AGE_SECONDS = SESSION_DAYS * 24 * 60 * 60;

/**
 * Switch the workspace of the current server-side session. The requested
 * workspace must be one that the user is a member of; anything else is refused.
 */
export async function setActiveWorkspace(token: string, userId: string, workspaceId: string): Promise<void> {
  await ensureReady();
  await assertMembership(userId, workspaceId, "viewer");
  const res = await getPool().query(
    `UPDATE user_sessions SET active_workspace_id = $3
     WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
    [hashToken(token), userId, workspaceId],
  );
  if (res.rowCount === 0) {
    throw new Error("Session not found or expired.");
  }
}

/* -------------------------------------------------------------------------- */
/* Audit helper                                                                */
/* -------------------------------------------------------------------------- */

export async function auditEvent(input: {
  workspaceId?: string | null;
  actorUserId?: string | null;
  actorName?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await ensureReady();
    await getPool().query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        input.workspaceId ?? null,
        input.actorUserId ?? null,
        input.actorName ?? "",
        input.action,
        input.entityType ?? "",
        input.entityId ?? "",
        JSON.stringify(input.metadata ?? {}),
      ],
    );
  } catch (error) {
    console.error("[audit] could not write audit row:", error instanceof Error ? error.message : error);
  }
}

/* -------------------------------------------------------------------------- */
/* Users                                                                       */
/* -------------------------------------------------------------------------- */

/** Real accounts only. The demo account never counts for first-run setup. */
export async function countUsers(): Promise<number> {
  await ensureReady();
  const result = await getPool().query<{ n: string }>(`SELECT count(*)::text AS n FROM users WHERE NOT is_demo`);
  return Number(result.rows[0]?.n ?? 0);
}

/** Real accounts with their role in the main business workspace. */
export async function listUsers(): Promise<AuthUser[]> {
  await ensureReady();
  const result = await getPool().query(
    `SELECT u.id, u.name, u.email, u.is_demo, COALESCE(m.role, 'viewer') AS role
     FROM users u
     LEFT JOIN workspace_members m ON m.workspace_id = $1 AND m.user_id = u.id
     WHERE NOT u.is_demo
     ORDER BY u.created_at ASC`,
    [BUSINESS_WORKSPACE_ID],
  );
  return result.rows.map((r) => toAuthUser(r));
}

export interface ManagedUser extends AuthUser {
  status: "active" | "disabled";
  createdAt: string;
}

export async function listManagedUsers(): Promise<ManagedUser[]> {
  await ensureReady();
  const result = await getPool().query(
    `SELECT u.id, u.name, u.email, u.is_demo, u.status, u.created_at, COALESCE(m.role, 'viewer') AS role
     FROM users u
     LEFT JOIN workspace_members m ON m.workspace_id = $1 AND m.user_id = u.id
     WHERE NOT u.is_demo
     ORDER BY u.created_at ASC`,
    [BUSINESS_WORKSPACE_ID],
  );
  return result.rows.map((r) => ({
    ...toAuthUser(r),
    status: r.status,
    createdAt: r.created_at,
  }));
}

/**
 * Sign in to the shared demo account. No password is needed.
 * The account and its isolated demo workspaces are created once and reused.
 * The demo account is never linked to real workspaces.
 */
export async function loginDemo(): Promise<AuthUser> {
  await ensureReady();
  const pool = getPool();
  await pool.query(
    `INSERT INTO users (id, email, name, password_hash, is_demo)
     VALUES ($1, $2, $3, 'demo$disabled', true)
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_USER_ID, DEMO_EMAIL, DEMO_NAME],
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(727276)");
    await ensureDemoWorkspaces(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  const result = await pool.query(`SELECT id, name, email, is_demo, 'owner' AS role FROM users WHERE id = $1`, [DEMO_USER_ID]);
  const row = result.rows[0];
  if (!row) throw new Error("Demo account is missing.");
  return toAuthUser(row);
}

export type AuthResult<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };

async function createPersonalWorkspaceFor(
  client: PoolClient,
  userId: string,
  data: ReturnType<typeof createSeedDatabase> | null,
): Promise<string> {
  const id = personalWorkspaceId(userId);
  const settings = data?.settings ?? createSeedDatabase().settings;
  await client.query(
    `INSERT INTO workspaces (id, name, kind, owner_user_id, rev) VALUES ($1, 'Personal workspace', 'personal', $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [id, userId, data ? 1 : 0],
  );
  await client.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
    [id, userId],
  );
  await client.query(
    `INSERT INTO app_settings (workspace_id, business, default_rate_bp, default_rate_basis, default_interest_method,
        default_grace_days, overdue_rate_bp, estimated_resale_pct, business_workspace_label, personal_workspace_label)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (workspace_id) DO NOTHING`,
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
  if (data) {
    try {
      const { writeWorkspaceSlice, emptySlice } = await import("@/server/workspace-store");
      const personal = {
        ...emptySlice("personal", settings),
        assets: data.assets,
        prices: data.prices,
        alerts: data.alerts,
        notifications: data.notifications.filter((n) => n.workspace === "personal"),
        sequence: { asset: data.sequence.asset ?? 0, alert: data.sequence.alert ?? 0, notification: data.sequence.notification ?? 0 },
      };
      await writeWorkspaceSlice(client, id, "personal", personal, emptySlice("personal", settings), {
        userId,
        name: "System",
        role: "owner",
      });
    } catch {
      // Seed data is optional for a personal workspace.
    }
  }
  return id;
}

async function createCleanWorkspacesForUser(client: PoolClient, user: AuthUser): Promise<string> {
  const personalId = await createPersonalWorkspaceFor(client, user.id, null);
  const cleanBizId = `ws-b-${user.id.slice(0, 12)}`;
  const baseSettings = createSeedDatabase().settings;
  const cleanSettings = {
    ...baseSettings,
    business: {
      legalName: user.name,
      tradingName: user.name,
      address: "",
      phone: "",
      email: user.email,
      currency: "INR" as const,
    },
  };
  await client.query(
    `INSERT INTO workspaces (id, name, kind, owner_user_id, rev)
     VALUES ($1, 'Lending workspace', 'business', $2, 0)
     ON CONFLICT (id) DO NOTHING`,
    [cleanBizId, user.id],
  );
  await client.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role)
     VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
    [cleanBizId, user.id],
  );
  await client.query(
    `INSERT INTO app_settings (workspace_id, business, default_rate_bp, default_rate_basis, default_interest_method,
        default_grace_days, overdue_rate_bp, estimated_resale_pct, business_workspace_label, personal_workspace_label)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (workspace_id) DO NOTHING`,
    [
      cleanBizId,
      JSON.stringify(cleanSettings.business),
      cleanSettings.defaultRateBp,
      cleanSettings.defaultRateBasis,
      cleanSettings.defaultInterestMethod,
      cleanSettings.defaultGraceDays,
      cleanSettings.overdueRateBp,
      cleanSettings.estimatedResalePct,
      cleanSettings.businessWorkspaceLabel,
      cleanSettings.personalWorkspaceLabel,
    ],
  );
  return personalId;
}

/**
 * Self-service account registration (enabled only when ALLOW_PUBLIC_SIGNUP=true).
 * Every new user receives brand-new, empty, strictly isolated personal and
 * lending workspaces owned solely by that user — never attached to the primary
 * owner's workspace or demo workspaces.
 */
export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  userAgent?: string | null;
}): Promise<AuthResult<{ user: AuthUser; token: string }>> {
  if (!isPublicSignupEnabled()) {
    return {
      ok: false,
      status: 403,
      error: "Public sign-up is disabled on this server. Ask the owner to add your account.",
    };
  }
  await ensureReady();
  const normalizedEmail = normalizeEmail(input.email);
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(727275)");
    const dup = await client.query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1 LIMIT 1`,
      [normalizedEmail],
    );
    if (dup.rows[0]) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        error: "An account with this email already exists. Sign in instead.",
      };
    }
    const user: AuthUser = {
      id: randomUUID(),
      name: input.name.trim(),
      email: normalizedEmail,
      role: "owner",
    };
    const passwordHash = await hashPassword(input.password);
    await client.query(
      `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)`,
      [user.id, user.email, user.name, passwordHash],
    );
    const personalId = await createCleanWorkspacesForUser(client, user);
    const token = await insertSession(client, user.id, personalId, input.userAgent);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id)
       VALUES ($1, $2, $3, 'auth.register', 'user', $2)`,
      [personalId, user.id, user.name],
    );
    await client.query("COMMIT");
    return { ok: true, user, token };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if ((error as { code?: string }).code === "23505") {
      return {
        ok: false,
        status: 409,
        error: "An account with this email already exists. Sign in instead.",
      };
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Create the first account (the owner). This works only while no real account
 * exists. A transaction lock stops two requests from both becoming owner.
 * The first owner claims the business workspace and the migrated personal data.
 */
export async function setupOwner(input: {
  name: string;
  email: string;
  password: string;
  userAgent?: string | null;
}): Promise<AuthResult<{ user: AuthUser; token: string }>> {
  await ensureReady();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(727274)");
    const existing = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM users WHERE NOT is_demo`);
    if (Number(existing.rows[0]?.n ?? 0) > 0) {
      await client.query("ROLLBACK");
      return { ok: false, status: 409, error: "Setup is already complete. Sign in instead." };
    }
    const user: AuthUser = {
      id: randomUUID(),
      name: input.name.trim(),
      email: normalizeEmail(input.email),
      role: "owner",
    };
    const passwordHash = await hashPassword(input.password);
    await client.query(
      `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)`,
      [user.id, user.email, user.name, passwordHash],
    );
    const realDataMode = !isDemoEnabled() || process.env.ALWAYS_CLEAN_OWNER === "true";
    let defaultActiveWs: string;
    if (realDataMode) {
      // Real-data mode: never attach a newly registered owner to pre-seeded
      // demo workspaces (ws-business / ws-legacy-personal).
      defaultActiveWs = await createCleanWorkspacesForUser(client, user);
    } else {
      // Dev/demo-enabled compatibility mode: claim shared business workspace
      // and migrated personal workspace if unassigned.
      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`,
        [BUSINESS_WORKSPACE_ID, user.id],
      );
      await client.query(`UPDATE workspaces SET owner_user_id = COALESCE(owner_user_id, $2) WHERE id = $1`, [
        BUSINESS_WORKSPACE_ID,
        user.id,
      ]);
      const legacy = await client.query<{ n: string; owner_user_id: string | null }>(
        `SELECT (SELECT count(*)::text FROM workspace_members WHERE workspace_id = $1) AS n, owner_user_id
         FROM workspaces WHERE id = $1`,
        [LEGACY_PERSONAL_WORKSPACE_ID],
      );
      if (legacy.rows[0] && Number(legacy.rows[0].n) === 0 && !legacy.rows[0].owner_user_id) {
        await client.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`,
          [LEGACY_PERSONAL_WORKSPACE_ID, user.id],
        );
        await client.query(`UPDATE workspaces SET owner_user_id = $2 WHERE id = $1`, [LEGACY_PERSONAL_WORKSPACE_ID, user.id]);
      } else {
        await createPersonalWorkspaceFor(client, user.id, createSeedDatabase());
      }
      defaultActiveWs = BUSINESS_WORKSPACE_ID;
    }
    const token = await insertSession(client, user.id, defaultActiveWs, input.userAgent);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id)
       VALUES ($1, $2, $3, 'auth.setup_owner', 'user', $2)`,
      [defaultActiveWs, user.id, user.name],
    );
    await client.query("COMMIT");
    return { ok: true, user, token };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Verify that `actor` holds at least `minRole` in `workspaceId` directly from
 * PostgreSQL. Never trust `actor.role`, because it reflects whichever workspace
 * is currently active on the session (every real user is owner of their own
 * personal workspace).
 */
async function requireBusinessRole(
  actor: AuthUser | null | undefined,
  workspaceId: string,
  minRole: WorkspaceRole,
): Promise<WorkspaceRole | null> {
  if (!actor || actor.isDemo) return null;
  try {
    return await assertMembership(actor.id, workspaceId, minRole);
  } catch {
    return null;
  }
}

/**
 * Add an account. Called by an owner or admin of a business workspace. The new
 * account gets the chosen role in that workspace and its own private personal
 * workspace.
 */
export async function createUser(
  actor: AuthUser,
  input: { name: string; email: string; password: string; role?: WorkspaceRole; workspaceId?: string },
): Promise<AuthResult<{ user: AuthUser }>> {
  await ensureReady();
  const workspaceId = input.workspaceId ?? BUSINESS_WORKSPACE_ID;
  const role: WorkspaceRole = normalizeRole(input.role);
  const actorRole = await requireBusinessRole(actor, workspaceId, "admin");
  if (!actorRole) {
    return { ok: false, status: 403, error: "Only a workspace owner or admin can add accounts." };
  }
  if (actorRole !== "owner" && role === "owner") {
    return { ok: false, status: 403, error: "Only an owner can add another owner." };
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const ws = await client.query<{ kind: Workspace }>(
      `SELECT kind FROM workspaces WHERE id = $1 AND archived_at IS NULL`,
      [workspaceId],
    );
    if (!ws.rows[0]) {
      await client.query("ROLLBACK");
      return { ok: false, status: 404, error: "Workspace not found." };
    }
    if (ws.rows[0].kind === "personal") {
      await client.query("ROLLBACK");
      return { ok: false, status: 400, error: "A personal workspace cannot have other members." };
    }
    const user: AuthUser = {
      id: randomUUID(),
      name: input.name.trim(),
      email: normalizeEmail(input.email),
      role,
    };
    const passwordHash = await hashPassword(input.password);
    await client.query(
      `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)`,
      [user.id, user.email, user.name, passwordHash],
    );
    await client.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`,
      [workspaceId, user.id, role],
    );
    await createPersonalWorkspaceFor(client, user.id, null);
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, 'user.create', 'user', $4, $5::jsonb)`,
      [workspaceId, actor.id, actor.name, user.id, JSON.stringify({ role, email: user.email })],
    );
    await client.query("COMMIT");
    return { ok: true, user };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if ((error as { code?: string }).code === "23505") {
      return { ok: false, status: 409, error: "An account with this email already exists." };
    }
    if ((error as { status?: number }).status === 403) {
      return { ok: false, status: 403, error: "You do not have access to this workspace." };
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Change a member's role in the business workspace, or disable / enable the account. Owner only. */
export async function updateUserAccess(
  actor: AuthUser,
  targetId: string,
  input: { role?: WorkspaceRole; status?: "active" | "disabled" },
): Promise<AuthResult<object>> {
  await ensureReady();
  const actorRole = await requireBusinessRole(actor, BUSINESS_WORKSPACE_ID, "owner");
  if (!actorRole) {
    return { ok: false, status: 403, error: "Only the owner can change account access." };
  }
  if (actor.id === targetId && input.status === "disabled") {
    return { ok: false, status: 400, error: "You cannot disable your own account." };
  }
  const pool = getPool();
  const target = await pool.query<{ id: string; is_demo: boolean; name: string }>(
    `SELECT id, is_demo, name FROM users WHERE id = $1`,
    [targetId],
  );
  if (!target.rows[0]) return { ok: false, status: 404, error: "Account not found." };
  if (target.rows[0].is_demo) return { ok: false, status: 400, error: "The demo account cannot be changed." };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (input.role) {
      const nextRole = normalizeRole(input.role);
      const current = await client.query<{ role: WorkspaceRole }>(
        `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 FOR UPDATE`,
        [BUSINESS_WORKSPACE_ID, targetId],
      );
      if (current.rows[0]) {
        if (current.rows[0].role === "owner" && nextRole !== "owner") {
          const owners = await client.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`,
            [BUSINESS_WORKSPACE_ID],
          );
          if (Number(owners.rows[0]?.n ?? 0) <= 1) {
            await client.query("ROLLBACK");
            return { ok: false, status: 400, error: "You cannot demote the last workspace owner." };
          }
        }
        await client.query(
          `UPDATE workspace_members SET role = $3, updated_at = now() WHERE workspace_id = $1 AND user_id = $2`,
          [BUSINESS_WORKSPACE_ID, targetId, nextRole],
        );
      } else {
        await client.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [BUSINESS_WORKSPACE_ID, targetId, nextRole],
        );
      }
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'user.role_change', 'user', $4, $5::jsonb)`,
        [BUSINESS_WORKSPACE_ID, actor.id, actor.name, targetId, JSON.stringify({ role: nextRole })],
      );
    }
    if (input.status) {
      await client.query(`UPDATE users SET status = $2, updated_at = now() WHERE id = $1`, [targetId, input.status]);
      if (input.status === "disabled") {
        await client.query(`UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [targetId]);
      }
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, $4, 'user', $5, '{}'::jsonb)`,
        [BUSINESS_WORKSPACE_ID, actor.id, actor.name, input.status === "disabled" ? "user.disable" : "user.enable", targetId],
      );
    }
    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function removeUser(actor: AuthUser, targetId: string): Promise<AuthResult<object>> {
  await ensureReady();
  const actorRole = await requireBusinessRole(actor, BUSINESS_WORKSPACE_ID, "owner");
  if (!actorRole) {
    return { ok: false, status: 403, error: "Only the owner can remove accounts." };
  }
  if (actor.id === targetId) {
    return { ok: false, status: 400, error: "You cannot remove your own account." };
  }
  const pool = getPool();
  const target = await pool.query<{ is_demo: boolean }>(
    `SELECT is_demo FROM users WHERE id = $1`,
    [targetId],
  );
  if (!target.rows[0]) return { ok: false, status: 404, error: "Account not found." };
  if (target.rows[0].is_demo) {
    return { ok: false, status: 400, error: "The demo account cannot be removed." };
  }
  const memberships = await pool.query<{ workspace_id: string; role: string; kind: Workspace }>(
    `SELECT m.workspace_id, m.role, w.kind
     FROM workspace_members m
     JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = $1 AND w.archived_at IS NULL`,
    [targetId],
  );
  for (const m of memberships.rows) {
    // Every user is the sole owner of their private personal workspace; only
    // shared business workspaces block removing their last owner.
    if (m.kind !== "business" || m.role !== "owner") continue;
    const owners = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`,
      [m.workspace_id],
    );
    if (Number(owners.rows[0]?.n ?? 0) <= 1) {
      return { ok: false, status: 400, error: "You cannot remove the last owner of a workspace." };
    }
  }
  await auditEvent({
    workspaceId: BUSINESS_WORKSPACE_ID,
    actorUserId: actor.id,
    actorName: actor.name,
    action: "user.remove",
    entityType: "user",
    entityId: targetId,
  });
  // Sessions, memberships and reset tokens are removed with the account
  // (ON DELETE CASCADE). Workspace records are kept.
  await pool.query(`DELETE FROM users WHERE id = $1`, [targetId]);
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Password reset                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Create a one-time password reset token for an account. Owner only.
 * There is no email provider connected, so the owner receives the token and
 * gives it to the member privately. The token is stored only as a hash.
 */
export async function createPasswordResetToken(
  actor: AuthUser,
  targetId: string,
): Promise<AuthResult<{ token: string; expiresAt: string; userEmail: string }>> {
  await ensureReady();
  const actorRole = await requireBusinessRole(actor, BUSINESS_WORKSPACE_ID, "owner");
  if (!actorRole) {
    return { ok: false, status: 403, error: "Only the owner can create a password reset token." };
  }
  const target = await getPool().query<{ email: string; is_demo: boolean; status: string }>(
    `SELECT email, is_demo, status FROM users WHERE id = $1`,
    [targetId],
  );
  if (!target.rows[0]) return { ok: false, status: 404, error: "Account not found." };
  if (target.rows[0].is_demo) return { ok: false, status: 400, error: "The demo account has no password." };
  if (target.rows[0].status !== "active") {
    return { ok: false, status: 400, error: "Enable the account before resetting its password." };
  }
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000);
  await getPool().query(
    `INSERT INTO password_reset_tokens (token_hash, user_id, created_by, expires_at) VALUES ($1, $2, $3, $4)`,
    [hashToken(token), targetId, actor.id, expires.toISOString()],
  );
  await auditEvent({
    workspaceId: BUSINESS_WORKSPACE_ID,
    actorUserId: actor.id,
    actorName: actor.name,
    action: "user.reset_token_created",
    entityType: "user",
    entityId: targetId,
  });
  return { ok: true, token, expiresAt: expires.toISOString(), userEmail: target.rows[0].email };
}

/** Finish a password reset with a one-time token. All sessions of that user end. */
export async function resetPasswordWithToken(token: string, newPassword: string): Promise<AuthResult<object>> {
  await ensureReady();
  if (!token) return { ok: false, status: 400, error: "Enter the reset token." };
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ token_hash: string; user_id: string; email: string; name: string }>(
      `SELECT t.token_hash, t.user_id, u.email, u.name
       FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now() AND u.status = 'active'
       FOR UPDATE OF t`,
      [hashToken(token)],
    );
    if (!found.rows[0]) {
      await client.query("ROLLBACK");
      return { ok: false, status: 400, error: "This reset token is not valid or has expired." };
    }
    const hash = await hashPassword(newPassword);
    await client.query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [found.rows[0].user_id, hash]);
    await client.query(`UPDATE password_reset_tokens SET used_at = now() WHERE token_hash = $1`, [hashToken(token)]);
    await client.query(`UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [found.rows[0].user_id]);
    await client.query(
      `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id)
       VALUES ($1, $2, 'auth.password_reset', 'user', $1)`,
      [found.rows[0].user_id, found.rows[0].name],
    );
    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/* -------------------------------------------------------------------------- */
/* Sign-in                                                                     */
/* -------------------------------------------------------------------------- */

/** Check email and password. Returns the user on success. Disabled accounts are refused. */
export async function verifyLogin(email: string, password: string): Promise<AuthUser | null> {
  await ensureReady();
  const result = await getPool().query(
    `SELECT u.id, u.name, u.email, u.is_demo, u.password_hash, u.status, COALESCE(m.role, 'viewer') AS role
     FROM users u
     LEFT JOIN workspace_members m ON m.workspace_id = $1 AND m.user_id = u.id
     WHERE u.email = $2 AND NOT u.is_demo`,
    [BUSINESS_WORKSPACE_ID, normalizeEmail(email)],
  );
  const row = result.rows[0];
  if (!row || !row.password_hash || row.status !== "active") {
    await burnPasswordTime(password);
    return null;
  }
  const valid = await verifyPassword(password, row.password_hash);
  if (!valid) return null;
  return toAuthUser(row);
}

export async function changeOwnPassword(
  userId: string,
  currentToken: string,
  currentPassword: string,
  newPassword: string,
): Promise<AuthResult<object>> {
  await ensureReady();
  const pool = getPool();
  const result = await pool.query<{ password_hash: string; is_demo: boolean }>(
    `SELECT password_hash, is_demo FROM users WHERE id = $1`,
    [userId],
  );
  const hash = result.rows[0]?.password_hash;
  if (!hash) return { ok: false, status: 404, error: "Account not found." };
  if (result.rows[0].is_demo) {
    return {
      ok: false,
      status: 400,
      error: "The demo account has no password. Sign in with a real account to change a password.",
    };
  }
  const valid = await verifyPassword(currentPassword, hash);
  if (!valid) return { ok: false, status: 401, error: "The current password is wrong." };
  const nextHash = await hashPassword(newPassword);
  await pool.query(`UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2`, [nextHash, userId]);
  // Revoke every other session. This session stays signed in.
  await pool.query(
    `UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND token_hash <> $2`,
    [userId, hashToken(currentToken)],
  );
  await auditEvent({ actorUserId: userId, action: "auth.password_change", entityType: "user", entityId: userId });
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Sign-in rate limit                                                          */
/* -------------------------------------------------------------------------- */

export async function checkLoginAllowed(key: string): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  await ensureReady();
  const result = await getPool().query<{ retry: string | null }>(
    `SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (locked_until - now()))))::text AS retry
     FROM login_attempts WHERE key = $1`,
    [key],
  );
  const retry = Number(result.rows[0]?.retry ?? 0);
  if (retry > 0) return { allowed: false, retryAfterSeconds: retry };
  return { allowed: true, retryAfterSeconds: 0 };
}

export async function recordLoginFailure(key: string): Promise<void> {
  await ensureReady();
  await getPool().query(
    `INSERT INTO login_attempts (key, fails, first_at, locked_until)
     VALUES ($1, 1, now(), NULL)
     ON CONFLICT (key) DO UPDATE SET
       fails = CASE WHEN login_attempts.first_at < now() - interval '15 minutes'
                    THEN 1 ELSE login_attempts.fails + 1 END,
       first_at = CASE WHEN login_attempts.first_at < now() - interval '15 minutes'
                       THEN now() ELSE login_attempts.first_at END,
       locked_until = CASE
         WHEN (CASE WHEN login_attempts.first_at < now() - interval '15 minutes'
                    THEN 1 ELSE login_attempts.fails + 1 END) >= $2
         THEN now() + make_interval(mins => $3)
         ELSE NULL END`,
    [key, MAX_FAILS, LOCK_MINUTES],
  );
}

export async function clearLoginAttempts(key: string): Promise<void> {
  await ensureReady();
  await getPool().query(`DELETE FROM login_attempts WHERE key = $1`, [key]);
}

export { resetReadyCache };
export type { Workspace };
