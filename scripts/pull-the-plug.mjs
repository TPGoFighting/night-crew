/**
 * Pull-the-plug test: start a patrol cycle, SIGKILL the process mid-cycle,
 * restart it, and verify it resumes from the Omega checkpoint instead of
 * repeating finished work. Uses an isolated state dir via a temp copy of
 * the ledger files is unnecessary — run this before the long unattended
 * run, or accept that it adds one resumed cycle to the real ledger.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { LEDGER_FILE, ROOT, checkpointFile, loadLedger } from "../src/state.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function start(extraArgs) {
  return spawn(process.execPath, ["src/main.mjs", "--once", ...extraArgs], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

const before = loadLedger();
console.log(`before: completed=[${before.completedCycles.join(",")}]`);

// 1. Start a cycle with a long scout window, wait for the first checkpoint.
const child = start(["--plug-delay-ms", "20000"]);
let out = "";
child.stdout.on("data", (d) => (out += d));
child.stderr.on("data", (d) => (out += d));
let cycleId = null;
for (let i = 0; i < 200 && !cycleId; i += 1) {
  await sleep(100);
  const ledger = loadLedger();
  if (ledger.inFlightCycle && existsSync(checkpointFile(ledger.inFlightCycle))) {
    cycleId = ledger.inFlightCycle;
  }
}
if (!cycleId) throw new Error(`no checkpoint appeared; output:\n${out}`);
console.log(`checkpoint saved for ${cycleId}; pulling the plug (SIGKILL)`);
child.kill("SIGKILL");
await new Promise((resolve) => child.once("exit", resolve));

// 2. Restart: it must resume the same cycle, not start a new one.
const resumed = start([]);
let out2 = "";
resumed.stdout.on("data", (d) => (out2 += d));
resumed.stderr.on("data", (d) => (out2 += d));
const exitCode = await new Promise((resolve) => resumed.once("exit", resolve));
console.log(out2.trim().split("\n").slice(-6).join("\n"));

const after = JSON.parse(readFileSync(LEDGER_FILE, "utf8"));
const occurrences = after.completedCycles.filter((c) => c === cycleId).length;
const ok =
  exitCode === 0 && occurrences === 1 && /RESUMED/.test(out2) && after.inFlightCycle === null;
console.log(
  `pull-the-plug: cycle=${cycleId} completedOnce=${occurrences === 1} ` +
    `resumed=${/RESUMED/.test(out2)} exit=${exitCode} => ${ok ? "PASS" : "FAIL"}`
);
process.exit(ok ? 0 : 1);
