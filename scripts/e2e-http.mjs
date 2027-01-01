/**
 * HTTP end-to-end check against a throwaway database.
 * Usage: node scripts/e2e-http.mjs
 *
 * Creates a fresh database `av_e2e_<hex>` on the server from .env.local,
 * runs migrations on it, starts the production server on a free local port,
 * checks auth / workspaces / saves / isolation / demo over real HTTP, then
 * stops the server and drops the throwaway database. The app database is
 * never touched.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";

const ROOT = process.cwd();
const PORT = 3290 + Math.floor(Math.random() * 100);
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

class Jar {
  constructor() {
    this.cookies = new Map();
  }
  absorb(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const [pair] = line.split(";");
      const idx = pair.indexOf("=");
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (v === "") this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const results = [];
function check(name, cond, detail = "") {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
}

async function call(jar, method, path, body, extraHeaders = {}) {
  const headers = { Origin: BASE, ...extraHeaders };
  if (jar && jar.cookies.size) headers.Cookie = jar.header();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  if (jar) jar.absorb(res);
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json, headers: res.headers };
}

async function waitForServer() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/auth/session`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function main() {
  const name = `av_e2e_${randomBytes(4).toString("hex")}`;
  const url = dbUrl(name);
  const adminUrl = dbUrl("postgres");
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  console.log(`Throwaway database: ${name}`);

  let server;
  try {
    // 1. Migrate the throwaway database.
    const migrate = await new Promise((resolveRun) => {
      const child = spawn("node", ["scripts/migrate-run.mjs"], {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: url },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("close", (code) => resolveRun({ code, out }));
    });
    if (migrate.code !== 0) {
      console.error(migrate.out);
      throw new Error("Migration of throwaway database failed");
    }
    console.log("Migration: OK");

    // 2. Start the production server on the throwaway database.
    server = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL: url }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let serverLog = "";
    server.stdout.on("data", (d) => (serverLog += d));
    server.stderr.on("data", (d) => (serverLog += d));
    if (!(await waitForServer())) {
      console.error(serverLog);
      throw new Error("Server did not start in time");
    }
    console.log(`Server: ${BASE}`);

    const ownerJar = new Jar();
    const staffJar = new Jar();
    const demoJar = new Jar();

    // --- Unauthenticated ---
    let r = await call(ownerJar, "GET", "/api/auth/session");
    check("fresh DB asks for owner setup", r.status === 200 && r.json?.enabled === true && r.json?.setupRequired === true && r.json?.signedIn === false, JSON.stringify(r.json));
    r = await call(null, "GET", "/api/database");
    check("data API rejects anonymous request (401)", r.status === 401, `status ${r.status}`);
    r = await call(null, "GET", "/");
    check("app page redirects anonymous user to /login", [302, 303, 307, 308].includes(r.status) && String(r.headers.get("location") || "").includes("/login"), `status ${r.status} location ${r.headers.get("location")}`);
    r = await call(null, "POST", "/api/auth/setup", { name: "Evil", email: "evil@example.com", password: PASSWORD }, { Origin: "http://evil.example" });
    check("cross-site POST is blocked (CSRF 403)", r.status === 403, `status ${r.status}`);

    // --- Owner setup ---
    r = await call(ownerJar, "POST", "/api/auth/setup", { name: "E2E Owner", email: "e2e-owner@example.com", password: PASSWORD });
    check("owner setup succeeds with session cookie", r.status === 200 && r.json?.ok === true && ownerJar.cookies.size > 0, `status ${r.status} ${JSON.stringify(r.json)}`);
    const ownerId = r.json?.user?.id;
    r = await call(ownerJar, "GET", "/api/auth/session");
    check("session is owner in business workspace with 2 workspaces", r.json?.signedIn === true && r.json?.user?.role === "owner" && r.json?.activeWorkspace?.id === "ws-business" && r.json?.workspaces?.length === 2, JSON.stringify(r.json));
    const ownerPersonal = r.json?.workspaces?.find((w) => w.kind === "personal")?.id;
    check("owner personal workspace id is ws-personal-<userId>", ownerPersonal === `ws-personal-${ownerId}`, String(ownerPersonal));
    r = await call(ownerJar, "POST", "/api/auth/setup", { name: "Second", email: "second@example.com", password: PASSWORD });
    check("second setup attempt is refused (409)", r.status === 409, `status ${r.status}`);
    r = await call(ownerJar, "GET", "/api/database");
    check("business workspace loads sample data (10 customers, no personal assets)", r.status === 200 && r.json?.workspace?.id === "ws-business" && r.json?.rev >= 1 && r.json?.db?.customers?.length === 10 && r.json?.db?.assets?.length === 0, `status ${r.status} ws ${r.json?.workspace?.id} rev ${r.json?.rev} cust ${r.json?.db?.customers?.length} assets ${r.json?.db?.assets?.length}`);
    const startRev = r.json.rev;

    // --- Save + conflict + idempotency ---
    let db = r.json.db;
    db.customers[0].notes = "OWNER-E2E-MARKER";
    r = await call(ownerJar, "PUT", "/api/database", { db, rev: startRev });
    check("owner save succeeds (rev +1)", r.status === 200 && r.json?.ok === true && r.json?.rev === startRev + 1, `status ${r.status} rev ${r.json?.rev}`);
    db.customers[0].notes = "STALE-TAB-WRITE";
    r = await call(ownerJar, "PUT", "/api/database", { db, rev: startRev });
    check("stale rev gets 409 with newest data", r.status === 409 && r.json?.conflict === true && r.json?.rev === startRev + 1 && r.json?.db?.customers?.[0]?.notes === "OWNER-E2E-MARKER", `status ${r.status} rev ${r.json?.rev} notes ${r.json?.db?.customers?.[0]?.notes}`);
    db = r.json.db;
    db.customers[1].notes = "IDEM-MARKER";
    r = await call(ownerJar, "PUT", "/api/database", { db, rev: startRev + 1 }, { "Idempotency-Key": "e2e-idem-1" });
    check("save with idempotency key succeeds (rev +1)", r.status === 200 && r.json?.rev === startRev + 2, `status ${r.status} rev ${r.json?.rev}`);
    r = await call(ownerJar, "PUT", "/api/database", { db, rev: startRev + 1 }, { "Idempotency-Key": "e2e-idem-1" });
    check("retry with same idempotency key returns same rev, not conflict", r.status === 200 && r.json?.rev === startRev + 2, `status ${r.status} ${JSON.stringify(r.json)}`);
    r = await call(ownerJar, "PUT", "/api/database", { db });
    check("save without rev is rejected (400)", r.status === 400, `status ${r.status}`);

    // --- Workspace switching ---
    r = await call(ownerJar, "POST", "/api/auth/workspace", { workspaceId: "ws-demo-business" });
    check("owner cannot switch into demo workspace (403)", r.status === 403, `status ${r.status}`);
    r = await call(ownerJar, "POST", "/api/auth/workspace", { workspaceId: ownerPersonal });
    check("owner switches to personal workspace", r.status === 200 && r.json?.activeWorkspace?.id === ownerPersonal, `status ${r.status} ${JSON.stringify(r.json?.activeWorkspace)}`);
    r = await call(ownerJar, "GET", "/api/database");
    check("personal workspace shows assets only, no business data", r.status === 200 && r.json?.workspace?.id === ownerPersonal && r.json?.db?.assets?.length > 0 && r.json?.db?.customers?.length === 0 && !JSON.stringify(r.json.db).includes("OWNER-E2E-MARKER"), `ws ${r.json?.workspace?.id} assets ${r.json?.db?.assets?.length} cust ${r.json?.db?.customers?.length}`);
    db = r.json.db;
    let personalRev = r.json.rev;
    db.assets[0].notes = "PERSONAL-E2E-MARKER";
    r = await call(ownerJar, "PUT", "/api/database", { db, rev: personalRev });
    check("save in personal workspace succeeds", r.status === 200 && r.json?.rev === personalRev + 1, `status ${r.status} rev ${r.json?.rev}`);
    r = await call(ownerJar, "POST", "/api/auth/workspace", { workspaceId: "ws-business" });
    check("owner switches back to business workspace", r.status === 200 && r.json?.activeWorkspace?.id === "ws-business", `status ${r.status}`);
    r = await call(ownerJar, "GET", "/api/database");
    check("business workspace still at same rev and has no personal marker", r.json?.rev === startRev + 2 && r.json?.db?.customers?.[1]?.notes === "IDEM-MARKER" && !JSON.stringify(r.json.db).includes("PERSONAL-E2E-MARKER"), `rev ${r.json?.rev}`);

    // --- Staff account + isolation ---
    r = await call(ownerJar, "POST", "/api/auth/users", { name: "E2E Staff", email: "e2e-staff@example.com", password: PASSWORD, role: "staff" });
    check("owner creates staff account (201)", r.status === 201 && r.json?.ok === true, `status ${r.status} ${JSON.stringify(r.json)}`);
    r = await call(staffJar, "POST", "/api/auth/login", { email: "e2e-staff@example.com", password: PASSWORD });
    check("staff signs in", r.status === 200 && r.json?.ok === true && r.json?.user?.role === "staff", `status ${r.status} ${JSON.stringify(r.json?.user)}`);
    r = await call(staffJar, "GET", "/api/auth/workspace");
    const staffWs = (r.json?.workspaces || []).map((w) => w.id);
    check("staff sees shared business workspace but not owner personal workspace", staffWs.includes("ws-business") && !staffWs.includes(ownerPersonal), `staff workspaces: ${staffWs.join(", ")}`);
    r = await call(staffJar, "POST", "/api/auth/workspace", { workspaceId: ownerPersonal });
    check("staff cannot switch into owner personal workspace (403)", r.status === 403, `status ${r.status}`);
    r = await call(staffJar, "POST", "/api/auth/workspace", { workspaceId: "ws-business" });
    r = await call(staffJar, "GET", "/api/database");
    check("staff loads shared business workspace", r.status === 200 && r.json?.workspace?.id === "ws-business", `status ${r.status}`);
    db = r.json.db;
    db.customers[0].notes = "STAFF-E2E-MARKER";
    r = await call(staffJar, "PUT", "/api/database", { db, rev: startRev + 2 });
    check("staff can edit business records (rev +1)", r.status === 200 && r.json?.rev === startRev + 3, `status ${r.status} ${JSON.stringify(r.json)}`);
    db = r.json.db ?? db;
    db.settings.overdueRateBp = 999;
    r = await call(staffJar, "PUT", "/api/database", { db, rev: startRev + 3 });
    check("staff cannot change workspace settings (403)", r.status === 403, `status ${r.status} ${JSON.stringify(r.json)}`);
    r = await call(staffJar, "POST", "/api/database?action=reset");
    check("staff cannot reset workspace (403)", r.status === 403, `status ${r.status}`);
    r = await call(staffJar, "GET", "/api/auth/users");
    check("staff cannot list accounts (403)", r.status === 403, `status ${r.status}`);

    // --- Sign-out and sign-in ---
    const staffCookie = staffJar.cookies.get("av_session") || [...staffJar.cookies.values()][0] || "";
    r = await call(staffJar, "POST", "/api/auth/logout");
    check("staff sign-out succeeds", r.status === 200 && r.json?.ok === true, `status ${r.status}`);
    r = await fetch(`${BASE}/api/database`, { headers: { Cookie: `av_session=${staffCookie}` } });
    check("revoked session cookie no longer works (401)", r.status === 401, `status ${r.status}`);
    const anonJar = new Jar();
    r = await call(anonJar, "POST", "/api/auth/login", { email: "e2e-staff@example.com", password: "WrongPass1" });
    check("wrong password is refused (401)", r.status === 401, `status ${r.status}`);
    r = await call(anonJar, "POST", "/api/auth/login", { email: "e2e-owner@example.com", password: PASSWORD });
    check("owner signs in with password", r.status === 200 && r.json?.ok === true && r.json?.user?.id === ownerId, `status ${r.status}`);
    r = await call(anonJar, "GET", "/api/database");
    check("new owner session lands in business workspace at same rev with staff edit", r.status === 200 && r.json?.workspace?.id === "ws-business" && r.json?.rev === startRev + 3 && r.json?.db?.customers?.[0]?.notes === "STAFF-E2E-MARKER", `ws ${r.json?.workspace?.id} rev ${r.json?.rev} notes ${r.json?.db?.customers?.[0]?.notes}`);

    // --- Demo account ---
    r = await call(demoJar, "POST", "/api/auth/demo");
    check("demo sign-in works without password", r.status === 200 && r.json?.ok === true && r.json?.user?.isDemo === true, `status ${r.status} ${JSON.stringify(r.json?.user)}`);
    r = await call(demoJar, "GET", "/api/auth/session");
    const demoWs = (r.json?.workspaces || []).map((w) => w.id).sort();
    check("demo sees only demo workspaces", r.json?.activeWorkspace?.id === "ws-demo-business" && demoWs.join(",") === "ws-demo-business,ws-demo-personal", `active ${r.json?.activeWorkspace?.id} list ${demoWs.join(",")}`);
    r = await call(demoJar, "GET", "/api/database");
    const demoDbText = JSON.stringify(r.json?.db ?? {});
    check("demo data has no real owner or staff records", r.status === 200 && r.json?.workspace?.id === "ws-demo-business" && r.json?.db?.customers?.length > 0 && !demoDbText.includes("OWNER-E2E-MARKER") && !demoDbText.includes("STAFF-E2E-MARKER") && !demoDbText.includes("IDEM-MARKER"), `ws ${r.json?.workspace?.id} cust ${r.json?.db?.customers?.length}`);
    r = await call(demoJar, "POST", "/api/auth/workspace", { workspaceId: "ws-business" });
    check("demo cannot switch into real business workspace (403)", r.status === 403, `status ${r.status}`);
    r = await call(demoJar, "POST", "/api/auth/workspace", { workspaceId: ownerPersonal });
    check("demo cannot switch into owner personal workspace (403)", r.status === 403, `status ${r.status}`);
    r = await call(demoJar, "GET", "/api/database");
    db = r.json.db;
    const demoRev = r.json.rev;
    db.customers[0].notes = "DEMO-E2E-MARKER";
    r = await call(demoJar, "PUT", "/api/database", { db, rev: demoRev });
    check("demo can save inside its own workspace", r.status === 200 && r.json?.ok === true && r.json?.rev === demoRev + 1, `status ${r.status} ${JSON.stringify(r.json)}`);
    r = await call(ownerJar, "GET", "/api/database");
    check("owner data does not contain the demo edit", r.status === 200 && !JSON.stringify(r.json.db).includes("DEMO-E2E-MARKER"), "owner db contains demo marker");
    r = await call(demoJar, "POST", "/api/workspaces", { name: "Demo Hack" });
    check("demo cannot create a workspace (403)", r.status === 403, `status ${r.status}`);
    r = await call(demoJar, "GET", "/api/workspaces");
    check("demo workspace list contains only demo workspaces", (r.json?.workspaces || []).every((w) => w.id.startsWith("ws-demo-")), JSON.stringify((r.json?.workspaces || []).map((w) => w.id)));
    r = await call(demoJar, "GET", "/api/auth/users");
    check("demo cannot manage real accounts (403)", r.status === 403, `status ${r.status}`);
    r = await call(demoJar, "POST", "/api/workspaces/members", { email: "e2e-owner@example.com", role: "owner" });
    check("demo cannot add members (403)", r.status === 403, `status ${r.status}`);

    const failed = results.filter((x) => !x.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length > 0) {
      console.log("Failed checks:");
      for (const f of failed) console.log(` - ${f.name}: ${f.detail}`);
      process.exitCode = 1;
    }
  } finally {
    if (server && server.pid) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        server.kill("SIGTERM");
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
    const drop = new Client({ connectionString: adminUrl });
    await drop.connect();
    await drop.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [name]);
    await drop.query(`DROP DATABASE IF EXISTS ${name}`);
    await drop.end();
    console.log(`Dropped throwaway database: ${name}`);
  }
}

main().catch((error) => {
  console.error("E2E failed:", error);
  process.exitCode = 1;
});
