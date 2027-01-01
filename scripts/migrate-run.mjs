/**
 * Cross-platform migration runner.
 * Usage: node scripts/migrate-run.mjs
 * Sets the react-server condition so server-only modules load in Node.
 */
import { spawnSync } from "node:child_process";

const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
  stdio: "inherit",
  env: { ...process.env, NODE_OPTIONS: "--conditions=react-server" },
});
process.exit(result.status ?? 1);
