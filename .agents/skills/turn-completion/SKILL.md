---
name: turn-completion
description: Use before the final reply of a turn that changed files, ran checks or promised work, and whenever the Fleet completion check blocks stopping.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Finish the turn

Before the final reply:

- Do promised and authorised work now, or name the concrete blocker. No "I'll ..." left in the reply.
- Claim only checks that ran this turn, from their actual output. Say which tests ran.
- Name changes left uncommitted, or commit them.
- Say what is done, running and left, then one concrete recommendation with its reason. If nothing more is
  warranted, say so.

The Fleet completion check enforces the first three once per turn. It reads the reply, the turn's tool calls and
`git status`; it never needs a review file.
