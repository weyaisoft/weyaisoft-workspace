---
name: audit
description: Use when the owner asks why agents keep making the same mistake, asks for an audit of agent history or Fleet metrics, or wants a new rule added; when you catch yourself giving the same correction or instruction a second time; and before writing any new rule into CLAUDE.md, AGENTS.md or a skill.
---
# Audit

Turn repeated failures into fixes, in this order: **code first, then a check, and a written rule only last.** Rules
are the weakest fix: agents skim them, and every rule costs context on every turn. Write one only for a real,
repeated failure that code or a check cannot prevent.

## Where to look

- **Fleet metrics**: the `fleet-metrics` MCP tools when present (`list_metrics`, `get_metrics`, `get_events`).
  They record hook and gate time, blocks, skill use and completion-check outcomes.
- **Agent history**, read-only: Claude transcripts under `~/.claude/projects/<project>/`, Codex sessions under
  `~/.codex/sessions/`. Quote only the few words a finding needs; never copy secrets or whole messages out.
- **The repo**: `git log` (reverts, fix-ups of fixes), PR review comments, `triage` issues.

## Method

1. **Collect failures**: blocked tool calls, gate blocks, reverted commits, review findings, repeated retries, and
   owner corrections ("no", "I said", "again", "stop").
2. **Group by cause, not symptom.** Count each group from its source: occurrences, sessions, date range. A rule needs
   at least two independent occurrences; a one-off is a note, not a rule.
3. **Pick the highest fix that works** for each group:
   - **Code**: change the tool, script, default or API so the mistake cannot happen (for example, a launcher that
     always starts processes hidden).
   - **Check**: a test, lint, hook or CI step that fails fast and says how to fix the problem.
   - **Rule**: only where judgment is needed. Write one line in the skill that owns that work, with a bad and a good
     example. A rule goes in CLAUDE.md or AGENTS.md only if it is a hard line.
4. **Look for the reverse too**: rules, hooks and checks that cost more than they catch. Measure their time and how
   many of their blocks were their own faults, and propose removing the ones that do not earn their place.
5. **Report** a short table (failure, count and source, cause, fix level, proposed change), then open each fix as a
   GitHub issue, or a PR when the owner asked for fixes. Do not create a records file for it.
6. **After a fix lands**, rerun the same measure to confirm the failure dropped. If it did not, the cause was wrong:
   use the `debugging` skill.
