---
name: prd-records
description: Maintain the PRD planning graph, permanent IDs, revisions, upstream reviews, file mappings and JSON tracking records. Use whenever adding, changing, retiring or closing an idea, requirement, architecture item, delivery task, test, decision, lesson or active task; mapping files; updating evidence; or preparing a records change for commit, even when the request only says note it down or update the records.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Keep the records true

Read `AGENTS.md`, `PRD/README.md` and the relevant records. Validate against `templates/schemas/`. Discover the interpreter and Git base from `memory.json` → `project` and live Git state; never assume `main`, a remote or a machine path. In a team, the lead owns tracking and planning state; developers may maintain their file mappings under agreed ownership.

## Put each fact in one place

- Planning contracts belong in `PRD/brainstorm.json`, `prd.json`, `architecture.json` or `implementation.json`.
- File-to-contract links belong in `PRD/traceability.json` and native file annotations.
- Current facts, preferences, questions and active tasks belong in `memory.json`.
- Durable choices and rationale belong in `decisions.json`.
- Reusable approaches and recurring failures belong in `patterns.json`.
- Completed outcomes and exact verification belong in `changelog.json`.

Reference IDs and paths rather than copying facts between records. Never put secrets or an entire conversation in them. Check dates, versions, counts and results against evidence from this run, including derived values. Missing evidence is unknown, not a pass. Use the adopting project's locale and reporting conventions.

## Add or change planning

Before an upstream change, run `scripts/validate_traceability.py --impact ID` and inspect affected items and files. Allocate the next unused prefix number from the shared baseline and known active branches. Keep IDs forever; never renumber to encode hierarchy or reuse a retired ID. New items start at revision 1 with one matching history entry and no invented evidence.

Links point upstream: `derives_from` for BRN→BRN and REQ→BRN/REQ; `implements` for ARC→REQ and IMP→REQ/ARC; `verifies` for TST→REQ; `depends_on` within stage or TST→IMP/TST. `supersedes` links a replacement to a retired same-stage item. Keep the graph acyclic and `origin_ids` exactly equal to reachable brainstorm origins, including a BRN's own ID.

Bump item revision and append history when contract, status, links, origins or evidence changes. Preserve old history. Review acknowledgements alone need no item bump, but parsed document changes require a document bump. Advance `reviewed_revision` only after inspecting that upstream revision and writing a specific review note; include a no-change rationale when appropriate. Update the containing document's DOC reference after reviewing it.

Retain retired records, replace active dependencies and link replacements with `supersedes`. Keep accepted intent separate from draft alternatives; a dependency on a draft is not its approval.

`draft` and `accepted` need no build. An `implemented` requirement needs supporting architecture, completed implementation and mapped implementation artifacts. `verified` additionally needs a verified acceptance TST, mapped test source and durable evidence with the exact successful check. A prototype proves only its stated scope; never relabel partial work as a completed release.

## Map files and record reviews

Every tracked or new nonignored file needs an exact mapping. For a new comment-capable file, add native `trace:` IDs for origins, requirements and IMP/TST as applicable, then run `scripts/map_new_files.py`. Implementation/test mappings must cite every requirement directly served by their IMP/TST. The helper adds missing mappings only; existing links and stale reviews require inspection and manual updates.

Non-commentable files use manifest mode with a reason. Generated files name their sources; third-party directories use the documented vendored mode, provenance and licence. Do not classify owned code as vendored or generated to avoid annotations. All files, including pre-existing files during adoption, remain in coverage.

After reviewing changed files and their links, run `scripts/update_trace_hashes.py` and inspect the diff. Hash refresh records content review; it does not prove review happened or repair a bad contract. Never refresh hashes or advance revisions simply to hide a failure.

## Track work and close it

Open substantive work as an active task with stable ID, outcome, status (`open`, `in_progress`, `blocked`, `verified`), acceptance check and evidence/blockers. A new message steers or adds work unless the user replaces it explicitly.

When evidence meets acceptance, add a dated changelog entry with task ID, summary, changes, status, exact verification, durable evidence and remaining work. Remove only that completed task from active tasks after preserving useful context. Keep partial work visible. Add durable choices with context, decision and consequences; supersede old choices rather than erasing them. Search patterns before adding a lesson and extend a matching entry where possible. Log unrelated problems instead of fixing them inside this task.

## Finish

Inspect relevant impact, mappings, history and records. Run the traceability validator against a verified Git base. Run the PRD regression suite if tools or schemas changed, and impact-selected product tests plus repository gates. Fail fast, repair the first failure, rerun it, then widen. State any check that could not run. Review the diff and report done only for the scope established by the evidence.

## Session tracking review

When Fleet's Stop hook requests a tracking review, use this skill before finishing.
Review the actual work and verification, update the relevant working and PRD
records, and keep unfinished work visible. Memory and changelog normally change
after substantive work; decisions and patterns change only when there is a real
decision or lesson. Do not touch files merely to satisfy a timestamp check.

The hook lists only files this session changed since it started. Files that were
already changed, unmapped or failing before the session are not part of the review.
It asks once per distinct set of changes, not at every turn. If a listed file was
changed by the user rather than by you, exclude it instead of reviewing it as yours:

```text
sh scripts/fleet_hook.sh python scripts/fleet_tracking.py --user-change <path> --session-key <key>
```

Use the session key supplied by the hook, not another session's key. After review,
record it with the seat's Python (PowerShell hosts can use
`powershell -File scripts/fleet_hook.ps1 python ...` instead of `sh scripts/fleet_hook.sh python ...`):

```text
sh scripts/fleet_hook.sh python scripts/fleet_tracking.py --reviewed --session-key <key>
```

This validates records and the planning graph, then records a local content
checkpoint. Validation failures about files this session did not change are
reported as `preexisting_issues` and do not block the checkpoint; mention them to
the user rather than fixing unrelated work unasked. If memory or changelog genuinely
needs no update, add `--no-update-reason "<specific explanation>"`. The checkpoint
does not prove semantic correctness or product acceptance. Later file edits
invalidate it.

When you refresh trace hashes, refresh only the files you reviewed, never every
dirty file in the checkout:

```text
sh scripts/fleet_hook.sh python scripts/fleet_tracking.py --changed --session-key <key>
sh scripts/fleet_hook.sh python scripts/update_trace_hashes.py --paths <reviewed paths>
```

Only acknowledge work you have reviewed; another session may be editing the same
checkout. Unfinished reviews from earlier sessions are reported at SessionStart and
reconciled when you record yours; they do not block this session. The hook requests
this skill through host continuation; it never launches a separate model or bypasses
permissions. If continuation still cannot complete the review, it saves a reminder
rather than looping.
