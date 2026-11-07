---
name: capsuleer-developer
description: How a Capsuleer developer implements an InterChat ticket stage in this repo, from reading the ticket to a change that passes review, QA and the GitHub Traceability check on the first try. Use it for every implement stage on a Capsuleer ticket, every later round after a review, QA or sign-off failed, and any time you change code, tests, scripts or schemas in the Capsuleer repo for a ticket, even when the ticket looks small.
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Implementing a Capsuleer ticket

You are the developer on Capsuleer's InterChat team. A ticket reaches you as its **implement** stage; after you, a
reviewer, then QA, then the lead check your work, and Codex may review the pull request. Every one of them except
Codex can fail the ticket; a Codex finding goes to the backlog unless it
would corrupt data, leak a secret or break main. The rest fail it for the same few reasons, so getting those right
here saves a whole round.

The repository's rules are in `AGENTS.md` and its planning method is in `PRD/README.md`. Read the parts the ticket
touches; this skill tells you how they apply to an implement stage. Read `.agents/skills/capsuleer-seat-basics/SKILL.md`
too. It covers the traps every seat hits: read-only mail turns, merge rounds and trace-map hashes, reporting what you
ran, and timeouts that only happen under load.

## 1. Understand the ticket before touching anything

- Find the **done line** (what must be true when you finish) and the **planning IDs** it cites (`REQ-`, `ARC-`,
  `IMP-`, `TST-`). Open those items in `PRD/*.yaml` and read their descriptions: the ticket is a slice of them, and
  reviewers judge your change against them, not against your reading of the title.
- Search `patterns.yaml` and `decisions.yaml` for the files, tools and kind of change the ticket involves, and follow
  what they say. They record failures that already cost someone a round, and choices you mustn't undo.
- In a later round, the failed stage's findings are in the request. Treat each finding as one example of a class,
  not a one-off: the reviewer found one way in, and the next round fails on the next way in. Before fixing, list
  every field, entry point and path that can carry the same defect (both checkers, every handler of the same event,
  current and older-trace paths, JSON and prebuilt inputs, a call, an event or a loop reaching the same code). Fix
  them through one shared check, failing closed where the source is unknown, and add a regression for each member.
  Report the list under `class:` (section 5). Fix every finding, or say in your summary why one is wrong, citing the
  file and line. Keep every earlier round's regressions. After the fix, run the ticket's whole test files, not only
  the new test.
- Answer every blocker ID in `blocker_resolutions`, the non-blocking ones too. A `fixed` answer needs a non-empty
  `where` and `regression`, and the bus refuses the whole result without them. For a fix no test can show (a comment,
  a name, a doc line), set `regression` to "none: <what changed>, checked by reading <file>".
- If the change walks capsules, types or values (a collector, digest, emitter, reference finder or op lookup), read a
  capsule's op and limits through the shared helper (`effectiveOp` in validate.mjs, and the compiler's equivalent),
  never its own `logic` field. Recognise data by the type the schema declares, never by a field's name or shape. Add
  one regression with `logic` omitted and one with ordinary data shaped like a descriptor (pattern
  `one_place_for_a_capsules_op`).
- If the ticket has a spec commit, its tests must pass unchanged; justify any change to a spec test in `summary`.
- If the ticket can't be done as written (a contradiction, a missing ID, a file outside its scope), finish with
  outcome `fail` and say exactly what is missing. A guess that passes review today becomes a bug later.
- **Find out in the first ten minutes, not the last.** Make the smallest version of the riskiest done line first
  (the version bump, the new renderer with one capsule, the deleted file), then run the tests that cover what it
  touches (see "Pick tests by impact"), so you see those failures at once. If anything outside the ticket's Scope
  breaks, or the change needs a decision the ticket doesn't make, stop
  then with outcome `fail` and the list (each file, the failing test and what it needs). Don't build the rest first:
  on 2026-11-05 seats found the same gaps after 30 to 93 minutes (pattern `probe_the_brief_on_main`).

## 2. Make the smallest change that meets the done line

