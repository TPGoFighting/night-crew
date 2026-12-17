# 🌙 Night Crew

An overnight agent crew for a solo developer running many small sites.
Omega agents patrol your public GitHub repos, read SonarQube Cloud issues,
triage what is safe to fix, hand code changes to **Tirion** (Sonar's coding
agent), and only open a pull request when the SonarQube quality gate is
green. Every morning there is a one-page report: what was fixed, what was
skipped, and what needs a human.

Built for the WeMakeDevs **Night Shift** hackathon (Dec 17–23, 2026):
*build it with Tirion, run it on Omega.*

- Repo: https://github.com/TPGoFighting/night-crew (created during the hackathon)
- SonarQube Cloud: https://sonarcloud.io/project/overview?id=TPGoFighting_night-crew
  (organization `tpgofighting`, project `TPGoFighting_night-crew`)

## The crew

One patrol cycle is an [Omega](https://github.com/future-agi/omega) workflow
(`src/workflow.mjs`), checkpointed to disk after every superstep
(cookbook `39-crash-safe-workflow` pattern):

| Step | Who | Does what |
|---|---|---|
| `scout` | tool | GitHub facts for watched repos + SonarQube Cloud gate/issues |
| `triage` | Omega agent | Briefs the patrol; policy in `src/triage.mjs` decides safe vs human |
| `fix` | tool | Hands safe fixes to Tirion as an Omega-supervised CLI subagent (cookbook `52-supervise-cli-subagents`); regenerates `docs/STATUS.md` |
| `gate` | tool | Re-reads the quality gate; a PR may open only when it is green |
| `report` | Omega agent | Morning-report brief; full page in `runs/morning-report.md` |

### Trust policy (`src/triage.mjs`)

- **Safe → Tirion:** minor/info code smells in our own repo.
- **Needs a human, never auto-fixed:** vulnerabilities, blocker/critical/major
  issues, a red quality gate, unreachable/archived/stale repos.
- **No green gate, no PR.** `NIGHT_CREW_OPEN_PR=1` opts in to PR creation.

## Run it

Requires Node ≥ 22.18.

```bash
npm install
npm test                 # triage policy tests
npm run demo             # one patrol cycle
npm run pull-the-plug    # SIGKILL mid-cycle, verify checkpoint resume
npm start                # patrol every 10 minutes, forever
node src/main.mjs --duration-ms 21600000 --push-log   # a 6-hour night shift
```

Logs land in `runs/run-<date>.log` (timestamped heartbeat + every cycle),
state/checkpoints in `runs/state/`, the morning report in
`runs/morning-report.md`. Kill the process mid-cycle and start it again:
it logs `RESUMED in-flight cycle-XXXX` and continues from the Omega
checkpoint instead of repeating finished steps.

## Tirion + SonarQube setup

```bash
curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh
tirion auth login        # ChatGPT / GitHub Copilot subscription, or an API key
# In Tirion, connect SonarQube (Vortex) so it checks what it writes:
/config vortex
```

Headless, the crew calls `tirion --prompt ... --access workspace` for each
batch of safe fixes. Until a provider is configured Tirion answers
`no provider is configured`; the crew logs that honestly, skips code edits,
and still does the one deterministic repair it trusts unattended
(regenerating `docs/STATUS.md`).

SonarQube Cloud analysis runs from GitHub Actions
(`.github/workflows/sonar.yml`): add the `SONAR_TOKEN` repository secret
from the project's GitHub Actions setup page and every push to `main` is
scanned; until then the workflow skips cleanly.

## Omega model

Keyless by default: a scripted model voices the triage/reporter agents from
the deterministic patrol facts, so the demo and the 6-hour run work with no
API key. For a live model:

```bash
OMEGA_LIVE_MODEL=<vendor>:<model>   # plus that vendor's API key env var
npm start
```

Also: `npm i -g @future-agi/omega` installs the Omega CLI
(`omega chat --backend echo "hello"` smoke-tests it offline).

## Configuration

`watchlist.json` lists the repos to patrol and the SonarQube project.
See `.env.example` for optional tokens and switches.

## Hackathon status (honest, updated as we go)

- [x] Registered (WeMakeDevs, Pan Tang), repo created Dec 17 during the event
- [x] Omega workflow patrol + checkpoint resume; pull-the-plug test passes
- [x] SonarQube Cloud organization + project created (free plan)
- [ ] `SONAR_TOKEN` secret → first analysis → quality gate green
- [ ] Tirion model login (`tirion auth login`) → Tirion-written fixes + Vortex
- [ ] 6-hour unattended run log in `runs/`
- [ ] ≤3 min demo video, feedback form, X + LinkedIn posts
