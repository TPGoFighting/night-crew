import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { morningReport } from "./report.mjs";
import {
  ROOT,
  RUNS_DIR,
  checkpointFile,
  checkpointSaver,
  ensureDirs,
  loadLedger,
  makeLogger,
  readJson,
  saveLedger
} from "./state.mjs";
import { buildCycle } from "./workflow.mjs";

/**
 * Night Crew main loop.
 *
 *   node src/main.mjs                  # patrol every 10 min, forever
 *   node src/main.mjs --once           # one cycle (demo)
 *   node src/main.mjs --duration-ms N  # stop after N ms (6h run = 21600000)
 *   --interval-ms N --heartbeat-ms N --push-log --plug-delay-ms N
 *
 * Crash safety: each cycle is an Omega workflow checkpointed to
 * runs/state/. If the process dies mid-cycle, the next start resumes that
 * cycle from its checkpoint; completed cycles are in the ledger and are
 * never repeated.
 */
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};

const config = JSON.parse(readFileSync(join(ROOT, "watchlist.json"), "utf8"));
ensureDirs();
const ledger = loadLedger();
if (!ledger.runId) {
  ledger.runId = `run-${new Date().toISOString().slice(0, 10)}`;
  ledger.startedAt = new Date().toISOString();
  saveLedger(ledger);
}
const log = makeLogger(ledger.runId);
writeFileSync(join(RUNS_DIR, "night-crew.pid"), `${process.pid}\n`);

const intervalMs = value("--interval-ms", 600_000);
const heartbeatMs = value("--heartbeat-ms", 60_000);
const durationMs = value("--duration-ms", 0);
const plugDelayMs = value("--plug-delay-ms", 0);
const startedAt = Date.now();
let lastPushAt = 0;

function pushLog(reason) {
  if (!flag("--push-log")) return;
  try {
    execFileSync("git", ["add", "runs", "docs/STATUS.md"], { cwd: ROOT, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", `night-crew: run log (${reason})`], {
      cwd: ROOT,
      stdio: "pipe"
    });
    execFileSync("git", ["push"], { cwd: ROOT, stdio: "pipe", timeout: 120_000 });
    log(`push-log ok (${reason})`);
  } catch (error) {
    log(`push-log skipped (${reason}): ${String(error.stdout ?? error.message).slice(-200)}`);
  }
  lastPushAt = Date.now();
}

async function runCycle(cycleId, resumeCheckpoint) {
  const { workflow, runner, ctx } = buildCycle({
    config,
    ledger,
    log,
    plugDelayMs,
    onEvent: checkpointSaver(cycleId, log)
  });
  const result = resumeCheckpoint
    ? await runner.resume(workflow, { input: { cycleId } }, { checkpoint: resumeCheckpoint })
    : await runner.run(workflow, { input: { cycleId } });
  const scoutStep = result.steps.find((s) => s.nodeId === "scout");
  const summary =
    scoutStep?.output?.content?.summary ??
    readJson(join(ROOT, "runs", "state", `ctx-${cycleId}.json`), {})?.summary ??
    "(resumed cycle; scout facts in state file)";
  ledger.cycles.push({
    cycleId,
    finishedAt: new Date().toISOString(),
    status: result.status,
    summary: typeof summary === "string" ? summary : JSON.stringify(summary),
    triage: ctx.triageResult ?? { safe: [], needsHuman: [], watch: [] },
    fix: ctx.fix,
    statusDoc: result.steps.find((s) => s.nodeId === "fix")?.output?.content?.statusDoc,
    gate: ctx.gate ?? "UNKNOWN",
    report: String(
      result.steps.find((s) => s.nodeId === "report")?.output?.content ??
        result.output ??
        ""
    )
  });
  ledger.completedCycles.push(cycleId);
  ledger.inFlightCycle = null;
  saveLedger(ledger);
  writeFileSync(join(RUNS_DIR, "morning-report.md"), morningReport(ledger));
  log(`cycle ${cycleId} done status=${result.status}`);
}

async function main() {
  log(
    `night-crew start pid=${process.pid} run=${ledger.runId} intervalMs=${intervalMs} ` +
      `durationMs=${durationMs || "forever"} repos=${config.repos.join(",")}`
  );

  // Pull-the-plug recovery: an in-flight cycle with a checkpoint resumes.
  if (ledger.inFlightCycle && existsSync(checkpointFile(ledger.inFlightCycle))) {
    const cycleId = ledger.inFlightCycle;
    const { checkpoint } = readJson(checkpointFile(cycleId), {});
    log(`RESUMED in-flight ${cycleId} from checkpoint superstep=${checkpoint?.superstep}`);
    await runCycle(cycleId, checkpoint);
    if (flag("--once")) return finish("once-after-resume");
  } else if (ledger.inFlightCycle) {
    log(`in-flight ${ledger.inFlightCycle} had no checkpoint; restarting it cleanly`);
    const cycleId = ledger.inFlightCycle;
    await runCycle(cycleId, null);
    if (flag("--once")) return finish("once-after-restart");
  }

  const heartbeat = setInterval(() => {
    const elapsedH = ((Date.now() - startedAt) / 3_600_000).toFixed(3);
    log(`heartbeat elapsedH=${elapsedH} completedCycles=${ledger.completedCycles.length}`);
    if (flag("--push-log") && Date.now() - lastPushAt > 3_600_000) pushLog("hourly");
  }, heartbeatMs);

  try {
    for (;;) {
      const cycleId = `cycle-${String(ledger.nextCycle).padStart(4, "0")}`;
      ledger.nextCycle += 1;
      ledger.inFlightCycle = cycleId;
      saveLedger(ledger);
      log(`cycle ${cycleId} start`);
      await runCycle(cycleId, null);
      if (flag("--once")) break;
      if (durationMs && Date.now() - startedAt >= durationMs) break;
      const wait = Math.min(
        intervalMs,
        durationMs ? Math.max(0, durationMs - (Date.now() - startedAt)) : intervalMs
      );
      if (wait <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (durationMs && Date.now() - startedAt >= durationMs) break;
    }
  } finally {
    clearInterval(heartbeat);
  }
  finish("duration-complete");
}

function finish(reason) {
  writeFileSync(join(RUNS_DIR, "morning-report.md"), morningReport(ledger));
  log(`night-crew finish (${reason}) completedCycles=${ledger.completedCycles.length}`);
  pushLog(reason);
}

await main();
