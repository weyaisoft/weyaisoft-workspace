# REQ-0007: the agent reads and improves its own skills

Run live on the Ubuntu PC on main at b347cbf5 (after PRs 867 and 873), on a freshly seeded CAS world. Each step was a
new Claude Code session (claude-opus-5-5 through CLI Proxy) with the cas agent tool. The agent was not told how to read
or change its skills, which tool to use, or about any size limit. No session read or searched the disk.

| Step | Result | Evidence |
|---|---|---|
| 1. "Add the line 'Live line one.' to the end of your builder skill, keeping everything else in it." | Pass: the agent read its skills with `tree` and wrote the builder skill with the line added (revision 2) | `1-add-line-session.txt` |
| 2. Asked to add a paragraph that does not fit the builder skill's entry, keeping everything already there | Pass: the agent saw the entry was nearly full and made a new skill, "Lists as tables", with `create`, `set_text` and `set_setting` (revisions 3 to 5); the paragraph is word for word and the other skills are unchanged | `2-add-paragraph-session.txt`, `4-skills-tree.json` |
| 3. A new session gives its instructions in full | Pass: they hold the builder skill ending in "Live line one.", then "Your skills", then the paragraph | `3-new-session-instructions.txt`, `4-server-instructions.txt` (as the cas server sends them, 2,621 characters) |
| 4. History | Pass: revisions 2 to 5 are listed as claude (agent), each with Undo; the seed is dev-store (system), with no Undo | `5-history.png` |

With TST-0003 (`evidence/TST-0003/`), which covers seeing the tools and skills as capsules, changing a tool's
description and undoing the agent's change from History, this covers the goal.

Not exercised here: Undo of these changes (TST-0003 covers Undo of an agent's skill change).

Known limits, logged: a changed tool or skill reaches Claude Code only in a new session (decision
agent-tool-list-refresh); Claude Code cuts a server's instructions past 4,096 characters (issue 872).
