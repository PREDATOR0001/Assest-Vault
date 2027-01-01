import "server-only";

import { Pool, type PoolClient, types } from "pg";

/**
 * Server-only PostgreSQL connection.
 *
 * The connection string comes from DATABASE_URL in .env.local (server-side
 * only, never sent to the browser). One pool is reused across requests in
 * development so hot reloads do not open a new pool on every change.
 */

// bigint (int8) is used for paise and milligrams. Integer paise stay well
// inside the safe JS integer range, so return numbers instead of strings.
types.setTypeParser(20, (value) => Number(value));
// numeric (OID 1700)
types.setTypeParser(1700, (value) => Number(value));
// Return date and timestamp values as plain strings. This keeps day-only
// values (YYYY-MM-DD) free of local time-zone shifts.
types.setTypeParser(1082, (value) => value);
types.setTypeParser(1114, (value) => value);
types.setTypeParser(1184, (value) => new Date(value).toISOString());

const globalForPool = globalThis as typeof globalThis & {
  __assetvaultPool?: Pool;
};

function sslOptions(connectionString: string): { rejectUnauthorized: boolean } | undefined {
  try {
    const url = new URL(connectionString);
    const host = url.hostname;
    const sslParam = url.searchParams.get("sslmode");
    const hosted = /(neon\.tech|supabase|pooler\.supabase|render\.com|railway|aws|amazonaws|heroku|digitalocean|aiven|elephantsql|cockroachlabs|timescale|azure\.com)/i.test(host);
    if (sslParam === "require" || hosted || /sslmode=require/i.test(connectionString)) {
      return { rejectUnauthorized: false };
    }
  } catch {
    // Fall through to plain connection.
  }
  return undefined;
}

export function getDatabaseUrl(): string | undefined {
  const value = process.env.DATABASE_URL?.trim();
  return value ? value : undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

export function getPool(): Pool {
  if (globalForPool.__assetvaultPool) return globalForPool.__assetvaultPool;
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add it to .env.local and restart the app (npm run dev).",
    );
  }
  const pool = new Pool({
    connectionString,
    ssl: sslOptions(connectionString),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on("error", (error) => {
    console.error("[db] idle client error:", error.message);
  });
  globalForPool.__assetvaultPool = pool;
  return pool;
}

/**
 * Scope the current PostgreSQL transaction to one workspace for Row-Level
 * Security (RLS). Uses transaction-local set_config so pooled connections
 * never retain a workspace id after COMMIT or ROLLBACK.
 */
export async function setWorkspaceRls(client: PoolClient, workspaceId: string): Promise<void> {
  await client.query(`SELECT set_config('app.workspace_id', $1, true)`, [workspaceId]);
}

/**
 * Run a callback inside a transaction scoped to one workspace with RLS active.
 */
export async function withWorkspaceTx<T>(
  workspaceId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspaceId);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Close the shared pool. Used by scripts and tests. */
export async function closePool(): Promise<void> {
  const pool = globalForPool.__assetvaultPool;
  globalForPool.__assetvaultPool = undefined;
  if (pool) await pool.end();
}
