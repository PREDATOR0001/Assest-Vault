/**
 * AssetVault — Plaintext-to-Encrypted Field Migration Tool
 *
 * Encrypts existing plaintext `customers.id_number` and `user_mfa.secret_enc`
 * rows using DATA_ENCRYPTION_KEY (AES-256-GCM, enc:v1:...).
 *
 * Usage:
 *   node --conditions=react-server --import tsx scripts/encrypt-existing-fields.mjs --dry-run
 *   node --conditions=react-server --import tsx scripts/encrypt-existing-fields.mjs --apply
 *
 * Safety:
 * - Defaults to --dry-run (never mutates database unless --apply is passed).
 * - Requires a valid 32-byte DATA_ENCRYPTION_KEY (refuses to run otherwise).
 * - Skips rows already starting with "enc:v1:" (strictly idempotent).
 * - Prints counts only — NEVER prints plaintext IDs, MFA secrets, or keys.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { encryptField, isEncrypted, parseEncryptionKey } from "../src/server/crypto.ts";

const args = new Set(process.argv.slice(2));
const isApply = args.has("--apply");
const isDryRun = args.has("--dry-run") || !isApply;

const envFile = path.resolve(process.cwd(), ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("REFUSED: DATABASE_URL is not set.");
  process.exit(1);
}
if (!parseEncryptionKey(process.env.DATA_ENCRYPTION_KEY)) {
  console.error("REFUSED: Valid 32-byte DATA_ENCRYPTION_KEY is required.");
  process.exit(1);
}

const req = createRequire(path.resolve(process.cwd(), "package.json"));
const { Client } = req("pg");
const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  await client.query("BEGIN");

  const custRes = await client.query(
    `SELECT workspace_id, id, id_number
       FROM customers
      WHERE id_number IS NOT NULL AND id_number <> ''`,
  );
  let custAlreadyEncrypted = 0;
  let custPlaintext = 0;
  let custUpdated = 0;
  for (const row of custRes.rows) {
    if (isEncrypted(row.id_number)) {
      custAlreadyEncrypted += 1;
      continue;
    }
    custPlaintext += 1;
    if (isApply) {
      const ct = encryptField(row.id_number);
      await client.query(
        `UPDATE customers SET id_number = $1 WHERE workspace_id = $2 AND id = $3`,
        [ct, row.workspace_id, row.id],
      );
      custUpdated += 1;
    }
  }

  const mfaRes = await client.query(
    `SELECT user_id, secret_enc FROM user_mfa WHERE secret_enc IS NOT NULL AND secret_enc <> ''`,
  );
  let mfaAlreadyEncrypted = 0;
  let mfaPlaintext = 0;
  let mfaUpdated = 0;
  for (const row of mfaRes.rows) {
    if (isEncrypted(row.secret_enc)) {
      mfaAlreadyEncrypted += 1;
      continue;
    }
    mfaPlaintext += 1;
    if (isApply) {
      const ct = encryptField(row.secret_enc);
      await client.query(
        `UPDATE user_mfa SET secret_enc = $1, updated_at = now() WHERE user_id = $2`,
        [ct, row.user_id],
      );
      mfaUpdated += 1;
    }
  }

  if (isDryRun) {
    await client.query("ROLLBACK");
  } else {
    await client.query("COMMIT");
  }

  console.log(
    JSON.stringify(
      {
        mode: isDryRun ? "dry-run" : "apply",
        customers: {
          scanned: custRes.rows.length,
          alreadyEncrypted: custAlreadyEncrypted,
          plaintextFound: custPlaintext,
          updated: custUpdated,
        },
        userMfa: {
          scanned: mfaRes.rows.length,
          alreadyEncrypted: mfaAlreadyEncrypted,
          plaintextFound: mfaPlaintext,
          updated: mfaUpdated,
        },
      },
      null,
      2,
    ),
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Migration failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  await client.end();
}
