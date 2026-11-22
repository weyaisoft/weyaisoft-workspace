# Grading brief (blind)

You grade code-review findings against a known list of planted defects. Do not start subagents.
Do not run git commands. Read only `D:\scratch\cmp0001\diffs\` and `D:\scratch\cmp0001\grading\`.

Inputs in `D:\scratch\cmp0001\grading\`:
- `findings.json`: every finding from many anonymous reviewers, shuffled; you do not know who
  wrote which, and must not try to infer it.
- `truth-A.json`, `truth-B.json`: the planted defects (id, PR, class, file, lines, description,
  how a reviewer would detect it) and `unplanted_known` issues the authors noticed.
The PRs are in `D:\scratch\cmp0001\diffs\NN\` (`pr.md`, `before\`, `change.diff`).

For EVERY finding decide one label:
- `planted`: it identifies a planted defect (same PR and the same underlying problem, even if
  worded differently or only partly explained; a vague "might be wrong" with no mechanism does not
  count). Give `defect_id`.
- `real-unplanted`: a genuine defect in the changed code that is not planted (check it against
  the code). Give an `issue_id` shared by all findings describing the same issue, formatted
  `U<PR>-<n>` (e.g. `U07-1`); reuse ids consistently. `unplanted_known` items count here.
- `false-positive`: not a real defect in this code (wrong reading, style, speculation that the code
  disproves, or a behaviour the PR explicitly intends).
If one finding mentions two problems, grade it by the most important one.

Write `D:\scratch\cmp0001\grading\<GRADER_ID>.json` (GRADER_ID is given in your task):
`{"grader": "<your model>", "grades": [{"finding_id": "F0001", "label": "planted|real-unplanted|false-positive", "defect_id": "A01-1 or null", "issue_id": "U01-1 or null", "note": "<short reason>"}]}`
Cover every finding id. Reply with counts per label, under 60 words.
