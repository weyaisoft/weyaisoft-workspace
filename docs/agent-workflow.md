# Shared repository workflow

Author: gpt-6.1-sol, on behalf of Owner/Author.

[Root AGENTS.md](../AGENTS.md) owns shared obligations. This guide owns the common command procedure; project instructions own domain rules, branch prefixes, test/build commands, canonical records and explicit exceptions. Current Owner/session authorization governs the work.

## Branch to completion

1. Check the directory, branch, worktrees, staged paths, existing remote and current project scope. Preserve active work.
2. Fetch origin. Create a task branch from origin/main in a dedicated worktree. Use the project prefix; cross-project maintenance uses a clear maintenance prefix or the initiating project's scoped branch. The primary checkout remains on main.
3. Work inside the correct project directory, or the worktree root for authorized cross-project maintenance. Use the project's existing schemas, record editor and verification commands.
4. Review the exact staged diff and message, run the relevant checks and verify the effective public-content patterns. Commit only authorized paths with approved attribution.
5. Inspect the full outgoing range, push the branch to origin and open a PR against main. Check the existing working transport/integration before declaring an access blocker; do not persist a remote change merely to select it.
6. Review the whole PR and changed consumers, account for current main and resolve blocking findings. Preserve the project's staffing/review policy; identify self-review honestly.
7. Merge ready approved work with a merge commit. Do not wait for another permission to complete an already authorized operation.
8. Confirm the branch head is merged and the worktree is clean and unused, remove the owned topic worktree/local and remote branches, then pull --ff-only in the clean primary checkout. Preserve active service dependencies until safely relocated and verified.

No release/tag/package publication, force-push or history rewrite is implied.

## Current project differences

| Project | Policy retained locally |
|---|---|
| Capsuleer | Capsule/compiler/UI practices, project models and risk-based reviewer arrangement. |
| E-Profiles | Domain evidence/attribution procedures and required separate-agent review. |
| Evo Auth | Auth-specific environment/commands, configured role/provider choices and lane/review arrangement. |
| Sieve Core | Existing project hook runtime, local model access and strict scoped-test/full-run instructions. |
| Sieve Harness | Explicit delegation authorization, private transcript retention, model-agnostic instructions and no new enforcement. |
| Synapse HUD | HUD/VM practices, configured roles/review arrangement and strict scoped-test/full-run instructions. |

Shared skills do not override these restrictions. Existing agents.json files remain authoritative for the profiles they actually configure; this migration changes no role bindings, quotas or providers.

## Instruction and skill loading

Root AGENTS.md is the common source. The tracked root CLAUDE.md imports it. Project entry points also identify the common source, preserving local instructions and host adapters.

The post-checkout hook retains project setup launch behavior and prepares an ignored .claude/project-instructions.md, missing project settings and skill-discovery adapters. It no longer assumes root CLAUDE.md must be absent. Existing settings and user files are preserved. Skills resolve original maintained sources rather than copying procedural bodies.

For an existing worktree, run python3 -B scripts/prepare_agent_session.py --project <project> from its root to create missing adapters without overwriting existing files. Start from the project directory or follow the generated project-selection file. Unrecognized checkout paths do not guess a project.

Before pulling the first migration into a checkout with an ignored root CLAUDE.md, inspect that file. Preserve custom work and relocate the old generated project selection if needed; the root CLAUDE.md is now tracked. Do not overwrite a custom ignored wrapper blindly.

Loading checks establish source resolution and generated metadata. They do not prove that every host/agent obeys the guidance; report that distinction.

## Cleanup and evidence

Use the shared cleanup skill throughout work, not only at merge. Retain the evidence needed by the project's reproducibility/privacy policy and dispose of temporary scaffolding separately. Explain retained operational dependencies and the condition for removal. Do not blanket-delete ignored directories or unrelated work.

## Provenance and scope

The common procedures consolidate inspected guidance from Evo Auth, Synapse HUD, Capsuleer, E-Profiles and Sieve Core, plus the approved Sieve_Harness comparison. Historical conversation examples, fixed model selections and project-specific helper commands were not copied into the common policy. This is instruction/procedure unification, not installation of a new policy engine.
