---
name: implementation-commit
description: Use when committing a change with git commit. Says to commit only what was asked (no added features, rules, columns, size or design changes), in the layout and form the owner specified, to say what changed, and to prove a reviewer's fix with a scoped test, with real incidents of each. Not for the hand-off note in project memory (fleet-memory).
---

Parent: implementation. Shared: also draws on reviewing and fleet-ui.

# Before the commit

- **Only what was asked.** A request to remove a column removes that column. No new features, rules, caps, commands
  or size changes he did not ask for.
- **The layout and design he specified.** No design choices he has not authorised; build the heading, icons and
  layout he named, and check it looks right.
- **Say what changed** in the commit message and the hand-back, including anything beyond the request.
- **A reviewer's fix** is proven with a scoped regression test before it is committed.

## Correct and incorrect

**Changed things nobody asked for** (7 bad)
- Incorrect: removed the P&L column and added another; added a "steward" feature; added a
  rule capping buying; changed every command and how repos are made; resized the monitor
  bar and broke the owner's layout; added strategy rules without saying so.
- Correct: the requested change only, and say what changed.

**Design choices the owner had not authorised** (3 bad, 1 good)
- Incorrect: changed the carousel scaling and headline unasked; filters that looked terrible instead of
  the small icons asked for; a separator like a progress bar and no heading.
- Correct: reworked the filters to small icons as asked, "much better and cleaner".

**Reviewer fixes proven before commit** (2 good)
- Correct: reviewer A fixed the doubled matcher and reran the installer tests; showed the L3 fix had a
  gap and fixed it.
