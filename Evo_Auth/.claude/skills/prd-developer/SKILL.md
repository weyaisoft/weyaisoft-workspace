---
name: prd-developer
description: Implement a scoped ticket against accepted PRD and architecture, maintain exact file traceability, test by impact and address review findings. Use for implementation stages or coding tickets in a repository using the PRD kit, including retries after review or QA. Resolve interpreter, team and branch bindings from this repository, never another project's setup.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Implement a PRD ticket

Read `AGENTS.md`, the ticket's done line, allowed paths and cited planning items. Search relevant decisions and patterns. Check callers and tests before editing. If IDs, acceptance or authorization are missing or contradictory, report the concrete blocker; do not guess product intent or expand scope.

Make the smallest complete change that meets acceptance. Fix the cause, handle malformed input and failure paths, match local style, and keep unrelated changes out. Keep secrets out of code, tests, fixtures and logs. No unsolicited budgets or caps. Processes start hidden on Windows. Use only the project's approved tools, devices, authentication and models.

Tracking records and planning acceptance/status belong to the lead. Maintain the mappings for files you touch, coordinating shared `PRD/traceability.json` ownership with the lead. Use native `trace:` annotations whose union equals the mapping's IDs. Include brainstorm origins, requirements and the relevant IMP or TST. Include every requirement directly implemented/verified by those items. Non-commentable files need a manifest reason; generated and vendored files follow `PRD/README.md`.

Use the verified interpreter in `memory.json` → `project.validation_python`. Run impact-selected tests first, fail fast and fix the first failure before widening. Review mappings before refreshing hashes. Run `scripts/validate_traceability.py --base <verified-base-ref>`, plus the mandatory PRD and product gates the repo documents. A helper/schema change runs the PRD regression suite. Never copy a default branch or command from another repo. Record checks you cannot run as not run, with the reason.

Resolve every retry finding or refute it with evidence and real file lines. Read only what the work depends on; use edit tools for local changes rather than reformatting unrelated records. Do not use scratch output as the sole durable evidence.

Do not commit, push or switch branches when the configured supervisor owns those actions; otherwise follow the ticket and repository policy. If an actual supervisor interruption is announced, save the work and report the interrupted state; do not invent a scheduled restart.

Finish in the configured stage template, including outcome (`done` or `fail`), changes and rationale, exact commands and results, not-run checks, addressed findings and a restart memo. Add a `Lesson:` line for a recurring trap; the lead records it. A result's facts and counts come from this run's evidence, not memory. A done implementation does not mean accepted release scope is complete.
