import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RUNS_DIR = join(ROOT, "runs");
export const STATE_DIR = join(RUNS_DIR, "state");
export const LEDGER_FILE = join(STATE_DIR, "ledger.json");

export function ensureDirs() {
  mkdirSync(STATE_DIR, { recursive: true });
}

/** Atomic JSON write: a kill mid-write leaves the previous file intact. */
export function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function loadLedger() {
  return readJson(LEDGER_FILE, {
    runId: null,
    startedAt: null,
    nextCycle: 1,
    inFlightCycle: null,
    completedCycles: [],
    tirionAttempts: [],
    cycles: []
  });
}

export function saveLedger(ledger) {
  ensureDirs();
  writeJsonAtomic(LEDGER_FILE, ledger);
}

export function checkpointFile(cycleId) {
  return join(STATE_DIR, `checkpoint-${cycleId}.json`);
}

/** Omega workflow checkpoint saver (cookbook 39 pattern): persist before the next step. */
export function checkpointSaver(cycleId, log) {
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    writeJsonAtomic(checkpointFile(cycleId), {
      workflowRunId: event.workflowRunId,
      checkpoint: event.checkpoint
    });
    log(
      `checkpoint ${cycleId} superstep=${event.checkpoint.superstep} ` +
        `completed=[${event.checkpoint.completedNodeIds.join(",")}] next=[${event.checkpoint.nextNodeIds.join(",")}]`
    );
  };
}

export function makeLogger(runId) {
  ensureDirs();
  const file = join(RUNS_DIR, `${runId}.log`);
  return (message) => {
    const line = `${new Date().toISOString()} ${message}`;
    appendFileSync(file, `${line}\n`);
    console.log(line);
  };
}
