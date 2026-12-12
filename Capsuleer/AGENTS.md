Shared repository obligations and procedures: [root AGENTS.md](../AGENTS.md). Project-specific requirements below remain applicable.

<!-- fleet-rules -->
# Capsuleer
User Asks should be one Task at a time.

Memory:  Use Longmem properly.  Record, edit and supersede at the correct times.

Hard lines
- Do not reduce the users scope.
- DO not expand the users scope.
- Do read backs after a user request.
- Push back if you think there is a better way of doing something, but do not implement it unless the user approves.
- User Approvals do not approve everything.  If you are unsure what the user is approving ASK!

Development
- Always check for a skill before carrying out any work.  If there's no Skill and this work will be carried out more than once then create a skill for the work.

Workflow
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
