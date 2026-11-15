---
name: memory-file
description: Use when writing a memory or decisions file - MEMORY.md, memory.json, decisions.json or a memory folder. Says what belongs there (durable decisions and corrections the owner agreed, tests he ran, what you installed, recorded where later sessions will see and use them) and what does not (ports, counts, task ids and other values that change, memories he did not ask for), with real incidents of each mistake. Not for the memory command itself (fleet-memory).
---

Parent: fleet-memory (a global skill).

# Writing to memory

- **Durable decisions only.** Ports, counts, task ids and anything else that changes do not go in memory.
- **What the owner agreed**, not memories he did not ask for.
- **Record a correction, a test he ran or something you installed** where later sessions will see it, and use it:
  a recorded fact that is ignored is the same failure.

## Correct and incorrect

**Stored values that change** (3 bad)
- Incorrect: stored ports, counts and task ids as memories; added a memory the owner had not
  asked for.
- Correct: decisions and corrections only.

**Did not record, or ignored the record** (4 bad, 2 good)
- Incorrect: quoted the 30 ms engine figure again after it was shown not to apply; treated the XTX as
  limited to light work about the tenth time after correction; listed Google sign-in as unchecked after
  the owner had tested it with two accounts; forgot it had recommended and installed the software in
  use.
- Correct: after the repo correction, saved a note so later sessions check before writing to a repo; saved
  the corrected quiz design as a project preference.
