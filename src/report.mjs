import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNS_DIR, loadLedger } from "./state.mjs";

/** One-page morning report from the ledger: fixed / skipped / needs human. */
export function morningReport(ledger) {
  const cycles = ledger.cycles;
  const last = cycles.at(-1);
  const started = ledger.startedAt ? Date.parse(ledger.startedAt) : null;
  const hours = started ? ((Date.now() - started) / 3_600_000).toFixed(2) : "?";
  const lines = [
    "# 🌙 Night Crew — morning report",
    "",
    `Run \`${ledger.runId}\` started ${ledger.startedAt}; ` +
      `${cycles.length} patrol cycle(s) over ~${hours}h unattended.`,
    ""
  ];
  if (!last) {
    lines.push("No completed cycle yet. The crew is still on its first patrol.", "");
    return lines.join("\n");
  }
  lines.push(
    "## Fixed / attempted",
    "",
    `- Tirion: ${last.fix?.attempted ? `${last.fix.status}${last.fix.noProvider ? " (no model provider configured — run `tirion auth login`)" : ""}` : (last.fix?.reason ?? "not attempted")}`,
    `- docs/STATUS.md: ${last.statusDoc?.changed ? "regenerated (docs drift repaired)" : "already current"}`,
    "",
    "## Skipped (by policy)",
    "",
    ...last.triage.needsHuman.map((f) => `- [${f.kind}] ${f.repo}: ${f.detail}`),
    ...(last.triage.needsHuman.length === 0 ? ["- nothing"] : []),
    "",
    "## Needs a human",
    "",
    ...(last.gate !== "OK"
      ? [`- SonarQube quality gate is **${last.gate}** — no PR opens until it is green.`]
      : ["- Quality gate is green."]),
    ...last.triage.watch.map((f) => `- [watch:${f.kind}] ${f.repo}: ${f.detail}`),
    "",
    "## Patrol facts (latest cycle)",
    "",
    `- ${last.summary}`,
    `- Reporter: ${last.report}`,
    ""
  );
  return lines.join("\n");
}

if (process.argv[1]?.endsWith("report.mjs")) {
  const ledger = loadLedger();
  const text = morningReport(ledger);
  const file = join(RUNS_DIR, "morning-report.md");
  writeFileSync(file, text);
  console.log(text);
  console.log(`(written to ${file})`);
}
