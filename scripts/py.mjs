#!/usr/bin/env node
// Run a command with the backend virtualenv's Python, from backend/, on any OS.
//   node scripts/py.mjs -m pytest
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = join(dirname(fileURLToPath(import.meta.url)), "..", "backend");
const python =
  process.platform === "win32"
    ? join(backendDir, ".venv", "Scripts", "python.exe")
    : join(backendDir, ".venv", "bin", "python");

if (!existsSync(python)) {
  console.error("Backend virtualenv not found. Run `npm run setup` from the repo root first.");
  process.exit(1);
}

const result = spawnSync(python, process.argv.slice(2), { cwd: backendDir, stdio: "inherit" });
process.exit(result.status ?? 1);
