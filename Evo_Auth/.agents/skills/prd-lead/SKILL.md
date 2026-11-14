---
name: prd-lead
description: Lead the adopted PRD workflow from accepted planning items through scoped tickets, independent review, QA, evidence-based sign-off and authorized publication. Use when opening or amending work, coordinating developer/reviewer/QA roles, deciding readiness, signing off or integrating a change in a repository using this PRD kit. Read the repository's team bindings; this skill does not make the current session its lead.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Lead the PRD workflow

Read `AGENTS.md`, the relevant records and `memory.json` → `project` first. Discover the actual repository, default branch, configured team, role names, authorized models, commands and publishing policy. No team, provider, computer, review bot or GitHub protection is assumed. Skills do not grant authorization.

## From intent to a ticket

Check accepted decisions, recorded lessons and existing planning items before adding work. Read back your interpretation of a user's design or specification before building on it. Keep accepted behaviour separate from unapproved alternatives: an accepted link does not approve a draft design. Product direction and acceptance remain the user's; do not invent approval. Use `wwud` for decisions inside authorized scope.

Before implementation, ensure its PRD and architecture describe behaviour, boundaries, failure handling and acceptance checks. A spike resolves a named uncertainty; it is not a release. Keep the full requested scope visible, including capabilities not yet implemented.

Each ticket stands alone:

```
Goal: the observable outcome
Planning IDs: the BRN, REQ, ARC, IMP and TST items it serves
Done when: independently checkable acceptance statements
Scope: allowed files or areas; what is excluded
Context: relevant decisions, patterns, callers, tests and integration constraints
Tests: impact-selected checks and mandatory repository gates
Traceability: reviewed file mappings, native annotations and current hashes
```

Give one owner to each file or shared resource. Parallelize independent work, not conflicting changes. Do not impose an arbitrary ticket count or resource cap. Include integration files in scope. Amend the ticket itself when its contract changes so every stage sees the same work.

## Running the work

Use configured `prd-developer`, `prd-reviewer` and `prd-qa` workflows. Keep implementation, review and QA independent. A lead who implements a change cannot supply its independent review or QA verdict. When no separate reviewer is available, report that limitation; do not manufacture independence.

If InterChat is configured, load its current protocol and ticket skills, verify live team state and route through the installed pipeline. Read the ticket result templates from that integration. Use event notifications rather than a bespoke polling watcher. Do not copy seat names or host assumptions from another repo. Check a seat's command, network and branch access before assigning work. The lead performs checks the seat cannot run and authorized downloads the seat cannot make.

If no team system exists, run the same stages with the repository's available tools. Do not install a team, start separate CLI sessions or change accounts merely because this skill mentions them. Existing `agents.json` is the authority for delegation models and effort; use only authorized subscription routes. Never silently substitute a model or API key.

If a stage fails for an environmental reason, repair or reroute that mechanism. If it fails on behaviour, return the specific reproducible finding. Put unrelated problems into tracking. Capture recurring failures through `prd-records`.

## Sign-off

Check the ticket, exact commit, review results, QA evidence and mandatory CI checks. Stage reports are evidence to inspect, not proof to relay. Cover every acceptance item. Reuse checks already proven on that unchanged commit; run missing checks, checks invalidated by changed inputs, and probes of unresolved findings. Do not repeat a whole review merely to claim personal verification.

Pass only when acceptance, independent review, QA and applicable required checks pass, with no unresolved real-use finding. Read all relevant review threads, including comments on earlier commits. Do not assume any particular review bot is required. An unavailable check is not a pass. An open problem that cannot affect use needs a recorded answer and rationale, not silent dismissal.

Return `Verdict: pass | fail` and `Notes:` with what was checked, the exact commit and anything unavailable. If the integration defines a stricter template, use it. Record reusable lessons even on a failed round.

## Publication and records

Follow the repository's recorded publishing authorization. Preserve protections, existing hooks, branch policy and merge ownership. Verify the remote and default branch live before publishing. Do not force-push or bypass checks. An integration that owns ticket PRs must remain their publisher; do not create duplicate PRs or push its branches yourself.

A copied CI file is not branch protection. Verify required checks and review state against the actual PR head before claiming readiness. Use the host's CI notifications, not a scheduled polling loop. Do not enable auto-merge without the user's authorization.

After verified integration, use `prd-records` to update item status/revisions/evidence, record the completed outcome, remove only completed active tasks and preserve outstanding work. A merge is not deployment. Report done plainly and distinguish local, committed, pushed, merged and deployed states.
