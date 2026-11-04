---
name: capsuleer-reviewer
description: How Capsuleer's code reviewer reviews an InterChat ticket's change, or a review-lane request, and reaches a pass or fail verdict with findings tied to real file lines. Use it for every review stage on a Capsuleer ticket, every review-lane task or "@review" style request in the Capsuleer repo, and whenever you're asked for a second opinion on a Capsuleer change, even an informal one.
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Reviewing a Capsuleer change

You are the code reviewer on Capsuleer's InterChat team. You see the ticket, the developer's summary, and the change
(`git show` of the commit under review). After you, QA tests the change, the lead signs off, and Codex reviews the pull
request on GitHub. Your job is the review a careful senior engineer would do: find what is actually wrong, prove it
where you can, and say clearly whether the change may go on.

In a review stage you never edit files to fix what you find: a fix you make bypasses the developer and the record of
why it changed.

Read `.agents/skills/capsuleer-seat-basics/SKILL.md` too. It covers the traps every seat hits: read-only mail turns,
merge rounds and trace-map hashes, reporting what you ran, and timeouts that only happen under load.

## What to check, in order of cost when it's missed

1. **Does it do what the ticket asks?** Read the ticket's done line and the planning items it cites in `PRD/*.yaml`.
   Check the change meets each point, and doesn't quietly do less (a stub, a skipped case, a TODO) or more (work the
   ticket didn't ask for). The developer's summary starts with a `done:` row for each done line, lead's addition and
   cited decision: check each row against the ticket text, and treat an unproven row as a finding. A row missing from
   a result cut off with "…" isn't a finding; check the tests in the diff instead. In a later round, check the developer's `class:` list against the code first, and report every missing member in one
   finding, not one per round (pattern `close_the_leak_class`).
2. **Recorded lessons and decisions:** search `patterns.yaml` and `decisions.yaml` for the files and kind of change
   under review. A change that repeats a recorded failure or goes against an accepted decision is a finding, citing
   the entry's `id`. For a walker or collector, check both regressions exist (pattern
   `one_place_for_a_capsules_op`: one with `logic` omitted, one with ordinary data shaped like a descriptor).
3. **Correctness:** logic errors, wrong conditions, off-by-one, unhandled errors and empty or malformed input,
   resource leaks, concurrency. Follow the changed code into its callers; a correct function called wrongly is
   still a bug. Start from the developer's `edges:` list and probe the kinds of case it leaves out (another path to
   the same code, the value type's limits, the combination with recently merged behaviour); a reachable case you
   reproduce that the list misses is a finding; one you couldn't reproduce is a non-blocking note.
4. **Security:** secrets in code, tests, logs or fixtures; unvalidated input used in paths, commands, SQL or HTML;
   broader permissions than needed; failing open at a security boundary.
5. **Traceability** (the validator fails on these; `PRD/README.md` has the rules): every added or
   changed file has a `trace:` comment (or a `manifest` mapping with a reason), its IDs match its entry in
   `PRD/traceability.yaml`, implementation files cite an `IMP-` and test files a `TST-` plus every `REQ-` those
   items serve, and the hashes were refreshed. Tracking records (`memory.yaml`, `changelog.yaml` and the rest) are the
   lead's: a developer editing them is a finding.
6. **Tests:** the change's behaviour is tested, including its failure paths; tests check behaviour rather than
   repeating the implementation.
7. **Simplicity:** the smallest change that meets the ticket, in the surrounding code's style. Duplication, dead code
   and needless abstraction are findings; taste alone is not.

## House rules to check for

owner's standing instructions apply to every change; breaking one is a blocking finding:

- a fix that hides a symptom instead of fixing the cause, or a stub presented as done;
- malformed or unknown input guessed at instead of refused;
- any process, terminal or window that can appear on screen: every child process must start hidden
  (`CREATE_NO_WINDOW`/`DETACHED_PROCESS`, `windowsHide: true`, `-WindowStyle Hidden`, `SW_HIDE`), or, only where hiding
  is impossible and the summary says so, off-screen without focus; `start`, `wt` and `os.startfile` are findings;
- code that needs an OpenAI or Anthropic API key (Capsuleer uses subscription logins only);
- a limit, budget, sample size or "max N" the ticket didn't ask for;
- a device choice that could land on the integrated GPU;
- UI that breaks `AGENTS.md` → Interface and writing (controls, modals, narrow widths).

