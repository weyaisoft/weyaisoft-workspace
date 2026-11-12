---
name: solo-lead-internal-subagents
description: "owner - I build; at most 3 sub-agents running at once in total (owner, 2026-11-10 23:15 GMT), never a 4th; internal Claude sub-agents only, never Codex/GPT or external agents"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-11-10T23:15:40.048Z
---

**Current cap (owner, 2026-11-10 23:15 GMT): "you can now use upto 3 total sub agents ... dont go fucking over it".** At most 3 sub-agents running at once, counting every kind together (review, qa, anything). Never start a 4th; count the running ones before every Agent call. This replaces the earlier "one reviewer, never a second" rule below.

owner, 2026-11-07: "you are the only team member you must do all the work yourself. use your internal sub agents to review your work" and "no external agents use your internal sub agent tool".

**Why:** the InterChat seat pool ran slow, lost work to restarts and steers, and ran unscoped test suites; he wants one builder and in-session reviews. On 2026-11-10 I ran 3 sub-agents when only one was allowed; owner then raised the cap to 3.

**How to apply:** build every feature myself. Sub-agents go only through this session's Agent tool (Claude sub-agents). Never use the Codex launcher, GPT models, InterChat seats or tickets, `claude -p` or any other outside agent, even where agents.json maps a role to GPT. owner raised the count, not what sub-agents are for: keep using them to review and check my work unless owner says otherwise. Supersedes [[delegate-through-interchat]] and [[fresh-seat-pool]] for as long as it stands. See [[agent-counts-are-capped]].

InterChat is off for this work (owner, 2026-11-07: "disable the interchat schedules check messages you wont be using interchat"): client setting `enabled=false` at scope agent:Capsuleer only (revision 2462), the board-sweep cron cancelled. Don't read mail, post, book or open tickets unless he turns it back on.

History: 2026-11-10 earlier, owner: "one builder one reviewer" and "at no point have i authorised multiple sub agents" (one reviewer per change, never a second, none to build, scout or read in bulk). Superseded on 2026-11-10 by the 3-at-once cap above.
