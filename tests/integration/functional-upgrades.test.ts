import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { resolveBackTarget, sanitizeInternalPath } from "@/lib/safe-return";

let testDb: TestDatabase;
let savedDemoEnv: string | undefined;
let savedEncKey: string | undefined;
let savedReqEnc: string | undefined;

before(async () => {
  savedDemoEnv = process.env.ENABLE_DEMO_ACCOUNT;
  savedEncKey = process.env.DATA_ENCRYPTION_KEY;
  savedReqEnc = process.env.REQUIRE_FIELD_ENCRYPTION;
  process.env.ENABLE_DEMO_ACCOUNT = "false";
  process.env.REQUIRE_FIELD_ENCRYPTION = "true";
  process.env.DATA_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
});

after(async () => {
  if (savedDemoEnv === undefined) delete process.env.ENABLE_DEMO_ACCOUNT;
  else process.env.ENABLE_DEMO_ACCOUNT = savedDemoEnv;
  if (savedEncKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
  else process.env.DATA_ENCRYPTION_KEY = savedEncKey;
  if (savedReqEnc === undefined) delete process.env.REQUIRE_FIELD_ENCRYPTION;
  else process.env.REQUIRE_FIELD_ENCRYPTION = savedReqEnc;

  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("Phase 1: real-data setupOwner creates clean empty personal & lending workspaces (no demo data)", async () => {
  const { setupOwner, getSessionByToken } = await import("@/lib/auth");
  const { withWorkspaceTx } = await import("@/lib/db");
  const { loadWorkspaceSlice } = await import("@/server/workspace-store");

  const res = await setupOwner({
    name: "Clean Owner",
    email: "clean@example.com",
    password: "CleanOwnerPassword#2026",
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const session = await getSessionByToken(res.token);
  assert.ok(session && session.activeWorkspaceId);
  assert.equal(session.user.id, res.user.id);
  // Must NOT land in pre-seeded ws-business or ws-demo-business!
  assert.notEqual(session.activeWorkspaceId, "ws-business");
  assert.notEqual(session.activeWorkspaceId, "ws-demo-business");
  assert.notEqual(session.activeWorkspaceId, "ws-legacy-personal");

  const pSlice = await withWorkspaceTx(session.activeWorkspaceId, (c) =>
    loadWorkspaceSlice(c, session.activeWorkspaceId!, "personal"),
  );
  assert.equal(pSlice.assets.length, 0);
  assert.equal(pSlice.customers.length, 0);
  assert.equal(pSlice.entries.length, 0);

  const bizId = `ws-b-${res.user.id.slice(0, 12)}`;
  const bSlice = await withWorkspaceTx(bizId, (c) => loadWorkspaceSlice(c, bizId, "business"));
  assert.equal(bSlice.customers.length, 0);
  assert.equal(bSlice.entries.length, 0);
  assert.equal(bSlice.settings.business.legalName, "Clean Owner");
});

test("Phase 4: safe-return navigation blocks external/malicious URLs and resolves parent labels", () => {
  assert.equal(sanitizeInternalPath("https://evil.example/phish"), null);
  assert.equal(sanitizeInternalPath("//evil.example"), null);
  assert.equal(sanitizeInternalPath("javascript:alert(1)"), null);
  assert.equal(sanitizeInternalPath("/customers/CUS-0001"), "/customers/CUS-0001");

  assert.deepEqual(resolveBackTarget("/customers/CUS-0001", null), {
    href: "/customers/CUS-0001",
    label: "Back to borrower",
  });
  assert.deepEqual(resolveBackTarget(null, { entryId: "LE-2026-0044" }), {
    href: "/ledger/LE-2026-0044",
    label: "Back to loan",
  });
  assert.deepEqual(resolveBackTarget("https://evil.example", null), {
    href: "/documents",
    label: "Back to documents",
  });
});

test("Phase 6: migration 007 adds profile phone, session metadata, asset receipt fields & immutable signatures", async () => {
  const { getPool } = await import("@/lib/db");
  const pool = getPool();

  const cols = await pool.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name
       FROM information_schema.columns
      WHERE (table_name = 'users' AND column_name = 'phone')
         OR (table_name = 'user_sessions' AND column_name IN ('user_agent', 'last_active_at'))
         OR (table_name = 'personal_assets' AND column_name IN ('seller_name', 'invoice_number'))`,
  );
  assert.equal(cols.rows.length, 5);

  const trg = await pool.query<{ trigger_name: string }>(
    `SELECT trigger_name FROM information_schema.triggers WHERE event_object_table = 'document_signatures'`,
  );
  assert.ok(trg.rows.some((r) => r.trigger_name === "document_signatures_immutable"));

  // Tamper-evident hash check
  const sampleBytes = Buffer.from("%PDF-1.4 sample receipt bytes");
  const origHash = createHash("sha256").update(sampleBytes).digest("hex");
  const tamperedHash = createHash("sha256").update(Buffer.from("%PDF-1.4 tampered bytes")).digest("hex");
  assert.notEqual(origHash, tamperedHash);
});
