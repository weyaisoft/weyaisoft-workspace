---
name: agent-counts-are-capped
description: "Agent counts are always capped, by InterChat seats or by agents.json; \"no caps\" means no artificial limits on context, files, truncation or run counts"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-10-30T12:41:19.799Z
---

There is always a cap on how many agents run. Sub-agents are capped by the number set in the project's agents.json. owner's "no caps I didn't ask for" rule is about artificial limits on the work itself: context-window sizes, max files, truncating, run counts and sample sizes. It never meant agent counts.

**Why:** 2026-10-30. The global CLAUDE.md wrongly listed "max N agents" under "no caps". I used that to remove AGENTS.md's agent cap. owner: "there should always be a cap on how many agents can run and i have never said anything to contradict that". I corrected the global CLAUDE.md line, with a backup in Capsuleer temp/rules-audit/, and AGENTS.md.

**How to apply:** never read "no caps" as permission for unbounded agents. Before launching sub-agents, stay within agents.json's limit (the agents-info panel's maxRunning).

2026-11-10 23:15 GMT, owner: up to 3 sub-agents in total at once in Capsuleer, never over. See [[solo-lead-internal-subagents]].
