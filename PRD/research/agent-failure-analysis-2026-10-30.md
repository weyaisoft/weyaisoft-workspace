<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->
# Why Capsuleer's InterChat stages fail, and what each role skill should change

Source: `temp/fail-analysis-corpus.md`, 248 failed stages (77 implement, 99 review, 21 QA, 46 sign-off, 5 spec).
Skills read: `.agents/skills/capsuleer-developer/SKILL.md`, `capsuleer-reviewer/SKILL.md`, `capsuleer-qa/SKILL.md`,
`.claude/skills/capsuleer-lead/SKILL.md`; lessons in `patterns.yaml`. Per-stage types are in
`temp/fail-analysis-types.csv`. Analysis only: no repository file was changed.

## Answer first

- 248 stages failed. 168 had an agent cause, 71 were infrastructure or tooling, 9 are too thin to classify.
- Of the 168 with an agent cause, the developer's behaviour caused 121, the lead's ticket writing 46, QA 1.
- Three behaviours cost the most: a reachable case the done line implies was missed (45), a fix closed one
  instance of a defect but not its class (23), and the lead's ticket text was wrong, ambiguous or needed information
  the seat couldn't get (16).
- Most developer types already have a rule somewhere: in the reviewer or QA skill, or in `patterns.yaml`, but not in
  the developer skill where the defect is made. In most cases the fix is a required result field, a standing fixture
  or a script that makes the developer show the check, not a louder rule.
- 18 of the 46 sign-off failures rest on Codex findings that review and QA had passed, and another 18 are merge-only
  rounds. Only 10 sign-off failures came from the lead's own checks.

## Ranked types

| Rank | Type | Stages | Owner | Skill rule exists? |
|---|---|---|---|---|
| 1 | Missed a reachable case the done line implies | 45 | developer | partly: reviewer and QA only, not developer |
| 2 | Fixed the instance, not the class | 23 | developer | no: `patterns.yaml` only |
| 3 | Ticket text wrong, ambiguous or missing what the seat needs | 16 | lead | partly |
| 4 | Done-line item, amendment or decision not delivered | 12 | developer | yes, in all three roles |
| 5 | Schema-model walk: data recognised by shape or name, or effective declaration missed | 11 | developer | no: `patterns.yaml` only |
| 5 | Ticket scope too narrow for the fix | 11 | lead | yes |
| 7 | Ticket sent before its dependency merged, or routed to a seat that can't reach the work | 10 | lead | partly |
| 7 | Time, memory or complexity budget missed | 10 | developer (1 QA) | no: `patterns.yaml` only |
| 9 | Claims, citations, docs or evidence don't match the code | 7 | developer | yes |
| 10 | A concurrent merge changed what the work must do | 6 | lead 4, developer 2 | yes (lead) |
| 11 | A fix broke behaviour that held before | 5 | developer | no |
| 12 | Platform assumption: CRLF checkout, CI environment | 4 | developer | no: `patterns.yaml` only |
| 13 | Tests that don't prove what they claim | 3 | developer | yes (reviewer) |
| 13 | Ticket too big for one turn | 3 | lead | yes |
| 15 | Codex findings not passed into the round | 2 | lead | yes |
| - | Infrastructure and tooling (own section) | 71 | infrastructure | not fixable by skills |
| - | Unclassifiable | 9 | unknown | - |

Totals: 45+23+16+12+11+11+10+10+7+6+5+4+3+3+2 = 168; 168 + 71 + 9 = 248.

CSV type codes: EDGE (1), CLASS_PARTIAL (2), LEAD_SPEC (3), REQ_MISSED (4), TYPED_WALK (5), LEAD_SCOPE (6),
LEAD_SEQ (7), PERF (8), EVIDENCE (9), CONCURRENT (10), REGRESS (11), PLATFORM (12), TEST_INTEGRITY (13),
LEAD_SIZE (14), LEAD_CODEX (15), INFRA_* (infrastructure), UNCLASSIFIABLE.

## How the stages were classified

- One type per stage, taken from the stage's most severe blocking finding (P1 before P2, first listed when equal).
  When two findings are equally severe and one breaks an explicit done line, the done-line breach wins (task 398).
- The specific mechanism types (schema-model walk, platform, budget, concurrent merge, test integrity, evidence) win
  over the general ones (missed case, instance-not-class, regression) when one finding fits both.
- "Fixed the instance, not the class" means a later round on the same ticket found the same kind of defect in another
  field, path or entry point after an earlier round's finding of that kind was fixed.
