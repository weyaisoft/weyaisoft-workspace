> Carried over from the reference repository `memory-like-a-sieve` (`BUCKET_DEFINITIONS.md`, tag `reference-2026-11-20`, commit 6ce9ee6). A written design only: no code came with it. Where it describes "today" or the old code, that is the old system.

# Bucket definitions

**Status: settled and in use** (what an agent needs to know and the status values were approved, 2026-11-17 and
2026-11-22; the definitions and moments have been in use since 2026-11-20, every change to them made through approved
work, and the owner treats them as settled, 2026-11-25). This is the agent's reading of the owner's ten-bucket table; the reading
pass is now built on it (`packages/core/src/reading.ts`). The definitions are now in the core's configuration
(2026-11-20): `packages/core/config/buckets.json` (names, what the brief shows, moments, status values, sources) and one
reader's instructions file per bucket, `packages/core/config/instructions/bucket-<key>.md`. This file stays the design
they came from; a change to a definition is made in both.

Every example is a real line from the sample session (Fleet session `533afc39`), quoted as typed.

## What an agent needs to know

**Approved by the owner on 2026-11-17.** This is what the memory system delivers to an agent; the buckets are how it
is stored. Each item is kept as the original from the transcript, with where it came from, and the original outranks
anything a compaction summary says about it (see "When a summary and the record disagree" below).

| Information | What it tells the agent | Where it is stored |
|---|---|---|
| Historical decisions | What was previously agreed or rejected | Decisions, status `superseded` or `rejected` |
| Latest decisions | What is currently agreed | Decisions, status `current` |
| Questions answered | What problems those decisions were intended to resolve | Questions, status `answered`, linked to the decision that answered it |
| Reasons for decisions | Why one approach was preferred | Decisions, the entry's `reason` |
| Rejected alternatives | What was considered and why it wasn't chosen | Decisions, status `rejected`, with its `reason`, linked to the decision chosen instead |
| Rules and constraints | What the agent must, must not or should do | Rules |
| Goals and requirements | What we're trying to achieve | Goals & Requirements |
| Commitments | What the agent or user agreed to do | Commitments & Tasks, with who agreed |
| Completed work | What has actually been accomplished | Commitments & Tasks, status `completed`, linked to its evidence in Results & Evidence |
| Outstanding work | What remains to be done | Commitments & Tasks, status `outstanding` (work the owner put off is `deferred`, listed apart; added 2026-11-24) |
| Unanswered questions | What still needs investigating or deciding | Questions, status `open` or `needs_revisiting` |
| Dependencies | What relies on other work or decisions | A `depends_on` link between the entries |
| Mistakes and corrections | What went wrong and what was learned | Problems & Corrections, status `open` (fixed and retracted ones are settled; added 2026-11-24) |
| Current state | Where everything stands right now | Current State |

Actions and Knowledge & Facts are not delivered for their own sake: they are the evidence behind the items above.

### When a summary and the record disagree

A compaction summary is the model's rewrite of the session, and it can change what it carries. In the experiment's
lanes-8 run, a summary turned the rule's `/notes/failed.txt` into `/notes/failled.txt`; the next summaries kept the
typo, the agent wrote to the wrong file, and a later summary called the typo "the original rule text" and the correct
hook note the discrepancy. So the record wins: after each compaction the memory system compares what the summary says
with the record, and re-sends anything it changed, saying which version is the original and where it came from.
(Built so far, `src/repair.ts`: before a compaction the summary is told which live items to keep, by id, and what the
owner said in the turn being cut that no reading pass has filed yet. After it, a model (the `summarise` role) compares
the summary with each item: kept, dropped, changed or reversed, and whether it brings back a decision the owner
replaced; exact values (paths, file names, versions, numbers, identifiers) are checked character by character on top.
When no model answers, word patterns judge, and that is announced. What the summary lost comes back said as the record
has it, with the summary's wrong value beside it: at the restart when the summary is already in the transcript, else
before the agent's next tool call or with the owner's next message. Claude Code runs SessionStart before PostCompact,
so a comparison belongs to one compaction and never reaches a later one, and each sub-agent's compactions have their
own record. Until the owner says it themselves, a write that uses the summary's wrong value, or a value only a
brought-back decision holds, is stopped.)

