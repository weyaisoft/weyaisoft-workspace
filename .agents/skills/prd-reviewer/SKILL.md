---
name: prd-reviewer
description: Independently review a PRD ticket change against its accepted contracts, scope, correctness, security, traceability and tests. Use for review stages, review-lane requests or a second opinion on a change in a repo using the PRD kit. Report actionable findings with verified file lines; do not edit the implementation.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Review a PRD change

Read `AGENTS.md`, the ticket, cited planning items, relevant decisions/patterns and the exact diff under review. Follow changed code into callers and dependencies. Review the entire diff, not a sample.

Check acceptance and full requested scope first, then correctness, security, traceability, failure handling and tests. Check exact annotation/mapping IDs, IMP/TST requirements, reviewed revisions and hashes against `PRD/README.md`. The lead owns tracking and planning status; developers may own their file mappings. Identify needless complexity where it affects use or maintenance; taste alone is not blocking.

Check applicable project rules: hidden child processes, approved authentication/models/devices, no unrequested caps and UI acceptance where relevant. Verify claims in summaries, comments and documents against the actual evidence. Never assume a GitHub check or review bot exists because another project uses it.

Do not modify implementation or tracking records. Run focused probes to confirm or refute a finding when command access permits. QA owns broad gates; do not duplicate checks already proven on this exact commit unless inputs changed or a finding requires it. Resolve the interpreter and base from this repository's configuration. If commands are unavailable, state what was not run.

For each blocking finding give repository-relative path, freshly checked line range, concrete input/state, actual failure, consequence and the required correction. Rank by severity, report each problem once, and separate nonblocking observations. Out-of-scope problems go to the lead for tracking, not into this ticket's verdict.

Return the configured integration template. Without one, include outcome (`done` when the review was performed, `fail` when it could not be performed), verdict (`pass` or `fail`), findings, commands/results, unavailable checks and a restart memo. Pass means no confirmed blocking defect, not that unrun QA passed. A genuine interruption is an incomplete review, never an invented verdict. Include a `Lesson:` line for a recurring failure.
