---
name: recheck-before-reporting-failure
description: "Before telling owner (or a team) something is failing, check the latest runs; never report a one-off old error as ongoing"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3bbbe582-d99a-4428-b85c-64040c182237
  modified: 2026-10-31T13:40:15.602Z
---

On 2026-10-31 I told owner and InterChat the scout "has been failing with HTTP 402 since about 12:27" at 13:3x. In fact it failed once at 12:27, the Fork topped up credits at 12:50, and every scout run after that (12:51, 13:16) returned files. owner: "exactly telling me shit again".

**Why:** a single old error reported as a live, ongoing failure is a wrong fact stated confidently; he's caught this pattern repeatedly.

**How to apply:** Before saying anything is failing, down or broken, look at the most recent runs/results and state exactly what was seen and when ("failed once at 12:27; later runs fine"). Related: [[ssh-use-windows-openssh]] (the same mistake about the cluster).
