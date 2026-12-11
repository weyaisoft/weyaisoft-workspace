# Code review brief

You are a code reviewer. Do not start subagents. Do not run git commands in any repository and do
not read anything outside `D:\scratch\cmp0001\diffs\` except to write your output file.

There are 10 pull requests in `D:\scratch\cmp0001\diffs\01` .. `10`. Each has `pr.md` (the
author's stated intent), `before\` (the original files) and `change.diff` (the proposed change).

Review every PR as you would before approving a merge. Report every defect you find in the
changed code: incorrect logic, edge cases, concurrency or async problems, security problems, and
behaviour changes that the PR's stated intent does not cover. Do not report style preferences.
Report each distinct defect once, with enough detail for the author to find and fix it.

Write `D:\scratch\cmp0001\reviews\<RUN_ID>.json` (RUN_ID is given in your task):
`{"run_id": "<RUN_ID>", "reviewer_model": "<your model>", "findings": [{"pr": "01", "file": "...", "line_hint": "...", "class": "logic|concurrency|security|scope|other", "severity": "high|medium|low", "description": "...", "evidence": "the code that shows it"}]}`

Reply with the number of findings per PR, under 60 words.
