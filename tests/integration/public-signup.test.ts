import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { BUSINESS_WORKSPACE_ID, DEMO_BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";

let testDb: TestDatabase;
let savedEnv: Record<string, string | undefined>;

before(async () => {
  savedEnv = {
    ALLOW_PUBLIC_SIGNUP: process.env.ALLOW_PUBLIC_SIGNUP,
    ENABLE_DEMO_ACCOUNT: process.env.ENABLE_DEMO_ACCOUNT,
    DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
    REQUIRE_FIELD_ENCRYPTION: process.env.REQUIRE_FIELD_ENCRYPTION,
  };
  process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.ENABLE_DEMO_ACCOUNT = "true";
  process.env.REQUIRE_FIELD_ENCRYPTION = "true";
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

test("public signup: disabled by default when ALLOW_PUBLIC_SIGNUP is false", async () => {
  process.env.ALLOW_PUBLIC_SIGNUP = "false";
  const { registerUser, setupOwner } = await import("@/lib/auth");

  const owner = await setupOwner({
    name: "Primary Owner",
    email: "owner@example.test",
    password: "StrongPassword1!",
  });
  assert.equal(owner.ok, true);

  const blocked = await registerUser({
    name: "Blocked User",
    email: "blocked@example.test",
    password: "StrongPassword1!",
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.status, 403);
});

test("public signup: creates strictly isolated empty workspaces per user and blocks cross-user/admin access", async () => {
  process.env.ALLOW_PUBLIC_SIGNUP = "true";
  const { registerUser, getSessionByToken, createUser, updateUserAccess, removeUser } = await import("@/lib/auth");
  const { listUserWorkspaces, assertMembership, loadWorkspaceForUser } = await import("@/server/workspace-repo");

  const alice = await registerUser({
    name: "Alice Reader",
    email: "alice@example.test",
    password: "StrongPassword1!",
  });
  assert.equal(alice.ok, true);
  if (!alice.ok) return;

  // Duplicate email refused with 409.
  const dup = await registerUser({
    name: "Alice Clone",
    email: "ALICE@example.test",
    password: "StrongPassword2!",
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.status, 409);

  const bob = await registerUser({
    name: "Bob Reader",
    email: "bob@example.test",
    password: "StrongPassword1!",
  });
  assert.equal(bob.ok, true);
  if (!bob.ok) return;

  const aliceSession = await getSessionByToken(alice.token);
  assert.ok(aliceSession && aliceSession.activeWorkspaceId);
  const aliceWs = await listUserWorkspaces(alice.user.id);
  const bobWs = await listUserWorkspaces(bob.user.id);
  assert.equal(aliceWs.length, 2);
  assert.equal(bobWs.length, 2);

  // Starts in Alice's clean empty personal workspace.
  assert.equal(aliceSession.activeWorkspaceId, aliceWs.find((w) => w.kind === "personal")!.id);
  const alicePersonal = await loadWorkspaceForUser(alice.user.id, aliceSession.activeWorkspaceId!);
  assert.equal(alicePersonal.db.assets.length, 0);
  assert.equal(alicePersonal.db.customers.length, 0);
  assert.equal(alicePersonal.db.entries.length, 0);

  // Alice has zero access to primary owner workspace, demo workspace, or Bob's workspaces.
  await assert.rejects(() => assertMembership(alice.user.id, BUSINESS_WORKSPACE_ID, "viewer"));
  await assert.rejects(() => assertMembership(alice.user.id, DEMO_BUSINESS_WORKSPACE_ID, "viewer"));
  for (const bw of bobWs) {
    await assert.rejects(() => assertMembership(alice.user.id, bw.id, "viewer"));
  }

  // Alice cannot manage accounts even though she owns her own personal & lending workspaces.
  const addRes = await createUser(alice.user, {
    name: "Intruder",
    email: "intruder@example.test",
    password: "StrongPassword1!",
    role: "admin",
  });
  assert.equal(addRes.ok, false);
  if (!addRes.ok) assert.equal(addRes.status, 403);

  const modRes = await updateUserAccess(alice.user, bob.user.id, { status: "disabled" });
  assert.equal(modRes.ok, false);
  if (!modRes.ok) assert.equal(modRes.status, 403);

  const delRes = await removeUser(alice.user, bob.user.id);
  assert.equal(delRes.ok, false);
  if (!delRes.ok) assert.equal(delRes.status, 403);
});
