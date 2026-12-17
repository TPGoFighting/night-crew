const TIMEOUT_MS = 15_000;

async function getJson(url, headers = {}) {
  const response = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "night-crew", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

/** Public GitHub facts for one repo. Never throws: errors become findings. */
export async function scoutRepo(fullName) {
  const headers = process.env.GITHUB_TOKEN
    ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
    : {};
  try {
    const repo = await getJson(`https://api.github.com/repos/${fullName}`, headers);
    if (repo.status !== 200) {
      return { repo: fullName, ok: false, error: `GitHub API ${repo.status}` };
    }
    const pulls = await getJson(
      `https://api.github.com/repos/${fullName}/pulls?state=open&per_page=20`,
      headers
    );
    return {
      repo: fullName,
      ok: true,
      pushedAt: repo.body.pushed_at,
      openIssues: repo.body.open_issues_count,
      openPullRequests: Array.isArray(pulls.body) ? pulls.body.length : null,
      defaultBranch: repo.body.default_branch,
      archived: repo.body.archived
    };
  } catch (error) {
    return { repo: fullName, ok: false, error: String(error.message ?? error) };
  }
}

/** SonarQube Cloud quality gate + open issues for a public project. */
export async function scoutSonar(projectKey) {
  const base = "https://sonarcloud.io/api";
  const headers = process.env.SONAR_TOKEN
    ? { authorization: `Bearer ${process.env.SONAR_TOKEN}` }
    : {};
  try {
    const gate = await getJson(
      `${base}/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`,
      headers
    );
    if (gate.status !== 200) {
      return {
        ok: false,
        projectKey,
        gate: "UNKNOWN",
        error: `SonarQube Cloud API ${gate.status} (project not connected yet?)`,
        issues: []
      };
    }
    const found = await getJson(
      `${base}/issues/search?componentKeys=${encodeURIComponent(projectKey)}` +
        `&resolved=false&ps=50&s=SEVERITY&asc=false`,
      headers
    );
    const issues = (found.body?.issues ?? []).map((issue) => ({
      key: issue.key,
      rule: issue.rule,
      severity: issue.severity,
      type: issue.type,
      component: issue.component,
      line: issue.line ?? null,
      message: issue.message
    }));
    return {
      ok: true,
      projectKey,
      gate: gate.body?.projectStatus?.status ?? "UNKNOWN",
      conditions: gate.body?.projectStatus?.conditions ?? [],
      issueTotal: found.body?.total ?? issues.length,
      issues
    };
  } catch (error) {
    return {
      ok: false,
      projectKey,
      gate: "UNKNOWN",
      error: String(error.message ?? error),
      issues: []
    };
  }
}
