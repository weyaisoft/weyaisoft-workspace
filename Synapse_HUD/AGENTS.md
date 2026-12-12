Shared repository obligations and procedures: [root AGENTS.md](../AGENTS.md). Project-specific requirements below remain applicable.

<!-- fleet-rules -->
# Synapse_HUD
Communication: concise, clear status and actionable questions. Use UK time for timestamps. Handle one request at a time; ask inline.

Memory:  Use Longmem properly.  Record, edit and supersede at the correct times.
Use designated Linux-hosted virtual machines for browser automation and isolated testing.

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

Skills: synapse-hud-rules (Workflow and Project facts), workflow, testing-evaluating, debugging, unslop. Load when the work calls for them.
A Stop check sends a final reply back once for clear AI-prose tells; unslop covers the rest.
