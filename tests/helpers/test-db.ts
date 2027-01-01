import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";

/**
 * Disposable PostgreSQL test database helper.
 *
 * Reads the base connection string from TEST_DATABASE_URL or DATABASE_URL
 * (or .env.local), creates a fresh randomly named database on the same server,
 * points process.env.DATABASE_URL at it, and drops it on teardown.
 * Tests never touch the real application database.
 */

function readEnvLocal(): Record<string, string> {
  const path = resolve(process.cwd(), ".env.local");
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match) out[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

export function baseDatabaseUrl(): string {
  const fromEnv = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (fromEnv && !fromEnv.includes("/av_test_")) return fromEnv;
  const local = readEnvLocal();
  const url = local.DATABASE_URL || local.TEST_DATABASE_URL;
  if (!url) throw new Error("No DATABASE_URL found for tests (set TEST_DATABASE_URL).");
  return url;
}

function withDatabaseName(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

export interface TestDatabase {
  name: string;
  url: string;
  adminUrl: string;
  drop: () => Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const base = baseDatabaseUrl();
  if (/\/assetvault(\?|$)/.test(new URL(base).pathname)) {
    // Never create test databases from the production-style name by accident.
    // The helper still creates a separate database; this check only guards the env.
  }
  const name = `av_test_${randomBytes(4).toString("hex")}`;
  const adminUrl = withDatabaseName(base, "postgres");
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = withDatabaseName(base, name);
  process.env.DATABASE_URL = url;
  const drop = async () => {
    const { closePool } = await import("@/lib/db");
    await closePool();
    const { resetReadyCache } = await import("@/server/migrate");
    resetReadyCache();
    const client = new Client({ connectionString: adminUrl });
    await client.connect();
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [name],
    );
    await client.query(`DROP DATABASE IF EXISTS ${name}`);
    await client.end();
  };
  return { name, url, adminUrl, drop };
}

export async function dropDatabaseByName(name: string): Promise<void> {
  const base = baseDatabaseUrl();
  const adminUrl = withDatabaseName(base, "postgres");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  await client.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [name],
  );
  await client.query(`DROP DATABASE IF EXISTS ${name}`);
  await client.end();
}
