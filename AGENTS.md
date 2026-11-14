<!-- fleet-rules -->
# Capsuleer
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
- Repo: Capsuleer; default branch main.
- Layout: README.md is the entry point, scripts/ holds maintained tools, temp/ is ignored scratch, .fleet/ is Fleet runtime (do not edit).
- Commands, from the repo root. PY is temp/traceability-venv/Scripts/python.exe (setup: README Checks).
  - Run CAS: PY -B scripts/cas.py (hidden; --stop stops it). First run npm ci --offline --cache vendor/npm in app/ (cache app/vendor/npm, tracked).
  - Node: an official build, 22.18 or later (npm, and TypeScript for the agent tool). Ubuntu's nodejs package lacks both; README Setup fetches the pinned one into temp/node.
  - Python test: PY -B -m unittest -f scripts.tests.<module>
  - Rust test: cargo test --offline -p <crate>
  - App, in app/: npm run build; npm test -- <file> (builds the wasm first).

Skills: workflow, testing, debugging, unslop. Load when the work calls for them.
A Stop check sends a final reply back once for clear AI-prose tells; unslop covers the rest.
