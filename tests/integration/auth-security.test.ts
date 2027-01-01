import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { BUSINESS_WORKSPACE_ID, DEMO_BUSINESS_WORKSPACE_ID, personalWorkspaceId } from "@/lib/workspaces";
import type { AuthUser } from "@/lib/auth-shared";

let testDb: TestDatabase;
let owner: AuthUser;
let ownerToken: string;

const PASSWORD = "Str0ngPass1";

async function saveAs(user: AuthUser, workspaceId: string, mutate: (db: import("@/types").Database) => void) {
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const current = await loadWorkspaceForUser(user.id, workspaceId);
  const next = structuredClone(current.db);
  mutate(next);
  return saveWorkspaceForUser({
    userId: user.id,
    actorName: user.name,
    workspaceId,
    incoming: next,
    expectedRev: current.rev,
  });
}

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
  const { setupOwner } = await import("@/lib/auth");
  const result = await setupOwner({ name: "Owner One", email: "owner@example.com", password: PASSWORD });
  assert.ok(result.ok, "owner setup should succeed");
  owner = result.user;
  ownerToken = result.token;
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("owner setup: first account is owner, second setup is refused, login works", async () => {
  const auth = await import("@/lib/auth");
  const again = await auth.setupOwner({ name: "Second", email: "second@example.com", password: PASSWORD });
  assert.equal(again.ok, false);
  assert.equal((again as { status: number }).status, 409);

  const { listUserWorkspaces } = await import("@/server/workspace-repo");
  const workspaces = await listUserWorkspaces(owner.id);
  assert.equal(workspaces.length, 2);
  assert.equal(workspaces[0].id, BUSINESS_WORKSPACE_ID);
  assert.equal(workspaces[0].role, "owner");
  assert.equal(workspaces[1].kind, "personal");
  assert.equal(workspaces[1].role, "owner");
  assert.equal(personalWorkspaceId(owner.id), workspaces[1].id);

  const ok = await auth.verifyLogin("OWNER@example.com ", PASSWORD);
  assert.equal(ok?.id, owner.id);
  assert.equal(ok?.role, "owner");
  const wrong = await auth.verifyLogin("owner@example.com", "WrongPass1");
  assert.equal(wrong, null);
  const unknown = await auth.verifyLogin("nobody@example.com", PASSWORD);
  assert.equal(unknown, null);
});

test("accounts and roles: owner, admin, staff, viewer with permission boundaries", async () => {
  const auth = await import("@/lib/auth");
  const { createUser, updateUserAccess } = auth;

  const adminRes = await createUser(owner, { name: "Admin A", email: "admin@example.com", password: PASSWORD, role: "admin" });
  const staffRes = await createUser(owner, { name: "Staff S", email: "staff@example.com", password: PASSWORD, role: "staff" });
  const viewerRes = await createUser(owner, { name: "Viewer V", email: "viewer@example.com", password: PASSWORD, role: "viewer" });
  assert.ok(adminRes.ok && staffRes.ok && viewerRes.ok);
  const admin = (adminRes as { user: AuthUser }).user;
  const staff = (staffRes as { user: AuthUser }).user;
  const viewer = (viewerRes as { user: AuthUser }).user;
  assert.equal(admin.role, "admin");
  assert.equal(staff.role, "staff");
  assert.equal(viewer.role, "viewer");

  // Staff and viewer cannot create accounts.
  const staffCreates = await createUser(staff, { name: "X Y", email: "x@example.com", password: PASSWORD, role: "viewer" });
  assert.equal(staffCreates.ok, false);
  assert.equal((staffCreates as { status: number }).status, 403);
  const viewerCreates = await createUser(viewer, { name: "X Y", email: "x@example.com", password: PASSWORD, role: "viewer" });
  assert.equal((viewerCreates as { status: number }).status, 403);

  // Admin can add staff but not an owner.
  const adminAddsStaff = await createUser(admin, { name: "Extra Staff", email: "extra@example.com", password: PASSWORD, role: "staff" });
  assert.ok(adminAddsStaff.ok);
  const adminAddsOwner = await createUser(admin, { name: "Extra Owner", email: "owner2@example.com", password: PASSWORD, role: "owner" });
  assert.equal(adminAddsOwner.ok, false);
  assert.equal((adminAddsOwner as { status: number }).status, 403);

  // Only owner can change access.
  const staffChangesRole = await updateUserAccess(staff, viewer.id, { role: "staff" });
  assert.equal(staffChangesRole.ok, false);
  const adminChangesRole = await updateUserAccess(admin, viewer.id, { role: "staff" });
  assert.equal((adminChangesRole as { status: number }).status, 403);

  // Owner can change role.
  const changed = await updateUserAccess(owner, viewer.id, { role: "viewer" });
  assert.ok(changed.ok);

  // Viewer cannot save data.
  await assert.rejects(saveAs(viewer, BUSINESS_WORKSPACE_ID, (db) => {
    db.customers[0].notes = "viewer edit";
  }), (e: { status?: number }) => e.status === 403);
});