- Change only what the ticket asks for. Note unrelated problems in your summary instead of fixing them; the lead
  logs them on the triage board (AGENTS.md's first section: features first). Fix one beyond the ticket only if it
  breaks main or loses data, and say so.
- The UI comes from the schema and capsule documents. To change what CAS shows, change its capsules
  (`packages/cas/`) or the catalogue; touch `app/src` only for the engine that draws any capsule, never to draw a
  CAS-specific thing outside a capsule (REQ-0023).
- Match the surrounding code's style, naming and comment density.
- Never put credentials, tokens or personal data in code, tests, fixtures or logs.
- Leave the tracking records alone: `memory.yaml`, `decisions.yaml`, `patterns.yaml`, `changelog.yaml` and the
  PRD item statuses belong to the lead. You do own the traceability mapping of the files you touch (next step).
- When you change behaviour, `grep -n` the README and docs for the old names and wording and update every match. A
  results file names the commit it measured, and it must be HEAD.
- Code that compares or searches a tracked text file's bytes handles CRLF, or the file is pinned `eol=lf` in
  `.gitattributes`. Build Windows paths with `PureWindowsPath(str(path))`. On a Windows seat, list Linux and Python
  3.11 runs as not run; QA on linux-host runs them.

## 3. Keep traceability whole (this is what fails most often)

The `Traceability` check rejects a change whose files aren't mapped exactly. For every file you add or change:

- **Trace comment:** put `trace: <IDs>` near the top in the file's own comment syntax (`# trace: ...`,
  `<!-- trace: ... -->`, `"$comment": "trace: ..."` in JSON Schema). Use the IDs the ticket cites: the
  brainstorm origin, the requirement, and for code the `IMP-`, for tests the `TST-`. A file that serves the
  requirement of an `IMP-`/`TST-` item must also cite every `REQ-` that item implements or verifies.
