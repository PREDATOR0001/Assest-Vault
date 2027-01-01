/**
 * Combined PostgreSQL + Private Attachment Backup Helper.
 * Usage: node scripts/backup.mjs [--out backups/assetvault-YYYY-MM-DD.dump]
 *
 * Backs up:
 * 1. PostgreSQL custom-format dump (`--out`) including document_signatures and document_files metadata
 * 2. Companion attachment directory (`<out>.attachments/`) mirroring LOCAL_STORAGE_DIR (default: storage/uploads)
 *    plus `manifest.json` with SHA-256 checksums for every file.
 *
 * Reads DATABASE_URL from environment or .env.local. Never prints credentials.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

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

function findPgDump() {
  const probe = spawnSync("pg_dump", ["--version"], { stdio: "ignore" });
  if (!probe.error && probe.status === 0) return "pg_dump";
  for (const ver of ["18", "17", "16", "15", "14"]) {
    const candidate = `C:\\Program Files\\PostgreSQL\\${ver}\\bin\\pg_dump.exe`;
    if (existsSync(candidate)) return candidate;
  }
  return "pg_dump";
}

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else if (entry.isFile()) results.push(full);
  }
  return results;
}

loadEnvLocal();
const dbUrl = process.env.DATABASE_URL?.trim();
if (!dbUrl) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const outIdx = process.argv.indexOf("--out");
const date = new Date().toISOString().slice(0, 10);
const outFile = resolve(
  process.cwd(),
  outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : `backups/assetvault-${date}.dump`,
);
mkdirSync(dirname(outFile), { recursive: true });

const pgDump = findPgDump();
const res = spawnSync(pgDump, [dbUrl, "--format=custom", "--no-owner", "--no-acl", `--file=${outFile}`], {
  stdio: "inherit",
});
if (res.error) {
  console.error("Could not run pg_dump. Ensure PostgreSQL client tools are installed:", res.error.message);
  process.exit(1);
}
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}
const sizeKb = (statSync(outFile).size / 1024).toFixed(1);
console.log(`Database backup written: ${outFile} (${sizeKb} KB)`);

const storageDir = resolve(process.env.LOCAL_STORAGE_DIR?.trim() || join(process.cwd(), "storage", "uploads"));
const attachBackupDir = `${outFile}.attachments`;
mkdirSync(attachBackupDir, { recursive: true });

const files = walkFiles(storageDir);
const manifest = {
  format: "assetvault-attachments/v1",
  backedUpAt: new Date().toISOString(),
  sourceDir: "LOCAL_STORAGE_DIR",
  fileCount: 0,
  totalBytes: 0,
  files: [],
};

for (const src of files) {
  const rel = relative(storageDir, src).replaceAll("\\", "/");
  const dest = join(attachBackupDir, rel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  const buf = readFileSync(dest);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  manifest.files.push({ storageKey: rel, sizeBytes: buf.length, sha256 });
  manifest.totalBytes += buf.length;
}
manifest.fileCount = manifest.files.length;
writeFileSync(join(attachBackupDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(
  `Attachment backup written: ${attachBackupDir} (${manifest.fileCount} files, ${(manifest.totalBytes / 1024).toFixed(1)} KB)`,
);