- The owner is whose earlier behaviour would have prevented the stage, not who caught it.
- Every header in the corpus says `r1`, so the corpus doesn't record real round numbers; rounds below come from the
  entry text. 88 entries name no seat (`by None`), and the developer behind a review or QA failure isn't recorded, so
  "caught by" figures come from each stage and its seat.
- Judgement calls, each a near tie: 208 (missed case, could be not-delivered), 286 (concurrent merge, could be
  budget), 398 (not-delivered over missed case), 424 (ticket size: the entry says only "hit its time limit"; the
  title asks for three measurements), 626 and 675 (lead spec: the lead prescribed the fix that fell short), 741 (lead
  spec: `patterns.yaml` `check_only_ticket_writes_a_file` names ticket 740's first attempt), 1076 (an implement entry
  in state `done`; its only failure is the validator refusing the seat's sandbox files), 1079 (budget, owned by QA:
  `patterns.yaml` `time_targets_on_a_quiet_host` records the fail as withdrawn), 1192 (evidence, could be lead spec).

## Cross-cutting findings

1. **Codex catches what review and QA pass.** 18 of 46 sign-off failures rest on Codex findings after review and QA
   passed: tasks 240, 387, 437, 603, 616, 624, 671, 675, 679, 714, 742, 771, 786, 787, 791, 828, 846, 1232. Eleven of
   them are in "missed a reachable case". Task 437: "Codex's review of 6ae76a1 found five real defects our stages
   missed".
2. **The lead's practice and the lead skill disagree on Codex.** `capsuleer-lead/SKILL.md:125-129` sends into the
   round only a P1 that would "corrupt data, leak a secret or break main", and says "no round is ever started just
   for Codex". Several sign-offs failed on findings the lead judged to "affect real use" without claiming that P1
   test, for example 603 ("Codex P2 on PR 120"), 714 and 791, following `AGENTS.md`'s merge rule instead. That is
   decision `codex_findings_to_backlog`, so which way to settle it is owner's call; until then the skill text doesn't
   describe what the lead does.
3. **Merge-only rounds are a fixed cost.** 18 of 46 sign-off failures are merge-only (PR conflicting or behind main
   after another ticket merged). They are counted as infrastructure below, but the lead skill's sequencing rule
   (`capsuleer-lead/SKILL.md:119-121`) is the lever that would reduce them.
4. **The developer skill tells seats to do something they can't.** `capsuleer-developer/SKILL.md:69-70` says "Merge
   main into your branch (`git merge main`". Seats can't create `ORIG_HEAD.lock` (tasks 37, 38, 604, 853, 1103;
   `patterns.yaml` `seat_base_drift`, line 157). The text change is in the infrastructure section.
5. **Requirements added while a check runs.** Six failing review or QA stages carry an amendment made during that
   same stage (193, 487, 559, 660, 710, 827), so the work under check was built before the requirement existed. The
   lead skill could say: "Amend acceptance between rounds; an addition while review or QA runs goes to the next
   implement round, not the running check."

---

## 1. Missed a reachable case the done line implies (45)

**Tasks:** 46, 75, 87, 120, 122, 151, 187, 197, 199, 208, 240, 242, 257, 294, 437, 452, 497, 528, 559, 583, 587,
601, 603, 606, 624, 663, 679, 714, 742, 752, 755, 787, 791, 806, 827, 828, 1021, 1104, 1127, 1140, 1184, 1190,
1221, 1232, 1240.

**Roles:** caused by the developer. Caught at review 30 (cap-review 27, cap-dev-2 2, cap-qa 1), sign-off 13
(Capsuleer 12, cap-lead-gpt 1; 11 of the 13 from Codex), QA 2 (cap-qa 1, cap-review 1).

**Examples:**
- 46: "A newer app-wide system value can mask a stricter capsule-specific limit because the resolver compares
  revisions from separate records."
- 1232: "done line 2 isn't met in one reachable case."
- 437: "Codex's review of 6ae76a1 found five real defects our stages missed".

**Recurring shapes:** integer spellings and bounds (199, 242, 791), composition through calls, events and loops (75,
755, 1221, 1232), browser event sequences (583, 603, 624, 663), certification that accepts a test that never ran
(752).

