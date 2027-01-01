import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { BUSINESS_WORKSPACE_ID, DEMO_BUSINESS_WORKSPACE_ID, personalWorkspaceId } from "@/lib/workspaces";

let testDb: TestDatabase;
let savedEnv: Record<string, string | undefined>;

before(async () => {
  savedEnv = {
    DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
    ENABLE_DEMO_ACCOUNT: process.env.ENABLE_DEMO_ACCOUNT,
    REQUIRE_FIELD_ENCRYPTION: process.env.REQUIRE_FIELD_ENCRYPTION,
  };
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
});

after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("security: missing DATA_ENCRYPTION_KEY throws in real-data mode (never falls back to plaintext)", async () => {
  const { encryptField, EncryptionKeyError, isEncryptionRequired } = await import("@/server/crypto");
  delete process.env.DATA_ENCRYPTION_KEY;
  process.env.ENABLE_DEMO_ACCOUNT = "false";
  process.env.REQUIRE_FIELD_ENCRYPTION = "true";
  assert.equal(isEncryptionRequired(), true);
  assert.throws(() => encryptField("AADHAAR-1234"), EncryptionKeyError);
});

test("security: invalid DATA_ENCRYPTION_KEY always throws and never writes plaintext", async () => {
  const { encryptField, EncryptionKeyError, isEncryptionKeyConfiguredButInvalid } = await import("@/server/crypto");
  process.env.DATA_ENCRYPTION_KEY = "too-short-not-a-valid-key";
  assert.equal(isEncryptionKeyConfiguredButInvalid(), true);
  assert.throws(() => encryptField("PAN-ABCDE1234F"), EncryptionKeyError);
});

test("security: AES-256-GCM round trip, idempotent ciphertext skip, and safe wrong-key decrypt", async () => {
  const { encryptField, decryptField, isEncrypted } = await import("@/server/crypto");
  const keyA = randomBytes(32).toString("hex");
  const keyB = randomBytes(32).toString("base64");
  process.env.DATA_ENCRYPTION_KEY = keyA;

  const ct = encryptField("SECRET-ID-9988");
  assert.ok(ct && isEncrypted(ct));
  assert.equal(ct.includes("SECRET-ID-9988"), false);
  // Already-encrypted input is returned untouched (idempotent).
  assert.equal(encryptField(ct), ct);
  assert.equal(decryptField(ct), "SECRET-ID-9988");

  // Wrong key safely returns undefined without throwing or mutating ciphertext.
  process.env.DATA_ENCRYPTION_KEY = keyB;
  assert.equal(decryptField(ct), undefined);
  // Missing key also returns undefined safely.
  delete process.env.DATA_ENCRYPTION_KEY;
  assert.equal(decryptField(ct), undefined);
});

test("security: existing plaintext values remain readable for migration without silent corruption", async () => {
  const { decryptField, isEncrypted } = await import("@/server/crypto");
  process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  assert.equal(isEncrypted("XXXX XXXX 4821"), false);
  assert.equal(decryptField("XXXX XXXX 4821"), "XXXX XXXX 4821");
});

test("security: demo login is rejected when ENABLE_DEMO_ACCOUNT=false", async () => {
  const { isDemoEnabled, loginDemo, createSession, getUserBySessionToken } = await import("@/lib/auth");
  process.env.ENABLE_DEMO_ACCOUNT = "true";
  const demo = await loginDemo();
  const demoToken = await createSession(demo.id, DEMO_BUSINESS_WORKSPACE_ID);
  assert.ok(await getUserBySessionToken(demoToken));

  process.env.ENABLE_DEMO_ACCOUNT = "false";
  assert.equal(isDemoEnabled(), false);
  // Pre-existing demo session cookie is immediately invalidated when demo is disabled.
  assert.equal(await getUserBySessionToken(demoToken), null);
});

test("security: first-owner setup, duplicate setup refusal, password demo block, TOTP secret encryption & workspace isolation", async () => {
  process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.ENABLE_DEMO_ACCOUNT = "false";
  process.env.REQUIRE_FIELD_ENCRYPTION = "true";

  const { setupOwner, verifyLogin } = await import("@/lib/auth");
  const { encryptField, decryptField, isEncrypted } = await import("@/server/crypto");
  const { generateTotpSecret, generateRecoveryCodes, hashRecoveryCode, verifyTotp } = await import("@/server/totp");
  const { getPool, withWorkspaceTx } = await import("@/lib/db");
  const { loadWorkspaceSlice } = await import("@/server/workspace-store");

  // Demo email can never authenticate with a password.
  assert.equal(await verifyLogin("demo@assetvault.app", "anything"), null);

  // First owner creation succeeds.
  const first = await setupOwner({
    name: "Remediation Owner",
    email: "owner-sec@example.com",
    password: "VeryStrongPassword#2026",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;

  // Second owner setup is blocked with 409.
  const second = await setupOwner({
    name: "Rogue Owner",
    email: "rogue@example.com",
    password: "AnotherStrongPassword#2026",
  });
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.status, 409);

  // Owner password auth succeeds.
  const loggedIn = await verifyLogin("owner-sec@example.com", "VeryStrongPassword#2026");
  assert.ok(loggedIn && loggedIn.id === first.user.id);

  // TOTP secret stored encrypted at rest & recovery code hashes do not contain plaintext codes.
  const totpSecret = generateTotpSecret();
  const encSecret = encryptField(totpSecret);
  assert.ok(encSecret && isEncrypted(encSecret));
  assert.equal(encSecret.includes(totpSecret), false);
  const recovery = generateRecoveryCodes(8);
  const hashes = recovery.map(hashRecoveryCode);
  assert.equal(hashes.length, 8);
  assert.equal(hashes.includes(recovery[0]), false);
  await getPool().query(
    `INSERT INTO user_mfa (user_id, secret_enc, enabled, recovery_hashes)
     VALUES ($1, $2, true, $3::jsonb)`,
    [first.user.id, encSecret, JSON.stringify(hashes)],
  );
  const mfaRow = await getPool().query<{ secret_enc: string }>(
    `SELECT secret_enc FROM user_mfa WHERE user_id = $1`,
    [first.user.id],
  );
  assert.ok(isEncrypted(mfaRow.rows[0].secret_enc));
  assert.equal(decryptField(mfaRow.rows[0].secret_enc), totpSecret);
  assert.equal(verifyTotp(totpSecret, "000000"), false);

  // Owner's personal workspace is clean and isolated from demo/business data.
  const pwsId = personalWorkspaceId(first.user.id);
  const pSlice = await withWorkspaceTx(pwsId, (client) => loadWorkspaceSlice(client, pwsId, "personal"));
  assert.equal(pSlice.customers.length, 0);
  assert.equal(pSlice.entries.length, 0);
  assert.equal(pSlice.payments.length, 0);

  // Demo user is never a member of the real business or real personal workspace.
  const memberCheck = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM workspace_members WHERE user_id = 'demo-account' AND workspace_id IN ($1, $2)`,
    [BUSINESS_WORKSPACE_ID, pwsId],
  );
  assert.equal(Number(memberCheck.rows[0].n), 0);

  // Backup slice never exposes password_hash, totp_secret, or raw recovery codes.
  const serialized = JSON.stringify(pSlice);
  assert.equal(serialized.includes("password_hash"), false);
  assert.equal(serialized.includes(totpSecret), false);
  assert.equal(serialized.includes(recovery[0]), false);
});
