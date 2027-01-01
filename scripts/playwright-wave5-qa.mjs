/**
 * Wave 5 Negative, RBAC, MFA, Concurrency, Renewal & Account Lifecycle Playwright QA.
 * Runs against a fresh throwaway PostgreSQL database using installed Google Chrome.
 * Usage: node scripts/playwright-wave5-qa.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { chromium } from "playwright-core";

const ROOT = process.cwd();
const PORT = 3500 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "Str0ngPass1";
const NEW_STAFF_PASS = "NewStaffPass2";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(encoded) {
  const clean = encoded.toUpperCase().replace(/[\s=]+/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totpNow(secret) {
  const counter = Math.floor(Date.now() / 1000 / 30);
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function envLocal() {
  const out = {};
  const path = resolve(ROOT, ".env.local");
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

function dbUrl(name) {
  const base = process.env.TEST_DATABASE_URL || envLocal().DATABASE_URL;
  if (!base) throw new Error("No DATABASE_URL in .env.local");
  const u = new URL(base);
  u.pathname = `/${name}`;
  return u.toString();
}

async function waitForServer() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

const checks = [];
function record(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${detail}`}`);
}

async function main() {
  const dbName = `av_w5_${randomBytes(4).toString("hex")}`;
  const url = dbUrl(dbName);
  const adminUrl = dbUrl("postgres");
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  console.log(`Throwaway database: ${dbName}`);

  let server;
  let browser;
  try {
    const migrate = spawnSync(process.execPath, ["scripts/migrate-run.mjs"], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
    });
    if (migrate.status !== 0) {
      console.error(migrate.stdout, migrate.stderr);
      throw new Error("Migration failed");
    }
    record("migrations 001..007 applied cleanly", true);

    server = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
      {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: url, ENABLE_DEMO_ACCOUNT: "true" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    server.stderr.on("data", (d) => process.stderr.write(`[next] ${d}`));
    if (!(await waitForServer())) throw new Error("Server failed to start");
    record("/api/health responds 200", true);

    browser = await chromium.launch({ channel: "chrome", headless: true });

    // --- 1. Owner setup via UI ---
    const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ownerPage = await ownerCtx.newPage();
    ownerPage.setDefaultTimeout(30000);
    await ownerPage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await ownerPage.waitForSelector('h1:has-text("Create the owner account")');
    await ownerPage.fill("#name", "Wave5 Owner");
    await ownerPage.fill("#email", "owner@example.com");
    await ownerPage.fill("#password", PASSWORD);
    await ownerPage.fill("#confirm-password", PASSWORD);
    await ownerPage.click('button[type="submit"]');
    await ownerPage.waitForURL("**/dashboard");
    record("owner setup navigates to dashboard", true);

    // Check Wave 4 Reports UI: Excel button + Customer profitability & P&L
    await ownerPage.goto(`${BASE}/reports`);
    await ownerPage.waitForSelector('button:has-text("Excel (.xlsx)")');
    await ownerPage.waitForSelector('text=Customer profitability');
    record("reports shows Excel (.xlsx) button and Customer P&L table", true);

    // --- 2. Enable MFA in Settings & enforce on login ---
    await ownerPage.goto(`${BASE}/settings`);
    await ownerPage.waitForSelector('button:has-text("Set up authenticator app")');
    await ownerPage.click('button:has-text("Set up authenticator app")');
    await ownerPage.waitForSelector('text=1. Add this key to your authenticator app');
    const secretText = (await ownerPage.locator("code.block").first().innerText()).trim();
    const validTotp = totpNow(secretText);
    await ownerPage.fill("#mfa-enable-code", validTotp);
    await ownerPage.click('button:has-text("Verify & enable")');
    await ownerPage.waitForSelector('text=Single-use recovery codes');
    const recoveryCode = (await ownerPage.locator("div.grid.grid-cols-2 code").first().innerText()).trim();
    record("owner enables TOTP MFA and receives recovery codes", recoveryCode.length >= 10, recoveryCode);

    // Sign out and verify step-2 MFA challenge at /login
    await ownerPage.evaluate(() => fetch("/api/auth/logout", { method: "POST" }));
    await ownerPage.goto(`${BASE}/login`);
    await ownerPage.waitForSelector('h1:has-text("Sign in")');
    await ownerPage.fill("#email", "owner@example.com");
    await ownerPage.fill("#password", PASSWORD);
    await ownerPage.click('button[type="submit"]');
    await ownerPage.waitForSelector('h1:has-text("Two-factor verification")');
    record("MFA challenge step 2 appears after password login", true);

    // Wrong MFA code must fail
    await ownerPage.fill("#mfa-code", "000000");
    await ownerPage.click('button[type="submit"]');
    await ownerPage.waitForSelector('[role="alert"]');
    record("wrong MFA code is rejected without signing in", ownerPage.url().includes("/login"));

    // Single-use recovery code succeeds
    await ownerPage.fill("#mfa-code", recoveryCode);
    await ownerPage.click('button[type="submit"]');
    await ownerPage.waitForURL("**/dashboard");
    record("single-use recovery code completes MFA login", true);

    // Confirm remaining recovery codes decremented to 7
    const mfaStatus = await ownerPage.evaluate(async () => (await fetch("/api/auth/mfa")).json());
    record("recovery code consumed (7 remaining)", mfaStatus.recoveryCodesRemaining === 7, JSON.stringify(mfaStatus));

    // --- 3. Create viewer, staff, admin users ---
    const createRoleUser = async (email, name, role) => {
      const res = await ownerPage.request.post(`${BASE}/api/auth/users`, {
        data: { email, name, role, password: PASSWORD },
      });
      return { status: res.status(), body: await res.json().catch(() => null) };
    };
    const vRes = await createRoleUser("viewer@example.com", "Viewer User", "viewer");
    const sRes = await createRoleUser("staff@example.com", "Staff User", "staff");
    const aRes = await createRoleUser("admin@example.com", "Admin User", "admin");
    record("owner creates viewer, staff, admin accounts", vRes.status === 201 && sRes.status === 201 && aRes.status === 201);

    // --- 4. Viewer RBAC restrictions ---
    const viewerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const viewerPage = await viewerCtx.newPage();
    await viewerPage.goto(`${BASE}/login`);
    await viewerPage.fill("#email", "viewer@example.com");
    await viewerPage.fill("#password", PASSWORD);
    await viewerPage.click('button[type="submit"]');
    await viewerPage.waitForURL("**/dashboard");

    const viewerCustPost = await viewerPage.request.post(`${BASE}/api/customers`, {
      data: { fullName: "Nope Viewer", mobile: "+91 90000 00001" },
    });
    const viewerLedgerPost = await viewerPage.request.post(`${BASE}/api/ledger`, {
      data: { customerId: "CUS-0001", principalPaise: 100000 },
    });
    const viewerAuditGet = await viewerPage.request.get(`${BASE}/api/audit`);
    record(
      "viewer blocked from writes and audit logs (403)",
      viewerCustPost.status() === 403 && viewerLedgerPost.status() === 403 && viewerAuditGet.status() === 403,
      `cust=${viewerCustPost.status()} ledger=${viewerLedgerPost.status()} audit=${viewerAuditGet.status()}`,
    );

    // --- 5. Staff RBAC & four-eyes maker-checker ---
    const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const staffPage = await staffCtx.newPage();
    await staffPage.goto(`${BASE}/login`);
    await staffPage.fill("#email", "staff@example.com");
    await staffPage.fill("#password", PASSWORD);
    await staffPage.click('button[type="submit"]');
    await staffPage.waitForURL("**/dashboard");

    const staffCustPost = await staffPage.request.post(`${BASE}/api/customers`, {
      data: { fullName: "Staff Created Cus", mobile: "+91 98222 33445" },
    });
    const staffAuditGet = await staffPage.request.get(`${BASE}/api/audit`);
    const staffUsersPost = await staffPage.request.post(`${BASE}/api/auth/users`, {
      data: { email: "hack@example.com", name: "Hack", role: "owner", password: PASSWORD },
    });
    record(
      "staff can create customers (201) but cannot view audit or manage users (403)",
      staffCustPost.status() === 201 && staffAuditGet.status() === 403 && staffUsersPost.status() === 403,
      `cust=${staffCustPost.status()} audit=${staffAuditGet.status()} users=${staffUsersPost.status()}`,
    );

    // Four-eyes check: admin submits request and tries to self-approve while owner exists
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const adminPage = await adminCtx.newPage();
    await adminPage.goto(`${BASE}/login`);
    await adminPage.fill("#email", "admin@example.com");
    await adminPage.fill("#password", PASSWORD);
    await adminPage.click('button[type="submit"]');
    await adminPage.waitForURL("**/dashboard");

    const listRes = await ownerPage.request.get(`${BASE}/api/ledger`);
    const listBody = await listRes.json();
    const firstEntryId =
      listBody.entries.find((e) => ["active", "partially_recovered", "overdue"].includes(e.status))?.id ??
      listBody.entries[0]?.id;

    const appSub = await adminPage.request.post(`${BASE}/api/approvals`, {
      data: {
        actionType: "late_fee_post",
        entityType: "ledger_entry",
        entityId: firstEntryId,
        reason: "Wave 5 late fee",
        payload: { amountPaise: 25000 },
      },
    });
    const appSubBody = await appSub.json();
    const selfApprove = await adminPage.request.post(`${BASE}/api/approvals/${appSubBody.id}`, {
      data: { decision: "approved" },
    });
    record("four-eyes control blocks admin self-approval (403)", selfApprove.status() === 403, `status=${selfApprove.status()}`);

    const ownerApprove = await ownerPage.request.post(`${BASE}/api/approvals/${appSubBody.id}`, {
      data: { decision: "approved", note: "Approved by owner" },
    });
    record("second approver (owner) approves late-fee request (200)", ownerApprove.status() === 200, `status=${ownerApprove.status()}`);

    // --- 6. Optimistic concurrency conflict (409) ---
    const snapA = await (await ownerPage.request.get(`${BASE}/api/database`)).json();
    const saveA = await ownerPage.request.put(`${BASE}/api/database`, {
      data: { db: snapA.db, rev: snapA.rev },
    });
    const saveB = await staffPage.request.put(`${BASE}/api/database`, {
      data: { db: snapA.db, rev: snapA.rev }, // intentionally stale rev!
    });
    record(
      "stale rev save returns 409 conflict without silent overwrite",
      saveA.status() === 200 && saveB.status() === 409,
      `saveA=${saveA.status()} saveB=${saveB.status()}`,
    );

    const stalePatch = await ownerPage.request.patch(`${BASE}/api/ledger/${encodeURIComponent(firstEntryId)}`, {
      data: { notes: "stale patch", expectedRev: Math.max(0, snapA.rev - 1) },
    });
    record("granular PATCH /api/ledger/[id] rejects stale expectedRev (409)", stalePatch.status() === 409, `status=${stalePatch.status()}`);

    // --- 7. Loan Renewal / Rollover + Top-up & Reconciliation ---
    const renewCandidate = listBody.entries.find((e) => ["active", "partially_recovered", "overdue"].includes(e.status));
    const renewRes = await ownerPage.request.post(`${BASE}/api/ledger/${encodeURIComponent(renewCandidate.id)}/renew`, {
      data: { topUpPaise: 500000, durationDays: 90, notes: "Wave 5 rollover" },
    });
    const renewBody = await renewRes.json();
    record("loan renewal closes parent and creates linked child loan (201)", renewRes.status() === 201 && Boolean(renewBody.newEntryId), JSON.stringify(renewBody));

    const trialRes = await (await ownerPage.request.get(`${BASE}/api/journal`)).json();
    record("double-entry trial balance stays strictly balanced after late fee & renewal", trialRes.trialBalance?.balanced === true, JSON.stringify(trialRes.trialBalance));

    // Partial collateral release check on the newly renewed secured entry (if it has collateral)
    const renewedDetail = await (await ownerPage.request.get(`${BASE}/api/ledger/${encodeURIComponent(renewBody.newEntryId)}`)).json();
    const inCustody = (renewedDetail.collateral || []).find((c) => c.status === "in_custody");
    if (inCustody) {
      const relRes = await ownerPage.request.patch(`${BASE}/api/ledger/${encodeURIComponent(renewBody.newEntryId)}`, {
        data: { releaseCollateralId: inCustody.id, reason: "Wave 5 partial release" },
      });
      record("partial collateral release logs custody event (200)", relRes.status() === 200, `status=${relRes.status()}`);
    } else {
      const securedEntry = listBody.entries.find((e) => e.id !== renewCandidate.id && e.type === "secured");
      const secDetail = securedEntry ? await (await ownerPage.request.get(`${BASE}/api/ledger/${encodeURIComponent(securedEntry.id)}`)).json() : null;
      const col = (secDetail?.collateral || []).find((c) => c.status === "in_custody");
      if (col) {
        const relRes = await ownerPage.request.patch(`${BASE}/api/ledger/${encodeURIComponent(securedEntry.id)}`, {
          data: { releaseCollateralId: col.id, reason: "Wave 5 partial release" },
        });
        record("partial collateral release logs custody event (200)", relRes.status() === 200, `status=${relRes.status()}`);
      }
    }

    // --- 8. Password reset via token UI + Disable viewer ---
    const resetCreate = await ownerPage.request.post(`${BASE}/api/auth/users/${encodeURIComponent(sRes.body.user.id)}`, {
      data: { action: "reset" },
    });
    const resetBody = await resetCreate.json();
    record("owner generates password reset token for staff", resetCreate.status() === 200 && Boolean(resetBody.token));

    const resetPage = await (await browser.newContext()).newPage();
    await resetPage.goto(`${BASE}/reset`);
    await resetPage.fill("#reset-token", resetBody.token);
    await resetPage.fill("#reset-new", NEW_STAFF_PASS);
    await resetPage.fill("#reset-confirm", NEW_STAFF_PASS);
    await resetPage.click('button[type="submit"]');
    await resetPage.waitForSelector('text=Password updated');
    record("staff resets password via /reset UI", true);

    const disableRes = await ownerPage.request.patch(`${BASE}/api/auth/users/${encodeURIComponent(vRes.body.user.id)}`, {
      data: { status: "disabled" },
    });
    record("owner disables viewer account (200)", disableRes.status() === 200, `status=${disableRes.status()}`);
    const disabledLogin = await (await browser.newContext()).request.post(`${BASE}/api/auth/login`, {
      data: { email: "viewer@example.com", password: PASSWORD },
    });
    record("disabled viewer cannot sign in (401/403)", disabledLogin.status() === 401 || disabledLogin.status() === 403, `status=${disabledLogin.status()}`);

    // --- 9. Cross-workspace isolation ---
    const wsList = await (await ownerPage.request.get(`${BASE}/api/workspaces`)).json();
    const personalWs = wsList.workspaces.find((w) => w.kind === "personal");
    await ownerPage.request.post(`${BASE}/api/auth/workspace`, { data: { workspaceId: personalWs.id } });
    const personalData = await (await ownerPage.request.get(`${BASE}/api/database`)).json();
    record(
      "personal workspace never leaks business customers, entries or payments",
      personalData.db.customers.length === 0 && personalData.db.entries.length === 0 && personalData.db.payments.length === 0,
      `cus=${personalData.db.customers.length} entries=${personalData.db.entries.length}`,
    );

    const failed = checks.filter((c) => !c.ok);
    console.log(`\n=== WAVE 5 PLAYWRIGHT QA SUMMARY: ${checks.length - failed.length}/${checks.length} passed ===`);
    if (failed.length > 0) {
      for (const f of failed) console.log(`  FAIL: ${f.name} -> ${f.detail}`);
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server && server.pid) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        server.kill("SIGTERM");
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    const drop = new Client({ connectionString: adminUrl });
    await drop.connect();
    await drop.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [dbName]);
    await drop.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await drop.end();
    console.log(`Dropped throwaway database: ${dbName}`);
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error("Wave 5 QA failed:", err);
    process.exit(1);
  });
