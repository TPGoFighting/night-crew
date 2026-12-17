import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep
} from "@future-agi/omega-core";
import { liveOrScripted } from "@future-agi/omega-core/testing";
import { scoutRepo, scoutSonar } from "./clients.mjs";
import { handToTirion, regenerateStatusDoc } from "./fixer.mjs";
import { summarizeTriage, triage } from "./triage.mjs";
import { STATE_DIR, readJson, writeJsonAtomic } from "./state.mjs";
import { join } from "node:path";

/**
 * One patrol cycle as an Omega workflow (cookbook 39 crash-safe pattern):
 *   scout (tool) -> triage (agent) -> fix (tool, Tirion) -> gate (tool)
 *   -> reporter (agent)
 * Every superstep is checkpointed to disk before the next starts, so a
 * killed process resumes the cycle instead of repeating finished work.
 *
 * Keyless by default: a scripted model voices the triage/reporter agents
 * from the deterministic facts. Set OMEGA_LIVE_MODEL=<vendor>:<model> (plus
 * that vendor's key) to run the same agents on a live model.
 */
function briefTurn(request) {
  const facts = request.messages.findLast((m) => m.role === "user").content;
  return { content: facts.replace(/^FACTS:\s*/, "Night crew brief: ") };
}

export function createModel() {
  return liveOrScripted({
    scripted: {
      id: "scripted-night-crew",
      // One scripted turn per agent step (triage, then reporter).
      turns: [briefTurn, briefTurn]
    },
    maxCalls: 4
  });
}

const agentSpec = (model, id, name, instructions) => ({
  id,
  name,
  instructions,
  model: model.id,
  tools: []
});

export function buildCycle({ config, ledger, log, plugDelayMs = 0, onEvent }) {
  const model = createModel();
  const ctx = { repos: null, sonar: null, triageResult: null, fix: null, gate: null };

  const tools = new ToolRegistry();
  tools.register(
    tool({
      name: "scout",
      description: "Patrol watched GitHub repos and read SonarQube Cloud issues.",
      inputSchema: { cycleId: "string" },
      execute: async ({ cycleId }) => {
        if (plugDelayMs > 0) {
          log(`scout ${cycleId} holding ${plugDelayMs}ms (pull-the-plug window)`);
          await new Promise((resolve) => setTimeout(resolve, plugDelayMs));
        }
        ctx.repos = [];
        for (const repo of config.repos) ctx.repos.push(await scoutRepo(repo));
        ctx.sonar = await scoutSonar(process.env.SONAR_PROJECT_KEY ?? config.sonarProjectKey);
        ctx.triageResult = triage({ repos: ctx.repos, sonar: ctx.sonar, ownRepo: config.ownRepo });
        const summary =
          `repos=${ctx.repos.map((r) => `${r.repo}:${r.ok ? "ok" : "ERR"}`).join(" ")} ` +
          `sonarGate=${ctx.sonar.gate} sonarIssues=${ctx.sonar.issues.length} ` +
          summarizeTriage(ctx.triageResult);
        log(`scout ${cycleId} ${summary}`);
        // Persist patrol facts so a resumed process (scout already
        // checkpointed, not re-run) can still fix and report.
        writeJsonAtomic(join(STATE_DIR, `ctx-${cycleId}.json`), {
          repos: ctx.repos, sonar: ctx.sonar, triageResult: ctx.triageResult
        });
        return { summary };
      }
    })
  );
  tools.register(
    tool({
      name: "fix",
      description: "Hand safe fixes to Tirion; regenerate the status doc.",
      inputSchema: { cycleId: "string" },
      execute: async ({ cycleId }) => {
        if (!ctx.triageResult) {
          Object.assign(ctx, readJson(join(STATE_DIR, `ctx-${cycleId}.json`), {}));
        }
        ctx.fix = await handToTirion({ safe: ctx.triageResult.safe, ledger, log });
        const doc = regenerateStatusDoc({
          repos: ctx.repos,
          sonar: ctx.sonar,
          triageResult: ctx.triageResult
        });
        log(
          `fix ${cycleId} tirion=${ctx.fix.attempted ? ctx.fix.status : ctx.fix.reason} ` +
            `statusDoc=${doc.changed ? "updated" : "unchanged"}`
        );
        return { tirion: ctx.fix, statusDoc: doc };
      }
    })
  );
  tools.register(
    tool({
      name: "gate",
      description: "Re-read the SonarQube quality gate; decide if a PR may open.",
      inputSchema: { cycleId: "string" },
      execute: async ({ cycleId }) => {
        const sonar = await scoutSonar(process.env.SONAR_PROJECT_KEY ?? config.sonarProjectKey);
        ctx.gate = sonar.gate;
        const prAllowed = sonar.gate === "OK" && process.env.NIGHT_CREW_OPEN_PR === "1";
        log(`gate ${cycleId} qualityGate=${sonar.gate} prAllowed=${prAllowed}`);
        return { qualityGate: sonar.gate, prAllowed };
      }
    })
  );

  const triageAgent = agentSpec(
    model,
    "triage",
    "Triage officer",
    "You are the night crew triage officer. Given patrol facts, state plainly " +
      "what is safe to auto-fix, what needs a human, and what to watch. Never " +
      "approve fixing vulnerabilities or blocker/critical issues unattended."
  );
  const reporterAgent = agentSpec(
    model,
    "reporter",
    "Morning reporter",
    "You write the one-page morning report: what was fixed, what was skipped, " +
      "what needs the human. Short and honest; admit what went wrong."
  );

  const workflow = defineWorkflow({
    id: "night-crew-patrol",
    name: "Night Crew patrol cycle",
    steps: [
      inputStep(),
      toolStep("scout", "scout", {
        arguments: { cycleId: "{{input.cycleId}}" },
        retry: { maxAttempts: 2, backoffMs: 1000 }
      }),
      agentStep("triage", triageAgent, {
        input: "FACTS: {{nodes.scout.content.summary}}"
      }),
      toolStep("fix", "fix", { arguments: { cycleId: "{{input.cycleId}}" } }),
      toolStep("gate", "gate", { arguments: { cycleId: "{{input.cycleId}}" } }),
      agentStep("report", reporterAgent, {
        input:
          "FACTS: {{nodes.scout.content.summary}} Quality gate: " +
          "{{nodes.gate.content.qualityGate}}."
      }),
      outputStep("final", { inputFrom: "nodes.report.content" })
    ]
  }).workflow;

  const runtime = new OmegaRuntime({
    tools,
    providers: new ProviderRegistry().register(model)
  });
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [triageAgent, reporterAgent],
    onEvent
  });
  return { workflow, runner, ctx, model };
}
