# Root unification acceptance

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0086 approves the obvious common migration from BRN-0085. REQ-0019/ARC-0008 define the boundary; IMP-0017 and TST-0007 track implementation and scoped checks. This change concerns repository development instructions, not harness runtime behavior.

## Delivered

- Root AGENTS.md owns common obligations and skill routing; root CLAUDE.md imports it, and the README points to the common workflow.
- Nine maintained skills cover research, testing/evaluation, implementation, review, debugging, schemas, planning, coordination and cleanup. Eight procedural families replace 48 duplicated bodies across three projects and both existing skill surfaces. Local workflow skills link shared coordination while retaining their roles/review policies.
- All six project CLAUDE entry points import the common source. Existing project AGENTS files reference it, and Sieve_Harness's local file retains its project-specific planning, privacy, contract and delegation rules instead of repeating the full shared workflow.
- Root post-checkout initialization uses a small standard-library preparation helper. A tracked root wrapper no longer suppresses project selection/settings/skill preparation. Project setup launch behavior remains present. Missing settings are rebased to the project directory; existing files are preserved.
- Generated skill metadata links original maintained sources. Current-worktree preparation created ten missing session files, and all nine generated skill references resolve to existing sources. These generated files remain ignored and are actively used for the session; they are not committed procedural copies.

## Checks and evidence

Executed scoped commands:

```sh
python3 -B scripts/test_agent_policy.py -f
python3 -B scripts/test_public_content.py -f
```

Ten policy/loading tests and six existing public-content tests passed. Policy tests create disposable synthetic Git repositories and real linked worktrees, exercise the actual post-checkout hook and preparation CLI, and remove fixtures through registered cleanup.

The tracked-root-wrapper regression was also executed against the previous hook from origin/main: it failed the settings-preparation assertion as expected, without unrelated test errors. The updated hook passes that same assertion. An initial setup-launch fixture failed because it invoked the hook from an unrecognized directory; the fixture was corrected to create a real project-shaped worktree, preserving the setup assertions. That was a test-design correction, not a relaxed production check.

Checked cases include root and project source resolution; both local skill surfaces pointing to one shared body; shared and project-specific generated skill discovery; setup with and without project settings; preserved existing settings/selection/skill files; unrecognized worktrees; non-initial checkouts; invalid project paths; and rejected output through an external directory symlink.

The actual worktree preparation CLI was run for Sieve_Harness, and its generated references were read and resolved. Eleven maintained root policy/procedure documents had their local links checked. The adapter consumer also parsed all 92 current project skill metadata files across the three migrated Claude surfaces. Current role/model and Fleet project configuration files have no diff. No product test suite, model benchmark or new agent run was needed for this instruction migration.

## Preserved boundaries and limits

Project staffing, provider/model/effort choices, review independence/sequences, stricter test-run restrictions, explicit retention and build/runtime commands remain local. Existing role files, Fleet configuration, project hook settings, authentication and remotes are unchanged. No automatic delegation, new concurrency cap, stop gate or policy service was enabled.

The checks establish source and metadata loading behavior on the exercised Git/Python environment; they do not establish that every host/agent obeys the guidance or that productivity improved. Other operating systems/hosts and already-running sessions were not behaviorally evaluated. Existing user metadata is preserved; read the project entry point directly if custom metadata intentionally selects another source. Before a first update into a checkout with an old ignored root CLAUDE.md, inspect and preserve custom content as documented in the shared workflow.

[PR 6](https://github.com/weyaisoft/weyaisoft-workspace/pull/6) is the authoritative publication/merge record. Review is by the executing agent; no independent review is claimed. The current worktree remains active for this thread and the user-requested progress monitor; it is eligible for removal when those uses are released or relocated and verified. Private retained evidence and the explicitly archived history are not migration scratch.
