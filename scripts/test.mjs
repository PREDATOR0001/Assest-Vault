/**
 * Cross-platform test runner.
 * Usage: node scripts/test.mjs [file ...]
 * Sets the react-server condition so server-only modules load in Node, and
 * uses tsx to run TypeScript tests with the @/ path alias.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

function collect(dir) {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".test.ts"))
      .sort()
      .map((f) => join(dir, f));
  } catch {
    return [];
  }
}

const requested = process.argv.slice(2);
const files = requested.length > 0 ? requested : [...collect("tests/unit"), ...collect("tests/integration")];
if (files.length === 0) {
  console.error("No test files found.");
  process.exit(1);
}
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], {
  stdio: "inherit",
  env: { ...process.env, NODE_OPTIONS: "--conditions=react-server" },
});
process.exit(result.status ?? 1);
