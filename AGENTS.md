<!-- fleet-rules -->
# Synapse_HUD
Talk: plain English, short, answer first. UK time. No timescales. Ask inline, no popups.

Hard lines
- No secrets in code, commits or logs.
- Every child process starts hidden.
- No force-push or history rewrite.
- No writes outside the repo (scratch and temp excepted).
- Tests run fail-fast.
- Only models in agents.json.
- No timescales or time framing.

Workflow
- Orchestrator briefs -> implementor builds with proof -> review sized to risk.
- Trivial: orchestrator's own review. Normal: reviewer A; B checks A's fixes only if they change behaviour.
- Security, permissions, data loss: A and B alternate while fixes happen, max 5 loops.
- Critical and security fixed now; edge cases -> triage issue.
- Orchestrator final review (on screen for anything visible) -> merge.
- Tests: scoped to the issue, fewest that prove it. No full runs unless asked.
- Done means the owner can see and use it.
- Tracking: GitHub issues, branches and PRs.

Project facts
- Repo: Synapse_HUD; default branch master.
- Layout: README.md is the entry point, scripts/ holds maintained tools, temp/ is ignored scratch, .fleet/ is Fleet runtime (do not edit).
- Build, test and run commands: not set yet. The first agent to learn them replaces this line.

Skills: workflow, testing, debugging, unslop. Load when the work calls for them.
A Stop check sends a final reply back once for clear AI-prose tells; unslop covers the rest.
