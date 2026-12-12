---
name: workflow
description: Use whenever a change is briefed, built, reviewed, handed back or merged in this repository, including small ones. Load it before writing a brief or delegating to an implementor, when picking up a branch as reviewer-fixer, before the final review and merge, and before you say any work is done or finished.
---
# Workflow

Shared coordination: read the [monorepo orchestration procedure](../../../../.agents/skills/orchestration/SKILL.md). The project-specific roles, providers and review sequence below remain in force.

**Done means the owner can see and use it.** Updated records, passing tests and an open PR are evidence on the way
there, not the finish. Agents that treated them as the finish produced weeks of records and no features. Before
calling anything done, ask: if the owner opened it now, would it work the way the brief said?

## Roles

- **Orchestrator** (the main session): writes the brief, sizes the review (below), picks the implementor role from
  `agents.json`, does the final review and merges.
- **Implementor**: builds on a branch and hands over proof with it.
- **Reviewer-fixers A and B**: review the branch and fix their own findings, so each needs write access (its own
  worktree).

## The brief

The implementor starts cold, so the brief must stand alone. State the problem and the outcome, not the solution:
an implementor told what to type cannot notice that the plan is wrong.

```
Why: the problem, who it hurts, and the outcome wanted.
Firm requirements: the few things that must hold.
In my opinion: how the orchestrator would approach it. A steer the implementor may overrule, with a reason.
Stop when: the condition that ends the work, as the owner would observe it.
```

Add the repo, branch, base, files other agents own, and the review size (below).

## Handover

The implementor hands over the branch, head SHA and proof: scoped test output (see the `testing-evaluating` skill) and, for
anything visible, screenshots or captures of the changed view. Say what was not checked and why.

**Screenshots.** Implementors, reviewers and testers take every screenshot with `app/shots.mjs` (app/README.md,
Screenshots): it builds and serves the app or uses a running CAS, drives hidden headless Chrome through pages, clicks,
keys and waits, and removes its temp files even when stopped or killed. Never write your own script that builds the
app or launches a browser: those left gigabytes of folders in the Windows temp folder (issue 660). If the tool can't
do a step you need, add it to the tool.

## Failure log

When building on the platform hits something a capsule, schema, catalogue, the compiler or the code that draws or
runs capsules couldn't express, do or got wrong, the build stops there and the fix is made at that level (BRN-0126).
The fix's branch adds an entry to `packages/cas/failures.yaml`: its class, what failed, the fix (`PR <n>: how`) and
the regression test or valid and refused examples it left. Open entries name no fix yet. The classes:

- `wrong_capsule`: a capsule or shipped document was wrong.
- `schema_gap`: a schema or catalogue couldn't express the need.
- `compiler_fault`: capc got it wrong.
- `platform_code`: the code that draws or runs capsules (the renderer in `app/src`, the runtime, the store and
  Convex code, the agent tool) couldn't do what a capsule asked. Its `concerns` names the code file.

`python -B scripts/failure_log.py` checks the log against `templates/schemas/failure-log.schema.json`. The pre-push
hook refuses a `fix/` branch, or a commit whose message says it fixes something (a subject starting "Fix", or "fixes
#N"; on a `feat/` branch only "fixes #N", since its own Fix commits are review work), that changes the schemas,
catalogue, compiler or that code (not their tests or fixtures) without changing the log. A fix that isn't a platform
failure says `Failure-log: none, <why>` in a commit message. Test flakes and tooling fixes aren't platform failures.

## Review loop

Every review costs a full pass, and a reviewer asked to find problems always finds something, so the review is sized
to what the change can break. The orchestrator picks the size in the brief:

- **Trivial** (docs, comments, copy, a config value, a one-line fix with an obvious check): no reviewer. The
  orchestrator's final review is the review.
- **Normal** (everything else that is not tagged below): reviewer **A** reviews the whole diff from the base, follows
  changed code into callers and checks it against the brief. A fixes what it finds and commits, or answers exactly
  `Clean`. If A's fixes change behaviour (more than a test, comment or rename), reviewer **B** reviews only A's fix
  commits, once. Then the branch goes to the orchestrator.
- **Security, permissions or data loss**: A reviews the whole diff, and while fixes keep happening A and B alternate,
  each reviewing the branch including the other's fixes. One handoff is one loop (A->B is 1, A->B->A is 2); at most
  5 loops (6 reviews). At the limit the branch goes to the orchestrator with the open findings.

1. **Models.** A and B both use the preset's review role in `agents.json` (Opus 5.5 high in the claude and mixed
   presets), the same models for the whole review.
2. **What gets fixed.** Critical and security findings and ordinary bugs are fixed in the review. Edge cases and
   nice-to-haves become GitHub issues labelled `triage`. Nothing merges past an open critical or security finding.
3. **How.** Make the smallest fix; prefer deleting or narrowing code over adding a lock, cache, helper or option.
   A fix for a real bug adds one regression test. Never grow the diff, or agree with a finding, just to end the review.
4. **The reviewer brief is fixed.** The orchestrator fills in the slots and adds only housekeeping (test commands,
   commit identity, push and merge rules), in particular no list of scenarios to hunt for: a reviewer told where to
   look finds edge cases there and fixes them.

```
Review <PR URL>, branch <branch>, worktree <path>, as reviewer <A|B>, review size <normal|security>, loop <n>.
Scope: <the whole diff from the base | A's fix commits <SHAs>>.
Purpose: <one line from the implementor brief>.
Ledger so far: <ledger, or none>.
Fix critical bugs, ordinary bugs someone hits in normal use, and security holes an attacker this change must stop
could use. Everything else is an edge case or nice-to-have: list it as triage, don't fix it. Smallest fix, one
regression test per real bug, tests scoped to the change. Reply exactly Clean if nothing qualifies, else the ledger.
```

The **findings ledger** travels with each handoff, so settled points are not raised again:

```
L1 bug      src/sync.ts:88   retry loses the cursor          -> fixed a1b2c3d
L2 triage   src/sync.ts:140  slow on 10k rows                -> issue #52
L3 security api/auth.py:31   token logged on failure         -> open
L4 bug      ui/list.tsx:12   empty state crashes             -> disputed: guarded at list.tsx:9
```

Keep the ids stable. Each reviewer marks every earlier entry resolved or still open, and reopens a settled point only
when new code changed it.

## Final review and merge (orchestrator)

- Read the full diff against the brief.
- Anything visible (a page, UI, CLI output, a report): run it and look at it yourself, on screen and in the browser,
  at desktop size (phone widths only when the brief includes a phone app). An implementor's screenshot is
  evidence, not your own look.
- Check the stop condition as the owner would meet it, then merge.
- After merging, make it live where the owner uses it (deployed, installed, restarted), or say plainly which step
  remains and who does it.

## Handing back

Before the final reply of a turn:

- Do promised work now, or name the concrete blocker. Leave no "I'll..." behind.
- Claim only checks that ran this session, quoting their result.
- Commit changes or name the uncommitted ones.
- Say what is done, running and left, and whether it is local, committed, pushed, merged or live.

The Fleet completion check enforces the first three at turn end.
