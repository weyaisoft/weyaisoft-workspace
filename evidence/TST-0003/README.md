# TST-0003: the agent's tools and skills, seen and changed

Run live on the Ubuntu PC on main at 90e95f4e (after PR 861). CAS ran through `scripts/cas.py`, and the agent was a
Claude Code session (claude-opus-5-5 through CLI Proxy) with the cas agent tool from `.mcp.json`.

| Step | Result | Evidence |
|---|---|---|
| 1. Open the Agent capsule: Skills holds the builder skill as text, Tools one script per operation with its inputs | Pass | `1-blank-world.png`, `2-skills-group.png`, `2-tools-group.png`, `3-tool-list-session.txt` (24 tools, each description as the scripts give it) |
| 2. Change one tool's description: the agent's tool list shows the new wording | Pass, in a new session | `4a-change-description-session.txt` (the change, revision 2), `4b-new-session-sees-wording.txt` |
| 3. The agent adds a line to its own skill: the skill shows it, History lists it as the agent's | Pass | `5a-agent-adds-skill-line-session.txt` (revision 3), `5b-skill-with-line.png`, `5c-history-agent-changes.png` |
| 4. Undo that change from History: the line is gone | Pass | `5d-skill-after-undo.png`, `5e-new-session-line-gone.txt` |

`5c-history-agent-changes.png` also shows that the seed entry (revision 1, dev-store, the system) offers no Undo.

Not exercised: a refresh entry in History, because the CAS world's refresh found nothing changed.

Found on the way:

- A changed tool description reaches Claude Code only in a new session (the decision agent-tool-list-refresh).
- No cas tool reads a text entry back. To add its line, the agent read the packaged file from disk and replaced the
  whole skill text with `set_text`, which would overwrite a live edit made since the world was seeded. REQ-0007 says
  the agent can read and improve its skill, so this gap is being fixed before REQ-0007 is closed.