test("viewer writes are rejected; staff can edit records but not settings", async () => {
  const auth = await import("@/lib/auth");
  const { loadWorkspaceForUser, saveWorkspaceForUser } = await import("@/server/workspace-repo");
  const viewer = (await auth.verifyLogin("viewer@example.com", PASSWORD))!;
  const staff = (await auth.verifyLogin("staff@example.com", PASSWORD))!;
  const ownerPersonal = personalWorkspaceId(owner.id);

  // Viewer: save throws 403.
  const current = await loadWorkspaceForUser(viewer.id, BUSINESS_WORKSPACE_ID);
  const edited = structuredClone(current.db);
  edited.customers[0].notes = "viewer edit";
  await assert.rejects(
    saveWorkspaceForUser({
      userId: viewer.id,
      actorName: viewer.name,
      workspaceId: BUSINESS_WORKSPACE_ID,
      incoming: edited,
      expectedRev: current.rev,
    }),
    (error: { status?: number }) => error.status === 403,
  );
  // Nothing changed on the server.
  const after = await loadWorkspaceForUser(viewer.id, BUSINESS_WORKSPACE_ID);
  assert.notEqual(after.db.customers[0].notes, "viewer edit");

  // Staff: normal record edit succeeds.
  const staffEdit = await saveAs(staff, BUSINESS_WORKSPACE_ID, (db) => {
    db.customers[0].notes = "staff note";
  });
  assert.equal(staffEdit.status, "saved");

  // Staff: settings change is rejected with 403.
  const before = await loadWorkspaceForUser(staff.id, BUSINESS_WORKSPACE_ID);
  const settingsEdit = structuredClone(before.db);
  settingsEdit.settings.overdueRateBp = 999;
  await assert.rejects(
    saveWorkspaceForUser({
      userId: staff.id,
      actorName: staff.name,
      workspaceId: BUSINESS_WORKSPACE_ID,
      incoming: settingsEdit,
      expectedRev: before.rev,
    }),
    (error: { status?: number }) => error.status === 403,
  );

  // Staff cannot open the owner's personal workspace.
  await assert.rejects(loadWorkspaceForUser(staff.id, ownerPersonal), (error: { status?: number }) => error.status === 403);
  await assert.rejects(saveAs(staff, ownerPersonal, () => {}), (error: { status?: number }) => error.status === 403);

  // Owner cannot open the staff member's personal workspace either.
  const staffPersonal = personalWorkspaceId(staff.id);
  await assert.rejects(loadWorkspaceForUser(owner.id, staffPersonal), (error: { status?: number }) => error.status === 403);
});