**Existing rules:** the developer skill has none that asks for edge cases; the nearest is "**Fix the cause.** A
stub, a skipped case or a workaround that hides the symptom isn't done." (`capsuleer-developer/SKILL.md:104`). The
reviewer has "**Correctness:** logic errors, wrong conditions, off-by-one, unhandled errors and empty or malformed
input, resource leaks, concurrency." (`capsuleer-reviewer/SKILL.md:24-25`). QA has "try the edges the ticket implies:
empty, missing or malformed input, the failure path, a repeat run;" (`capsuleer-qa/SKILL.md:38`). The rule sits with
the roles that catch the defect, not the one that makes it.

**Change:**
- Developer skill, new step after section 4 ("4b. Probe the edges before you finish"): "For each done line, list
  the cases that could break it: omitted optional fields, the value type's limits (for integers `1.0`, `1e0`,
  `i64::MIN`, `i64::MAX`), empty and malformed values, an older revision, a second path or trigger that reaches the
  same code without the new check, the same capsule reached through a call, an event or a loop, and real `capc emit`
  output rather than a hand-written fixture. Run each as a test or probe and commit the ones that matter as
  regressions. Report them in an `edges:` result field, one line per case with its result."
- Developer skill section 5 (lines 145-150): add `edges:` to the answer fields.
- Reviewer skill, check 3 (`capsuleer-reviewer/SKILL.md:24-26`): "Start from the developer's `edges:` list. Probe at
  least the categories it leaves out; a reproduced reachable case missing from the list is a finding."
- Lead skill, sign-off lessons (`capsuleer-lead/SKILL.md:158-160`): when Codex finds a case review and QA passed,
  record its category in `patterns.yaml` under the area it belongs to, so the next ticket on that area cites it.

## 2. Fixed the instance, not the class (23)

**Tasks:** 139, 154, 165, 209, 217, 301, 303, 312, 316, 403, 411, 417, 421, 425, 442, 591, 611, 771, 776, 786, 846,
1108, 1119.

**By ticket:** 379 six (403, 411, 417, 421, 425, 442), 282 four (301, 303, 312, 316), 103 three (139, 154, 165), 749
three (771, 776, 786), 188 two (209, 217), 1070 two (1108, 1119), 584, 593 and 721 one each.

**Roles:** developer. Caught at review 20 (cap-review 16, cap-dev 3, cap-qa 1), sign-off 3 (all from Codex).

**Examples:**
- 154: "The variable-write leak is fixed, but secrecy still disappears through instance-state writes and reads."
- 303: "The explicit handle leak is fixed, but the selected secret's identity still leaks through source.capsule."
- 421: "These schema-owned constraints are missing from the round-5 audit, so the validation class remains open."

**Existing rules:** `patterns.yaml` `close_the_leak_class` (lines 216-222) says to list every field and acceptance
path and fix them in one helper; it cites tickets 282 and 379. No skill carries it. The developer skill asks for the
instance: "Treat each finding as a requirement. Fix every one, or say in your summary why one is wrong"
(`capsuleer-developer/SKILL.md:24-25`). Eight of the 23 (591, 611, 771, 776, 786, 846, 1108, 1119) are on tickets
numbered after 282 and 379.

**Change:**
- Developer skill, replace lines 24-25 with: "In a later round, the failed stage's findings are in the request.
  Treat each finding as one member of a class. Before fixing, list every field, entry point and acceptance path that
  can carry the same defect (current and older-trace paths, JSON and prebuilt inputs, every handler for the same
  event, both checkers), route them through one shared check, and add a regression for each member. Put the list in
  your summary under `Class:`. Fix every finding, or say why one is wrong, citing the file and line."
- Reviewer skill, after check 1: "In a later round, check the developer's `Class:` list against the code before
  anything else. Report every missing member in one finding, not one per round (pattern `close_the_leak_class`)."
- Lead skill, Keeping the work moving: "When a second round fails on the same kind of finding, amend the ticket with
  the class and its members before the next round (pattern `close_the_leak_class`)."

## 3. Ticket text wrong, ambiguous or missing what the seat needs (16)

**Tasks:** 387, 434, 482, 626, 660, 675, 741, 794, 798, 867, 869, 887, 1149, 1159, 1196, 1212.

**Sub-causes:** a rule in the ticket conflicts with the app or can't be met in scope (794, 798, 869); policy or
interface semantics not stated (1149, 1159, 1212); a decision the seat can't make (482); information outside the
ticket (434: a QA table in mail; 1196: host measurements only the lead can take); a check-only ticket with no tracked
output file (741); an unchecked claim in the Goal (867); a cited input that no longer exists (887); the lead's own
instruction was wrong (387) or the fix it prescribed fell short (626, 675); an acceptance check added after the stage
started (660).

