---
name: testing-evaluating-merge
description: Use when merging - git merge, gh pr merge or the GitHub merge tool - and before a push that publishes a merge. Says what must hold first (the tests that assert the behaviour changed, and the changed keys or values in fixtures and data, have run and passed; checks are green) and what to say (the real git consequence, such as another checkout's commits going out), with real incidents of each mistake. Not for removing the branch and worktree afterwards (cleanup).
---

Parent: testing-evaluating. Shared: also draws on workflow.

# Before merging

1. **Run the tests that assert what the change touches**: the named tests of the behaviour changed and, for a
   changed fixture, data file or schema example, the tests that assert the changed key or value. A file every test
   loads does not put every test in scope. Not only the new tests, and not the whole suite.
2. **Merge only after those and the checks pass.**
3. **Say the real git consequence** before a push or merge: what else it publishes, what it overwrites.
4. **A workaround is checked before it is relied on**: a push through another route is compared with the local
   branch, tree hash for tree hash.
5. **Commit each finished unit on a branch** so work does not pile up uncommitted.

## Correct and incorrect

**Merged with tests failing on main** (17 bad)
- Incorrect: a data change set float_y to 470 while float-move.test.tsx still expected 260; the world
  loader missed the schema examples, so two store tests failed; an ABI test failed on a stale prebuilt
  module; three owner-rule tests failed on Linux; an installer test broke on main.
- Correct: before merging, run the tests that assert the changed behaviour and the changed keys and values in
  fixtures and data.

**Merged early, or left work uncommitted** (2 bad)
- Incorrect: merged the map art fix before its test had run; left 26 modified and 3,570 untracked files
  and six stashes in a worktree.
- Correct: merge after checks pass; commit each finished unit.

**Said the consequence, verified the workaround** (2 good)
- Correct: warned that pushing the merge branch would also publish another checkout's commit; with a
  read-only key, pushed through the GitHub connector and compared the pushed tree hash with the local branch before
  merging.
