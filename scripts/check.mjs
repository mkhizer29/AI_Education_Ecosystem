#!/usr/bin/env node
// Everything CI runs. Run before opening or merging a pull request.
//   npm run check            (all checks, including the production build)
//   npm run check -- --quick (skip the Next.js production build)
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const frontend = join(root, "frontend");
const isWin = process.platform === "win32";
const quick = process.argv.includes("--quick");

const py = (...args) => ["node", [join(root, "scripts", "py.mjs"), ...args], root];
const npm = (script) => ["npm", ["run", script], frontend];

const steps = [
  ["backend: ruff lint", ...py("-m", "ruff", "check", ".")],
  ["backend: ruff format", ...py("-m", "ruff", "format", "--check", ".")],
  ["backend: pytest (incl. contract fixtures + OpenAPI snapshot)", ...py("-m", "pytest")],
  ["frontend: generated API types up to date", ...npm("contracts:check")],
  ["frontend: eslint", ...npm("lint")],
  ["frontend: unit tests (vitest + node:test)", ...npm("test")],
  ["frontend: typecheck", ...npm("typecheck")],
  ...(quick ? [] : [["frontend: production build", ...npm("build")]]),
];

const results = [];
for (const [name, cmd, args, cwd] of steps) {
  console.log(`\n=== ${name}`);
  // npm needs a shell on Windows; pass one command string to avoid Node's DEP0190 warning.
  const r =
    isWin && cmd === "npm"
      ? spawnSync(`${cmd} ${args.join(" ")}`, { cwd, stdio: "inherit", shell: true })
      : spawnSync(cmd, args, { cwd, stdio: "inherit" });
  results.push([name, r.status === 0]);
}

console.log("\n=== Summary");
for (const [name, ok] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
