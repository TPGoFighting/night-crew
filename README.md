# Night Crew

An overnight agent crew for a solo developer running many small sites:
Omega agents patrol public GitHub repos, read SonarQube Cloud issues,
triage what is safe to fix, hand code changes to Tirion (Sonar's coding
agent), and only open a pull request when the SonarQube quality gate is
green. Every morning there is a one-page report: what was fixed, what was
skipped, and what needs a human.

Built for the WeMakeDevs **Night Shift** hackathon (Dec 17–23, 2026):
build it with Tirion, run it on Omega.

> Status: hackathon in progress. Setup and architecture land here during
> the event; the 6-hour unattended run log lives in `runs/`.
