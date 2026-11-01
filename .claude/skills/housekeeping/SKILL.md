---
name: housekeeping
description: Keep Capsuleer from bloating - scratch in temp/, test-run workspaces, downloads, finished Git branches and worktrees, Claude Code session scratch (sub-agent transcripts), and leftover or abandoned processes ("zombies"). Use it at the end of every task before wrapping up, after a batch of test runs or sub-agents, before opening a pull request, when temp/ or disk use grows, when owner asks about clutter, bloat, retention, stray processes or windows, and whenever you're about to delete scratch or stop a process. It runs scripts/housekeeping.py and says what to keep, promote, remove or report.
---
<!-- trace: BRN-0005 REQ-0005 ARC-0005 IMP-0005 -->

# Housekeeping

Scratch is cheap to make and easy to forget. Left alone it buries the evidence that matters, eats disk, and leaves
processes running that nobody owns. Tidy as you go, but never at the cost of something someone still needs: the
records, unmerged work, another project's processes.

`scripts/housekeeping.py` does the finding; you do the judging. It only reports unless you pass `--apply`, and what
it removes moves to a dated quarantine folder outside the project, by default on the project's own drive so a move
is a rename (`<drive>/.housekeeping/<project>/<date>`, such as `D:/.housekeeping/D--Projects-Capsuleer`;
`--quarantine DIR` picks another place;
with `moved.jsonl` saying where each item came from), so a mistake can be undone by moving it back. Run it with the validation venv's Python by full
path: `temp/traceability-venv/Scripts/python.exe scripts/housekeeping.py`.

## 1. Report first

Run it without `--apply` and read every section. Each line has a status and a reason.

## 2. Decide each line

**temp/**
- `claimed` and `protected`: leave them.
- `referenced`: a tracked record or doc names it. If the record treats it as evidence (a changelog `verification`
  line, an `evidence:` path), move what it needs somewhere durable and tracked, update the record's path, and only
  then let it go. If it is a tool the records point at (the validation venv), claim it with `--always`.
- `fresh`: still in use. If you'll come back to it, claim it now: `claim temp/NAME --until YYYY-MM-DD --reason "..."`
  (`--always` only for tools the project depends on). A claim says who needs it and why, which is what lets the next
  session tell scratch from something it must keep.
- `stale` (unclaimed, untouched past `--stale-days`, default 7) and `expired` (claim ran out): remove with
  `--apply temp`.
- `worktree`: the entry holds a registered Git worktree. `--apply temp` leaves it; the Git section decides. Look at the name first; if it is something you recognise as still needed, claim it instead.
- Downloads live in their own `temp/` folder until checked. Once checked, move what the project uses to its
  durable home or claim it; don't leave it unclaimed.

**Git**
- `merged` branches and `removable`/`prunable` worktrees: `--apply git` quarantines removable worktree folders
  (ignored files included), prunes them, then deletes merged branches with `git branch -d`, so Git refuses anything
  unmerged. A worktree is removable only when it is clean, its branch is merged and its `temp/` entry is stale or
  expired; a claimed or referenced folder keeps it.
- `gone` branches hold commits that aren't in the default branch. Never delete them yourself: check whether the work
  landed another way (a squash merge, a cherry-pick) and tell owner what's on them.
- `keep`: current, default, unmerged or `eval/*` fixture branches, and worktrees with changes. Leave them.

**Claude Code session scratch** (sub-agent transcripts and scratchpads under `%TEMP%/claude/<project>`)
- `stale` sessions: `--apply sessions`.
- The current session is `active`, however big: its transcripts are still in use. Note its size in your report.

**Processes**
- `abandoned` and ours: a multiprocessing worker whose parent is dead, or a bare interpreter on stdin whose launcher
  is gone. Either may still be finishing useful work, so nothing stops them automatically. Stop one only when you
  know it is stuck (you started it and its output shows it finished, hung or lost its work), with
  `housekeeping.py stop PID ...`, which refuses anything not listed as ours and abandoned. Otherwise leave it and
  say so in your report.
- `abandoned` with another owner: not yours to stop. Tell that project's lead in the InterChat Lobby, with the
  process IDs, start times and why they look abandoned. If the owner is `unknown`, tell owner the same.
- `running` from this repository: something you or a seat started. If it should have finished, find out why before
  stopping it; if it is a long job, leave it.
- Detached services are only counted. Never stop them.

**Quarantine**
- `held`: removals still inside their grace period (`--purge-days`, default 14). Leave them.
- `purgeable`: past it. `--apply purge` deletes them; this is the only step that deletes anything. Run it when you
  tidy, but never in the same pass that quarantined something you aren't sure of.

## 3. Apply, then check

Apply only the categories you decided on, e.g. `--apply temp,git`. Run the report again and confirm the lines you
expected are gone and nothing else moved.

## 4. Tell owner

In plain English, what was removed (with the space it freed), what was claimed or promoted, and anything handed to
someone else (another team's processes, a `gone` branch). If nothing needed doing, say nothing.

## Never

- Delete anything by hand (`rm -rf`, `Remove-Item`, `del`, `git worktree remove`, `git branch -D`): go through
  `--apply`, so it lands in quarantine first.
- Remove something a record names as evidence before it has a durable copy.
- Delete a branch or worktree with unmerged or uncommitted work.
- Stop a process that isn't this repository's, or a detached service, or a GPU job booked through InterChat.
- Tidy outside this repository, except this project's own Claude Code session scratch.

## Work efficiently

One report, one decision pass, one apply, one confirming report. Don't chase small change: a 2 KB stray file isn't
worth a claim; a 2 GB stale session is worth a line in your report.
