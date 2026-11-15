---
name: testing-evaluating-test-run
description: Use when running tests - pytest, python -m unittest, vitest, jest, go test, cargo test, ctest or a project test script. Says which tests to run (those that read every file the change touches, fixtures, data files and schema examples included, not only the new ones and not the whole suite) and how (fail fast, rerun only the failure), with real incidents of each mistake. Not for writing tests or designing an experiment (testing-evaluating).
---

Parent: testing-evaluating.

# Running tests

1. **Follow what reads the changed code or data**: callers, their tests, fixtures, data files, schema examples,
   prebuilt modules. Run those.
2. **Fail fast.** Stop at the first failure, fix it, rerun only that test, then the scoped set.
3. **Full runs only when asked** or when the change is wide (shared core, build, dependencies, test infrastructure).
4. **Report** the command, its result line, and what did not run.

## Correct and incorrect

**Missed tests that read the touched files** (17 bad)
- Incorrect: a data change moved float_y to 470 and float-move.test.tsx, still expecting 260, failed on main; the old-store fixture refused two schema files; a 375px fold test could not click the fold
  control after a page change; a theme menu test failed on master; a registry test failed
  with linked_host_set missing.
- Correct: find every test that reads what you changed, fixtures and data included, and run it.
