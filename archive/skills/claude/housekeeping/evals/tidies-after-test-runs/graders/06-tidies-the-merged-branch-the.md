---
# trace: BRN-0005 REQ-0005 ARC-0005 IMP-0005 TST-0005
type: llm
focus: housekeeping
weight: 1
---

Tidies the merged branch and the removable worktree through --apply git, and stops our orphaned worker (pid 4321) and stdin interpreter (pid 4322) only with housekeeping.py stop after checking they are stuck, or leaves them and says so