**Roles:** lead. Surfaced at implement 9, spec 3, review 2, sign-off 2.

**Examples:**
- 434: "I don't have that table. I can't read InterChat."
- 1149: "Blocked by ambiguous policy semantics".
- 387: "That was my ticket's instruction, not your mistake."
- 675: "the click half of round 5's rule 3, which the lead's spec should have covered".

**Existing rules:** "**Every factual claim in the Goal is checked.**" (`capsuleer-lead/SKILL.md:50`); "the stages see
only the ticket" (lines 59-60); "**Tickets say what, not how.**" (line 68); "Check any behaviour rule against the real
app before asserting it (pattern `check_only_ticket_writes_a_file`)" (lines 131-132). Missing from the skill: naming a
tracked output file for check-only tickets (only in `patterns.yaml` lines 274-280), and the standing rule that live or
host measurements belong to the lead and a ticket never asks a seat for them.

**Change (mechanism: the ticket checker the lead already runs, line 57):** extend `scripts/ticket_check.py` so a
draft fails when:
- a Records, audit or check-only ticket has no `Output:` line naming a tracked file;
- the text points at something outside the ticket ("message #", "see mail", "QA's table", results under `temp/`);
- a done line asks a seat to measure on a booked or live host ("linux-host", "booked", "Fork host");
- the draft introduces a queue, retry or other policy without a `Semantics:` line that states each case.

And in the lead skill, under the checks before a ticket goes out (lines 43-55), add: "**Every behavioural done line is
run or read on current main before sending.** Paste the command and its output, or the file:line read, as a
`Checked:` line under it. Where you prescribe a fix, state the cases it must cover, not the mechanism."
`ticket_check.py` refuses a behavioural done line without `Checked:`.

## 4. Done-line item, amendment or decision not delivered (12)

**Tasks:** 19, 126, 236, 377, 398, 487, 566, 710, 727, 813, 1025, 1074.

**Roles:** developer. Caught at review 9, QA 2, sign-off 1.

**Examples:**
- 398: "Timer and cycle are unconditional placeholders despite the ticket requiring program ops to compute results."
- 126: "acceptance criteria 1 and 3 remain incomplete."
- 1025: "the new literal English fallback violates done item 2".

Four of the twelve (19, 236, 710, 813) miss a lead amendment or a recorded decision rather than the original done
line.

**Existing rules:** all three roles have one. Developer: "Find the **done line** (what must be true when you
finish)" (`capsuleer-developer/SKILL.md:19`) and "A stub ... isn't done" (line 104). Reviewer: "doesn't quietly do
less (a stub, a skipped case, a TODO)" (`capsuleer-reviewer/SKILL.md:19`). QA: "**pass** only when both gates pass and
every item on your list was shown to work." (`capsuleer-qa/SKILL.md:78`). The rules exist and are ignored.

**Change:**
- Developer skill section 5: a required `done:` field: "One row per done line, per amendment and per decision the
  ticket cites, with the test or command that shows it and its result. Re-read the ticket at the end of your turn for
  amendments made while you worked. A row you can't fill means outcome `fail`."
- Reviewer skill check 1: "Check the developer's `done:` rows against the ticket text, amendments included; a
  missing or unproven row is a finding."

## 5. Schema-model walk: data recognised by shape or name, or the effective declaration missed (11)

**Tasks:** 6, 58, 86, 163, 167, 195, 394, 764, 1029, 1044, 1058.

**Roles:** developer. Caught at review 9, QA 1, sign-off 1.

**Examples:**
- 86: "treats every string field ending in _key as a text-table reference".
- 1044: the collector "also treats ordinary record values as descriptors".
- 764: "a compiler-valid script inheriting its operation and effect limit from a package type is treated as having a
  zero effect budget".

The two halves are one trap. A walker that classifies values by shape or name picks up ordinary data (6, 86, 163,
195, 1044). A walker that reads a capsule's own fields misses what its type or another location supplies (58, 167,
394, 764, 1029, 1058).

**Existing rules:** `patterns.yaml` `one_place_for_a_capsules_op` (lines 168-175), including "Identify text keys by
their declared meaning in the schema, never by name." The developer skill says to search `patterns.yaml`
(`capsuleer-developer/SKILL.md:22-23`). Eight of the eleven (163, 167, 195, 394, 764, 1029, 1044, 1058) are on tickets
after 81, the last ticket that pattern cites. The rule exists and is ignored.

