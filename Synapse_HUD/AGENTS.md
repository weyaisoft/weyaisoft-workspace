<!-- fleet-rules -->
# Synapse_HUD
Talk: plain English, short, answer first. UK time. No timescales. Ask inline, no popups.  User Asks should be one Task at a time.

Memory:  Use Longmem properly.  Record, edit and supersede at the correct times.
VM's:  There are CUA VM's on the Ubuntu PC for agents to use to use browsers and other work and testing.  Use them where needed.

Hard lines
- No secrets in code, commits or logs.
- Every child process starts hidden.
- No force-push or history rewrite.
- No writes outside the repo (scratch and temp excepted).
- Only models in agents.json.
- No timescales or time framing.
- Do not reduce the users scope.
- DO not expand the users scope.
- Do read backs after a user request.
- Push back if you think there is a better way of doing something, but do not implement it unless the user approves.
- User Approvals do not approve everything.  If you are unsure what the user is approving ASK!

Development 
- The user likes Schema driven Development.  Everything possible should be schema or database driven from the ground up so that changes can be made to data rather than in code.  This is especially true for Visual and UI/UX work.
- Tests and research should be the smallest, fastest, and smallest data set possible to prove or fail what the objective is.  Fail Fast, Fix First. 
- Always check for a skill before carrying out any work.  If there's no Skill and this work will be carried out more than once then create a skill for the work.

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

Project facts
- Repo: Synapse_HUD; local default branch main (its own line, never master). On GitHub it is the Synapse_HUD/ folder of weyaisoft/weyaisoft-workspace (main); push, PRs, merges and pulls go through scripts/workspace_sync.py (workspace-sync skill), never plain git push.
- Layout: README.md is the entry point, scripts/ holds maintained tools, temp/ is ignored scratch, .fleet/ is Fleet runtime (do not edit).
- Build, test and run commands: setup `py -3.12 -m venv .venv` then `.venv/Scripts/python.exe -m pip install -r requirements.txt`; test `.venv/Scripts/python.exe -m unittest discover -s tests -f` (fail-fast); run `.venv/Scripts/python.exe scripts/hud_service.py start|stop|status` (hidden, one copy per session, state in runtime/service.json).

Skills: workflow, testing, debugging, unslop. Load when the work calls for them.
A Stop check sends a final reply back once for clear AI-prose tells; unslop covers the rest.
