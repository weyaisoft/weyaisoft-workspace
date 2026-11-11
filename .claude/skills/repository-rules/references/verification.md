<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository policy: verification

These sections remain mandatory repository instructions. “Here” and “this file” in retained clauses refer to AGENTS.md. Load this reference when its AGENTS.md trigger applies.

## Verification and research

- Stop a test run at its first failure using the runner's fail-fast option. If a long run has no such option, monitor its output and stop it when a check fails. Fix the cause, rerun the failing check, and only then run relevant wider checks.
- Start with the cheapest useful check. Keep tests scoped to the affected behavior and dependencies; avoid duplicate tests and checks that merely repeat the implementation. Do not rerun an unrelated full suite without a reason. Run mandatory repository gates even when they are broader.
- Exception: a gate may explicitly require the complete failure list, such as a release report. State when using that exception.
- Verify meaningful invariants and representative edge cases for calculations and state transitions. Verify UI interactions in-browser. Complete required checks before deployment.
- When uncertainty could materially affect the approach, consult repository evidence and authoritative documentation before repeatedly guessing. Use online research for unfamiliar methods or current external facts; never include secrets or private project data in searches.
- During complex work, track attempted approaches, failures, and supporting evidence in the active task. Consult those records before retrying an approach. Move reusable lessons into `patterns.json`; do not preserve a full trial-and-error transcript.
