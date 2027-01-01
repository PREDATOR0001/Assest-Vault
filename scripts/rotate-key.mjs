/**
 * DATA_ENCRYPTION_KEY rotation CLI.
 * Re-encrypts customer ID numbers (`customers.id_number`) and MFA secrets
 * (`user_mfa.secret_enc`) from OLD_ENCRYPTION_KEY to NEW_ENCRYPTION_KEY inside
 * a single PostgreSQL transaction.
 *
 * Usage:
 *   OLD_ENCRYPTION_KEY=<old> NEW_ENCRYPTION_KEY=<new> node scripts/rotate-key.mjs [--dry-run]
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";

const PREFIX = "enc:v1:";

function loadEnvLocal() {
  const path = resolve(process.cwd(), ".env.local");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
    }
  }
}

function parseKey(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  const buf = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, "hex") : Buffer.from(trimmed, "base64");
  return buf.length === 32 ? buf : null;
}

function decrypt(value, key) {
  if (!value || !value.startsWith(PREFIX)) return value;
  const parts = value.split(":");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[2], "base64url"));
  decipher.setAuthTag(Buffer.from(parts[3], "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(parts[4], "base64url")), decipher.final()]).toString("utf8");
}

function encrypt(plain, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

async function main() {
  loadEnvLocal();
  const dryRun = process.argv.includes("--dry-run");
  const dbUrl = process.env.DATABASE_URL?.trim();
  const newKey = parseKey(process.env.NEW_ENCRYPTION_KEY);
  const oldKey = parseKey(process.env.OLD_ENCRYPTION_KEY || process.env.DATA_ENCRYPTION_KEY);
  if (!dbUrl) throw new Error("DATABASE_URL is not set.");
  if (!newKey) throw new Error("NEW_ENCRYPTION_KEY must be a 32-byte hex or base64 key.");

  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query("BEGIN");
    let rotatedCustomers = 0;
    const cust = await client.query(`SELECT workspace_id, id, id_number FROM customers WHERE id_number IS NOT NULL AND id_number <> ''`);
    for (const row of cust.rows) {
      const plain = row.id_number.startsWith(PREFIX)
        ? (() => {
            if (!oldKey) throw new Error("OLD_ENCRYPTION_KEY is required to decrypt existing ciphertext.");
            return decrypt(row.id_number, oldKey);
          })()
        : row.id_number;
      if (!dryRun) {
        await client.query(`UPDATE customers SET id_number = $3, updated_at = now() WHERE workspace_id = $1 AND id = $2`, [
          row.workspace_id,
          row.id,
          encrypt(plain, newKey),
        ]);
      }
      rotatedCustomers += 1;
    }

    let rotatedMfa = 0;
    const mfaTable = await client.query(`SELECT to_regclass('public.user_mfa')::text AS t`);
    if (mfaTable.rows[0]?.t) {
      const mfas = await client.query(`SELECT user_id, secret_enc FROM user_mfa WHERE secret_enc IS NOT NULL`);
      for (const row of mfas.rows) {
        const plain = row.secret_enc.startsWith(PREFIX)
          ? (() => {
              if (!oldKey) throw new Error("OLD_ENCRYPTION_KEY is required to decrypt MFA secrets.");
              return decrypt(row.secret_enc, oldKey);
            })()
          : row.secret_enc;
        if (!dryRun) {
          await client.query(`UPDATE user_mfa SET secret_enc = $2, updated_at = now() WHERE user_id = $1`, [
            row.user_id,
            encrypt(plain, newKey),
          ]);
        }
        rotatedMfa += 1;
      }
    }

    if (dryRun) {
      await client.query("ROLLBACK");
      console.log(`Dry run complete. Would rotate ${rotatedCustomers} customer ID(s) and ${rotatedMfa} MFA secret(s).`);
    } else {
      await client.query("COMMIT");
      console.log(`Rotated ${rotatedCustomers} customer ID(s) and ${rotatedMfa} MFA secret(s).`);
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Key rotation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