test("cross-workspace isolation: no reads, writes or IDOR across workspaces", async () => {
  const auth = await import("@/lib/auth");
  const repo = await import("@/server/workspace-repo");
  const staff = (await auth.verifyLogin("staff@example.com", PASSWORD))!;

  // Separate business workspace owned by the owner only.
  const isolated = await repo.createBusinessWorkspaceForUser(owner.id, owner.name, "Owner Private Business");
  assert.equal(isolated.role, "owner");
  const ownerSave = await repo.saveWorkspaceForUser({
    userId: owner.id,
    actorName: owner.name,
    workspaceId: isolated.id,
    incoming: {
      ...(await repo.loadWorkspaceForUser(owner.id, isolated.id)).db,
      customers: [
        {
          id: "CUS-SECRET",
          code: "CUS-SECRET",
          fullName: "Secret Customer",
          mobile: "+91 90000 00001",
          address: "Private address",
          notes: "",
          registeredAt: "2026-01-01",
          status: "active",
        },
      ],
      sequence: { customer: 1 },
    },
    expectedRev: 0,
  });
  assert.equal(ownerSave.status, "saved");

  // Staff is not a member of the new workspace: read, write, rev, reset, audit all refused.
  await assert.rejects(repo.loadWorkspaceForUser(staff.id, isolated.id), (e: { status?: number }) => e.status === 403);
  await assert.rejects(repo.getWorkspaceRev(staff.id, isolated.id), (e: { status?: number }) => e.status === 403);
  const staffLoaded = await repo.loadWorkspaceForUser(owner.id, isolated.id);
  await assert.rejects(
    repo.saveWorkspaceForUser({
      userId: staff.id,
      actorName: staff.name,
      workspaceId: isolated.id,
      incoming: staffLoaded.db,
      expectedRev: staffLoaded.rev,
    }),
    (e: { status?: number }) => e.status === 403,
  );
  await assert.rejects(repo.resetWorkspaceForUser(staff.id, isolated.id, staff.name), (e: { status?: number }) => e.status === 403);
  await assert.rejects(repo.listAuditLogsForUser(staff.id, isolated.id), (e: { status?: number }) => e.status === 403);

  // A forged workspace id in the session falls back to an allowed workspace.
  const resolved = await repo.resolveActiveWorkspace(staff.id, isolated.id);
  assert.notEqual(resolved?.id, isolated.id);
  assert.ok(resolved);

  // Staff cannot switch the server session into the isolated workspace.
  const staffToken = await auth.createSession(staff.id);
  await assert.rejects(auth.setActiveWorkspace(staffToken, staff.id, isolated.id), (e: { status?: number }) => e.status === 403);

  // Shared business workspace data never appears in staff's personal workspace.
  const personal = await repo.loadWorkspaceForUser(staff.id, personalWorkspaceId(staff.id));
  assert.equal(personal.db.customers.length, 0);
  assert.equal(personal.db.entries.length, 0);
  assert.equal(personal.db.payments.length, 0);

  // Business workspace has no personal assets.
  const biz = await repo.loadWorkspaceForUser(owner.id, BUSINESS_WORKSPACE_ID);
  assert.equal(biz.db.assets.length, 0);
  // Owner's personal workspace has no customers or ledger records.
  const personalOwner = await repo.loadWorkspaceForUser(owner.id, personalWorkspaceId(owner.id));
  assert.equal(personalOwner.db.customers.length, 0);
  assert.ok(personalOwner.db.assets.length > 0);
});

test("demo account is isolated, password-free and never exposes real data", async () => {
  const auth = await import("@/lib/auth");
  const repo = await import("@/server/workspace-repo");

  // Add a real record with a unique marker first.
  const marker = "REAL-CUSTOMER-MARKER";
  const set = await saveAs(owner, BUSINESS_WORKSPACE_ID, (db) => {
    db.customers[0].notes = marker;
  });
  assert.equal(set.status, "saved");

  const demo = await auth.loginDemo();
  assert.equal(demo.isDemo, true);
  assert.equal(demo.role, "owner");

  // The demo account has only its own demo workspaces.
  const demoWorkspaces = await repo.listUserWorkspaces(demo.id);
  assert.deepEqual(demoWorkspaces.map((w) => w.id).sort(), [DEMO_BUSINESS_WORKSPACE_ID, "ws-demo-personal"].sort());

  // Demo cannot read, write or reset the real business workspace.
  await assert.rejects(repo.loadWorkspaceForUser(demo.id, BUSINESS_WORKSPACE_ID), (e: { status?: number }) => e.status === 403);
  await assert.rejects(repo.getWorkspaceRev(demo.id, BUSINESS_WORKSPACE_ID), (e: { status?: number }) => e.status === 403);
  await assert.rejects(repo.resetWorkspaceForUser(demo.id, BUSINESS_WORKSPACE_ID, demo.name), (e: { status?: number }) => e.status === 403);
  const demoResolved = await repo.resolveActiveWorkspace(demo.id, BUSINESS_WORKSPACE_ID);
  assert.equal(demoResolved?.id, DEMO_BUSINESS_WORKSPACE_ID);

  // Demo's own workspace has synthetic data, never real records.
  const demoBiz = await repo.loadWorkspaceForUser(demo.id, DEMO_BUSINESS_WORKSPACE_ID);
  assert.ok(demoBiz.db.customers.length > 0);
  assert.ok(!JSON.stringify(demoBiz.db).includes(marker));
  const demoSave = await saveAs(demo, DEMO_BUSINESS_WORKSPACE_ID, (db) => {
    db.customers[0].notes = "demo-only change";
  });
  assert.equal(demoSave.status, "saved");
  const realAfter = await repo.loadWorkspaceForUser(owner.id, BUSINESS_WORKSPACE_ID);
  assert.ok(!JSON.stringify(realAfter.db).includes("demo-only change"));

  // Demo accounts cannot be added to a real workspace or managed as real users.
  const { getPool } = await import("@/lib/db");
  const demoMemberships = await getPool().query(
    `SELECT workspace_id FROM workspace_members WHERE user_id = $1 ORDER BY workspace_id`,
    [demo.id],
  );
  assert.deepEqual(demoMemberships.rows.map((r) => r.workspace_id), ["ws-demo-business", "ws-demo-personal"]);
  const { listManagedUsers, createPasswordResetToken } = await import("@/lib/auth");
  const managed = await listManagedUsers();
  assert.ok(managed.every((u) => !u.isDemo));
  const demoReset = await createPasswordResetToken(owner, demo.id);
  assert.equal(demoReset.ok, false);
});

