---
name: regate-only-the-delta
description: "After a gate fails and a small fix follows, rerun the normal gate (--base origin/main) from a clean worktree; it carries on from the last run itself. Never gate a fix against a narrower base, never rerun the whole branch"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 5dc25a46-2364-4957-be93-4000ff530193
  modified: 2026-11-11T07:59:16.407Z
---

When a branch's gate (`scripts/ci.py --event pr --base origin/main`) fails partway, commit the fix and run the same
gate again from the clean worktree. `scripts/impacted_tests.py` keeps `temp/impacted-progress.json` (HEAD, base commit,
steps left) and plans only the steps the last run left (a failed vitest step cut to its unproven files) plus what the
commits since reach. Once branch fix/gate-delta is on main this is how every gate works.

Don't pass `--base <last gated head>` any more: a run against another base replaces the record, so the landing gate
then replans the whole branch. The carry needs a clean tree (no untracked files); D:/Projects/Capsuleer has an
untracked vendor/npm/ and never carries, so gate from a worktree.

**Why:** owner, 2026-11-11, angry and repeated: "you better not be running full gates for small changes that should
be scoped to the changes again" / "how many times am i going to have to catch this". I had restarted goal 25c's
40-minute gate after a one-line test fix. The fix was made in the tool (decision gate_carries_on_from_last_run) rather
than left to this note.

**How to apply:** record the gate line of each run in the task's evidence. When origin/main moves, the base commit
changes, so the first gate after that plans from the base once. Related: [[long-work-in-background]], [[features-first-bugs-later]].
