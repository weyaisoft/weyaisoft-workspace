<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository policy: records

These sections remain mandatory repository instructions. “Here” and “this file” in retained clauses refer to AGENTS.md. Load this reference when its AGENTS.md trigger applies.

## Task tracking and completion

- Record substantive requested changes and unresolved commitments in `memory.json` under `active_tasks`. New messages usually add to or steer the active task; they do not erase it unless the user cancels or replaces it.
- Use task statuses `open`, `in_progress`, `blocked`, and `verified`. Each task should have a stable ID, a concrete outcome, an acceptance check, and references to evidence or blockers.
- A plan, code change, build, or deployment verifies only what it actually demonstrates. Mark the task verified when evidence meets its acceptance check. For a documentation-only task, reviewing the saved content may be sufficient.
- Before feature implementation for a release, complete its accepted PRD and architecture with user behavior, system boundaries, failure handling and acceptance checks. Use a bounded feasibility spike to resolve a specific uncertainty when needed, then revise the documents before building the product against them. Keep the implementation plan and trace links current as the design changes.
- A spike, prototype, or vertical slice proves only its stated scope. Do not call the first release complete until its accepted scope and linked checks pass in every required deployment profile and supported host. The first release must be useful through working capabilities and real data, not a facade of placeholders. Do not call the product finished when the first release ships; keep accepted later capabilities and unresolved work visible with their IDs and statuses. Change release scope explicitly through the planning revisions, not by relabelling a partial build.
- For substantive changes, record relevant evidence such as test results, API observations, screenshots, saved artifacts, or the process/deployment version tested. State unavailable checks plainly.
- Before the final update, compare the request with the task record. State what is verified and what remains. Do not describe unfinished work as ready.
- Report blockers with the evidence and next action needed to resolve them. Continue independent authorized work instead of repeating generic disclaimers.
- Move completed task outcomes into `changelog.json` and remove them from `active_tasks` once their useful context and evidence are retained. Keep durable decisions and reusable lessons in their designated files.


## Planning IDs, revisions, and traceability

- Follow `PRD/README.md` and the schemas in `templates/schemas/`. Every substantive planning item has a permanent ID, revision history, and explicit upstream links. Define it once in its owning PRD document. Preserve original brainstorm IDs through `origin_ids`; never encode changing hierarchy into IDs or reuse retired IDs.
- Before changing an upstream item, inspect its impact with `python scripts/validate_traceability.py --impact ID`. Update affected requirements, architecture, implementation, tests, and file mappings in the same change. A cascade requires review, not automatic product changes.
- Increase item revisions for contract, status, dependency, or evidence changes and append history. Increase document revisions when parsed document content changes. Review acknowledgements alone need not change item revisions. Update `reviewed_revision` only after inspecting the upstream change and recording a specific review note, including when no downstream change is needed.
- Map every tracked or new nonignored file in `PRD/traceability.json`. Use native `trace:` comments in comment-capable files and function/block annotations where different requirements share a file. Non-commentable formats and generated files need explicit mappings and reasons; generated files also identify their sources. Keep source, test, and original brainstorm links connected.
- After reviewing file changes and their mappings, run `python scripts/update_trace_hashes.py` to record their content hashes. Never use hash refresh or review-version updates to conceal an unexplained failure. Inspect the resulting diff.
- Before committing or declaring traceability work complete, fetch the base branch and run `python scripts/validate_traceability.py --base <verified-base-ref>` using the documented validation environment. Run the fail-fast regression tests when the validator, schemas, or supporting scripts change. Run the repository's required PR checks before merge. Do not claim the optional PRD workflow is enforced until live branch protection confirms it.
- Draft ideas may lack implementation. Mark requirements implemented or verified only when the validator's stage-specific artifact and evidence rules are satisfied. Structural validation cannot prove semantic correctness; acceptance tests and review still establish behavior. Preserve retired records and original evidence.
