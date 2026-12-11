---
name: github-push-run-off
description: "owner 2026-11-09 - no long unscoped CI; GitHub's whole-suite push run is off and its failures are never \"main red\""
metadata:
  node_type: memory
  type: feedback
  originSessionId: 5dc25a46-2364-4957-be93-4000ff530193
  modified: 2026-11-09T19:20:42.276Z
---

owner, 2026-11-09: long-running, unscoped CI was supposed to be off after the audit. The GitHub push run (whole
suite after every merge, 1.5 to 2+ hours) was removed (decision `no_github_push_run`). He was frustrated it had to be
raised again ("not this again").

**Why:** an earlier session logged a decision to keep it as "information only", and this session then spent time
chasing its out-of-memory crash as a red main.
**How to apply:** never re-add a whole-suite run on GitHub or treat a whole-suite result as main red; merges gate on
`scripts/ci.py --event pr` and the validator. Test-infra issues from long runs go on PRD/triage.md. See
[[features-first-bugs-later]] and [[check-owner-decisions-before-changing]].
