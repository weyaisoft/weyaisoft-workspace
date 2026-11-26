# Sieve Core — passive engineering memory and evidence

Sieve exists to preserve useful engineering context and evidence while agents work autonomously. It is **not** an approval, governance or task-completion enforcement system.

## Scope

Retained:
- Durable session memory (goals, decisions, facts, problems, questions and work history) and the reading pass.
- Brief delivery and compaction/restart recovery, preserving the exact authoritative records and source attribution.
- Tool action history and per-change Git snapshots/diffs.
- SemAtlas code identity, moves, provenance and code-to-history links.
- Visual capture, lasting region identities, structural/pixel diffs and visual-to-code links.

Excluded from the normal workflow: approval read-backs, confirmation or holds for individual changes, command/commit/merge gates, stop-on-incomplete-work checks, skill policing, conditional subscriptions and governance research.

The project-local `.sieve/config/hooks.json` and `.sieve/config/settings.json` define which parts run. Do not reactivate disabled governance parts unless explicitly directed by the owner.

## Working in this repository

- This is `Sieve_Core/` inside `weyaisoft-workspace`. Work in a branch or worktree. Do not reset or rewrite `main`.
- Install/build/test from `Sieve_Core/`: `npm install`, `npm run build`, `npm test`.
- `packages/core/launch.js` starts the last sealed build; a source edit must be built before an installed hook uses it.
- Sieve keeps local state under `.sieve/state/`. Never delete or rewrite historical state, SemAtlas maps, change records or visual captures as part of a refactor.
- The Sieve visual module may be used for evidence and comparisons, not to prevent an agent from finishing a turn.
- A blocked action from the native host/security policy is a separate concern; do not try to bypass native permissions.

## Agent autonomy

Implement tasks, fix tests, update code and commit within the work the owner has already delegated. Sieve does not require `confirm 1`, `confirm 2`, or a read-back before each change. Ask about genuinely ambiguous requirements or destructive actions outside the assigned scope, not ordinary engineering decisions.

Report actual test outcomes; never claim verification that was not run. Preserve the existing record and schema formats during extraction and test real compaction, code movement and visual comparisons.

The previous governance-focused instructions are available in Git history. They are not active instructions for this profile.
