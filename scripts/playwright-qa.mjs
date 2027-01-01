/**
 * Live Playwright click-through QA against a fresh throwaway PostgreSQL database.
 * Usage: node scripts/playwright-qa.mjs
 *
 * Uses installed Google Chrome (channel: "chrome") via playwright-core.
 * Never modifies the real application database.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { chromium } from "playwright-core";

const ROOT = process.cwd();
const PORT = 3400 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "Str0ngPass1";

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
const consoleErrors = [];
const pageErrors = [];
const badResponses = [];
const overflows = [];

function record(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${detail}`}`);
}

async function checkOverflow(page, label) {
  const res = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  const ok = res.scrollWidth <= res.clientWidth + 2;
  if (!ok) overflows.push(`${label}: scrollWidth=${res.scrollWidth} > clientWidth=${res.clientWidth}`);
  record(`no horizontal overflow: ${label}`, ok, `scrollWidth=${res.scrollWidth} clientWidth=${res.clientWidth}`);
}

async function main() {
  const dbName = `av_pw_${randomBytes(4).toString("hex")}`;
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
    // 1. Run migrations
    const migrate = spawnSync(process.execPath, ["scripts/migrate-run.mjs"], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
    });
    if (migrate.status !== 0) {
      console.error(migrate.stdout, migrate.stderr);
      throw new Error("Migration failed");
    }
    record("migrations applied cleanly", true);

    // 2. Start production server
    server = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
      {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: url, ENABLE_DEMO_ACCOUNT: "true" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let serverErr = "";
    server.stderr.on("data", (d) => (serverErr += d));
    if (!(await waitForServer())) {
      console.error(serverErr);
      throw new Error("Server failed to start");
    }
    record("/api/health responds 200", true);

    // 3. Launch Chromium (installed Google Chrome)
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`${page.url()} :: ${msg.text()}`);
    });
    page.on("pageerror", (err) => pageErrors.push(`${page.url()} :: ${err.message}`));
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) {
        badResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    // --- 1. /login -> Owner setup ---
    await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
    record("anonymous /dashboard redirects to /login", page.url().includes("/login"), page.url());
    await page.waitForSelector('h1:has-text("Create the owner account")');
    await page.fill("#name", "QA Owner");
    await page.fill("#email", "qa-owner@example.com");
    await page.fill("#password", PASSWORD);
    await page.fill("#confirm-password", PASSWORD);
    await Promise.all([
      page.waitForURL("**/dashboard"),
      page.click('button[type="submit"]'),
    ]);
    await page.waitForSelector('h1:has-text("Lending overview")');
    record("owner setup flow navigates to business dashboard", true);
    await checkOverflow(page, "desktop /dashboard");

    // --- 2. /customers -> CSV Import + Create + Profile + File Upload ---
    await page.click('a[href="/customers"]');
    await page.waitForURL("**/customers");
    await page.waitForSelector('h1:has-text("Customers")');
    await page.click('button:has-text("Import CSV")');
    await page.fill(
      "textarea",
      "Kiran Rao, +91 98111 22334, MG Road Bengaluru, VIP\nDuplicate Ramesh, +919876543210, Dup Road, Should skip",
    );
    await page.click('button:has-text("Preview")');
    await page.waitForSelector('p[role="status"]:has-text("1 valid")');
    record("CSV import preview detects valid & duplicate rows", true);
    await page.click('button:has-text("Import customers")');
    await page.waitForSelector('p[role="status"]:has-text("Imported: 1 valid")');
    await page.keyboard.press("Escape");
    await page.waitForSelector('text=Kiran Rao');
    record("CSV imported customer appears in customers table", true);

    await page.click('a:has-text("Kiran Rao")');
    await page.waitForURL("**/customers/CUS-**");
    await page.waitForSelector('text=Risk: LOW');
    await page.waitForSelector('text=KYC & customer documents');
    // Upload a real test file via hidden file input
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "kyc-note.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Sample KYC verification note"),
    });
    await page.waitForSelector('text=kyc-note.txt');
    record("private file upload succeeds and lists attachment", true);

    // --- 3. /ledger -> detail -> LTV, schedule, early settlement ---
    await page.click('a[href="/ledger"]');
    await page.waitForURL("**/ledger");
    await page.waitForSelector('h1:has-text("Business ledger")');
    await checkOverflow(page, "desktop /ledger");
    const firstSecured = page.locator("tbody tr").filter({ hasNotText: /unsecured/i }).first();
    await firstSecured.click();
    await page.waitForURL("**/ledger/LE-**");
    await page.waitForSelector('text=LTV ');
    record("ledger detail shows LTV ratio badge", true);
    await page.click('button:has-text("Generate")');
    await page.waitForSelector("table tbody tr >> nth=0");
    await page.fill("#rebate-pct", "10");
    await page.waitForSelector('text=Net settlement payable');
    record("repayment schedule generated and early settlement quote updates", true);

    // --- 4. /payments -> tabs ---
    await page.click('a[href="/payments"]');
    await page.waitForURL("**/payments");
    await page.click('button[role="tab"]:has-text("Recovery queue")');
    await page.waitForSelector('text=Entries past their due date');
    record("payments recovery queue tab works", true);

    // --- 5. /operations -> Day-book, Approvals, Reconciliation & LTV, Custody ---
    await page.click('a[href="/operations"]');
    await page.waitForURL("**/operations");
    await page.waitForSelector('h1:has-text("Controls & reconciliation")');
    await checkOverflow(page, "desktop /operations");

    // Day-book close
    await page.fill("#db-counted", "5000");
    await page.click('button:has-text("Save day-book close")');
    await page.waitForSelector('p[role="status"]:has-text("Day-book closed")');
    record("operations day-book close saves", true);

    // Approvals (Maker-Checker)
    await page.click('button[role="tab"]:has-text("Approvals")');
    await page.fill("#apr-entity", "LE-2026-0001");
    await page.fill("#apr-amount", "1000");
    await page.fill("#apr-reason", "Playwright waiver check");
    await page.click('button:has-text("Submit request")');
    await page.waitForSelector('p[role="status"]:has-text("submitted for review")');
    await page.click('button:has-text("Approve")');
    await page.waitForSelector('text=approved');
    record("operations maker-checker submit & approve flow works", true);

    // Reconciliation & LTV + Double-entry Trial Balance
    await page.click('button[role="tab"]:has-text("Reconciliation")');
    await page.click('button:has-text("Run integrity check")');
    await page.waitForSelector('text=Latest check: REC-');
    await page.waitForSelector('text=Double-Entry Trial Balance');
    record("operations reconciliation check & trial balance render", true);

    // Custody log
    await page.click('button[role="tab"]:has-text("Custody")');
    await page.fill('input[placeholder="Packet no."]', "PKT-007");
    await page.fill('input[placeholder="Locker / shelf"]', "L-2B");
    await page.click('button:has-text("Record custody log")');
    await page.waitForSelector('text=PKT-007');
    record("operations custody log records packet verification", true);

    // --- 6. /market -> Refresh prices ---
    await page.click('a[href="/market"]');
    await page.waitForURL("**/market");
    await page.waitForSelector('h1:has-text("Market watch")');
    await page.click('button:has-text("Refresh prices")');
    await page.waitForSelector('p[role="status"], div[role="status"]:has-text("Updated")');
    record("market watch refreshes prices from /api/market/prices", true);
    await checkOverflow(page, "desktop /market");

    // --- 7. /documents -> Collateral inventory count fix + PDF download ---
    await page.click('a[href="/documents"]');
    await page.waitForURL("**/documents");
    await page.click('button:has-text("Generate document")');
    await page.locator('[role="dialog"] button[role="combobox"]').first().click();
    await page.locator('[role="option"]:has-text("Collateral inventory")').click();
    await page.locator('[role="dialog"] button:has-text("Generate")').click();
    await page.waitForURL("**/documents/DOC-**");
    await page.waitForSelector('text=Collateral items in custody');
    const docText = await page.locator(".print-sheet").innerText();
    record("collateral inventory count is NOT formatted as ₹0.xx", !/₹0\.\d{2}/.test(docText), docText.slice(0, 200));
    const pdfHref = await page.locator('a:has-text("Download PDF")').getAttribute("href");
    const pdfRes = await page.request.get(`${BASE}${pdfHref}`);
    const pdfBody = await pdfRes.body();
    record(
      "server-side PDF download returns valid PDF 1.4",
      pdfRes.status() === 200 &&
        pdfRes.headers()["content-type"]?.includes("application/pdf") &&
        pdfBody.subarray(0, 8).toString("ascii") === "%PDF-1.4",
      `status=${pdfRes.status()} ct=${pdfRes.headers()["content-type"]}`,
    );

    // --- 8. /reports ---
    await page.click('a[href="/reports"]');
    await page.waitForURL("**/reports");
    await page.waitForSelector('h1:has-text("Workspace reports")');
    record("business reports page renders", true);

    // --- 9. /settings -> MFA setup, Notification prefs, Audit log ---
    await page.click('a[href="/settings"]');
    await page.waitForURL("**/settings");
    await page.waitForSelector('h1:has-text("Security & settings")');
    await page.waitForSelector('text=Workspace members');
    await page.click('button:has-text("Set up authenticator app")');
    await page.waitForSelector('text=1. Add this key to your authenticator app');
    record("settings MFA setup generates TOTP secret", true);
    await page.click('button:has-text("Save"):visible >> nth=-1');
    await page.waitForSelector('text=Audit log');
    record("settings audit log card loads", true);
    await checkOverflow(page, "desktop /settings");

    // --- 10. Switch to Personal Workspace -> Vault & Personal Reports ---
    await page.click('button[aria-label="Switch workspace"]');
    await page.locator('[role="menuitem"]:has-text("Personal workspace")').click();
    await page.waitForSelector('h1:has-text("Asset vault overview")');
    record("workspace switcher switches to personal workspace", true);
    await page.click('a[href="/vault"]');
    await page.waitForURL("**/vault");
    await page.waitForSelector('h1:has-text("Personal asset vault")');
    await checkOverflow(page, "desktop /vault");
    await page.locator("tbody tr").first().click();
    await page.waitForSelector('text=Invoices & photos');
    record("vault asset detail modal opens with file attachments card", true);
    await page.keyboard.press("Escape");

    await page.click('a[href="/reports"]');
    await page.waitForURL("**/reports");
    await page.waitForSelector('text=Portfolio value trend');
    record("personal reports shows portfolio trend chart", true);

    // --- 11. Mobile 375px responsive sweep ---
    await page.setViewportSize({ width: 375, height: 812 });
    const mobilePaths = ["/dashboard", "/vault", "/market", "/documents", "/reports", "/notifications", "/settings"];
    for (const p of mobilePaths) {
      await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
      await checkOverflow(page, `mobile 375px ${p}`);
    }

    // Switch back to business for business mobile pages
    await page.evaluate(async () => {
      await fetch("/api/auth/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: "ws-business" }),
      });
    });
    for (const p of ["/dashboard", "/customers", "/ledger", "/payments", "/operations"]) {
      await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" });
      await checkOverflow(page, `mobile 375px business ${p}`);
    }

    // --- Summary ---
    record("zero browser console errors", consoleErrors.length === 0, consoleErrors.join(" | "));
    record("zero uncaught page errors", pageErrors.length === 0, pageErrors.join(" | "));
    record("zero 4xx/5xx network responses", badResponses.length === 0, badResponses.join(" | "));

    const failed = checks.filter((c) => !c.ok);
    console.log(`\n=== PLAYWRIGHT QA SUMMARY: ${checks.length - failed.length}/${checks.length} passed ===`);
    if (failed.length > 0) {
      console.log("Failures:");
      for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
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
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((err) => {
  console.error("Playwright QA failed:", err);
  process.exit(1);
});
