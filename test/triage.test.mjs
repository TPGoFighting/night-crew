import assert from "node:assert/strict";
import test from "node:test";
import { triage } from "../src/triage.mjs";

const own = "TPGoFighting/night-crew";
const freshRepo = {
  repo: own,
  ok: true,
  pushedAt: new Date().toISOString(),
  openIssues: 0,
  openPullRequests: 0,
  archived: false
};

test("minor code smells are safe, vulnerabilities need a human", () => {
  const result = triage({
    repos: [freshRepo],
    ownRepo: own,
    sonar: {
      ok: true,
      gate: "OK",
      projectKey: "k",
      issues: [
        { key: "1", rule: "r", severity: "MINOR", type: "CODE_SMELL", component: "a.mjs", line: 1, message: "m" },
        { key: "2", rule: "r", severity: "CRITICAL", type: "VULNERABILITY", component: "b.mjs", line: 2, message: "m" },
        { key: "3", rule: "r", severity: "MAJOR", type: "BUG", component: "c.mjs", line: 3, message: "m" }
      ]
    }
  });
  assert.equal(result.safe.length, 1);
  assert.equal(result.needsHuman.length, 2);
});

test("red gate and stale repo need a human", () => {
  const result = triage({
    repos: [{ ...freshRepo, pushedAt: "2020-01-01T00:00:00Z" }],
    ownRepo: own,
    sonar: { ok: true, gate: "ERROR", projectKey: "k", issues: [] }
  });
  assert.deepEqual(
    result.needsHuman.map((f) => f.kind).sort(),
    ["quality-gate-red", "repo-stale"]
  );
});

test("unreachable sonar is reported, never silently green", () => {
  const result = triage({
    repos: [freshRepo],
    ownRepo: own,
    sonar: { ok: false, gate: "UNKNOWN", error: "404", issues: [] }
  });
  assert.equal(result.needsHuman[0].kind, "sonar-unreachable");
  assert.equal(result.safe.length, 0);
});
