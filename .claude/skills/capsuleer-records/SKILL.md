---
name: capsuleer-records
description: How to keep Capsuleer's records true - the PRD planning items (brainstorm, requirements, architecture, implementation, tests), the file map in PRD/traceability.yaml, and the tracking files memory.yaml, decisions.yaml, patterns.yaml and changelog.yaml. Use it whenever you add, change, retire or close anything in those files - recording an idea or requirement, changing an item's status or evidence, mapping new files, recording a decision or lesson, opening or finishing a task, logging a merged change - and before committing any change that touches them, even if the request only says "note that down", "log it" or "update the records". Also use it when owner asks whether the docs or records are up to date ("docs up to date?").
---
<!-- trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 -->

# Keeping Capsuleer's records

Capsuleer's records are how the next session and owner know what was decided, what exists and why.
They're also checked: GitHub's required `Traceability` check runs `scripts/validate_traceability.py` on every pull
request. So a record change has to be right in two ways: true to what happened, and valid for the checker.

The rules are in `PRD/README.md` (planning items and the file map) and `AGENTS.md` (tracking records). This skill
turns them into the steps for each kind of change. Review sub-agents never edit them; the
tracking files (`memory.yaml`, `decisions.yaml`, `patterns.yaml`, `changelog.yaml`) are the builder's alone.

Use the validation Python by its full path, `temp/traceability-venv/Scripts/python.exe` (written `PY` below).

## Where each fact goes

| Fact | Record |
|---|---|
| An idea, requirement, design choice, delivery task or acceptance test | its item in `PRD/*.yaml` |
| Which planning items a file serves | `PRD/traceability.yaml` and the file's `trace:` comment |
| Current facts, preferences, open questions, work in progress | `memory.yaml` |
| A durable choice and why | `decisions.yaml` |
| A reusable lesson or recurring failure | `patterns.yaml` |
| Finished work and how it was verified | `changelog.yaml` |

Write each fact once and point to it by ID or path elsewhere. A fact copied into two records drifts.

## Planning items

**Before changing anything upstream**, see what depends on it:
`PY scripts/validate_traceability.py --impact ID`. Every item and file it lists needs a look in the same change.

**Adding an item**
1. Fetch, then take the next unused number for its prefix from `origin/main` *and* any open branches you know of;
   IDs are permanent and never reused.
2. Put it in its owning document (`BRN` brainstorm, `REQ` prd, `ARC` architecture, `IMP`/`TST` implementation) with
   `revision: 1`, one history entry saying why, and `evidence: []`.
3. Link upstream only: `derives_from` (REQ to BRN/REQ), `implements` (ARC to REQ; IMP to REQ and ARC), `verifies`
   (TST to REQ), `depends_on` (same stage, or TST to IMP). Each link names the `reviewed_revision` you read and a
   specific `review_note`.
4. `origin_ids` lists exactly the brainstorm items reachable through its links (a BRN lists itself).
5. Raise the document's `revision` by one, and add the new IDs to the document's `# trace:` header *and* to that
   document's entry in `PRD/traceability.yaml` (the header and the entry must list the same IDs; the mapping
   script only adds new files, so this one is by hand). Move the entry's `DOC-` reference to the new revision once
   you've checked the change.

**Changing an item.** When its meaning, status, links, origins or evidence change, raise its `revision` and append
a history entry. Never rewrite old history. Then review what `--impact` listed: read the change, update what
needs updating, and only then move each link's or file's `reviewed_revision` up, with a note that says what you
checked, including "no change needed" when that's the finding. Never advance a review you didn't do.

**Status means evidence.** `draft` and `accepted` need nothing built. `implemented` needs an architecture item, a
completed `IMP`, and a mapped file with role `implementation` citing that IMP. `verified` also needs a verified `TST`
with a mapped test file, and evidence naming that durable file and the exact command that passed. Scratch output in
`temp/` is never evidence.

**Retiring.** Keep the record, set `status: retired`, move active dependencies to the replacement, and link the
replacement to it with `supersedes`.

## The file map