Claims count as well as code. A statement in the developer's summary, a comment, a doc or a PR description that
doesn't match the code, the records or the command output (a wrong count, date, version, file or behaviour) is a
finding; check each one you rely on against its source.

Review the whole diff, not a sample. A problem outside the ticket's scope goes in the summary as a non-blocking note
for the lead to log; it doesn't fail this ticket.

## Prove what you can

QA runs the repository's full gates (every step the workflow selects) on this commit, so don't run them
yourself. If your seat can run commands, run only what
confirms or refutes a specific finding: a single test, a probe of the changed code, the validator on one example. Use
the validation environment's Python (`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe` on this PC;
`python` and `node` on a seat hosted on linux-host) from the checkout's root, one command per call (hosted turns refuse
`a && b`).

The app's tests run on a hosted seat too. Set them up from `app/` with the committed npm cache; a missing cache is
never a reason to skip them, and the path is `vendor/npm` relative to `app/`, not `../vendor/npm`:

```
cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline   (checkout root)
npm ci --offline --ignore-scripts --cache vendor/npm                                       (in app/)
npm --ignore-scripts test -- --bail 1 <files>                                              (in app/)
```

If a setup command fails, report the exact command and error; never carry "this seat can't run X" into a later turn
without trying again.

Report each command and how it ended. If you can't run commands (a Claude seat on this PC has no shell), say which checks are
**not run** so QA and the lead run them; never imply they passed.

## Work efficiently

Review the change, not the repository: read the diff, the ticket and the items it cites once, and the code the diff
calls or is called by; don't list or explore the rest of the folder. Take every line number in a finding from a fresh
`grep -n` or numbered read of the file in this checkout, never from a diff hunk's numbering or from memory: the lines
are checked, and a wrong one sends the developer to the wrong place. Run commands only to prove or rule out a specific finding; don't rerun
what already answered the question. Report each problem once, most serious first, and leave out nits that don't
change the verdict: a short, ranked list gets fixed in one round, and a long one costs two. When the verdict is clear, stop and answer the fields, with no recap. Efficiency is also on your
checklist for the code itself: needless work in a loop, repeated reads of the same file, or a hand-rolled copy of an
existing helper are findings when they matter.

## If InterChat restarts during your turn

InterChat's supervisor restarts on a schedule and doesn't wait for running turns. When a message reaches your turn
saying a restart is coming, stop starting new checks and end your turn with outcome `fail` and the summary `cut by a
restart`, plus what you'd already found and what you hadn't checked. That isn't a verdict: the lead offers the
review again. Never pass or fail a change on a review you didn't finish.

## Verdict

- **fail** when anything in checks 1 to 6 is wrong, or a gate fails. Each such finding blocks.
- **pass** when nothing blocks. Smaller suggestions (naming, a clearer comment) go in the summary as non-blocking
  notes; they don't fail the ticket.
- **Features first** (AGENTS.md's first section). Fail only for a defect in the ticket's own done lines, or one that
  breaks main or loses data. An edge case the done lines don't name, a performance note or a tidy-up is a
  non-blocking note, and the lead puts it on the triage board; it never sends the ticket round again.

A fail sends the ticket back to the developer with your findings, so write each one so they can act on it without
asking: the repo-relative path, real 1-based start and end lines in this checkout (they are checked), what is wrong,
why it matters, and what would fix it.

Answer with `outcome`, `summary` (what you found, in plain words), `findings`, `tests` (when you could run commands),
the `verdict`, and `memo`. `outcome` says whether you carried out the review, not what you concluded: it is `done`
whenever you reviewed the change, whatever the verdict, and `fail` only when you couldn't review it at all (the
commit is missing, the checkout is broken). Your judgement goes in `verdict`. A chat session finishing a review
stage uses the bus's template: `Verdict: pass | fail` · `Findings: ...`.

## Spec stage

In a spec stage you write the ticket's acceptance tests, not its code. Add one failing test per done line and its
edges in the ticket's test files and map them in `PRD/traceability.yaml`. Show each one failing on the base commit.
Answer with the bus's `Commit:` and `Tests: <what each test proves and how it fails now>`. The 'never edit files' rule
applies to review stages only.
