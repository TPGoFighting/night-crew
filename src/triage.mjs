/**
 * Triage policy — the trust boundary of the night crew.
 *
 * SAFE (hand to Tirion, PR only if the quality gate is green):
 *   minor/info code smells in our own repo.
 * NEEDS-HUMAN (never auto-fixed, goes in the morning report):
 *   vulnerabilities, blocker/critical/major issues, a red quality gate,
 *   archived or unreachable repos, repos with no push in 180 days.
 * WATCH: everything else worth a line in the report.
 */
const STALE_MS = 180 * 24 * 60 * 60 * 1000;

export function triage({ repos, sonar, ownRepo, now = Date.now() }) {
  const safe = [];
  const needsHuman = [];
  const watch = [];

  for (const repo of repos) {
    if (!repo.ok) {
      needsHuman.push({ kind: "repo-unreachable", repo: repo.repo, detail: repo.error });
      continue;
    }
    if (repo.archived) {
      watch.push({ kind: "repo-archived", repo: repo.repo, detail: "archived on GitHub" });
    }
    if (now - Date.parse(repo.pushedAt) > STALE_MS) {
      needsHuman.push({
        kind: "repo-stale",
        repo: repo.repo,
        detail: `no push since ${repo.pushedAt}`
      });
    }
    if (repo.openPullRequests > 0) {
      watch.push({
        kind: "open-prs",
        repo: repo.repo,
        detail: `${repo.openPullRequests} open pull request(s)`
      });
    }
  }

  if (!sonar.ok) {
    needsHuman.push({ kind: "sonar-unreachable", repo: ownRepo, detail: sonar.error });
  } else {
    if (sonar.gate === "ERROR") {
      needsHuman.push({
        kind: "quality-gate-red",
        repo: ownRepo,
        detail: `quality gate ERROR on ${sonar.projectKey}`
      });
    }
    for (const issue of sonar.issues) {
      const finding = {
        kind: "sonar-issue",
        repo: ownRepo,
        issueKey: issue.key,
        rule: issue.rule,
        severity: issue.severity,
        type: issue.type,
        detail: `${issue.component}${issue.line ? `:${issue.line}` : ""} ${issue.message}`
      };
      const minorSmell =
        issue.type === "CODE_SMELL" && (issue.severity === "MINOR" || issue.severity === "INFO");
      if (minorSmell) safe.push(finding);
      else needsHuman.push(finding);
    }
  }

  return { safe, needsHuman, watch };
}

export function summarizeTriage(result) {
  return (
    `${result.safe.length} safe fix(es) for Tirion, ` +
    `${result.needsHuman.length} item(s) need a human, ` +
    `${result.watch.length} watch item(s).`
  );
}
