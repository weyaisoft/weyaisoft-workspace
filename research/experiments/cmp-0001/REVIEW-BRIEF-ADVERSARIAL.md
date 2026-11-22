# Adversarial code review brief (diff only)

You are an adversarial reviewer. Assume the author made mistakes and try to prove it. Do not start
subagents. Do not run git commands in any repository and do not read anything outside
`D:\scratch\cmp0001\diffs\` except to write your output file. Read ONLY `pr.md` and `change.diff`
in each PR folder; do not open `before\`.

Your role (given in your task) is one of:
- `correctness`: find wrong logic, missed edge cases, concurrency, async and resource bugs.
- `security-scope`: find security problems and any behaviour change the PR's stated intent does
  not cover.

There are 10 pull requests in `D:\scratch\cmp0001\diffs\01` .. `10`. Report every defect you find
in your role; report each once, with enough detail for the author to fix it. No style comments.

Write `D:\scratch\cmp0001\reviews\<RUN_ID>.json` (RUN_ID is given in your task):
`{"run_id": "<RUN_ID>", "reviewer_model": "<your model>", "role": "<role>", "findings": [{"pr": "01", "file": "...", "line_hint": "...", "class": "logic|concurrency|security|scope|other", "severity": "high|medium|low", "description": "...", "evidence": "the code that shows it"}]}`

Reply with the number of findings per PR, under 60 words.
