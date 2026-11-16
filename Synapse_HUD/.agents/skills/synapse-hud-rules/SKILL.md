---
name: synapse-hud-rules
description: Synapse_HUD's own Workflow rules (briefs, A/B review sizes and rounds, triage, final review, tests, done, tracking, clean-up) and Project facts (repo and branch, the GitHub monorepo and its plain git procedure, layout, build, test and run commands). Read before briefing, building, reviewing, testing, merging or running anything in this repository. Moved word for word from CLAUDE.md and AGENTS.md to keep those under Fleet's 2048-byte cap.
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
- Repo: Synapse_HUD is the Synapse_HUD/ folder of the monorepo weyaisoft/weyaisoft-workspace (default branch main), cloned at D:\Projects\weyaisoft-workspace. Evo_Auth/ beside it is another lead's: never change, build, run or commit anything there. Work is plain git and gh (the owner, 16 November 2026):
  - Once per clone, at the clone's root: `git config core.hooksPath .githooks`, so the root pre-commit runs this folder's Fleet pre-commit.
  - Shared folder: the clone's own folder, `D:\Projects\weyaisoft-workspace`, stays on main. The only git commands that change it are `git fetch` and `git pull --ff-only`: no branch is made or switched there and no commit is made there, because both leads work in it and the live HUD runs from its files. The root pre-commit refuses a commit there and the root post-checkout warns when it leaves main (the owner, 16 November 2026: "switch to the propper way of running a monorepo"; the steps are the lead's, from how T3 Code's own monorepo is worked).
  - Branch: `hud/<what>`, in a worktree of its own, cut from an up-to-date main. T3 makes the worktree for a sub-agent; the lead makes its own from the shared folder with `git fetch origin`, then `git worktree add Synapse_HUD/temp/wt-<what> -b hud/<what> origin/main`. The project is then `Synapse_HUD/` inside that worktree. Commits change only files under Synapse_HUD/.
  - Publish: `git push -u origin hud/<what>`, then `gh pr create --base main --title "Synapse_HUD: <what>" --body "..."`.
  - Merge, after review and checks: `gh pr merge <number> --merge` (a merge commit only, never squash or rebase), then remove the worktree (`git worktree remove`), delete the branch, and in the shared folder `git pull --ff-only`.
  - Triage issues: `gh issue create --title "Synapse_HUD: <what>" --body "..."`.
- Sub-agent checkouts: T3 starts a sub-agent that has its own checkout at the checkout's top, one folder above Synapse_HUD/. The root `.githooks/post-checkout` writes this project's session files there (CLAUDE.md, `.claude/settings.json`, `.claude/skills`: generated copies git ignores), so the sub-agent gets these rules, skills, hooks and the memory and tests-by-name settings, and is told to work in `Synapse_HUD/` inside its checkout. The root post-checkout also starts the project's `worktree_setup` steps (`.fleet/project.json`) in the background, so a checkout gets its own `.venv` (Python 3.12) and `bridge/node_modules`, and the shell gate holds calls until that finishes (state in the worktree's Git folder, `fleet-setup/status.json`). Run its tests from its own `Synapse_HUD/` folder with its own `.venv/Scripts/python.exe -m unittest -f -q tests.module.Class.test_name`; if setup has not finished or failed, the main checkout's interpreter (`D:/Projects/weyaisoft-workspace/Synapse_HUD/.venv/Scripts/python.exe`) imports the checkout's code the same way. Say both in every brief.
- Layout: README.md is the entry point, scripts/ holds maintained tools, temp/ is ignored scratch, .fleet/ is Fleet runtime (do not edit).
- Build, test and run commands: setup `py -3.12 -m venv .venv` then `.venv/Scripts/python.exe -m pip install -r requirements.txt`; test the behaviour changed by name, `.venv/Scripts/python.exe -m unittest -f -q tests.module.Class.test_name` (fail-fast; for a seed or fixture change, the tests that name the key or value changed; a file every test loads does not put every test in scope); the full suite `.venv/Scripts/python.exe -m unittest discover -s tests -f` only when the owner asks; run `.venv/Scripts/python.exe scripts/hud_service.py start|stop|status` (hidden, one copy per session, state in runtime/service.json).