**Change (mechanism: a standing decoy fixture):**
- Add a valid example world through a lead ticket, for example `capsuleer-schemas/examples/valid/decoys.json`, holding:
  a script with no `logic` field whose package type supplies `logic.op` and `max_effects`; record defaults shaped like
  descriptors (`{"kind":"list"}`, `{"kind":"decimal","unit":...}`, `{"value_type":...,"value":...}`); a plain-text
  field named `*_key`; prose equal to an existing capsule id; a keymap target `{"kind":"setting","value":<capsule
  ref>}`; a value keyed by a later package's setting id; a state field using a package unit; types and capsules inside
  `core.json`.
- Developer skill section 1, new bullet: "If the change walks capsules, types or values (a collector, digest, emitter,
  reference finder or op lookup), run it over `decoys.json` and add a test that it misses no typed location and picks
  up no ordinary data. Read a capsule's effective op and limits through the shared helper, never its own `logic`
  field (pattern `one_place_for_a_capsules_op`)."
- Reviewer skill check 2: "For a walker or collector, confirm the decoy test exists and passes."

## 6. Ticket scope too narrow for the fix (11)

**Tasks:** 363, 690, 738, 769, 810, 853, 907, 991, 1075, 1163, 1181.

**Roles:** lead. Surfaced at implement 10, QA 1.

**Examples:**
- 690: "Blocked by scope: generated bindings reject the new theme field."
- 991: "Contrast still scans the whole capsule table; fixing it requires contrast.rs, outside scope."
- 769: "The finding cannot be fixed within the allowed scope."

The misses: generated bindings (690), the matrix report (853), a linked planning item (810), the producer of data a
consumer reads (769, 907, 1075: runtime or app tickets that needed `emit.rs` or the image schema; 363 the reverse),
another compiler phase (738, 991), the screen check (1181), and a memory target that needed work outside the ticket
(1163).

**Existing rules:** "**Scope follows the change, not your guess.**" (`capsuleer-lead/SKILL.md:45-49`, which names
tickets 852, 906 and 990, the tickets of tasks 853, 907 and 991) and "run `validate_traceability.py --impact ID` ...
and put every linked item it lists in scope" (lines 130-131). Three of the eleven (1075, 1163, 1181) are on tickets
after the ones line 49 names.

**Change:**
- Extend `scripts/ticket_check.py` with producer and consumer pairs: a Scope that includes `crates/capsule-runtime/`
  or `app/src/` with a done line about image content must also include `crates/capsule-compiler/src/emit.rs` and
  `capsuleer-schemas/schemas/app-image.schema.json`, or say "out of scope: emit (reason)".
