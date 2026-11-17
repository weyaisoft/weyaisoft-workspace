---
name: testing-evaluating-test-run
description: Use when running tests - pytest, python -m unittest, vitest, jest, go test, cargo test, ctest or a project test script. Says which tests to run (the named tests that assert the behaviour changed and, for a changed fixture, data file or schema example, the tests that assert the changed key or value; a file every test loads does not put every test in scope; not only the new ones and not the whole suite) and how (fail fast, rerun only the failure), with real incidents of each mistake. Not for writing tests or designing an experiment (testing-evaluating).
---

Parent: testing-evaluating.

# Running tests

1. **Pick by the behaviour changed.** Run the named tests that assert the behaviour you changed, your new tests
   included. For a changed fixture, data file or schema example, search the tests for the key, field or value you
   changed and run the ones that assert it. A file every test loads (seed data, a shared fixture, a conftest) does
   not put every test in scope.
2. **If the scoped set still comes to most of the suite,** say so and ask before running it.
3. **Fail fast.** Stop at the first failure, fix it, rerun only that test, then the scoped set.
4. **Full runs only when asked** or when the change is wide (shared core, build, dependencies, test infrastructure).
   Where the project's rules allow wide or full runs only when the owner asks, the wide-change exception does not
   apply: ask first. While the project's testing mode is scoped (the owner's `/testing --scoped`, or
   `FLEET_TESTS_BY_NAME=on` in its `.env`), the hook refuses any unittest or pytest run that does not name each
   test; only the owner's `/testing --full` lets a wider run through. Never set the mode yourself.
5. **Report** the command, its result line, and what did not run.

## Correct and incorrect

**Missed tests that read the touched files** (17 bad)
- Incorrect: a data change moved float_y to 470 and float-move.test.tsx, still expecting 260, failed on main; the old-store fixture refused two schema files; a 375px fold test could not click the fold
  control after a page change; a theme menu test failed on master; a registry test failed
  with linked_host_set missing.
- Correct: search the tests for what you changed (the behaviour, and the key or value in a fixture or data file)
  and run the ones that assert it.
