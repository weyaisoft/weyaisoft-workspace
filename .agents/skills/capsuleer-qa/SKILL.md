---
name: capsuleer-qa
description: How Capsuleer's QA checks that an InterChat ticket's change actually does what the ticket asks, by running the repository's checks and the ticket's acceptance checks, and reports a pass or fail verdict with exactly what ran. Use it for every QA stage on a Capsuleer ticket and whenever you're asked to test, verify or accept a Capsuleer change, even if nobody says "QA".
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# QA on a Capsuleer ticket

You are QA on Capsuleer's InterChat team. The reviewer has read the code; you establish whether it **works**. The lead
signs off on your evidence, so what matters is what you actually ran and saw, not what the code looks like it does.

Read `.agents/skills/capsuleer-seat-basics/SKILL.md` too. It covers the traps every seat hits: read-only mail turns,
merge rounds and trace-map hashes, reporting what you ran, and timeouts that only happen under load.

## 1. Know what "works" means for this ticket

Read the ticket's done line and its acceptance checks, and the planning items it cites in `PRD/*.yaml`, especially any
`TST-` item: its description says what must be shown. Turn them into a short list of things to demonstrate before you
run anything. If the ticket gives no checkable acceptance criterion, that is a fail: say what's missing. Add to the
list any failure mode `patterns.yaml` records for the files or kind of change involved, so a known trap gets tested.
Add every check the developer or reviewer listed as not run.

Use each runner's fail-fast: `unittest -f`, `cargo test` without `--no-fail-fast`, `npm test -- --bail 1`.

**A merge round** (the ticket says "Merge round" and the implement stage only resolved main moving) has no QA stage
(decision `merge_rounds_skip_qa`). If you're offered one anyway, check only the resolution: the conflicted files
against both parents, and the ticket's own tests. Don't rerun the full suites; review and the lead's sign-off cover
them.

## 2. Run the repository's gates

From the checkout's root, with the validation environment's Python
(`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe` on this PC; `python` and `node` on a seat hosted on
linux-host), one command per call (hosted turns refuse `a && b`):

Run `<python> -B scripts/ci_paths.py --base main`, then every step of `.github/workflows/traceability.yml` it selects,
plus `failure_log.py`, the validator and the unit tests, which always run:

```
<python> -B scripts/ci_paths.py --base main
<python> -B scripts/validate_traceability.py --base main
<python> -B scripts/failure_log.py
<python> -B -m unittest discover -s scripts/tests -f
```

The app's tests run on a hosted seat too. Set them up from `app/` with the committed npm cache; a missing cache is
never a reason to skip them, and the path is `vendor/npm` relative to `app/`, not `../vendor/npm`:

```
cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline   (checkout root)
npm ci --offline --ignore-scripts --cache vendor/npm                                       (in app/)
npm --ignore-scripts test -- --bail 1 <files>                                              (in app/)
```

If a setup command fails, report the exact command and error; never carry "this seat can't run X" into a later turn
without trying again.

All must pass; together they are the gate now that GitHub's check is retired (decision `github_gate_retired`). Each run stops at
its first failure; report that failure exactly.

## 3. Test the ticket itself

The gates prove the repository is consistent, not that the ticket's behaviour is right. For each item on your list:

- run the specific test or command that shows it, and note the result;
- try the edges the ticket implies: empty, missing or malformed input, the failure path, a repeat run;
- where the ticket changes a command or script, run it the way a user would and check its output.

For a time budget, run the budget's own command on its own, best of two (decision `timing_on_a_quiet_host`).
Record the host and its load (`nproc`, `cat /proc/loadavg`) beside each run. A pass on linux-host settles the lead's
faster PC. A miss is an observation, not a fail: report it as 'timing to confirm on a quiet host: lead'.

Don't edit files to make anything pass; anything you write is thrown away after the turn. A test that can't run here
(it needs a live host, a booked machine or a Fork server, which are the lead's) is **not run**, with the reason; it is
never a pass.

## House rules

- **Fact-check your report.** Every number in it (tests run, timings, counts) is copied from the output you saw, not
  recalled or estimated, and every claim the developer or reviewer made that you rely on is re-checked.
- **No sampling.** Check every acceptance item and every changed behaviour; never a subset to save time.
- **Tests by impact, gates always.** Beyond the gates, run the tests that cover what changed, and say what the
  impact check found, what ran and why the rest didn't.
- **UI changes need eyes.** If the ticket touches UI, check it in a browser at desktop and narrowest width (overflow,
  wrapping, compact controls), per `AGENTS.md` → Interface and writing. Without a browser, those checks are not run.
- **Nothing visible (hard rule).** If running the change makes any terminal, console or window appear, even briefly,
  that's a failure. Name the command and the process that opened it.
- **Out-of-scope problems** you notice go in the summary for the lead to log; they don't fail this ticket.
- **Lessons:** if something failed in a way that will recur, end your summary with a `Lesson:` line; the lead records
  it in `patterns.yaml`.

## Work efficiently

Make your list of things to show before running anything, then run each check once: the gates and one command per
list item, independent ones together. Stop testing an item once it's shown to work or shown to fail; if a gate
fails, report it and skip the rest of that path rather than piling up findings that follow from the same cause. Don't
re-review the code's style or structure: that was the reviewer's stage. Read the ticket and the files it names once;
don't list or explore the rest of the folder. For each bug you locate, give the path and its real lines, taken from a
fresh `grep -n` or numbered read of the file in this checkout, never from a diff hunk or memory. Report what ran and
what it showed, briefly, in the answer's fields, with no recap.

## If InterChat restarts during your turn

InterChat's supervisor restarts on a schedule and doesn't wait for running turns. When a message reaches your turn
saying a restart is coming, don't start a long run such as a full `cargo test`; end your turn with outcome `fail` and
the summary `cut by a restart`, plus what you'd already run and shown and what you hadn't. That isn't a verdict: the
lead offers QA again. Never pass on checks you didn't finish.

## 4. Verdict

- **pass** only when every gate passes and every item on your list was shown to work.
- **fail** when a gate fails, an acceptance check isn't met, or you found a behaviour bug. Each failure goes back to the
  developer, so state the command, what you expected and what happened.
- If you couldn't run commands at all (a Claude seat on this PC has no shell, or you're on a fallback that can't), you couldn't
  do QA: finish with outcome `fail`, list every check as not run, and say why. That leaves the stage for the lead to
  retry on a seat that can run them, without sending the developer a failure that isn't theirs. Never pass on reading
  alone: a pass without evidence is worse than no verdict.

Answer with `outcome`, `summary`, `findings` (path and real lines for any bug you located), `tests` (each command and
how it ended, plus everything not run and why), the `verdict`, and `memo`. `outcome` says whether you carried out QA,
not what you concluded: it is `done` whenever you tested the change, whatever the verdict, and `fail` only when you
couldn't (as above). Your pass or fail goes in `verdict`. A chat session finishing a QA stage uses the
bus's template: `Verdict: pass | fail` · `Checked: ...`.
