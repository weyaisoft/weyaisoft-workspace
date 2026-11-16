---
name: synapse-hud-rules
description: Synapse_HUD's own Workflow rules (briefs, A/B review sizes and rounds, triage, final review, tests, done, tracking, clean-up) and Project facts (repo and branch, GitHub monorepo and workspace_sync, layout, build, test and run commands). Read before briefing, building, reviewing, testing, merging or running anything in this repository. Moved word for word from CLAUDE.md and AGENTS.md to keep those under Fleet's 2048-byte cap.
---

# Synapse_HUD rules

the owner's rules, moved from CLAUDE.md unchanged. They carry the same weight as CLAUDE.md.

Workflow
- Orchestrator briefs -> implementor builds with proof -> review sized to risk.
- Trivial: orchestrator's own review. Normal: reviewer A reviews and fixes its own findings; B Reviews A's fixes and fixes anything it finds.  If B has fixes it then fixes them and starts a new review round upto a maximum of 3 full rounds for normal and 5 rounds if security fixes are needed. 
- Security, permissions, data loss: A and B alternate while fixes happen, max 5 loops as stated above.
- Critical and security fixed now; edge cases -> triage issue.
- Orchestrator final review (on screen for anything visible) -> merge.
- Tests: scoped to the issue, fewest that prove it. No full runs unless asked.
- Done means the owner can see and use it.
- Tracking: GitHub issues, branches and PRs.
- Clean-up worktrees and branches after a merge.
- Briefs to sub-agents must not contradict the current rules, skills, hooks or newer project memories. Rerunning an
  old brief that bypasses any of them is forbidden: a brief being reused is checked against them first and discarded
  if it breaks one. Where those systems clash and cause problems, feed it back to the Fleet thread and report it to
  the owner (the owner, 16 November 2026).

Project facts
- Repo: Synapse_HUD; local default branch main (its own line, never master). On GitHub it is the Synapse_HUD/ folder of weyaisoft/weyaisoft-workspace (main); push, PRs, merges and pulls go through scripts/workspace_sync.py (workspace-sync skill), never plain git push.
- Layout: README.md is the entry point, scripts/ holds maintained tools, temp/ is ignored scratch, .fleet/ is Fleet runtime (do not edit).
- Build, test and run commands: setup `py -3.12 -m venv .venv` then `.venv/Scripts/python.exe -m pip install -r requirements.txt`; test the behaviour changed by name, `.venv/Scripts/python.exe -m unittest -f -q tests.module.Class.test_name` (fail-fast; for a seed or fixture change, the tests that name the key or value changed; a file every test loads does not put every test in scope); the full suite `.venv/Scripts/python.exe -m unittest discover -s tests -f` only when the owner asks; run `.venv/Scripts/python.exe scripts/hud_service.py start|stop|status` (hidden, one copy per session, state in runtime/service.json).
