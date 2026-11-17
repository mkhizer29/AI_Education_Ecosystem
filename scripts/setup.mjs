#!/usr/bin/env node
// One-time (and repeatable) local setup. Safe to re-run; never overwrites existing .env files.
//   npm run setup
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "backend");
const frontend = join(root, "frontend");
const isWin = process.platform === "win32";
const venvPython = isWin
  ? join(backend, ".venv", "Scripts", "python.exe")
  : join(backend, ".venv", "bin", "python");

function run(cmd, args, cwd, { shell = false } = {}) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  // With a shell (needed for npm on Windows), pass one command string to avoid Node's DEP0190.
  const r = shell
    ? spawnSync(`${cmd} ${args.join(" ")}`, { cwd, stdio: "inherit", shell: true })
    : spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`\nSetup failed at: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

function findPython() {
  const candidates = isWin
    ? [["py", ["-3.12"]], ["py", ["-3.11"]], ["py", ["-3"]], ["python", []]]
    : [["python3.12", []], ["python3.11", []], ["python3", []], ["python", []]];
  for (const [cmd, pre] of candidates) {
    const r = spawnSync(cmd, [...pre, "-c", "import sys; print(sys.version_info >= (3, 11))"], {
      encoding: "utf8",
    });
    if (r.status === 0 && r.stdout.trim() === "True") return [cmd, pre];
  }
  console.error("Python 3.11+ is required but was not found on PATH.");
  process.exit(1);
}

function copyIfMissing(from, to) {
  if (existsSync(to)) {
    console.log(`= ${to} already exists (left unchanged)`);
  } else {
    copyFileSync(from, to);
    console.log(`+ created ${to}`);
  }
}

console.log("== Environment files");
copyIfMissing(join(root, ".env.example"), join(root, ".env"));
copyIfMissing(join(frontend, ".env.example"), join(frontend, ".env.local"));

console.log("\n== Backend (Python virtualenv)");
if (!existsSync(venvPython)) {
  const [cmd, pre] = findPython();
  run(cmd, [...pre, "-m", "venv", ".venv"], backend);
}
run(venvPython, ["-m", "pip", "install", "--quiet", "--upgrade", "pip"], backend);
run(venvPython, ["-m", "pip", "install", "--quiet", "-r", "requirements-dev.txt"], backend);
run(venvPython, ["-m", "app.db.seed"], backend);

console.log("\n== Frontend (npm)");
run("npm", ["ci"], frontend, { shell: isWin });

console.log(`
Setup complete. Start the app in two terminals:
  npm run dev:backend    -> http://localhost:8000/docs
  npm run dev:frontend   -> http://localhost:3000
`);