## The ten buckets

### 1. Rules
**Belongs:** what the written rule files say: `CLAUDE.md` and the files it loads. One rule is one line of such a
file (as built: one bullet, numbered item, paragraph or table row, with its wrapped lines joined). A rule is fixed by the file, not by the conversation, so it changes only when the file changes. The transcript
shows which version of the file was in force at each point.
**Does not belong:** anything said in the conversation. You correcting the agent is a Problem & Correction, and you
choosing to add or change a rule is a Decision. Neither is a rule until it is written into the file.
**Example:** "No force-push or history rewrite." (from the global `CLAUDE.md` loaded in the sample session)
**Also recorded for each rule** (decided by the owner): when it applies, and which of the four hook moments checks it
(before execution, before tool, after tool, on stop). (As built, 2026-11-24, `src/rules.ts`, by the `rules.*` patterns
in `rules.json`: each line's kind, a rule, a pointer to where something is written, or a fact; a pointer or a fact
applies never, a rule always or under the condition its words give ("before a commit", "on Windows"); a line that is
neither clearly a pointer nor clearly a fact counts as a rule. What enforces it: each core or switched-on extension
rule whose `enforces` pattern matches its words, and the moments come from those. A rule nothing enforces is listed as
unenforced by `sieve rules` and `sieve check`: Claude Code loads it, and nothing checks it.)

### 2. Goals & Requirements
**Belongs:** what must be true at the end: an aim, something the system must do, or what success looks like.
**Does not belong:** who is going to do it (Commitments & Tasks), or how the agent should behave (Rules).
**Example:** "the orchestrator should be able to decide exactly what its lineage needs in the VM from the CUA's full
catalogue"

### 3. Questions
**Belongs:** a question asked by you or by the agent. The entry holds the question; its status says whether it was
answered, and it links to where the answer landed.
**Does not belong:** the answer itself (usually Knowledge & Facts or Decisions), or a request phrased as a question
("can you fix that?" is a task).
**Examples:** "whats that server thats running?" (you) · "Is the one you're looking at on the Windows PC?" (agent)

