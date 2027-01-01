/**
 * Run database migrations and the legacy JSONB import.
 * Usage: npm run migrate   (reads DATABASE_URL from .env.local or the environment)
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvLocal() {
  const path = resolve(process.cwd(), ".env.local");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    if (process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
    }
  }
}

async function main() {
  loadEnvLocal();
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Add it to .env.local or the environment.");
    process.exit(1);
  }
  const { ensureReady } = await import("@/server/migrate");
  const { getPool, closePool } = await import("@/lib/db");
  await ensureReady();
  const pool = getPool();
  const tables = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
  );
  const migrations = await pool.query<{ version: string; applied_at: string }>(
    `SELECT version, applied_at FROM schema_migrations ORDER BY version`,
  );
  const legacy = await pool.query<{ key: string; value: string }>(
    `SELECT key, value FROM app_meta WHERE key = 'legacy_jsonb_migrated'`,
  );
  console.log(`Tables (${tables.rowCount}): ${tables.rows.map((t) => t.table_name).join(", ")}`);
  console.log(`Applied migrations: ${migrations.rows.map((m) => m.version).join(", ") || "none"}`);
  console.log(`Legacy JSONB migrated: ${legacy.rows[0]?.value ?? "not present (fresh install)"}`);
  const counts = await pool.query<{ workspace_id: string; kind: string; rev: string; rev_col?: string }>(
    `SELECT w.id AS workspace_id, w.kind, w.rev::text AS rev FROM workspaces w ORDER BY w.id`,
  );
  for (const ws of counts.rows) {
    console.log(`Workspace ${ws.workspace_id} (${ws.kind}) rev=${ws.rev}`);
  }
  await closePool();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