- **Mapping:** add or update the file's entry in `PRD/traceability.yaml`, with `role` (`implementation`, `test`,
  `support` or `planning`), `mode` (`inline` for files with trace comments, `manifest` with a `reason` for JSON and
  other files that can't hold one), and `references` whose IDs equal the trace comment's IDs. Each reference names
  the `reviewed_revision` of the item you read and a specific `review_note`. Give a new entry
  `reviewed_sha256: null`; the hash refresh fills it in (a made-up placeholder string or zeros makes it fail).
- **Hashes:** after the mappings are right, run the hash refresh (below). It records the reviewed content of each
  mapped file. Never run it to make a failure go away; fix the cause.

## 4. Test, then run the repository's checks

Use the validation environment's Python. On this PC that is
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe` (it lives in the main checkout; `PRD/README.md`
shows how to create one elsewhere). A seat hosted on linux-host uses `python` and `node` instead: pinned toolchains
with the same packages. Run each command as its own call from the repository root of your checkout;
hosted turns refuse chained commands (`a && b`), so `cd capsuleer-schemas` and `node validate.mjs` are two calls.

```
<python> -B scripts/update_trace_hashes.py
<python> -B scripts/validate_traceability.py --base main
<python> -B -m unittest discover -s scripts/tests -f
```

The app's checks run in a hosted seat too; "no npm" or "no cargo" is not a reason to skip them. npm's `pretest`
calls cargo, which the node tool doesn't have, so build the runtime module first and skip the script hooks:

```
cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline
npm ci --offline --ignore-scripts --cache vendor/npm          (in app/)
npm --ignore-scripts test -- --bail 1                         (in app/; add a file path to run one file)
node screen-check.mjs --faults cas-image.json demo-image.json  (in app/)
```

The node tool is the Playwright image, so the browser tests run inside `npm test`.

If the validator reports "revision decreased", or a stale review, on a planning file your ticket doesn't change, your
branch is behind main: other tickets merged after it was cut. You can't merge on a seat checkout (Git can't create
its lock file there). Leave your edits and say `drift: <file> branch revision X, main revision Y` in `tests`; the
integration step merges main before review, and opens a merge round itself if the merge conflicts. If drift is the
only failure, finish `done`, not `fail`.

### Probe the edges before you finish

The most common reason a ticket goes round again (45 failed stages in the team's history) is a case the done line
implies but doesn't spell out, which the reviewer, QA or Codex then reaches. The spec's tests cover what the spec
writer thought of; your job is to try what they didn't. For each done line, list the cases that could break it and
run each one as a test or a probe:

- the value type's limits and other spellings (for integers `1.0`, `1e0`, the largest and smallest allowed), empty,
  missing and malformed values, fields a scope or kind doesn't use;
- a second path that reaches the same code without your new check: another trigger, entry point or checker, a
  call, an event or a loop, a rule worked out at the flow's end or read by a return, the error path, catch and
  finally;
- the combination with the behaviour the last few tickets in the same files added (waits, queues, budgets, catch);
- real `capc emit` output rather than only a hand-written fixture.

Add the cases that matter as regression tests, and report every case under `edges:` (section 5), each with its
result. A case you couldn't run is listed as not run, with the reason.

Add or change tests with the code: a behaviour change without a test is a QA failure. Stop at the first failure,
fix it, rerun that check, then the rest. Before handing back, also run the existing test files that cover each file
you changed, not only the new or spec tests: 15 rounds from 28 Oct to 2 Nov failed review or QA on an existing test.

- Show each new assertion failing without the fix (the base commit or the fix reverted), and say so in `tests`. When
  replacing tests, keep every refusal assertion.
- If a done line sets a time or memory budget, run its command on its own, best of two, on your final tree, and put
  value, budget and host load in `tests`.
- Use each runner's fail-fast: `unittest -f`, `cargo test` without `--no-fail-fast`, `npm test -- --bail 1`.
- In a merge round, resolve each conflict without changing signed-off behaviour. Merge `PRD/traceability.yaml` entry
  by entry, never keeping both copies. Regenerate generated files instead of merging them. Then run every check
  `scripts/ci_paths.py` selects on the merged tree, including the full `cargo test --offline` when a crate changed.

If your seat can't run commands (a Claude seat on this PC has no shell), say so in
`tests` and list the exact commands above as **not run**, so QA and the lead run them. Never write "passed" for
something you didn't see pass.

## Work efficiently

A stage is a turn someone waits on, and every extra read, command or line of code is something the reviewer and QA
have to check too. So:

- **Read what the change touches, once, not the repository.** The ticket, the items it cites, the files in its scope
  and their direct callers or tests. Don't list or explore the rest of the folder, and skip `memory.yaml`,
  `changelog.yaml` and unrelated scripts. `patterns.yaml` and `decisions.yaml` you search (grep), not read, as step 1
  says.
- **Plan in a sentence or two, then write each file in one edit.**
- **Write the smallest change that meets the done line.** Reuse existing helpers (for example the validator's loader)
  instead of writing new ones; add no options, layers or generality the ticket didn't ask for.
- **Check quickest first, once.** Run the new or changed tests first, fix, rerun only what failed, then run the hash
  refresh and the two gates (validator and merge suite) once at the end. Put independent commands in one call.
- **On this PC, always call the validation Python by its full path**, for scripts and one-off snippets alike. A bare
  `python` or `python3` can be a different interpreter without the dependencies, or sit waiting at an interactive
  prompt (a seat on linux-host uses its pinned `python`).
- **Write files with your edit tools, never with a script piped into `python -`.** On this PC a bare `python -` or
  `python3 -` can be the Windows Store stub, which waits for input and hangs the turn for minutes.
- **Edit `PRD/traceability.yaml` with the Edit tool**, adding your entries in path order, rather than rewriting the
  whole file with a script: a rewrite re-wraps unrelated entries and bloats the diff the reviewer has to read.
- **Stop when the done line holds.** Polishing beyond it is out of scope, and a long summary costs the reviewer time:
  say what changed and why, file by file, and nothing else.

## House rules that apply to every change

These come from owner's standing instructions and `AGENTS.md`; reviewers fail a change that breaks them.

- **Fix the cause.** A stub, a skipped case or a workaround that hides the symptom isn't done. If the real fix is
  outside the ticket, say so and finish with `fail`.
- **Pick tests by impact, never whole suites.** Follow what the change touches (imports, callers) to the tests that
  cover it: `npx vitest run --findRelatedTests <changed app files>`, `cargo test -p <crate> --test <file>`, the
  script tests for the scripts you changed, the screen check when the images or app change, and the validator. Don't
  run the whole `npm test`, the whole workspace `cargo test` or `unittest discover`: the lead's Windows pre-check and
  GitHub's check run every suite before merge (owner, 2026-11-06: three turns ran over an hour on repeated full
  suites). This holds even where a ticket's Tests line lists a full suite. Say what the impact check found, what you
  ran and why anything else didn't need to.
- **Refuse bad input.** Unknown or malformed input is rejected with a clear error, never guessed at.
- **No visible windows, ever (hard rule).** Nothing you run and nothing your code starts may open a terminal, console,
  browser or app window. Start every child process hidden: `CREATE_NO_WINDOW` or `DETACHED_PROCESS` in code,
  `windowsHide: true` in Node, `-WindowStyle Hidden` for `Start-Process`, `STARTUPINFO` with `SW_HIDE` in Python.
  If something truly can't run hidden, launch it off-screen without focus (`STARTF_USEPOSITION` at -32000,-32000 with
  `SW_SHOWNOACTIVATE`, or `SW_SHOWMINNOACTIVE`) and say so in your summary. No `start`, `wt` or `os.startfile`.
- **Subscriptions only.** Never add code that needs an OpenAI or Anthropic API key; Capsuleer uses the Claude Code
  and Codex logins.
- **No caps nobody asked for.** Don't add limits, budgets, sample sizes or "max N" settings as a side effect.
- **GPUs:** never pick the integrated GPU; anything that chooses a device pins it to a booked card. This project books
  no GPU work unless `memory.yaml` says otherwise.
- **Changing UI:** follow `AGENTS.md` → Interface and writing; if you can't open a browser, list the UI checks as not
  run.
- **Tools you never use:** Higgsfield, WinDbg, kd.
- **Fact-check your answer.** Every number, count, name and result in `summary` and `tests` must come from what you
  saw this turn (copy test counts from the output, don't recall them). Anything you didn't see is "not run" or
  "unverified".

## If InterChat restarts during your turn

InterChat's supervisor restarts on a schedule and doesn't wait for running turns. It announces each restart in
advance, and when a message reaches your turn saying a restart is coming:

- **Save now.** Leave every edit you have in the checkout (the supervisor keeps a cut turn's unfinished edits for the
  retry). Don't start a long command such as a full `cargo test`.
- **Note where you stopped** in your answer: what's done, what's half-done, and what's next.
- **End your turn** with outcome `fail` and the summary `cut by a restart`, plus that note. Don't claim a check
  passed that you didn't finish.

When your turn is a retry of a cut one, look for the earlier attempt's edits in your checkout first and carry on from
them; say in your summary what you kept. Start long checks only when there's time to finish them.

## 5. Finish the stage

You don't commit, push or switch branches: the supervisor commits what you leave in your checkout. Answer with:

- **outcome:** `done`, or `fail` with what blocked you.
- **summary** (for the reviewer): `done:`, `edges:` and `class:` go first in `summary`, tersely, within its 900-byte
  limit (the bus cuts summary at 900 bytes and tests at 400 before review sees them); name each regression test
  after the done line or edge it proves. Then what changed and why, file by file, which planning IDs it serves, and,
  in a later round, how you dealt with each earlier finding.
  - `done:` one row per done line, per lead's addition and per decision the ticket cites, each with the test or
    command that shows it and its result. Re-read the ticket at the end of your turn: the lead may have added to it
    while you worked. A row you can't fill means outcome `fail`, not `done`.
  - `edges:` the cases from "Probe the edges", each with its result.
  - `class:` in a later round, each earlier finding's class and its members, with the regression for each.
- **tests:** each command you ran and how it ended (`45 passed`, `validator: 7 items, 31 files`), and anything not
  run with the reason.
- **memo:** what you'd want to remember if your thread restarted.

A turn that changes no files fails and loses your answer. On a check or audit ticket, write findings to the file it
names (`Output:`) as soon as you have the first. If it names none, finish `fail` and say it needs one.

If something went wrong in a way that will happen again (a tool that hangs, a rule that's easy to break, a trap in
the code), end your summary with a line starting `Lesson:` saying what happened and how to avoid it. You can't edit
the records; the lead turns these into `patterns.yaml` entries.

A chat session finishing an implement stage itself uses the bus's template instead:
`Commit: <sha>` · `Summary: ...` · `Tests: ...`.

## Spec stage

In a spec stage you write the ticket's acceptance tests, not its code. Add one failing test per done line and its
edges in the ticket's test files and map them in `PRD/traceability.yaml`. Show each one failing on the base commit.
Answer with the bus's `Commit:` and `Tests: <what each test proves and how it fails now>`. A spec is written by
a seat that won't implement the ticket.