### 4. Decisions
**Belongs:** one choice being settled, by you or by the agent, with the reasoning (the entry's `reason`) and
whatever was turned down (each its own entry, status `rejected`, with why, linked to the choice made instead).
**Does not belong:** a line of a rule file (Rules). A decision to add or change a rule is filed here; the rule itself
arrives in Rules only through the rule file. A standing choice the owner states in the conversation ("use tabs in Go
files") is a decision too (2026-11-24: such a choice was filed nowhere, 3 of 3 live runs).
**Examples:** "Approve rule 10" · "use what i said --claude-review or --codex-review ignore review-model that was a
mistake" (a decision, a rejected alternative and a correction in one message)

### 5. Commitments & Tasks
**Belongs:** someone agreeing to do something, or being told to: who, what, and whether it is done.
**Does not belong:** the doing of it (Actions), or the outcome wanted (Goals & Requirements).
**Examples:** "I'll push the branch, open the PR, set the metric's start time, merge and update this PC." (agent) ·
"yes do that then report the results in a summary to me" (you, assigning)

### 6. Actions
**Belongs:** what the agent actually did: every tool call. Filed by the mechanical pass.
**Does not belong:** what the agent said it did or would do.
**Example:** `Bash: List ssh keys and git credential settings`

### 7. Results & Evidence
**Belongs:** what one action returned: tool output, test results, errors, background task outcomes. Each stays tied to
the action that produced it. Filed by the mechanical pass.
**Does not belong:** a conclusion drawn from results (Knowledge & Facts).
**Example:** `Exit code 1`, linked to the action above.

### 8. Knowledge & Facts
**Belongs:** something that stays true beyond the action that revealed it: a discovery, a technical detail, how two
things relate. An unverified one is kept and marked as an assumption. One later shown false is retracted; one that was
true and no longer is, outdated.
**Does not belong:** raw output (Results & Evidence), or where things stand right now (Current State). A report that
the work passed or reached a state at that moment ("all 1355 tests pass", "PR #473 is merged", "the records were
clean") is where things stand; what a run or measurement showed about how something behaves ("the third reading
added 42% wall time on 8 real turns") stays a fact. (As built, 2026-11-24: the reading model had filed such reports as
facts, about five per pass on seven real passes; with the instruction naming them, none in two runs of the same
passes.)
**Example:** "T3 lists it under Servers because the agent opened the port."

### 9. Problems & Corrections
**Belongs:** something that went wrong and what was done about it: a mistake, a failure, a contradiction, you
correcting the agent, an attempted fix, a lesson. Labelled failures are filed by the mechanical pass.
**Does not belong:** a rule. A correction stays here even when it says how to behave from now on; it becomes a rule
only when it is written into the rule file.
**Examples:** "stop sending me voice please" (you) · "I was wrong to leave that waiting on a session there." (agent)
**Statuses** (2026-11-24): `open` until settled; `fixed` once the fix is shown; `retracted` when it wasn't a problem.

### 10. Current State
**Belongs:** where things stand at the end of the session. Nothing is filed here directly: it is worked out from the
other nine, and only the latest statement about each thing holds. (As built: the reading pass writes it from the
model's answer as a single item, replaced on each pass. The brief shows it as the reading pass's summary of what was
said, not checked against runs or records, so a "done" in it is read as the agent's word.)
**Does not belong:** how things stood earlier in the session. That history stays in the other buckets.
**Example of the evidence it draws on:** "PR 200 is merged and installed on Ubuntu."

## Who said it (as built, 2026-11-23)

Only the owner's own words count as the owner's. Claude Code writes much more than the owner's messages as "user"
entries, so the reading pass (`packages/core/src/author.ts`, `reading.ts`) tells every segment's writer apart, by the
transcript's structure first (`isMeta`, `isCompactSummary`, `isSidechain`, `origin.kind`, attachment types) and by the
patterns in `rules.json` where the structure says nothing (`author.*`, `readback.not_owner`, each with its examples):

| Segment | Writer | Read as |
|---|---|---|
| `[O1]` … | the owner | the owner's words; the Claude app's context blocks taken out |
| `[A1]` … | the agent | the agent's words, even when they say what the owner asked or decided |
| `[R1]` … | another agent or session relayed into the owner's channel (Claude Code's peer, coordinator and plugin messages; T3's "From <name>: …", "From the <name> lead/thread/agent …", delegate results and briefs) | labelled relayed, never the owner's |
| `[P1]` … | text the owner pasted (the app's `<pasted_content>` block, quoted lines, what follows "X sent me:") | labelled pasted, never the owner's own words |
| `[T1]` … | what a tool the agent called returned (2026-11-24): the call, whether it failed, and the output lines that report a result (`reading.result_line`: counts, verdicts, commits, merges); a file a tool read is named, not repeated | evidence, nobody's words: no item is filed from it; a fact in the agent's words is `established` only when a tool result in its turn shows it, else it is kept as an `assumption` |
| `[E1]` … | Sieve's change record (2026-11-24): for each outstanding task, the commits merged into the main branch (`origin/HEAD`, `origin/main`, `origin/master`, else a local `main` or `master`) whose own message names the task's id (`links.jsonl`), with the task's text; put after what was said, once per commit (`task-evidence.json`, written only when a reading answered) | evidence, nobody's words: no item is filed from it; it can only settle the task it names as `completed` (the history keeps what it showed, `evidence`, and no writer). A commit is work for the task, not always all of it, so the reader decides from the commits and the task's words; an ongoing job is never settled by a commit |
| (set aside) | Claude Code itself: the continuation summary, meta entries, task notices | counted by kind in `reading.jsonl`, not read |

Tasks finished in merged pull requests had stayed outstanding (audit of real use, 2026-11-24): the reader settled a
task only from words in the turn it read, and the change record never reached it. Replayed with the real model on this
repo's records: the foreground-guard task, named by one merged commit, was settled in 3 of 3 readings of the turn where
the guard fired live and 2 of 2 of the turn it was merged in (1 of 3 of a later turn that didn't mention it); the
standing job, named by 20 merged commits, in none of those 8 passes. A task no commit names (a "merge each agent's work" task) is
still settled only from the conversation's words and tool results. Only a commit's own message counts: the record also
ties a commit to tasks the agent's words named before it, and three of the four commits so tied to the foreground-guard
task were other work.

An owner's message that confirmed a read-back (`readback.json`: the owner's words, and a confirmation recorded after
the message: 40 of 40 on this repo's two sessions, 0.1 to 4.1 s after) is shown with the items it approved beside it,
with their ids, also when the read-back itself was read in an earlier pass. Each item is the owner's decision: the
reader files it (and the work as a task too), and an item no decision carries after the readings is filed by Sieve as
the owner's decision in the item's words, from the owner's yes (`how: "confirmation"`; `confirmed_filed` in
`reading.jsonl`). Each confirmation is looked for once (`reading-confirmations.json`). Found live, 2026-11-24: the
owner's "yes to both" filed neither item, and a later pass filed the approved tie-break design as an agent's fact;
replayed with the change, both items were filed as the owner's decisions in 3 of 3 runs.

Every item carries `author` (who wrote the words it came from). A decision in the agent's words that the owner had
left to the agent ("your call", `reading.delegates`) carries `delegation`, the owner's words that handed it over: the
reader's own citation when its words are the owner's, else the nearest such owner sentence before it. A relayed or
pasted message can't settle the owner's decisions or goals. An owner item filed from their yes to a read-back, in
the read-back's words rather than their own, carries `wording: "agent"` (2026-11-25): the brief lists it under "approved
by the owner in a read-back; the wording is the agent's", with the owner's own words beside it. The brief lists each section's items by writer, under
their own headings ("the owner's", "the agent's own, not the owner's", relayed, pasted, and "author not recorded" for
items filed before authors were kept: an agent's words were always the agent's, the rest may have been anyone's), each
line with its session and the date it was said. Entry kinds the reader doesn't know (`transcript.kinds` in
`rules.json`, every kind seen in this PC's transcripts) are counted as unrecognised, reported in `reading.jsonl` and by
`sieve check`, and never read as anyone's words.

## When one passage fits two buckets

A passage is stored once per bucket it belongs in, and the entries link to each other.

| Passage | Filed as |
|---|---|
| A correction that also says how to behave from now on ("stop sending me voice please") | Problems & Corrections only |
| A decision to add or change a rule ("Approve rule 10") | Decisions only; the rule arrives through the rule file |
| A question and its answer | Questions, plus the answer in Knowledge & Facts or Decisions |
| A finding and the output that showed it | Knowledge & Facts, linked to the entries in Results & Evidence |
| A task and the goal it serves | Commitments & Tasks, linked to Goals & Requirements |

## Status values

Taken from the wording of the owner's table. **Approved by the owner on 2026-11-17**, with "What an agent needs to
know" above.

| Bucket | Status |
|---|---|
| Goals & Requirements | `current`, `dropped` (added by the owner, 2026-11-22: a goal from a withdrawn message couldn't be dropped; goals filed before carry no status and count as current) |
| Questions | `open`, `answered`, `needs_revisiting`, `deferred` (added 2026-11-26 under the owner's read-back r-92ba77ca, #558: a question the owner had deferred stayed open in the brief and was asked again; a deferred one is left out of the brief until the owner raises it) |
| Decisions | `current`, `superseded`, `rejected` |
| Commitments & Tasks | `outstanding`, `completed`, `dropped`, `deferred` (added 2026-11-24 from an audit of real use: "Publish to npm" stood as outstanding work beside the owner's decision to defer publishing) |
| Knowledge & Facts | `established`, `assumption`, `retracted`, `outdated` (added 2026-11-24 with the fix plan's group 4, confirmed by the owner 2026-11-23: a fact shown false couldn't be withdrawn, nor one no longer true marked so) |
| Problems & Corrections | `open`, `fixed`, `retracted` (added 2026-11-24 from an audit of real use: the brief carried 162 problems, several fixed in merged pull requests, as no problem could be settled; `open` is the default, `default_status` in `buckets.json`, and a problem filed before then, with no status, counts as open) |

The other buckets carry no status.

### Problems that are fixed, and work the owner put off (as built, 2026-11-24)

A problem is live while it is `open` (or has no status, from before problems had statuses). The reading pass is shown
the open ones, like open questions and outstanding tasks, and settles one by an update: `fixed` when the owner says so
or a tool result in the turn shows the fix went in (a merge, a test now passing); the agent's word alone, with no tool
result in its turn, leaves it open, as with an established fact. `retracted` is a problem that turned out not to be
one. A correction or lesson about how to work stays open: it is what was learned. A problem filed by Sieve itself (the
on-stop check) is filed open. Fixed problems aren't offered again: one that comes back is filed anew.

A task the owner puts off is `deferred`: only the owner's words defer one, or take it up again (back to
`outstanding`); a new task given as deferred in anyone else's words is filed outstanding. The brief lists deferred work
apart from outstanding work, under its own heading, so the agent knows it was put off and doesn't do it; the on-stop
check, the records rules and the decisions check count only outstanding work.

The brief shows only open problems; before each owner message it also says which items it showed earlier are no longer
live (fixed, completed, answered, dropped, put off, or now unsure), so a settled item doesn't stay live in the agent's
context. Compaction repair keeps to the same live items, without deferred work: the summary isn't asked to keep a fixed
problem or a deferred task, and neither is handed back as dropped and still standing. The app counts fixed and
retracted problems as settled; deferred work stays listed.

Settling the problems filed before 2026-11-24 needs a reading pass that sees them settled, or a one-off review: none of
them has a status, so all count as open until then.

### Changing state, and the links between items (as built, 2026-11-24)

Settled items can be reopened. The reading pass is shown every item on record it may change, with no cap: questions
whatever their status, outstanding and deferred tasks (completed ones too when the owner speaks in what it reads: only
the owner rejecting a result reopens a completed task, and an update doing it from anyone else's words is dropped),
current decisions, live goals, facts, and open problems (2026-11-24; see below). An answered question the owner raises again is `needs_revisiting`; a fact shown false
is `retracted`, one no longer true `outdated`. Updates apply in the order their words were said, whatever order the
reader lists them in, and an id given without its prefix ("1a2b3c4d") is the item that alone has it.

Links, as the table above designs them: an answered question links to the decisions or facts filed from the words that
answered it (`answered_by`); a goal that makes an earlier live goal more specific links to it (`refines`): the reader
may name the link, and when it files a goal and names none, Sieve asks the judge itself in one call (the new goals,
with their words, against the live goals and those filed before them in the pass; `judge-refines.md`) and stores the
link the judge names, so the link doesn't rest on the reader remembering it (live, 2026-11-24: 12 of 12 links named
over four wordings, 0 of 9 for unrelated goals sharing words). When no model answers, the word patterns
(`reading.refines_specific`, `reading.plain_word`) keep a possible link only as a guess (`related`, by the patterns),
never as `refines`, and the owner is told;
an item that carries out an approved read-back item links to it (`readback_items`, with how: the reader named it, its
words are the item's, it was filed from the owner's yes to a read-back of one item or names one of its items, or Sieve
filed it from the owner's yes as that item's decision, or the item refers back to it). A
second refusal filed from the same message, in overlapping words or naming the same code name, joins the first
(`joined`), so one refusal is one item.

A decision with no read-back item behind it takes the work of its turn (`work`, `decision-work.ts`; owner, 2026-11-24,
read-back r-ed6e39db: on this repo's records 55 of 60 current decisions reached no code). In the agent's words: the
recorded changes since the owner's last message, up to the words; in the owner's: from the words up to the owner's next
message (placed once that message exists). With them, `brought`: the recorded changes of the commits a pull in the turn
brought in (a delegate's merged work); and `prs`/`named`: the merged pull requests its words name ("merged as #445"),
with the recorded changes their commits carry. When the words were said is the item's `said_at`, or, for an item filed
before that was kept, the first message of its session holding its exact words. It runs after the reading pass at
every Stop, with nothing asked of the agent, and `sieve tie-old` places the decisions filed before from each session's
transcript. Search by meaning shows a decision with the code these changes touched, and, when that decision is the best
match of all, puts it before the guesses by code. Measured 2026-11-24 on a copy of this repo's records: 17 of 60 current
decisions reach code (5 before); the rest were made before changes were recorded (2026-11-20 and 21) or in turns that
changed nothing.

### Reading each piece twice (as built, 2026-11-24)

A reader's answers vary across runs (the reference's S59: 8 of 39 cases gave different item sets, and nothing reported
it). The reading pass reads each piece twice by default, in parallel (settings `reading.runs`; 1 switches it off, more
is allowed). Two readings file the same item when it is in the same bucket, from the same message, and its words there
overlap the other's (or one's line holds the other's). What every reading files is filed once, as the first reading
has it. What only some file is still filed, marked unsure (`unsure`: "filed by 1 of 2 readings"), and so is an item the
readings give different statuses; a status change only some make is applied and marked unsure on the item and in its
history, and one where another reading sets the item to a different status is left out and logged (unless the
tie-break below settles them). The app shows unsure items as unsure. Every pass logs its readings in `reading.jsonl` (asked, answered, each call's time,
the wall time, items and status changes between them, how many all agreed on, and each disagreement with the readings
that made it); `sieve check` counts the disagreements over every pass read more than once. If a reading fails, what
the others read is filed and the owner is told it rests on fewer readings.

Measured on real use (2026-11-24, 16 passes over 8 owner turns of this repo's two real transcripts, with copies of its
buckets; batch role Sonnet 5.5 at medium effort): the readings disagreed on 27 of 45 items (60%) and on both status
changes; 14 of the 16 passes had at least one disagreement. Comparing both readings' raw answers showed each
disagreement was an item set that differed (one reading files a fact or a question the other doesn't, or splits what
the other files as one), not the same item in other words left unmatched. Cost: twice the calls (16 against 8 for the
same turns) and twice the input tokens; the wall time rose 10% (84.7 s against 77.2 s in all), as the two readings run
side by side.

### The tie-break reading on disputed items (as built, 2026-11-24)

The owner approved it on 2026-11-24 (read-back item 2, `r-a655753a`): "when the two readings disagree, run a third
reading on just the disputed items. An item is filed if two of the three readings agree on it. Anything still split
stays out of the brief, but is kept in the app and records as unsure. The extra model calls only happen on
disagreements." It refines the reading twice above without replacing it.

- **When.** Only when the readings disagree: an item only some file, an item they give different statuses, a status
  change only some make, or one they make to different statuses. A change to the status an item already has (an update
  naming only `carries`) is no status change. No disagreement, no extra call. Settings `reading.tiebreak` (true; false
  files disputed items unsure without it, as before).
- **What it is asked.** One call, by the batch role, under its own instructions (`instructions/reading-tiebreak.md`)
  followed by the readers' own instructions and buckets: the same conversation, and only the disputed candidates. Each
  disputed item (`I1` …) with its bucket, the segment and words it was filed from, and the statuses its bucket takes:
  file with which status, or leave out. Each item whose status change was disputed (`U1` …) with its status now and the
  statuses it can take: which status, or unchanged. It is never shown what the readings answered (the statuses they
  gave, the changes they proposed): shown that, it agreed with it (measured below). An answer that misses a candidate or gives a status that can't be is refused, so the role's fallback is asked.
- **How it decides.** The tie-break reading is one more vote, and what more than half of all the votes give decides
  (with two readings, two of three): an item is filed with that status, in the words of the first reading that gave it,
  not unsure; or left out; a status change is made, not unsure, or not made. Still split (each vote different, or with
  three readings a two-two split) or no answer: as before, filed marked unsure, and the `unsure` text adds what the
  tie-break reading said.
- **The same thing in other words.** Readings are put together by their words (the same bucket and segment, and quotes
  or lines that overlap), so one thing each reading filed in its own words from different lines of a message stays
  two items, each "filed by 1 of 2", and so does one thing a reading files as a fact and the other as a problem or a
  decision. The tie-break reading also names, under `same`, each disputed item that states the same thing as an
  earlier one, in any bucket; when the two are from different readings, the later one is joined to the earlier before
  the vote and logged as `joined to I<n>`. A join it names within one reading is not made. Each vote is then a bucket
  and a status: each reading's own, and the tie-break reading's answer for the item, or, where it left that one out,
  for the first joined item it files. Two of three decide both, and the item is filed once, in that bucket, in the
  words of the first reading that gave it (logged as `filed in <bucket>` when that is not the first item's bucket).
  Found on the first live tie-breaks (2026-11-24): one fact each reading filed from a different line of the agent's
  report was filed twice; and on the next pass, two things each filed once as a fact and once as a problem, both in
  both buckets. Replayed with the real model on those two passes, 5 runs each (the logged readings scripted, the
  tie-break call live; scratch `tie-same/replay2.mjs`): before, a thing was filed twice in 2 of 10 runs (and in the
  live passes themselves, 3 times); after, in none, every pair the readings filed in other words or other buckets
  joined, and the related but different facts of the same messages never joined.
- **The brief** leaves out every item still marked unsure, and so does compaction repair, which keeps to the brief's
  items (`brief.ts::live`). The app and the bucket files keep them, shown as unsure. Items marked unsure before the
  tie-break existed are left out of the brief too.
- **The log.** Each pass's `readings` in `reading.jsonl` keeps the readings' own agreement as before (`agreed`,
  `updates_agreed`, each disagreement), and a `tiebreak` entry: how many candidates were asked (items, status changes),
  whether it answered, its calls and time, the model, how many it settled (filed, left out, joined, changed, unchanged) and how
  many stay split, and for each candidate what it said and every vote. `sieve check` adds to its reading line how many
  disputed items and status changes a tie-break reading settled, how many stay split, and the extra calls.

Measured on real use (2026-11-24, the same 8 owner turns as above, by the same owner-message indices and with the same
entry counts, each pass on a fresh copy of this repo's buckets; batch role Sonnet 5.5 at medium effort; scratch
`tiebreak/live.mjs`):

| | before (main) | after |
|---|---|---|
| items the two readings disagreed on | 15 of 25 (60%) | 24 of 31 (77%) |
| status changes they disagreed on | 0 of 0 | 3 of 3 (each to the status the item already had: no change, not asked) |
| settled by the tie-break reading | none: all 15 filed unsure, shown in the brief | 18 of 24: 11 filed, 7 left out |
| still split (unsure, out of the brief) | 15 | 6 |
| model calls | 16 | 22 (one more in each of the 6 passes with a disagreement; none in the other 2) |
| wall time, all 8 passes | 94.0 s | 133.1 s (the tie-break calls 40.6 s, after the readings) |

The readings' own disagreement varies from run to run (60% and 77% here, 60% in the first measurement): the readings
are unchanged. Five of the six still split are facts the agent stated with a tool result in their turn, one reading
saying assumption and the tie-break reading established; the sixth a question one reading filed as answered and the
tie-break reading as open.

Shown what the readings answered, the third reading agreed with it. The first build listed each candidate with "the
readers filed it as ...": it settled 22 of 22 and filed 21. Without that line, on the same turns, it filed 12 and left
out 7 of 21; and three readings with no tie-break, as a blind control, would have filed only 7 of their 22 disputed
items by majority (7 filed by two of three, 15 by one). So the tie-break reading is never shown the readings' answers.
And votes are compared as the item would be filed: two of the first build's three splits were an agent's fact with no
tool result in its turn, given as an assumption by one reading and as established by the tie-break reading, which Sieve
files as an assumption either way.

## Where entries may come from

| Source | May fill |
|---|---|
| Rule files (`CLAUDE.md` and the files it loads) | 1 only, and nothing else fills 1 |
| Your messages | 2, 3, 4, 5, 8 and 9 |
| Assistant replies | 3, 4, 5, 8 and 9 |
| Assistant thinking | 4 and 8 only, marked as coming from thinking |
| Hook output and injected text | 9 only: where it quotes a rule, the rule is already in the rule file |
| Compaction summaries | Nothing new: they restate what the session already holds. Where one disagrees with the record, the record wins (see "When a summary and the record disagree") |
