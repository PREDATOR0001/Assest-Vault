/**
 * Wave 6 End-to-End Financial API Verification Suite.
 * Boots the built Next.js server against a fresh throwaway PostgreSQL database
 * and verifies every financial API endpoint, concurrency lock, idempotency key,
 * double-entry invariant, rollover, auction, day-book, and personal asset unit.
 *
 * Usage: node scripts/wave6-api-verify.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";

const ROOT = process.cwd();
const PORT = 3600 + Math.floor(Math.random() * 100);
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
function record(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${detail}`}`);
}

class CookieJar {
  constructor() {
    this.cookie = "";
  }
  async req(path, opts = {}) {
    const headers = {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(this.cookie ? { cookie: this.cookie } : {}),
      Origin: BASE,
      ...(opts.headers || {}),
    };
    const res = await fetch(`${BASE}${path}`, {
      method: opts.method || "GET",
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      this.cookie = setCookie.split(";")[0];
    }
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }
}

async function main() {
  const dbName = `av_w6_${randomBytes(4).toString("hex")}`;
  const url = dbUrl(dbName);
  const adminUrl = dbUrl("postgres");
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  console.log(`Throwaway database: ${dbName}`);

  let server;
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
    record("migrations 001..006 applied cleanly", true);

    server = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL: url }, stdio: ["ignore", "pipe", "pipe"] },
    );
    server.stderr.on("data", (d) => process.stderr.write(`[next] ${d}`));
    if (!(await waitForServer())) throw new Error("Server failed to start");

    const jar = new CookieJar();
    const setup = await jar.req("/api/auth/setup", {
      method: "POST",
      body: { name: "Wave6 Owner", email: "w6owner@example.com", password: PASSWORD },
    });
    record("owner setup succeeds", setup.status === 200 || setup.status === 201, JSON.stringify(setup));

    // Create fresh customer for isolated math checks
    const cus = await jar.req("/api/customers", {
      method: "POST",
      body: { fullName: "Wave6 Test Borrower", mobile: "+91 98123 45678", address: "1 Test Blvd" },
    });
    record("customer created (201)", cus.status === 201, JSON.stringify(cus));
    const customerId = cus.json.id;

    // 1. Ledger validation: dueDate < entryDate rejected
    const badDateLoan = await jar.req("/api/ledger", {
      method: "POST",
      body: {
        customerId,
        type: "unsecured",
        entryDate: "2026-06-10",
        dueDate: "2026-06-01",
        principalPaise: 10_000_000,
      },
    });
    record("ledger rejects dueDate < entryDate (400)", badDateLoan.status === 400, JSON.stringify(badDateLoan));

    // Create clean business workspace so trial balance starts at zero
    const newWs = await jar.req("/api/workspaces", {
      method: "POST",
      body: { name: "Wave6 Clean Branch" },
    });
    record("clean business workspace created", newWs.status === 201, JSON.stringify(newWs));
    await jar.req("/api/auth/workspace", { method: "POST", body: { workspaceId: newWs.json.workspace.id } });

    const cus2 = await jar.req("/api/customers", {
      method: "POST",
      body: { fullName: "Clean Borrower", mobile: "+91 98765 00001", address: "10 Vault Rd" },
    });
    const cleanCusId = cus2.json.id;

    // 2. Loan with initial charges accrues to 1200/4100
    const loanRes = await jar.req("/api/ledger", {
      method: "POST",
      body: {
        customerId: cleanCusId,
        type: "unsecured",
        entryDate: "2026-01-01",
        durationDays: 90,
        principalPaise: 10_000_000, // ₹1,00,000
        rateBp: 200,
        additionalChargesPaise: 50_000, // ₹500
      },
    });
    record("loan created with initial charges (201)", loanRes.status === 201, JSON.stringify(loanRes));
    const loanId = loanRes.json.id;

    // 3. Payment negative tests: before entry date, NaN, overpayment
    const earlyPay = await jar.req("/api/payments", {
      method: "POST",
      body: {
        entryId: loanId,
        date: "2025-12-31",
        amountPaise: 10_000,
        allocation: { principalPaise: 10_000, interestPaise: 0, chargesPaise: 0 },
      },
    });
    record("payment before entryDate rejected (400)", earlyPay.status === 400, JSON.stringify(earlyPay));

    const overPay = await jar.req("/api/payments", {
      method: "POST",
      body: {
        entryId: loanId,
        date: "2026-01-31",
        amountPaise: 50_000_000,
        allocation: { principalPaise: 50_000_000, interestPaise: 0, chargesPaise: 0 },
      },
    });
    record("overpayment rejected (409)", overPay.status === 409, JSON.stringify(overPay));

    const nanPay = await jar.req("/api/payments", {
      method: "POST",
      body: {
        entryId: loanId,
        date: "2026-01-31",
        amountPaise: "not-a-number",
        allocation: { principalPaise: 0, interestPaise: 0, chargesPaise: 0 },
      },
    });
    record("NaN payment amount rejected (400)", nanPay.status === 400, JSON.stringify(nanPay));

    // 4. Duplicate payment request with Idempotency-Key returns same receipt (concurrent!)
    const idemPayload = {
      entryId: loanId,
      date: "2026-01-31",
      amountPaise: 250_000, // ₹500 charges + ₹2,000 interest
      method: "upi",
      allocation: { principalPaise: 0, interestPaise: 200_000, chargesPaise: 50_000 },
    };
    const [dupA, dupB] = await Promise.all([
      jar.req("/api/payments", { method: "POST", body: idemPayload, headers: { "Idempotency-Key": "idem-w6-pay-1" } }),
      jar.req("/api/payments", { method: "POST", body: idemPayload, headers: { "Idempotency-Key": "idem-w6-pay-1" } }),
    ]);
    record(
      "concurrent duplicate Idempotency-Key creates exactly one payment",
      dupA.json?.id && dupB.json?.id && dupA.json.id === dupB.json.id,
      `A=${JSON.stringify(dupA)} B=${JSON.stringify(dupB)}`,
    );

    // 5. Concurrent full payoff race: only one succeeds, the other gets 409
    const payFull = {
      entryId: loanId,
      date: "2026-01-31",
      amountPaise: 10_000_000,
      method: "bank_transfer",
      allocation: { principalPaise: 10_000_000, interestPaise: 0, chargesPaise: 0 },
    };
    const [raceA, raceB] = await Promise.all([
      jar.req("/api/payments", { method: "POST", body: payFull }),
      jar.req("/api/payments", { method: "POST", body: payFull }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort();
    record(
      "concurrent full principal payoff: one 201, one 409",
      raceStatuses[0] === 201 && raceStatuses[1] === 409,
      `statuses=${raceStatuses}`,
    );

    // Verify 1200 cleared and 4100 NOT double-counted
    const j1 = await jar.req("/api/journal");
    const tb1 = j1.json.trialBalance;
    const acc1200 = tb1.rows.find((r) => r.accountCode === "1200")?.netPaise ?? 0;
    const acc4100 = tb1.rows.find((r) => r.accountCode === "4100")?.creditPaise ?? 0;
    record(
      "fee accrual 1200 cleared to 0 and 4100 fee income counted exactly once (50000p)",
      tb1.balanced === true && acc1200 === 0 && acc4100 === 50_000,
      `balanced=${tb1.balanced} 1200=${acc1200} 4100=${acc4100}`,
    );

    // 6. Loan Renewal + Rollover + Top-up (no double-counting!)
    const loan2 = await jar.req("/api/ledger", {
      method: "POST",
      body: {
        customerId: cleanCusId,
        type: "unsecured",
        entryDate: "2026-01-01",
        durationDays: 60,
        principalPaise: 5_000_000, // ₹50,000
        rateBp: 200,
      },
    });
    const renew = await jar.req(`/api/ledger/${encodeURIComponent(loan2.json.id)}/renew`, {
      method: "POST",
      body: {
        entryDate: "2026-01-31",
        topUpPaise: 1_000_000, // ₹10,000 top-up
        durationDays: 90,
        notes: "Wave 6 renewal",
      },
    });
    record(
      "renewal archives real unpaid interest and sets renewalKind=top_up",
      renew.status === 201 && renew.json.archivedInterest === 100_000 && renew.json.renewalKind === "top_up",
      JSON.stringify(renew.json),
    );

    // Check trial balance 1100 Loans Receivable = ₹60,000 (₹50k rolled + ₹10k top-up)
    const j2 = await jar.req("/api/journal");
    const gl1100 = j2.json.trialBalance.rows.find((r) => r.accountCode === "1100")?.netPaise ?? 0;
    record(
      "GL 1100 Loans Receivable equals ₹60,000 (zero double-counting after renewal)",
      j2.json.trialBalance.balanced === true && gl1100 === 6_000_000,
      `balanced=${j2.json.trialBalance.balanced} 1100=${gl1100}`,
    );

    // 7. Late-fee maker-checker posts to 1200/4100 (NOT 1100!) and rejects on closed loan
    const closedFee = await jar.req("/api/approvals", {
      method: "POST",
      body: {
        actionType: "late_fee_post",
        entityType: "ledger_entry",
        entityId: loan2.json.id, // closed by renewal!
        reason: "Should fail on closed loan",
        payload: { amountPaise: 20_000 },
      },
    });
    const closedFeeDec = await jar.req(`/api/approvals/${closedFee.json.id}`, {
      method: "POST",
      body: { decision: "approved" },
    });
    record("late-fee post rejected on closed loan (409)", closedFeeDec.status === 409, JSON.stringify(closedFeeDec));

    // 8. Day-book append-only close & rollover exclusion
    const dbClose1 = await jar.req("/api/daybook", {
      method: "POST",
      body: { date: "2026-01-31", openingCashPaise: 2_000_000, countedCashPaise: 1_000_000, notes: "First close" },
    });
    record(
      "day-book close counts top-up cash out (10L) excluding 50L rollover",
      dbClose1.status === 200 && dbClose1.json.expectedCashPaise === 1_000_000 && dbClose1.json.variancePaise === 0,
      JSON.stringify(dbClose1.json),
    );
    const dbClose2 = await jar.req("/api/daybook", {
      method: "POST",
      body: { date: "2026-01-31", openingCashPaise: 0, countedCashPaise: 0, notes: "Overwrite attempt" },
    });
    record("day-book close is append-only (second close rejected 409)", dbClose2.status === 409, JSON.stringify(dbClose2));

    // 9. Auction cross-entry check and completed auction settlement
    const dbPool = new Client({ connectionString: url });
    await dbPool.connect();
    await dbPool.query(
      `INSERT INTO collateral_items (workspace_id, id, entry_id, name, category, agreed_value_paise, status, submitted_at)
       VALUES ($1, 'COL-AUC-1', $2, 'Gold Bangle 22K', 'gold', 8000000, 'in_custody', '2026-01-31')`,
      [newWs.json.workspace.id, renew.json.newEntryId],
    );
    await dbPool.end();

    const wrongAuc = await jar.req("/api/collateral/auctions", {
      method: "POST",
      body: { entryId: loanId, collateralId: "COL-AUC-1", status: "completed", hammerPricePaise: 7_000_000 },
    });
    record("auction rejects mismatched entry/collateral (404)", wrongAuc.status === 404, JSON.stringify(wrongAuc));

    const zeroAuc = await jar.req("/api/collateral/auctions", {
      method: "POST",
      body: { entryId: renew.json.newEntryId, collateralId: "COL-AUC-1", status: "completed", hammerPricePaise: 0 },
    });
    record("completed auction rejects zero hammer price (400)", zeroAuc.status === 400, JSON.stringify(zeroAuc));

    const okAuc = await jar.req("/api/collateral/auctions", {
      method: "POST",
      body: {
        entryId: renew.json.newEntryId,
        collateralId: "COL-AUC-1",
        status: "completed",
        auctionDate: "2026-02-01",
        hammerPricePaise: 7_000_000, // ₹70,000 against ~₹60,040 due -> surplus payable!
        buyerName: "Auction Buyer",
      },
    });
    record(
      "completed auction computes server-side dues, surplus payable & recovery payment",
      okAuc.status === 201 && okAuc.json.surplusPaise > 0 && okAuc.json.shortfallPaise === 0,
      JSON.stringify(okAuc.json),
    );

    const j3 = await jar.req("/api/journal");
    const acc2100 = j3.json.trialBalance.rows.find((r) => r.accountCode === "2100")?.creditPaise ?? 0;
    record(
      "auction surplus posted to 2100 Auction Surplus Payable & trial balance balanced",
      j3.json.trialBalance.balanced === true && acc2100 === okAuc.json.surplusPaise,
      `balanced=${j3.json.trialBalance.balanced} 2100=${acc2100} expected=${okAuc.json.surplusPaise}`,
    );

    // 10. Full reconciliation check on clean branch
    const rec = await jar.req("/api/reconciliation", { method: "POST" });
    record("POST /api/reconciliation ok === true after full lifecycle", rec.status === 200 && rec.json.report.ok === true, JSON.stringify(rec.json?.report?.issues));

    // 11. Personal workspace: estimatedResalePct stores basis points (9200, NOT 100!)
    const wsList = await jar.req("/api/workspaces");
    const personalWs = wsList.json.workspaces.find((w) => w.kind === "personal");
    await jar.req("/api/auth/workspace", { method: "POST", body: { workspaceId: personalWs.id } });
    const ast = await jar.req("/api/assets", {
      method: "POST",
      body: { name: "Test Gold Coin", category: "gold", purchasePaise: 7_000_000, estimatedResalePct: 9200 },
    });
    const astList = await jar.req("/api/assets");
    const createdAst = astList.json.assets.find((a) => a.id === ast.json.id);
    record(
      "POST /api/assets preserves estimatedResalePct in basis points (9200)",
      createdAst?.estimatedResalePct === 9200,
      JSON.stringify(createdAst),
    );

    const failed = checks.filter((c) => !c.ok);
    console.log(`\n=== WAVE 6 API VERIFICATION SUMMARY: ${checks.length - failed.length}/${checks.length} passed ===`);
    if (failed.length > 0) {
      for (const f of failed) console.log(`  FAIL: ${f.name} -> ${f.detail}`);
      process.exitCode = 1;
    }
  } finally {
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
    console.error("Wave 6 API verify failed:", err);
    process.exit(1);
  });