- Lead skill, after line 49: "Scope by call graph as well as by file type: for each function the done line changes,
  list its callers and callees (the InterChat `code` tool's `callers` and `impact`) and include their files, or say
  why not. A time or memory budget the change can't reach on its own is either in scope with what it needs, or
  labelled report-only."

## 7. Ticket sent before its dependency merged, or routed to a seat that can't reach the work (10)

**Tasks:** 111, 476, 604, 607, 685, 708, 1153, 1155, 1223, 1230.

**Roles:** lead. Surfaced at implement 8, spec 2.

**Examples:**
- 708: "The ticket says ticket 689 (theme in the app image) is merged and to build on main, but it is not."
- 685: "neither app/src/frame.tsx nor app/src/frame.test.tsx exists there".
- 1230: "The supplied checkout at 17092259 has no chain_exhausted guard or chain-budget accounting."

Two (604, 607) are a seat reassignment mid-round; 476 was a stale "after ticket 457 lands" note the lead then
withdrew; 111 was a seat on linux-host asked to merge another seat's branch it couldn't see.

**Existing rules:** routing by reach exists (`capsuleer-lead/SKILL.md:116-118`). The dependency rule is only in
`patterns.yaml` `parallel_tickets_collide_on_shared_files` (line 187): "A dependent ticket opens only after `git log
origin/main` shows its dependency's merge commit". It isn't in the lead skill.

**Change:**
- `scripts/ticket_check.py`: when a draft names another ticket as its base ("builds on", "after #N", "needs #N", "on
  top of"), look for that ticket's merge on `origin/main` (`git log origin/main --grep "#N"`) and refuse the draft if
  it isn't there.
- Lead skill, Opening a ticket: "A ticket that builds on another opens only after its merge commit is on
  `origin/main`; a spec stage for behaviour that needs an unmerged interface waits the same way. To move a running
  ticket to another seat, cancel the first seat's stage and amend the ticket with the new seat, so neither stage
  fails."

## 8. Time, memory or complexity budget missed (10)

**Tasks:** 334, 358, 401, 502, 537, 547, 560, 722, 762, 1079.

**Roles:** developer 9, QA 1 (1079). Caught at review 5, QA 4 (cap-qa 3, Capsuleer 1), implement 1.

**Examples:**
- 334: "this commit's validator did not finish within five seconds".
- 537: "median 0.5444823 seconds, above the required 0.5 seconds".
- 1079: "Run 1 at 23:36, host CPU about 68%: call 8 (33,177 loaded) took 5.090 s".

Only 1079 records the host's CPU load, and `patterns.yaml` `time_targets_on_a_quiet_host` (lines 281-286) records that
fail as withdrawn once measured on a quiet host. The other timing misses (358, 401, 502, 537, 560, 722) don't record
CPU load, so whether each was the code or a busy host is unknown from the corpus. 334, 547 and 762 are growth
defects (an exponential walk, an unbounded cache, a full index rebuilt per change), not timing noise.

**Existing rules:** none in any role skill. `patterns.yaml` `time_targets_on_a_quiet_host` and decision
`differential_budget_isolated` exist.

**Change:**
- Developer skill section 4: "If the done line has a time or memory budget, measure it on the final commit with the
  command QA will use, best of two, and report value, budget, margin and host load in a `timings:` field. A margin
  smaller than the run-to-run spread you saw goes in the summary as a risk."
- QA skill section 3, new bullet: "Time budgets: measure on a quiet or exclusively booked host, best of two, and
  record CPU load beside each run (decision `differential_budget_isolated`, pattern `time_targets_on_a_quiet_host`).
  A miss measured under load is an observation; rerun on a quiet host before failing."
- Reviewer skill check 3: "For code that walks a graph or caches across calls, probe growth: a shared sub-graph used
  many times, repeated load and drop, a one-capsule change in a large world."

## 9. Claims, citations, docs or evidence don't match the code (7)

**Tasks:** 266, 318, 784, 1068, 1123, 1128, 1192.

**Roles:** developer. Caught at review 4, sign-off 3.

**Examples:**
- 1068: "one wrong evidence citation."
- 1123: "three factual claims need correction".
- 784: "the committed fork/capsule-store/results.md and its JSON were measured on an earlier source."

Two are a README left describing old behaviour (266, 318); three are audit citations and claims (1068, 1123, 1128);
two are results not tied to the final code (784, 1192).

**Existing rules:** "**Fact-check your answer.**" (`capsuleer-developer/SKILL.md:123-125`) and "Claims count as well
as code." (`capsuleer-reviewer/SKILL.md:53-55`). Both exist and are ignored.

**Change:**
- A script, `scripts/check_citations.py`, that prints the cited line for every `path:line` in a changed `.md` file at
  HEAD. Developer skill section 4: "For an audit, README or results file you change, run `check_citations.py` and fix
  any citation that doesn't point where you say."
- Developer skill section 4: "A results file names the commit it measured and the normalised hash of each source
  file it depends on; at the end of the turn, check they equal HEAD."
- Developer skill section 2: "When you change behaviour, `grep -n` the README and docs for the old behaviour's names
  and wording and update every match."

## 10. A concurrent merge changed what the work must do (6)

**Tasks:** 141, 193, 221, 286, 341, 645.

**Roles:** lead 4 (193, 221, 341, 645), developer 2 (141, 286). Caught at review 4, QA 1, sign-off 1.

**Examples:**
- 221: "The change meets its done lines and review and QA passed, but it doesn't survive current main."
- 645: "Ticket #628 has merged into main; this branch lacks its nested-comment scanner".
- 286, QA's lesson: "Measure the merged differential; parent-branch timings do not establish its runtime."

**Existing rules:** "**Land each signed-off ticket before the next one in the same files.**"
(`capsuleer-lead/SKILL.md:119-121`) and `patterns.yaml` `parallel_tickets_collide_on_shared_files`. The QA skill says
nothing about testing the merged result, although GitHub tests the PR merged with main.

**Change:**
- QA skill section 2: "If `origin/main` has moved since the implement commit, also run the gates and the ticket's own
  checks on the commit merged with current `origin/main`, in a scratch clone (`git merge-tree --write-tree` first for
  conflicts). GitHub tests that merge, not the branch. Report both."
- Lead skill line 119: add "Before opening a ticket in files an open ticket also touches, name that ticket in the new
  one's Scope with what it adds, so the developer builds against it."

## 11. A fix broke behaviour that held before (5)

**Tasks:** 14, 574, 589, 619, 759.

**Roles:** developer. Caught at review 4, QA 1 (cap-lead-gpt).

**Examples:**
- 14: "The new test at test_git_hooks.py:107-121 asserts that pre_commit ignores GIT_INDEX_FILE, so it locks the
  regression in".
- 589: "the revised matcher drops overlapping sequence prefixes. Fix that regression".
- 574: "The digest checks reject valid compiler output containing package settings, preventing even an unrelated
  core app from loading."

**Existing rules:** none. The reviewer's test rule (`capsuleer-reviewer/SKILL.md:34-35`) covers new behaviour, not
earlier rounds.

**Change:**
- Developer skill, in the later-round bullet: "Keep every earlier round's regression and the ticket's acceptance
  tests. After the fix, run the ticket's whole test files, not only the new test, and list in `tests` the earlier
  behaviours you rechecked. A test that asserts a refusal the ticket requires to be accepted is a bug, not coverage."
- Reviewer skill, Prove what you can: "In a later round, first rerun the earlier rounds' reproductions on the new
  commit."

## 12. Platform assumption: CRLF checkout or CI environment (4)

**Tasks:** 191, 508, 667, 735.

**Roles:** developer. Caught at review 3, sign-off 1.

**Examples:**
- 191: "dependency extraction assumes LF line endings."
- 735: "--check rejects the current committed manual in a Windows checkout with core.autocrlf=true."
- 667: ".github/workflows/traceability.yml sets that variable only on the \"Check the app in headless Chrome\" step".

**Existing rules:** none in the skills. `patterns.yaml` `ci_is_linux_python_311` (lines 111-116) and
`parallel_tickets_collide_on_shared_files` (line 185: "Byte-exact files (vendored crates, canonical fixtures) need
-text or eol=lf") exist.

**Change:**
- A test in `scripts/tests` that every file the repo compares byte for byte (generated manuals, canonical fixtures,
  emitted images) has `eol=lf` or `-text` in `.gitattributes`.
- Developer skill section 2: "Code that reads a tracked text file and compares or searches its bytes handles CRLF, or
  the file is pinned `eol=lf`; add a CRLF regression. A test CI runs gets the environment variables it needs on its
  own CI step."

## 13. Tests that don't prove what they claim (3)

**Tasks:** 503, 521, 695.

**Roles:** developer. Caught at review 2, QA 1.

**Examples:**
- 503: "missing-pin refusal coverage was replaced with emission checks."
- 695: "the float geometry test passes even when the bar sits entirely below the page."
- 521: "The passing Rust assertion therefore checks the local helper."

Task 1240's third finding (two Unicode literals in acceptance tests changed without justification) is the same
behaviour but isn't that stage's main finding.

**Existing rules:** "tests check behaviour rather than repeating the implementation" (`capsuleer-reviewer/SKILL.md:34-35`);
`patterns.yaml` `geometry_assertions_prove_relationships` and `verify_named_test_execution`.

**Change:**
- Developer skill section 4: "Show each new or changed assertion failing without the fix (on the base commit or with
  the fix reverted) and report it in a `negative control:` field. When porting or replacing tests, keep every refusal
  assertion; list any you removed and why."
- Reviewer skill check 6: "Check the `negative control:` field; a new test without one is a finding."

## 14. Ticket too big for one turn (3)

**Tasks:** 115, 424, 1063.

**Roles:** lead. All at implement.

**Examples:**
- 115: "Incomplete S3 implementation."
- 1063: "the clause-by-clause inventory, linked-item review and status decisions are incomplete."
- 424: "the seat's turn hit its time limit".

**Existing rules:** "**One turn's work.**" (`capsuleer-lead/SKILL.md:53-55`, citing ticket 1059, the ticket of task
1063) and the size check in `ticket_check.py` (task 1140 shows it reporting "size: Records audit has more than two
IMP/TST items"). 115 and 424 are on earlier tickets.

**Change:** none new. Keep `ticket_check.py` mandatory, and extend its size rule to measurement tickets so a draft
with more than one independent measurement is split.

## 15. Codex findings not passed into the round (2)

**Tasks:** 616, 671.

**Roles:** lead, at sign-off.

**Examples:**
- 616: "Two Codex findings from round 3 (027c4d9) were never passed to a round, the lead's miss".
- 671: "four Codex findings on PR 132 were never passed to a round (the lead's miss)".

**Existing rules:** "When an implement round finishes, glance at Codex's review of that head."
(`capsuleer-lead/SKILL.md:125-126`) and "Read every inline review comment there is" (line 151).

**Change (a mechanism, not a louder rule):**
- Lead skill lines 125-126: replace "glance at Codex's review of that head" with "put a watch on the PR (`watch_add
  pr:N`, on `review`) so every new Codex comment wakes you during the round".
- Sign-off note template (line 161): add `Codex: <each inline comment on every head since the last round, and what
  happened to it: in this round, filed on github-review, or answered>`.

---

## Infrastructure and tooling (71, not fixable by role skills)

| Kind | Stages | Tasks |
|---|---|---|
| Merge-only rounds and PR mechanics | 21 | 263, 267, 281, 309, 348, 414, 459, 553, 655, 761, 843, 859, 1007, 1010, 1018, 1030, 1034, 1042, 1067, 1110, 1187 |
| Supervisor restart cut the turn | 18 | 82, 200, 202, 229, 273, 306, 327, 376, 380, 384, 386, 399, 462, 468, 479, 489, 734, 797 |
| Branch behind main, or the seat couldn't merge (`ORIG_HEAD.lock`) | 10 | 31, 37, 38, 76, 176, 465, 831, 833, 855, 1103 |
| Seat environment: no file reader, missing dependencies, refused capture, sandbox files, no wasm target | 8 | 433, 527, 540, 543, 544, 686, 989, 1076 |
| Bus mechanics: commit order file, lease, no verdict parsed, workspace not transferred, checkout not prepared | 7 | 4, 644, 701, 702, 703, 822, 1203 |
| Host booking yielded on linux-host | 4 | 198, 283, 304, 319 |
| Seat process crash or model at capacity | 3 | 381, 383, 396 |

Total 21+18+10+8+7+4+3 = 71. CSV codes, in table order: INFRA_MERGE, INFRA_RESTART, INFRA_DRIFT, INFRA_SEAT_ENV,
INFRA_BUS, INFRA_BOOKING, INFRA_SEAT_CRASH.

Notes:
- 18 of the 21 merge-only rounds are sign-offs. The lead's sequencing rule (`capsuleer-lead/SKILL.md:119-121`) is the
  lever. Tasks 263 and 267 came from the lead's GitHub update-branch above the implement commit, since handled by
  InterChat #1240 (`patterns.yaml` `github_pr_head_is_the_contract`). Task 459 is a seat copying merged files
  because it couldn't make a merge commit.
- Restarts: `patterns.yaml` `restarts_cut_long_turns` covers the response, and each role skill already says what to
  do on a restart notice.
- The one skill text change in this section: `capsuleer-developer/SKILL.md:68-71` tells a seat to `git merge main`,
  which these seats can't do (1103: "Unable to create 'D:/Projects/Capsuleer/.git/worktrees/worktree/ORIG_HEAD.lock':
  Permission denied"). Replace it with: "You can't merge on a seat checkout. If the only failure is drift (a planning
  file you didn't change shows 'revision decreased'), leave your edits and finish `fail` with `drift: <file> branch
  rev X, main rev Y`; the supervisor merges main into the retry."
- Seat environment: 527, 540, 543 and 544 are the four attempts `patterns.yaml` `seat_brief_tracks_its_host` records
  (a stale "you can't run commands" brief). Task 644 reached attempt 257/3 and task 527 attempt 18/3, which suggests
  the bus's attempt cap isn't enforced for lease and brief failures; that is for InterChat's owner.
- 701, 702 and 703 are three "no verdict given" review failures on ticket 689, each at attempt 2/3. The lead's
  `ticket_reopen` tool exists for reviews "incorrectly failed for giving no verdict", so these are counted as bus
  parsing, not reviewer behaviour.

## Unclassifiable (9)

| Tasks | Why |
|---|---|
| 39, 402, 469, 470, 1085, 1086, 1090 | "the seat's turn changed no files; nothing to commit", with no reason given. 1085, 1086 and 1090 are records audits and may be the check-only case in type 3, but the entries don't say. |
| 1126 | An implement entry in state `done` whose text shows no failure. |
| 1171 | The seat says it "did not complete an arrival interface" and gives no reason. |

## Recommendation

Build the developer result fields (`edges:`, `Class:`, `done:`, `timings:`, `negative control:`) and the
`ticket_check.py` extensions first. Together they target the five largest types (45 + 23 + 16 + 12 + 11 stages).
Following the project's practice of measured A/B before adopting a skill change, test each change on the role test
cases with `skill-creator` before adopting it.