test("sessions: expiry, revocation, logout-all, password change and reset tokens", async () => {
  const auth = await import("@/lib/auth");
  const { getPool } = await import("@/lib/db");

  const staff = (await auth.verifyLogin("staff@example.com", PASSWORD))!;
  const t1 = await auth.createSession(staff.id);
  const t2 = await auth.createSession(staff.id);
  assert.ok(await auth.getUserBySessionToken(t1));
  assert.ok(await auth.getUserBySessionToken(t2));

  // Revoke one session (logout).
  await auth.deleteSessionByToken(t1);
  assert.equal(await auth.getUserBySessionToken(t1), null);
  assert.ok(await auth.getUserBySessionToken(t2));

  // Expired sessions are refused.
  await getPool().query(
    `UPDATE user_sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`,
    [require("node:crypto").createHash("sha256").update(t2).digest("hex")],
  );
  assert.equal(await auth.getUserBySessionToken(t2), null);

  // Change password: keeps the current session, revokes the others.
  const s1 = await auth.createSession(staff.id);
  const s2 = await auth.createSession(staff.id);
  const changed = await auth.changeOwnPassword(staff.id, s1, PASSWORD, "NewPass1234");
  assert.ok(changed.ok);
  assert.ok(await auth.getUserBySessionToken(s1));
  assert.equal(await auth.getUserBySessionToken(s2), null);
  assert.equal(await auth.verifyLogin("staff@example.com", PASSWORD), null);
  assert.ok(await auth.verifyLogin("staff@example.com", "NewPass1234"));

  // Logout from all devices.
  const s3 = await auth.createSession(staff.id);
  await auth.revokeUserSessions(staff.id);
  assert.equal(await auth.getUserBySessionToken(s1), null);
  assert.equal(await auth.getUserBySessionToken(s3), null);

  // One-time password reset token (created by the owner).
  const staffFresh = (await auth.verifyLogin("staff@example.com", "NewPass1234"))!;
  const resetSession = await auth.createSession(staffFresh.id);
  const tokenRes = await auth.createPasswordResetToken(owner, staffFresh.id);
  assert.ok(tokenRes.ok);
  const token = (tokenRes as { token: string }).token;
  const staffReset = await auth.resetPasswordWithToken(token, "ResetPass99");
  assert.ok(staffReset.ok);
  // All sessions were revoked by the reset.
  assert.equal(await auth.getUserBySessionToken(resetSession), null);
  // Token is single-use.
  const reuse = await auth.resetPasswordWithToken(token, "AnotherPass1");
  assert.equal(reuse.ok, false);
  assert.ok(await auth.verifyLogin("staff@example.com", "ResetPass99"));
  // Only the owner can create a reset token.
  const selfToken = await auth.createPasswordResetToken(staffFresh, owner.id);
  assert.equal(selfToken.ok, false);
  assert.equal((selfToken as { status: number }).status, 403);
});

test("account status: disabled account cannot sign in and loses sessions", async () => {
  const auth = await import("@/lib/auth");
  const { updateUserAccess } = await import("@/lib/auth");
  const staff = (await auth.verifyLogin("staff@example.com", "ResetPass99"))!;
  const token = await auth.createSession(staff.id);
  const disabled = await updateUserAccess(owner, staff.id, { status: "disabled" });
  assert.ok(disabled.ok);
  assert.equal(await auth.verifyLogin("staff@example.com", "ResetPass99"), null);
  assert.equal(await auth.getUserBySessionToken(token), null);
  const enabled = await updateUserAccess(owner, staff.id, { status: "active" });
  assert.ok(enabled.ok);
  assert.ok(await auth.verifyLogin("staff@example.com", "ResetPass99"));
});