- **New files:** give each a `trace:` comment with the IDs it serves (its BRN origin and REQ; code also its IMP,
  tests their TST). Then run `PY scripts/map_new_files.py`. It adds an entry per new file at the items' current
  revisions and leaves every existing entry alone. A file that can't hold a comment (JSON, licence text) needs
  `--manifest PATH=REASON --ids "IDS"`.
- **Stale reviews** it lists are yours to inspect and advance by hand, as above.
- **When a document's revision went up**, each PRD file's `DOC-` reference in the map must move up too, once you've
  checked the change.
- **Hashes last:** after reviewing every changed file and its mapping, run `PY scripts/update_trace_hashes.py`. It
  records that the content was reviewed; never run it to make a failure disappear.

## Tracking records

- **Starting substantive work:** add it to `memory.yaml` `active_tasks` with a stable `id`, the `outcome`, `status`
  (`open`, `in_progress`, `blocked`, `verified`), an `acceptance_check`, and `evidence` or `blockers`.
- **Finishing it:** add a dated `changelog.yaml` entry (`date`, `task_id`, `summary`, `status`, `changes`,
  `verification` with what actually ran and its result, `evidence`, and `remaining_work` if any). Then remove the task
  from `active_tasks`. Keep useful facts in `memory.yaml` only if they're still current.
- **A durable choice:** add it to `decisions.yaml` (`id`, `date`, `title`, `status`, `context`, `decision`,
  `consequences`). Supersede an old decision rather than editing it away.
- **A lesson that will recur:** search `patterns.yaml` first. If an entry covers it, add the new case to its
  `examples`; otherwise add an entry (`id`, `name`, `context`, `approach`, `examples`). Sources: a fix that took more
  than one try, review findings that repeat, and anything that cost you a retry.

## House rules for what goes in a record

- **Check facts twice, speak them once.** Every date, count, version, commit, ID and result in it must match where you saw it
  this session; derived figures are recalculated from those sources, and the entry is checked again once written. Anything you can't match is cut or marked
  unverified.
- **Record what was verified.** Check the live state before writing it down (`git fetch` and confirm a merge commit
  is on `origin/main`, run the check you're citing). If you can't, write that it's as reported and unverified.
- **State, not schedule.** No timescales and no "later", "next session" or "tomorrow": write what's done, in
  progress, next, or blocked on what. Dates are plain dates; times are UK time (BST/GMT), never UTC.
- **Plain English, short.** Records are read by owner; run longer prose past `unslop`.
- **Unrelated problems** found during work become an `open` task in `memory.yaml` `active_tasks` (or a
  `patterns.yaml` lesson if it will recur), not a quiet fix.
- **No credentials**, tokens or private data in any record.

## Catching the records up

When asked whether the docs are up to date, check rather than assume. Compare `changelog.yaml` with the merges on
`origin/main` (`git log --merges --first-parent --since=DATE origin/main`), compare `memory.yaml`'s active tasks and
the live state of the branches and pull requests, and look for an unpushed `records/*` branch. Then log what's missing,
correct what's stale, and finish as below. Say plainly what was out of date. The Stop hook `scripts/records_drift.py`
runs the same comparison at the end of every turn and won't let one end while a merge or task is unrecorded.

## Finish every records change the same way

0. Did anything in this piece of work fail in a way that will recur? Record it in `patterns.yaml` now, while the
   details are fresh.
1. `PY scripts/map_new_files.py` if files were added, then deal with anything it reports.
2. `PY scripts/update_trace_hashes.py`.
3. `git fetch`, then `PY scripts/validate_traceability.py --base origin/main`. It must pass.
4. `PY scripts/ci.py --event pr --base origin/main`. It runs the scripts tests that read a changed path, so a
   change to `scripts/`, `templates/schemas/` or the records' shape is covered without the whole scripts suite.
5. Read the diff before committing: records are read by people.

## Work efficiently

Edit records in place with the Edit tool, one entry at a time; don't regenerate whole files, which re-wraps entries
nobody changed and buries the real change in the diff. Read only the items `--impact` names and the entries you're
changing. Run the validator once at the end, not after each edit. Write entries short and specific, and use the
`unslop` skill on prose that owner will read.
