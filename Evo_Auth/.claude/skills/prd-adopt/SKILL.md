---
name: prd-adopt
description: Adopt or update Fleet's reusable PRD kit in a new or existing repository, consolidating AGENTS.md and CLAUDE.md with current rules while preserving project intent, IDs, history, hooks and permissions. Use whenever asked to add the PRD setup, bring in Fleet rules/schemas/skills, migrate this planning method or reconcile an existing setup with the kit. This skill does not authorize modifying another repository or deleting its existing setup.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Adopt the PRD kit

Read the supplied Fleet kit's `ADOPT.md` in full and follow it. Locate the kit from the user's supplied path or the existing adoption record; never assume a machine path. If the source is missing, locate it using project records rather than inventing its contents.

Preview with the kit's `adopt.py`. Copy mode refuses all writes on any conflict and never edits Git configuration. On an existing repo, perform the documented agent-led consolidation; do not use shell overwrites or bypass the conflict check.

The result is one coherent project rule set, valid local records and working validators, not a copied folder labelled done. Preserve accepted intent, permanent IDs, revision history, security boundaries, existing hooks, CI gates and unrelated changes. Do not claim installation, activation, approval, enforcement or behavioural coverage without evidence. Keep unresolved conflicts explicit in `PRD/adoption.json` and do not mark adoption verified until its checks pass.