test("rate limiting locks after 5 failed attempts, then allows after the lock", async () => {
  const auth = await import("@/lib/auth");
  const key = "test-lock-key-" + Date.now();
  for (let i = 0; i < 5; i++) await auth.recordLoginFailure(key);
  const gate = await auth.checkLoginAllowed(key);
  assert.equal(gate.allowed, false);
  assert.ok(gate.retryAfterSeconds > 0);
  const { getPool } = await import("@/lib/db");
  await getPool().query(`UPDATE login_attempts SET locked_until = now() - interval '1 minute' WHERE key = $1`, [key]);
  const afterLock = await auth.checkLoginAllowed(key);
  assert.equal(afterLock.allowed, true);
  await auth.clearLoginAttempts(key);
});

test("last owner protection: cannot remove or demote the final workspace owner", async () => {
  const auth = await import("@/lib/auth");
  const { updateUserAccess, removeUser } = await import("@/lib/auth");
  const demote = await updateUserAccess(owner, owner.id, { role: "staff" });
  assert.equal(demote.ok, false);
  const removeSelf = await removeUser(owner, owner.id);
  assert.equal(removeSelf.ok, false);
});

test("privilege escalation guard: personal-workspace owner role never grants business account control; removeUser works", async () => {
  const auth = await import("@/lib/auth");
  const viewer = (await auth.verifyLogin("viewer@example.com", PASSWORD))!;
  // Simulate session switched into the viewer's own personal workspace where role is 'owner'.
  const spoofedSessionActor: AuthUser = { ...viewer, role: "owner" };
  const viewerPersonal = personalWorkspaceId(viewer.id);

  const addIntoBiz = await auth.createUser(spoofedSessionActor, {
    name: "Attacker",
    email: "attacker@example.com",
    password: PASSWORD,
    role: "owner",
    workspaceId: BUSINESS_WORKSPACE_ID,
  });
  assert.equal(addIntoBiz.ok, false);
  assert.equal((addIntoBiz as { status: number }).status, 403);

  const addIntoPersonal = await auth.createUser(spoofedSessionActor, {
    name: "Personal Guest",
    email: "guest@example.com",
    password: PASSWORD,
    role: "viewer",
    workspaceId: viewerPersonal,
  });
  assert.equal(addIntoPersonal.ok, false);
  assert.equal((addIntoPersonal as { status: number }).status, 400);

  const promoteSelf = await auth.updateUserAccess(spoofedSessionActor, viewer.id, { role: "owner" });
  assert.equal(promoteSelf.ok, false);
  assert.equal((promoteSelf as { status: number }).status, 403);

  const ownerReset = await auth.createPasswordResetToken(spoofedSessionActor, owner.id);
  assert.equal(ownerReset.ok, false);
  assert.equal((ownerReset as { status: number }).status, 403);

  const deleteOwner = await auth.removeUser(spoofedSessionActor, owner.id);
  assert.equal(deleteOwner.ok, false);
  assert.equal((deleteOwner as { status: number }).status, 403);

  // Real owner can cleanly remove a disposable account (regression test for missing users.role column).
  const temp = await auth.createUser(owner, {
    name: "Temp Member",
    email: "temp-remove@example.com",
    password: PASSWORD,
    role: "viewer",
  });
  assert.ok(temp.ok);
  const removed = await auth.removeUser(owner, (temp as { user: AuthUser }).user.id);
  assert.equal(removed.ok, true);
});

test("sensitive customer ID numbers are encrypted at rest when DATA_ENCRYPTION_KEY is set", async () => {
  const crypto = require("node:crypto") as typeof import("node:crypto");
  process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  try {
    const { loadWorkspaceForUser } = await import("@/server/workspace-repo");
    const { getPool } = await import("@/lib/db");
    const saved = await saveAs(owner, BUSINESS_WORKSPACE_ID, (db) => {
      db.customers[0].idNumber = "AADHAAR-SECRET-4821";
    });
    assert.equal(saved.status, "saved");
    const raw = await getPool().query(
      `SELECT id_number FROM customers WHERE workspace_id = $1 AND id = $2`,
      [BUSINESS_WORKSPACE_ID, (await loadWorkspaceForUser(owner.id, BUSINESS_WORKSPACE_ID)).db.customers[0].id],
    );
    assert.ok(String(raw.rows[0].id_number).startsWith("enc:v1:"), "stored value must be ciphertext");
    assert.ok(!String(raw.rows[0].id_number).includes("AADHAAR-SECRET-4821"));
    const loaded = await loadWorkspaceForUser(owner.id, BUSINESS_WORKSPACE_ID);
    assert.equal(loaded.db.customers[0].idNumber, "AADHAAR-SECRET-4821");
  } finally {
    delete process.env.DATA_ENCRYPTION_KEY;
  }
});
