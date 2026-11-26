> Carried over from the reference repository `memory-like-a-sieve` (`stages/core-config-design.md`, tag `reference-2026-11-20`, commit 6ce9ee6). A written design only: no code came with it. Where it describes "today" or the old code, that is the old system.

# Sieve core: editable, configurable, extendable, testable (design for the owner's approval)

Owner, 2026-11-20: "settings, patterns, rules, hooks, buckets, everything that makes up core can be edited easily,
configured easily, extended easily, tested easily." Approved by the owner and built (2026-11-20 and 21), except where
marked not built.

## How the old system was (checked in its code, 2026-11-20)

- **Buckets.** The ten names are in `schema/buckets.json`, but each bucket's reader is its own Python file with its
  instructions written inside the code. A new bucket means new code.
- **Patterns.** About 50 word patterns sit inside the code (CAUSE 20, the stop check 10, the after-tool record 8, the
  compaction check 6, and others). Changing one means editing Python.
- **Model instructions.** About 10 sit inside the code.
- **Settings.** Nine on/off switches are environment variables, spread across files. The model and effort are fixed in
  the code.
- **Hooks.** Which part runs at which hook moment is written only in the live test harness, not in anything that can
  be shipped. The installer only installs the recording hook.
- **Core rules and the user's rules are tangled.** CAUSE's checks fire only when the user's CLAUDE.md says the same
  rule.
- **Tests.** 38 test files in Python. Checking a changed pattern means writing a Python test.

## The design

### 1. Everything that makes up the core is a file, not code

One folder, `packages/core/config/`, shipped with the package:

| File | What it holds |
|---|---|
| `settings.json` | every switch: the record, changes, SemAtlas, read-back, impact, judge, skills, how many times the reading pass reads each piece (`reading.runs`, 2) and whether one more reading settles what they disagree on (`reading.tiebreak`, true; `buckets.md`), whether a model call may send pictures (`models.images`, false; below, under `systems.json`) (no limits: Sieve sets none of its own; models, effort and the cliproxy are in `systems.json`, below) |
| `buckets.json` | the ten buckets: name, what each holds, its reader's instructions file, what the brief shows from it, which hook moments use it |
| `rules.json` | the core's own enforcement rules: what each guards, at which moment, its patterns, what a check does (stop or warn), on/off, and its test examples |
| `hooks.json` | the four moments: which Claude Code events and which parts run, in what order; Claude Code's own time limits, with where each is documented (the core asks only for SessionEnd's 60 s; a layer may set `timeout_seconds`). Claude Code's 10,000 characters per output: context past it is split into standalone parts of whole items (`staged.ts`, 2026-11-26, r-81f03c01): the main hook gives part 1, `part_hooks` extra SessionStart entries (`--part k`, 7 from the measured brief) each give one more, and the rest comes with the next prompt and tool calls, a call that would change files being refused, with the next part as its reason, until all have arrived. The parts named in `repeat_once` (the record-giving ones) don't give a record line (`- ` item) they already gave this agent since the last compaction or /clear (`repeats.ts`, 2026-11-26, r-85697f92; 14.6% less over a real session, no record lost); instructions, warnings and deny or block reasons always come. What the end-of-turn parts say when they run inside SessionEnd (a headless `claude -p` run), whose output Claude Code discards, is kept in the state folder's `undelivered.json` and shown to the owner (a system message), and passed to the agent to repeat, at the next message or session start; only then is it taken off |
| `instructions/*.md` | every model instruction as plain text, one file each |

The code only carries out what these files say.

### 2. Three layers, later ones win

1. **The core** (shipped, never edited in place).
2. **The user** (`~/.sieve/config/`): their own changes for every repo.
3. **The repo** (`.sieve/config/` in the repo): changes for that repo only.

A layer can change a value, switch something off or add something. It can't silently remove anything: Sieve can always
show what was changed and where (`sieve explain`).

### 3. The user's rules stay theirs

The user's rules stay in CLAUDE.md and skills, as now. Each core rule says whether it always applies or only when the
user's own rules state it (`needs_user_rule: true/false`). The owner decided (2026-11-21) that core rules apply by
default, so every core rule has `needs_user_rule: false` and `sieve check` warns about one that doesn't.

### 4. Extending it

- **A new bucket:** an entry in `buckets.json` and an instructions file, which `sieve check` accepts. Not yet without
  code: the reading pass and the brief read a fixed list of buckets (`READ_BUCKETS` in `src/reading.ts`, the sections in
  `src/brief.ts`), so a new bucket is checked but not filled or shown until they read it.
- **A new rule using existing kinds of check:** an entry in `rules.json` with its patterns and examples. No code.
  Built (2026-11-21): a rule's `checks` name the tools, the pattern that breaks it, an `allow` pattern and
  `except_paths` for what is fine anyway, and `action` stop or warn; they run before each tool call
  (`src/parts/rulecheck.ts`). Skill checks, for any skill in any repo (owner, 2026-11-22): `requires_skill` keeps the
  rule once that skill was used in the session; `changed` names the work the check covers (a pattern for changed
  files: before a command, what its git repo's branch changed from the default branch, committed or not, following
  the command's own `cd` or `git -C`; at the end of a turn, the files the turn's tools changed); `unless_changed`
  names changed files that satisfy it; and `at_stop` also reminds at the end of a turn (`src/parts/stopcheck.ts`).
  `unless_asked` (2026-11-25) names a pattern for the owner's message: a turn whose owner message (their own words)
  matches it sets the check aside for that turn (kept as `asked.json` in the session's folder, names only); the core
  rule `scoped_tests` uses it, so the whole test suite runs only when the owner asks for a full run.
  Skills Sieve ships are in `config/skills/` and `sieve install` copies them into the repo's `.claude/skills` (a copy
  without Sieve's mark is the owner's and is left alone; a skill the repo doesn't allow isn't copied). Every skill
  check starts off in a new repo except `docs_current`, the documents check with the `keep-docs-current` skill, which
  warns. A check may name the tool `Reply` (2026-11-24): it reads the agent's last reply at Stop and a sub-agent's at
  SubagentStop, and reports (a reply can't be unsaid): `no_secrets` reports a secret-looking value there. `no_secrets`
  also stops a command that prints a secret (a token's variable echoed or printenv'd, the whole environment listed, a
  `.env` or `~/.codex/config.toml` read whole), and no longer takes a bare 32+ hex run (a commit hash) or `Bearer
  $VARIABLE` for a secret. At PermissionRequest the same stops deny the permission (part `rulecheck`): a call that
  reaches the permission dialog without a PreToolUse decision (a part that failed or ran out of time) isn't put to the
  owner. A rule's `enforces` names a pattern for the rule files' lines it enforces (the Rules bucket's `enforced`).
- **Decisions and commitments before a tool (2026-11-24; the reference's S84, S92, B43; `src/parts/standing.ts`, run
  by the `readback` part after the hold):** a call that puts back a value only a replaced decision holds, or that goes
  against a current decision (`decisions_hold`), and a call that does what an open commitment's "before X" holds back
  (`commitments_gate`: run, commit, push, merge, publish or change, with the words after the verb naming what), is
  stopped. Only what the call touches is judged: a replaced decision's value written with its subject beside it (a
  number or version only with one of the decision's words on its line, or the current value in the call too); a
  current decision's value that an edit, or a Write over the file, takes out, or a command names, with its subject;
  one line of the call holding most of its key words; a commitment whose gate the call does. A command that only
  reads, and the prose a command carries (a commit message, a heredoc), touch nothing. The judge role decides
  (`judge-standing.md`; it is shown the session's calls since a commitment was made, to tell whether it was met, and,
  since 2026-11-25, the read-backs the owner confirmed after the items were filed: a call doing what one approves is
  the owner's newer word, and a one-off decision, "publish 0.2.0 now", is carried out by doing it; and, since
  2026-11-26, the owner's own messages written after the items, each with its time: the owner's words only, as
  `author.ts` reads them, so the agent's words, relayed messages, notices and pasted text never count. When the owner
  has since ordered what a decision ruled out, the judge answers `OVERRULED` with the owner's words; the quote must
  stand in an owner message later than the decision, or the call is stopped. An overruled decision lets the call
  through and is marked superseded, its history holding the owner's words and when they were said. Found live: "build
  nothing, design only" decisions stopped the build the owner had ordered. A question, thanks or unclear words
  overrule nothing; checked on the real judge, 3 runs each: the live order passed 3 of 3, "is it built yet?" and
  "thanks" were stopped 3 of 3);
  when no model answers, the patterns do (and the owner's messages change nothing) (a replaced value written again, a current value replaced on a line of the
  same shape, a gate's call), and the stop says so. Measured on this repo's 9,300 real tool calls (2026-11-24): 2%
  touch something (one judge call each, about 2 s); the live judge stopped none of 60 such real calls, and stopped
  all of the fault cases, 3 runs of 3. The owner's yes to a read-back naming the stopped call (`standing-` and 8 hex
  digits) lets it through once; a confirmed read-back newer than the item that names its id, or the value put back, is
  the owner's newer word, and the call passes. A value compaction repair already stops is left to it.
  *An event that isn't a tool call* (2026-11-26, visual-atlas.md §1, core change 5; c-38842f78): `judgeEvent(config,
  root, folder, event, now, options, calls, transcript?)` (exported from the core) judges a described event, `{ what,
  shows, removed?, items?, source? }` ("a capture of the home screen shows the header region changed"), against what
  stands: the current decisions and open commitments the caller names in `items` (a recorded link, such as a region's
  decision link; judged by the model only, since a link says an item governs what changed, not that the change goes
  against it), and the decisions what it shows touches, found as for a call. Same judge instructions (the user message
  says it is an event, not a call), same verdicts, same release rules: a read-back naming the event's `standing-` id
  after its stop lets it through once, a confirmed read-back newer than an item naming it removes the item, and the
  owner's own later messages that order what a decision ruled out overrule it (marked superseded). `decisions_hold` and
  `commitments_gate` switch it as before a tool. It returns `{ id, stopped, verdicts, by, reason, released? }`; the
  caller decides what a stop does. Nothing standing for it: no model call.
- **A new kind of check:** a part in `packages/core/src/parts/`, added to the hook's parts (`PARTS` in `src/hook.ts`)
  and then named in `hooks.json`, which can only name parts that exist (`sieve check`). This needs code.

- **An extension (owner, 2026-11-22):** optional work outside the core, switched on or off per repo. Built
  (`src/extensions.ts`): an extension is a folder with `extension.json` (`name`, `what`, `main`, and `parts` (and
  `background`) by event, each part named `<name>.<part>`), its code (`main`, a module exporting `parts` in the hook's
  Part shape; `source`, if given, is loaded instead while `main` isn't built, and, only when Sieve itself runs from its source as
  the tests do, while it is newer than `main`; a built Sieve always runs `main` once it exists), and `config/` with its own `settings.json` (keys of its own; it may not change the core's), `rules.json`
  and `instructions/`. Sieve ships some in `packages/core/extensions/`; another is named by `path` (relative to the
  project in the repo's layer, to SIEVE_HOME in the user's). `settings.json` `extensions.<name>.enabled` switches one
  in any layer; a new repo starts with every one off. While one is on, its `config/` is a layer after the core's (so
  the user and the repo can still change its settings, and `sieve explain` names it `extension:<name>`), and its
  parts run after the core's for the same event, except the core parts `hooks.json` keeps `last` (the change memory,
  last before a tool); its code is loaded only when one of its parts runs. While it is off, nothing of it is read.
  `sieve check` checks every extension it knows, on or off; `sieve extensions [on|off <name>]` lists and switches
  (and installs the hooks at once, since an extension can add events); the app has an Extensions page. An extension
  can count numbers of its own (owner, 2026-11-22): `extension.json` `metrics` names a function in its code's `metrics`
  export, called with the config and the state folder, returning `[{ name, value, what }]`; the Extensions page shows
  them for each switched-on extension, with no app change, and a failure as a problem beside the rest. Since
  2026-11-23 (owner approved) an extension can also add CLI commands (`commands`: word -> function in its code's
  `commands`, called with the arguments and `{ project, root, config, print }`), and answer questions by name
  (`answers`: its own, which other parts ask with `askExtensions`, or the core's `CORE_QUESTIONS`; the reading pass asks
  `reading.filed` with the items it just filed, and keeps each answer's "may be the same as" as `related` on the item;
  the on-stop check asks `stopcheck.delegated` with `{ session, folder, transcript_path }`, and each answer lists the
  sub-agents and delegates still running as `{ id, what, brief, files? }`, which **guards** gives, below; and, since
  2026-11-26 (visual-atlas.md §1, core change 4; c-38842f78), the done check (the `records` part, in the foreground
  Stop hook) asks `done.claims` with `{ session, folder, project, transcript_path, claims }`, the reply's claims as the
  claim reader read them, `[{ sentence, kinds }]`; each answer is a list of `{ sentence, why }`, claims lacking the
  evidence the extension holds them to, and any finding sends the turn back as the core's own records rules do (only
  reported once Claude Code says a stop hook already sent the turn back, or when the reply is a read-back). The reply
  is read for claims for it only while a switched-on extension answers `done.claims`: with none, nothing changes. An
  answer that isn't a list of findings, or an extension that fails, sends nothing back).
  - **evidence** (owner approved, 2026-11-22; the old system's EFFECT and RESULT, rewritten): after each tool, a shell
    command in command position (also after a loop's or condition's `do`, `then`, `else`; found by the audit of
    2026-11-24: a run in a `for ... do` loop went unrecorded) that runs tests, lints, builds or a project's checks
    (`gh pr checks`, a validate script, `sieve check`; quoted text and heredoc bodies taken out first; a runner asked
    for `--help` runs nothing; the folder it ran in follows each `cd`, with Git Bash's `/d/...` read as `D:\` on
    Windows) is
    judged by the runner's own summary line before its exit status, which a pipe, a `;` or a `||` can hide; with no
    summary line the exit status decides only when it is the runner's, else the outcome is unknown. A runner that never
    started (a missing module or command) is neither a pass nor a fail; a chained command's own error after the tests'
    passing summary isn't the tests'. Each run carries what it covers (the whole suite, or the tests or modules it
    names) and the folder it ran in (after any `cd`). Runs, the files the file tools changed, and the files a shell
    command wrote (cp, mv, tee, a redirect, a script; a path in a variable the command set is resolved) go in the
    session's `evidence.jsonl`, as does the start of each turn. A run started in the background counts from its start,
    its result only once its `<task-notification>` came (read from the output file it names), whether that came as
    its own entry or was queued into a turn while the agent worked. At Stop, the turn's texts (not only the final message)
    are read by the core's claim reader (`src/claims.ts`, below), and each claim that the tests pass, the code builds,
    or work is done is checked against the agent's own runs and changes before it was written, in the order the
    transcript shows the calls (timestamps run backwards), and only the runs in a folder holding the changed files: a
    failed, unreadable or never-started last run, none at all, a change to code after it (a log or a note isn't), or a
    passing narrower run after a failing whole suite is reported to the owner and the agent; never blocked; a "done"
    only in a turn that changed files. Before each owner message (and at the start), a task the reading pass marked
    completed with no passing test or build after its last change and before it was called done, a code task completed
    in a turn with no change and no passing run, and none since it was opened (a delegate's runs count for it), a task naming files nothing in its turn changed (any change counts there, a document's too; a task whose turn changed only the documents it names needs no run), and a fact about runs
    marked established with no passing run in its turn, are listed once as claimed, to the owner (a system message) as
    well as the agent. Only turns whose start the extension saw are judged. Settings `evidence.claims`,
    `evidence.brief`.
  - **The claim reader** (core, `src/claims.ts`; owner, 2026-11-23, the fix plan's items 1 and 3): one reader for the
    done check and the evidence extension. The judge role reads which sentences of the agent's reply are its own claim,
    now, that tests pass, a build is clean, work is done, or the whole system works (`whole`, for the known-faults
    gate below) (`judge-claims.md`), on wherever a model is set up
    (settings `claims.judge`); a description, a proposal, a plan, a condition, a refusal, a quote, someone else's words,
    a past run and a partial count are not claims. The patterns (`claims.*` in `rules.json`) are the last fallback: a
    model that fails is announced, and a report built on the patterns' reading says so. A blockquote, a read-back's
    lines and a question never go to the judge. One reading per text per turn is kept, so the checks at one Stop share
    a call.
  - **Claim kinds and kinds of evidence an extension adds** (2026-11-26, visual-atlas.md §1, core change 3;
    c-38842f78): `extension.json` `claims` maps a claim kind (a word of letters starting with the extension's name, not
    a core kind) to `{ what, pattern?, evidence? }`: `what` is told to the judge after `judge-claims.md`, and the
    judge's answer naming the kind counts; `pattern` (in its `rules.json`) reads it when no model answers, as the core's
    `claims.*` do; `evidence` names the kinds of evidence that back it. `extension.json` `evidence` maps a kind of
    evidence (`<name>.<word>`) to `{ what, pattern }`: a shell command the pattern matches is a run of that kind for the
    evidence extension, after its own kinds (tests, lint, build, check), judged by the same summary line and exit
    status. At Stop the evidence extension checks a claim of an added kind against its backing kinds: none before it,
    the last one failed, unreadable or still running, or the code changed after it, is reported as any claim is. The
    core never knows what a kind is about. `sieve check` refuses a kind that isn't the extension's own word, a pattern
    not in `rules.json`, and a claim backed by a kind no switched-on extension gives. With no extension adding one, the
    judge is asked exactly as before and nothing else changes.
  - **guards** (owner approved, 2026-11-22; the hard rules in CLAUDE.md): before a tool call it stops a force-push
    (`--force`, `-f` in a flag group, `--force-with-lease`, `--mirror`, a `+refspec`, also one held in a variable the
    same command sets, `gh api` forcing a ref; after `cd`, `&&`, `;` and with `git -C`) and a branch's protection or a
    ruleset changed through `gh api`; a history rewrite (`filter-branch`, `filter-repo`, BFG, `reflog expire` or
    `delete`, `update-ref -d` on a branch; their `--help` and `--version`, and filter-repo's `--dry-run` and
    `--analyze`, pass); a write outside the repository (the file tools by their path; shell commands by their
    redirections and the common writing commands, `cd` and `Set-Location` followed in order, a subshell's or command
    substitution's `cd` only until it closes); an Agent or T3 `delegate_task` call while three are running; a sub-agent
    run in the foreground (Agent's `run_in_background: false`, `delegate_task`'s `mode: "wait"`) while another runs or
    when its brief describes long work (`guards.long_work`; owner, 2026-11-23, c-05b5104c), told to run it in the
    background; and a detached run (`nohup`, `setsid`, `disown`, `screen -dm`, `tmux new -d` always; a single `&`,
    `start /b` or `Start-Process` without `-Wait` unless the same command waits for it), also in the code a sub-agent's
    or delegate's brief asks for (not code its words forbid: "Never use `nohup ... &`"). Rebase, `commit --amend` and
    `reset --hard` pass: they move only this checkout's branch, publishing the result needs a force-push (stopped), and
    the old commits stay in the reflog (whose clearing is stopped). Writes may go to the project's repository (its top,
    also for a session started in a subfolder, and every `git worktree` of it, asked of git only for a path outside
    the rest), the system's temp folder (Claude Code's scratchpad is in it), `~/.claude/projects/*/memory/` and
    `~/.claude/plans/`, and `guards.allowed_paths`. Running
    sub-agents and delegates are counted from the session's transcript and its sub-agents' (a background launch runs
    until Claude Code's `<task-notification>` or T3's "Delegated task ... [status]" names it), plus the calls the guard
    let through whose result hasn't come (foreground agents, parallel calls). A stopped call is kept in the session's
    `guards.json` by its tool and a hash of its input (`guard-` and 8 hex digits); once the owner confirms a read-back
    naming that id, later than the stop (`readback.json`), or naming the exact shell command in its code (inline or a
    fenced block, before the stop too), the same call goes through once, while that read-back is open. A call let
    through that fails (PostToolUseFailure) gives the yes back, so exactly the same call goes through again; one that
    succeeds spends it. A stop says plainly why no earlier yes counts (none named the id or the exact command, or the
    yes was used by a call that succeeded). It answers the core's `stopcheck.delegated` (2026-11-24): the sub-agents
    and delegates running now, as counted above, plus a background agent that had finished and was resumed by a
    `SendMessage` and hasn't ended again, each with its description, its brief (a resumed one's adds the messages) and
    the text of the `.md` or `.txt` files its brief names (a brief kept in a file). The on-stop check (`parts/stopcheck.ts`)
    then says work the agent said it would do is "with a background agent still running", naming the agent, instead
    of "left undone", when its id is in such an agent's description, brief or files, or two in three of its words are
    (plain words, and how-words such as "test first" or "background agent", left out; of several, the one whose own
    brief holds most). With guards off, nothing answers and every such item is reported as before. Settings
    `guards.force_push`, `history_rewrite`, `outside_writes`, `allowed_paths`, `delegates`, `delegate_limit` (3, the
    owner's rule), `detached`, `foreground`; a layer may also switch a rule off. Its rules carry no core `checks`, so `rulecheck`
    doesn't run its patterns again. Not caught: a relative path after a `cd` the guard can't resolve (a variable),
    writes by programs it doesn't know (`git clone` into another folder, `npm install -g`, a script's own writes),
    PowerShell's backtick-escaped quotes (read as plain quotes), `Win32_Process Create` and
    `[Diagnostics.Process]::Start`, a detached run asked for in a brief's prose rather than its code, an agent resumed
    with SendMessage or started by the Workflow tool, and two parallel calls whose hooks run at the same moment. Stopped
    though harmless: a `Start-Process` the command ends with `Stop-Process` rather than waits for, and opening a file or
    URL with `Start-Process`; the owner's read-back lets such a call through.
  - **visual** (owner, 2026-11-25/26: the design `docs/design/visual-atlas.md` accepted and ordered built; built
    in six parts, all merged by 2026-11-26). Part 1, capture and store: `sieve visual capture [screen ...]` captures each declared screen
    (`visual.screens`: name, url, and optionally steps, viewports, data, masks, color_scheme, user, real_data) at each
    viewport in a hidden headless Chrome or Edge driven over its DevTools protocol with Node's own WebSocket (no new
    package; `visual.browser` names one, else the usual places are tried). Animations are paused and transitions
    turned off (`visual.hold_still`, on by default); the clock is live unless `visual.clock` holds it at an instant;
    remote responses are recorded as not controlled. Declared masks (`visual.masks` and a
    screen's own) are blanked in the page before the shot, so their content never reaches the store, and a mask that
    matched nothing is reported. Regions are the elements with a box the shot shows (their place in the tree, tag,
    box, role and name from the accessibility tree, test id, id, own text, a few computed styles), with masked text
    never kept and the rest passed through the same secret redaction as Sieve's other records; boxes the shot doesn't
    show are counted. Each capture records its comparison context: checkout, commit and a hash of any uncommitted
    changes, each declared data source's fingerprint or "declared, not observed" (a source under `.sieve/state` is
    read from the state root, also from a worktree), the steps, the user's name, viewport, the colour scheme the page
    saw (with none declared the headless browser follows the machine's), browser, platform and fonts. Images are kept
    by SHA-256 under `visual/images/`, apart from each capture's record
    (`visual/captures.jsonl`, schema-checked on writing and reading) and regions (`visual/captures/<id>.json`). A
    screen marked `real_data` is captured only when named, never automatically. `sieve visual captures [screen]` lists
    what is on record.
    Built second, identity and diffs: every region of a screen's captures at one viewport gets a lasting id
    (`vr-<8 hex>`), kept in `visual/identity/<screen>@<viewport>.json` (schema `sieve-visual-identity/1`, checked on
    reading and writing; each capture's ids by region, how each continued id was matched, and each id's status:
    region, gone with the capture it went at, or ambiguous with its candidates). The rule weighs the structure (test or
    element id, role and name, own text, the first text inside a row or card, the words inside, place in the tree,
    parent, what it holds) checked against position, size and look (a 4x4 grey grid and mean colour of its crop);
    best pairs first, one to one; a region with tied candidates is ambiguous (a copy appeared, a split), as many
    identical copies at one place as before are paired in order, and an id gone earlier is given back to a region
    that returns. Its weights were settled by V1 on labelled cases from this repo's app (`test/fixtures/visual-cases.json`,
    not shipped since they hold the app's text; `sieve visual eval` scores the rule against the structure alone,
    position alone and pixels alone). `sieve visual diff <screen> [from] [to]` (default: the last two comparable
    captures) first compares the two contexts: comparable (viewport and colour scheme equal, the only fields V3b found
    move pixels), comparable with gaps (an input not observed in one, named), or not comparable (the differing field
    named; no diff, the two listed side by side); then per region by id, the structural diff (appeared, gone, moved,
    resized, text, role, name and computed style changed) and the pixel diff (changed pixels and share, shown on the
    innermost region holding them; tolerance 0, from V3's measured noise), kept apart; the described diff (model
    words) came sixth (below). PNGs are decoded with node:zlib (8-bit RGB and RGBA, all five filters).
    `sieve visual regions <capture>` lists each region with its id and how it continued.
    Built third, region -> code and the checks that use it (c-38842f78; V2 in visual-atlas.md §9): a capture keeps
    each region's source location, `file:line:col` in the project's terms, from `data-sieve-source` (written by Sieve's
    build step, the Babel plugin `extensions/visual/source-plugin.cjs`, paths from the repository's top) or from React
    18's development build (its `_debugSource`, copied onto the element before the snapshot); a source outside the
    project is dropped; the capture counts both (`sources`), and keeps each region's class names. `sieve visual where
    <region>` finds the region's newest capture, reads the source's file **at the capture's commit** (`git show`), takes
    the SemAtlas units whose span holds the line (innermost first; kept per capture in `visual/code/<capture>.json`)
    and prints what governs them as `sieve governs` does (which now takes `file:line:col`, the column dropped, and the
    file's text to read lines in); with no source, guesses by text and class name in the screen's code, labelled
    guesses. `sieve visual govern <decision> <region ...>` links a current decision to regions: recorded in
    `visual/governed.jsonl`, and through the core's `linkNamed` as SemAtlas links from each region's innermost unit to
    the decision (a link that claims no lines, so `sieve governs` shows it as work the code carries). Before an Edit,
    MultiEdit, Write or NotebookEdit (part `visual.before_edit`), the regions of each declared screen's newest capture
    drawn by the units the edit touches (the innermost touched units, by lasting id; with no map, the whole file),
    with the decisions on them, once per region and decision state per session (`visual-shown.json` in the session
    folder). The extension declares the claim kind `visual` (pattern `visual.claim`) and the kind of evidence
    `visual.capture` (`sieve visual capture`, pattern `visual.capture_command`), and answers the core's `done.claims`:
    a visual, done or whole claim is lacking when this session changed code drawing a declared screen (files its
    captures' sources name, or the globs `visual.code` and a screen's `code`) with no capture of that screen after the
    last such change, or when the capture after it shows a region change that no file changed between the two
    captures draws (the region's or any region holding it; nothing is called unexplained when a non-script file of the
    screen's code, a stylesheet, or declared data changed). After a capture, at the owner's next message (part
    `visual.report`), each capture taken since the first `govern`, not yet judged, whose changed regions a current
    decision governs, is judged by the core's `judgeEvent`; a stop is reported to the agent and the owner, never
    enforced. A capture's checkout is recorded in one spelling (forward slashes) and compared as the same place
    however written (found on real use: "D:/..." and "D:\..." showed as a context difference).
    Built fourth, references and pasted pictures (§§6, 13): how a screen should look, kept apart from how it looked
    (captures) and how it looks now (the latest capture). `sieve visual reference add <capture | picture | mockup.html>
    [--kind capture|annotation|image|mockup] [--screen s] [--regions all|vr-…,…] [--note words] [--replaces vref-…]
    [--at x,y]` records a **proposed** reference (`vref-<8 hex>`; `visual/references.jsonl`, schema
    `sieve-visual-reference/1`, checked on writing and reading): a promoted capture; an annotation (regions of a capture
    with the owner's words); a pasted picture, matched to its screen and regions as `look` does, read where it is (a
    file, or `transcript:<file>#<n>` for an image part) and kept in the store only once approved; or a mockup, an HTML
    file whose structure is rendered once (`visual/references/<id>.json`) or a picture. A reference counts only once the
    owner confirms a read-back with an item naming its id, confirmed after it was proposed (the read-back records of
    every session in the state root, `readback.itemStatuses`); the approving item's lasting `r-` id is written to
    `visual/reference-events.jsonl` (schema `sieve-visual-reference-event/1`), so it stands when the session's folder
    is gone. It is **withdrawn** when that item is dropped or replaced, **replaced** (`replaced_by`) when a later
    reference naming it (`--replaces`) is approved, and **stale** (shown, never dropped, counting for nothing until the
    owner's word replaces it) when a region it covers is gone or ambiguous, the screen's declared steps change, the
    screen isn't declared any more, or its mockup file changed. `sieve visual references [screen]` lists them and where
    each stands. `sieve visual compare <screen> [capture]` compares the latest capture (or the one named) against the
    open references, per covered region: a promoted capture by structure (observed) and by the region's pixels inside
    the shot (measured, the diff's tolerance; "as approved" needs the pixels); a picture by its pixels at the same
    scale, and only by look (not evidence) at another; an HTML mockup by structure only, never pixels; an annotation and
    a picture mockup are shown with the region as it is now and never counted as matching (their described comparison
    isn't built). "Looks as intended" is said only from that comparison, only of the regions a reference covers; the
    rest have "no approved appearance on record"; an identical previous capture is named and not counted (V9). The
    done check (`done.claims`, above) uses it too: a visual, done or whole claim is lacking when the latest capture of a
    screen the session's changes drew differs from a reference the owner approved (the regions and how, and
    `sieve visual compare` to show the owner); a reference only proposed counts for nothing there either.
    `sieve visual look <picture> [--at x,y] [--screen s]`, or `--from <transcript.jsonl>` / `--session <id>` for the
    owner's latest pasted picture (an `image` part decoded in memory, or the path T3 says it saved it at), answers which
    declared screen and region it shows, with the region's record (its id, history and references), from the latest
    captures, by landmark text regions cut to their ink, the scale settled from text every screen shows, light and
    dark swapped counted; a match that isn't sure says so with the candidates (settings in `look.ts`, `LOOK`, measured
    by V5). Pictures aren't sent to a model for it (`models.images` stays off). The app's numbers add references
    approved and proposed. Part 5's hooks for references: an approved reference cites the capture it was made from
    (`cite`, by `reference <id>`, so `sieve visual clean` keeps its image; every command that reads references,
    `clean` included, records approvals first), and the citation ends when it is withdrawn or replaced; the event
    log gets `reference_differs` (once per capture and reference, from `compare`), `reference_stale` (once per
    reference and reason) and `reference_replaced`; and `sieve visual record` gives a region's approved appearance from
    the open references covering it (approved, stale, or none on record).
    Built fifth, masking checked, retention, automatic capture, the event log and the record query (c-38842f78;
    visual-atlas.md §§4, 9 V10, 14, 16). A masked element is blanked as one black box (no rounded corners or shadow,
    everything inside it and its `::before`/`::after` hidden, and what still paints, a picture, turned black by a
    filter): V10 found rounded corners and a masked picture readable with the first mask. A region's picture as a model
    would get it is the stored, masked picture cropped to its box (`regionPicture`, a PNG with no chunk but pixels).
    Image bytes are kept apart from records: `visual.keep_images` (default null: every image kept, no cap without proof)
    sets how many captures' images to keep per screen and viewport, newest first, and `sieve visual clean` deletes the
    others' bytes, keeping those an open citation holds (`visual/cited.jsonl`: a reference calls `cite`/`uncite`; a
    visual or done claim the done check let through cites the captures it rested on, until a later claim cites a newer
    capture of the same screen and viewport) and bytes a kept capture shares; records are never deleted, and a capture
    whose image went says "image removed <date>" (`visual/removed.jsonl`, applied as the records are read). With
    `visual.auto_capture` on (this repo: on since V10 passed), a background Stop part (`visual.auto`) captures every
    declared screen whose drawing code (its `code` globs, `visual.code`, files its captures' sources name) changed in
    the turn (the session's recorded changes since the owner's message), except `real_data` screens, one run at a time
    (`visual/auto.lock`), diffs each against its last comparable capture and reports at the owner's next message
    (`visual.auto_report`), once. The event log `visual/events.jsonl` (append-only, schema-checked on writing and
    reading) holds `capture`, `region_changed` (with the origins that changed between the two captures, each
    co-changed or dependency traced), `region_unexplained`, `origin_changed` (from the change record at Stop, whether
    or not captures are on: code a captured region is traced to, a screen's declared code or a declared data file) and,
    for references, `reference_differs`, `reference_stale` and `reference_replaced`; each with its capture, commit and
    region ids. `sieve visual record <region>` (and the answer `visual.record`, `{ region, project? }`) gives the
    region's approved appearance (none on record until references exist), the decisions governing it, its change
    history with earlier regressions (no explained origin, or differing from its reference), and its origins: traced
    ties, inferred guesses, and each change's attribution level; never "caused", which needs a reproduction.
    Built sixth, origins beyond code, the reproduction and the described diff (c-38842f78; visual-atlas.md §§3, 12, 9
    V6-V8). Each capture keeps the bytes of every file its screen declares (`visual.screens[].data`), read with the
    fingerprint before the page loads, once by SHA-256 (`visual/data/blobs/`), and a record per capture
    (`visual/data/<capture>.json`, schema `sieve-visual-data/1`). Entries of JSON and JSON-lines files get ids
    (origins.ts, in the visual module, not SemAtlas): in a list of objects an entry is named by its id field (`id`,
    `key` or `name`, the first more than half the list has as text; an entry whose id another shares is named by its
    place), any other by its key path (`visual.clock`, `viewports[1]`); a place in a list is checked against content
    (followed to a new place when its content is there, the same entry changed when alike enough, else gone and a new
    one), with corrections first (`sieve visual correct-entry <file> <earlier key> <later key | different> --why`,
    `visual/entry-corrections.jsonl`) and labelled cases (`test/fixtures/visual-entry-cases.json`, scored by `sieve
    visual eval`). `sieve visual diff` (and the event log's `region_changed`) names what changed between the two
    captures: code files (the change record's changes made in the capture's own checkout, and the commits) and declared
    data entry by entry (a file that isn't JSON
    as a whole); then per region a line `origin:` with its ties (traced: its element or one holding it carries a source
    location into changed code, or a `data-sieve-entry` mark naming a changed entry; inferred: its text matches the
    entry's, a guess) and the highest attribution level the evidence gives: causally demonstrated (a reproduction on
    record for this pair), dependency traced, co-changed, or unexplained (nothing recorded changed); sources not
    observed in both captures are named and never credited. `sieve visual attribute <screen> [from] [to]`, on request
    only, runs the reproduction: from the kept data it rebuilds the earlier and the later state and, for each co-changed
    origin, the earlier with only it applied and the later with only it reverted, each served by its own throwaway
    server on a free port as `visual.reproduce` declares (`serve` with `{port}`, `{data}`, `{project}`; `env`; none by
    default) and captured into a throwaway store; a region's change is demonstrated for an origin when both directions
    give it; what the rebuilt states don't reproduce, and the code held fixed, are said; the run is kept in
    `visual/attributions.jsonl` and the diff shows it (also on a region the run didn't reproduce from the declared
    data). This repo declares it for state sources (`sieve app` with `SIEVE_APP_SERVE` and `SIEVE_STATE` set to the
    copy); a screen's repo files (rules.json, CLAUDE.md) aren't served from the copy, so they can't be varied here. The described diff (described.ts, instructions
    `visual-describe`): with `visual.described` and `models.images` both on (both off by default; off in this repo), the
    model of `visual.describe_role` (default `default`) gets the changed boxes before and after (the changed regions
    smaller than half the screen, outermost; one box around them when more than eight), cropped from the masked
    pictures with masked regions blanked again, and the regions' names, never the structural diff's words; its answer is
    a JSON list of sentences, printed as "judged", never evidence on its own. V6 passed (both models said every planted
    change and added the four the structure can't see; Claude made 2 wrong claims of 42, GPT none), so a repo may switch
    it on.
  - **meaning** (owner approved, 2026-11-23, item 4 of the meaning-search plan; SemAtlas's search by meaning, which
    the core no longer has a switch for): in the background at SessionStart and at Stop, the batch model describes
    each unit SemAtlas's map has an id for (`config/instructions/meaning-describe.md`: what it does, inputs, outputs,
    side effects, other names, two or three questions it answers), one call per file holding the units that need it,
    the answer JSON keyed by unit and each entry checked; kept in `meaning/descriptions.json` by code id with the blob
    of the file it was written from, so a file that changed is described again. A unit left out or garbled waits; a
    failed call stops the build, and its file comes after the others next time; one build at a time (`meaning/lock`).
    Search is BM25 (`meaning.k1`, `meaning.b`) over one index: the config's rules, patterns, lists and described
    settings (each with the code that names its compound names), units (name, path, description, the identifiers in
    the code as the file is now), every bucket item the reading pass fills (text, quote, reason; carrying the code its
    recorded links tie it to), recorded changes (action, input, files, identifiers on added and removed lines;
    carrying their units) and linked commits (subject, files). Words are split by identifier and case, lowercased,
    common words dropped (`meaning.stopwords`) and lightly stemmed. A unit's name, path and description are scored
    apart from its code, each against its own average length (`meaning.fields`, BM25F), so a long body doesn't dilute
    its description. Test code's score is multiplied by
    `meaning.test_weight` (0.5: the reference's C10 named a test as the work), and a definition's (a unit of
    `meaning.definition_kinds`: a type, an interface, a constant) by `meaning.definition_weight` (0.5), so the function
    that does the work ranks first; the search's own code (the pattern `meaning.own_code`: this extension's source and
    the script that scores it) by `meaning.own_weight` (0.5), since searching code for questions is what it is about
    and it holds the words every question about code shares. A change or an item lists the code it links to best first for the question (then
    the other units, then a whole file or gone code). Every result says `guess: true`. Code comes first:
    `meaning.candidates` (15) units, then the changes, decisions and commits, then the rest of the code.
    `sieve find "<question>" [--all]` prints the code (each unit with its first line, description and other names)
    and asks the agent running it to pick the one that does the work, then up to `meaning.show` config entries under
    "Config" (each with the code that names it) and up to `meaning.show` records under "Background" (`--all` prints
    every result), each with the words that matched; finding nothing is said to be no evidence that nothing exists. Before an Edit, MultiEdit, Write or
    NotebookEdit, only for a touched unit SemAtlas's exact links give nothing for (on the unit, its parents, or an
    ambiguous id it may be; a link on the file alone doesn't count, since on this repo's records 38 of 93 files holding
    units carry one, often from unrelated work), the items of
    `meaning.before_edit_buckets` (decisions, tasks, goals) whose words the touched unit's name and description cover
    (scoring at least `meaning.related_ratio` of the item's own score) are offered as "possibly related (a guess by
    word match, not a recorded link)", once per unit per session. It answers `meaning.search` (the results) and the
    core's `reading.filed` (earlier items scoring at least `meaning.related_ratio` of the new item's own score for its
    words; never the item itself). Its numbers: units described, units waiting, searches run, guesses offered before
    edits. Each setting's `what` says why. Not shown yet: whether descriptions improve ranking on real questions
    (the first real build and its measurement are still to do).

### 5. Testing it

- **Every pattern carries examples:** sentences or commands it must catch, and ones it must not. `sieve test` runs
  them all in seconds. This would have caught today's faults (for example, "whether the tests pass" as a must-not).
- **`sieve check`** validates every file before anything runs. A broken setting fails loudly, not silently.
- **`sieve explain`** shows the final settings and where each value came from.
- **Replays (not built):** a saved session runs through the hooks with a given configuration, and the result is
  compared with what should happen. This is how a change is tested on real sessions before it goes live.

## Change memory (DIFFMEM) as part of the core

DIFFMEM (`stages/diffmem-plan.md`, `diffmem-results.md`) records exactly what each tool call changed, shell commands
included (the transcript records the command, not the change), by snapshotting the working tree before and after each
call. Its results:
- **Capture: passed** (replay 14 of 14; live 11 of 11). (Old system: then the one part of Sieve installed live on
  both PCs.)
- **Exact search over the changes, joined to tasks and decisions: passed.** It answered all six history questions,
  where Git alone answered one fully and two in part.
- **Following code through rename, move, copy and split, with SemAtlas: passed.**
- **Finding the code for a decision by meaning: failed.** Decision words reach the code only when the words match.

**Making decision-to-code robust (proposed, 2026-11-20).** It failed because the link was guessed afterwards, by
matching words or meaning. The core should record the link when the change is made, while the reason is known:
1. **The read-back fixes what was approved.** A confirmed read-back lists the decisions and answers the owner
   approved, numbered.
2. **Each change is tied to an approved item as it happens.** The changes made after a confirmed read-back belong to
   its items. (Until 2026-11-23, when only one item was approved, plain code tied every change to it; that tied
   unrelated work, such as hook code to "Create the .env for the npm token", so now a change is tied only when
   something names its item, and every commit names its reason, checked by the judge.) The agent says which item the change
   is for (in the call's description), and Sieve checks that the item exists and is approved, and that the words
   naming it aren't about what the item leaves out ("take-over mode stays out", `changes.item_excludes`; the
   reference's L35): such a change gets no item, with a note. Since 2026-11-23 a
   confirmed read-back stays open until replaced or withdrawn, several can be open, and an item that is a step of
   another brings it with it (`approval-readback.md`, "How long an approval lasts").
3. **The commit carries them.** Sieve adds the item ids to the commit message, so the link survives in Git and anyone
   can see it. (Built 2026-11-21 as a record only: each commit and its items go into `.sieve/state/links.jsonl`; the
   brief for the work said not to rewrite the agent's command or install git hooks.) Since 2026-11-23 (owner: "there
   needs to be new rules and enforcement to prevent these failings", after most of a day's changes were found tied to
   nothing), a commit's changes with no item take what the commit names (its command, its message, or the agent's words
   before it in the same turn: since 2026-11-24 a turn begins at the owner's message, the end of the last Stop, or a
   background task's notice that started it, so words of an earlier turn name nothing; `transcript.ts` `turnText`):
   an approved item's number, or an open commitment's id, filed with `sieve commitment add` for a fault found along the
   way. Which of them take it (2026-11-24, the reference's L39, B56, B64): all, when the judge found the commit's work
   fits what it names; otherwise (no model answered, or no judge checks) by rule, and each tie says so: a step of the
   process (`changes.process_item`: merge, push, release, run the tests) governs no code and ties nothing; where some
   carried changes are already tied to the named item, only changes to the same files take it; otherwise all do. The
   judge's verdict is kept per commit call (`commit-checks.json` in the session folder). When the judge finds the work
   doesn't fit, the commit is stopped and the ties the agent's words made from its changes to what it names are taken
   back (ties.jsonl, "untied: the judge ..."; and SemAtlas's links), so the next commit naming the real reason ties
   them. A change made before the owner approved the item it takes is tied with a note saying so (Appendix B, timing).
   The core rule `reason_per_commit` stops a commit whose changes would stay without a reason (it reads the command,
   a message file it is given with `-F` or `--file`, and the agent's words before it in this turn); what it names that
   doesn't count is said, not dropped: an item number no open read-back approves, a commitment id that isn't open (in
   the stop's reason, or, beside a reason that counts, as a warning); `merge_when_clean`
   stops `gh pr merge` until the pull request's records are clean; `done_means_checked` sends a turn whose texts say
   work is done (read by the claim reader) back (once) while the records of the agent's own work aren't clean (a
   sub-agent's work is its own). Only this turn's texts are read (from the owner's message, the end of the last Stop,
   or a background task's notice that began the turn: found live 2026-11-24, when turns a background agent's notice
   began were sent back over a sentence of the day before). It never sends back while the commit it asks for is held
   (a read-back waits), nor a reply that is a read-back: then it reports to the owner. A change nothing could be the
   reason for (no confirmed read-back, no open commitment) is said at the end of the turn, once, claim or not. The
   check itself is `sieve check --records` (`parts/records.ts`). A committed change with no reason is listed under its
   commit, with what the commit named, from all its records: "names item 2, but this change it carries isn't tied to
   it" when what it named tied other changes (by the judge, or by rule), "named no approved item or open commitment"
   only when it named none, and the note of what it named that didn't count (an item no open read-back approves).
   **Subscriptions** (research #564, design B; owner, 2026-11-26, r-f5f9829f, replacing the agent-registered version of
   r-323eabc1: no agent chooses; `src/subscriptions.ts`, `src/conditions.ts`, part `subscriptions` at PreToolUse and,
   last, PostToolUse; settings `subscriptions.enabled`, false until stage 2's experiments pass and the owner says yes):
   the reading pass records a condition (`when`) on a commitment or decision that applies at one: its words say so, or
   it governs what a named file or folder holds, or it is about commits; only a path the words name; Sieve brings that record back when the condition happens, for as long as it stands (outstanding or
   current, not unsure). There is no command to add, change or remove one; `sieve subscriptions` only lists them.
   Conditions are ones Sieve already observes: an edit tool on a path or glob (in the project or another checkout of
   it; an absolute path or one leaving the project is dropped), a commit (`git [options] commit`, not a dry run or a
   mention), before it runs, so a rule for before committing can still be kept, and a test or build run's outcome as the evidence extension recorded it (no recorded run, no firing). A
   file named exactly follows a rename the change record shows; a glob stays. A firing gives the record, quoted, with
   who wrote it, as data, after everything else and only in the room left in that output, none while parts Sieve owes
   are queued; what doesn't fit is noted when the note fits and logged (`missed`) in `<state>/subscriptions.jsonl`, an
   append-only log of events folded on reading (hooks of parallel calls write at once). A record whose words were
   already given to the agent since the last compaction (the brief gives every standing record) comes as a one-line
   pointer that it applies now, once per thing that happened. Each guarantee (G1-G8) has its case in
   `test/subscriptions-e1.test.ts` (E1), and the firing across edits, renames, worktrees, compactions, sub-agents and
   sessions in `test/subscriptions-e2.test.ts` (E2).
   **The E3b experiment** (research #564 §5.3, alternatives 1 and 2; owner, 2026-11-26, c-6328c05c):
   settings `subscriptions.experiment`, every switch false by default, never on in real use and with no effect while
   `subscriptions.enabled` is off. `facts_problems`: facts that stand and open problems that aren't lessons carry
   conditions too, and the reading pass is asked for them (`instructions/reading-pass-when-more.md`); `words`: a firing
   gives the record's whole words, never the pointer; `stop_once`: the first call a record's condition names is
   stopped once, its deny reason carrying the records, so they are in front of the agent before the call runs (each
   agent and session once per record, kept in `<session>/subscription-stops.json`); `prompt`: part `subscriptions` at
   UserPromptSubmit brings back, with the owner's message, a record whose condition names a file, folder or record id
   the message names (no model; everything matching is given; a record given this way isn't stopped for again). Each
   only adds: what Sieve must deliver is unchanged. Cases in `test/subscriptions-e3b.test.ts`.
   **The known-faults gate** (owner, 2026-11-23, the fix plan's read-back item 4; `src/faults.ts`, rule
   `known_faults`): a repo names the tests whose known-failure marks count in settings `known_faults.paths` (folders or
   files, relative to the project folder; this repo's layer names `packages/core/test/reference-faults`). A mark is a
   test call at the start of a line written `it.fails(`, `test.fails(` (vitest's and jest's known-failure forms), or a
   local alias of either (`const fails = ... it.fails;`, then `fails(`); one in a comment, a string or prose (a README)
   isn't. Each is named by the ids at the head of its title ("S30, S31: ..." is "S30, S31"), or by its title. `sieve
   check` prints how many remain and names each, and so does `sieve check --records` beside the records report; neither
   fails over them. At the end of a turn, in the same Stop hook as `done_means_checked` and whether or not the records
   are clean, a reply claiming the whole system works, that all its faults are fixed, or that nothing is left broken
   (the claim reader's kind `whole`: the judge, the pattern `claims.whole` as the last fallback) is sent back once while
   any mark remains, naming the count and the marked tests; a second time (stop_hook_active), while the hold forbids
   changes, or when the reply is a read-back, it is reported instead. A claim about one piece of work ("The guard
   works.", "All the faults in group 5 are fixed."), one with an exception, a description, a proposal, a refusal ("Not
   everything works yet.") and a question are not whole claims. The marks are counted in the checkout the session
   works in (a worktree's own tests). With no paths named, the default, nothing is counted and nothing happens.
   **Content read-backs** (owner, 2026-11-25, `r-f4d1eec9`; rule `content_readback`, `parts/content.ts`): approving
   the writing of a design, plan, proposal or research isn't approving what it says. Changes tied to an item or
   commitment whose words approve such writing are grouped per item (the pattern `content.writes_proposal` picks the
   candidates and the judge, `judge-proposal-item.md`, decides, once per item; the pattern alone with no model: found
   live, the item that built this rule matched as if it asked for a design); a group is
   open until a read-back the owner confirmed after its last change names its file or pull request and, by the judge
   (`judge-content.md`, cached in `content-verdicts.json`), sets out its main choices (CONTENT), not only approves
   doing the work or settles one point (WORK), or until the owner's clear order given after its last change names it
   and, by the judge (`judge-content-order.md`), accepts its content as it stands: "merge it", "build it" (ACCEPTS),
   not a request for changes, a read-back first or a review (OTHER) (#554; both kinds are read from one record of the
   owner's approvals, `parts/approvals.ts`; live, `claude-sonnet-5-5` low, three runs on
   `tools/content-order-cases.json`: 21/21 tuned, 15/15 held out). In the same foreground Stop hook, a turn that wrote such work (its own
   changes only, since the turn began: work of earlier turns waits for the merge check) is sent
   back once per version (`content.json`) to put its content to the owner as its own read-back (not when the reply is
   that read-back); `gh pr merge` of a pull request carrying an open group is stopped after its records are clean.
   With no model, nothing is reviewed. **Attributions** (owner, 2026-11-25, `r-b1eb37b6`; rule
   `no_false_attribution`, `parts/attributed.ts`): at the end of a turn, the reply's sentences saying the owner said,
   asked, wanted, decided or approved something (pattern `attributed.claim`) go to the judge (`judge-attribution.md`)
   with the owner's own messages of the session and, separately, the read-backs they confirmed as the agent's
   wording; a sentence they don't support sends the turn back once (`attributed.json`), to quote the owner or say the
   wording was the agent's. With no model, nothing is sent back.
4. **SemAtlas carries them forward.** The change's code id follows the code through renames and moves, so "where is
   decision X now" is a lookup, not a search.
5. **Meaning search stays as a fallback** for old history recorded before this, and says plainly that it is a guess.
   (Built 2026-11-23 as the extension `meaning`; see "4. Extending it".)

Built as the part `changes` (before and after each tool call, named in `hooks.json`), writing `changes.jsonl` and
switched by `settings.changes.enabled`; it covers the project's whole tree and has no limits of its own. A call that
works in another checkout of the repository (a git worktree holding the project's folder: the edit's file, or the
command's folder after its cd or git -C) is snapshotted in that checkout, with its own index and SemAtlas map; when its
work comes back to the main checkout, the ids it gave new code are kept there (2026-11-23), also for code both
checkouts changed before the merge, and the main checkout's work merged into a worktree keeps the main checkout's ids
there (2026-11-24; "SemAtlas" below). It is also the
base layer for SemAtlas: each recorded change gives the file and lines, and SemAtlas turns those into a code id.

**Capture and records integrity (2026-11-23, the reference's faults, group 11 of `docs/reference-faults.md`).**
- *One store of records per project.* A relative `state_dir` is under the project's folder in the repository's main
  checkout, also when the project is opened in a linked worktree (`state.ts`, `checkout.homeProject`): `sieve check
  --records --pr N` run from a pull request's worktree had read that worktree's own empty state and called every commit
  unrecorded. A session opened in a worktree writes there too; its changes name the worktree as their checkout.
- *Other copies.* Each hook registers its copy's state folder in the user's Sieve folder (`SIEVE_HOME`, else
  `~/.sieve`, `projects.json`) under the project's identity: its repository's first commit(s) and its path in the
  repository (`copies.ts`). `sieve where` searches the other copies on this machine before answering "unrecorded", and
  `sieve check --records --pr` looks there for a commit this copy has no record of; both say that copies on other
  machines weren't searched.
- *Hooks at the same moment lose nothing.* Snapshots take one lock while they write (every snapshot writes into the
  one object folder; two hooks writing the same object failed with git's "unable to write file ... Permission
  denied"); a rename Windows refuses while another process holds the file is tried again for up to 1 s (`state.ts`;
  measured: the longest a rename kept failing with 12 processes replacing one file was 47-61 ms). A file tool's
  record holds its own file only; files that changed while it ran are named apart (`elsewhere`). A shell call's record
  names the calls open at the same time (`overlap`) and leaves out the files those file tools wrote.
- *A call with no result is closed, not lost.* A later call closes a call that got PreToolUse and never a result: at
  once when the transcript holds its result without a record (refused at the permission prompt, its hook stopped),
  or, when the transcript doesn't show its request, after 600 s (the longest a snapshotted call can run: Claude Code's
  Bash and PowerShell timeout is at most 600000 ms); never while the transcript shows the request waiting. Its line
  says it is unfinished, with what changed from its start until then. A call whose after-snapshot fails (its worktree
  removed while it ran) keeps its pending file, so it is closed the same way.
- *What Sieve can't see is marked.* A file tool's file outside the project's folder or ignored by git, and paths a
  command names there, are listed in the line (`outside`); a command that changed nothing Sieve covers gets a note line
  (`coverage: "unseen"`), which `sieve changes` counts rather than lists.
- *A rewrite that keeps size and an older time is seen.* Git for Windows keeps a file's creation time as its ctime,
  so the snapshot index trusted size and mtime alone and missed `cp -p`; files whose change time (Node's ctime) is
  after the last snapshot are read again.
- *The store.* Each change records the new content it put in Sieve's store (`stored`, bytes as stored). Binary
  content that isn't already in the repository is left out (`left_out`): its diff would hold no lines, so a short
  stand-in naming its size and git blob id takes its place. `sieve store` says what the store holds; `sieve store
  --clean` removes what nothing needs (the trees of recorded changes, whose lines keep their files and whole diff),
  keeping the snapshot indexes' blobs, SemAtlas's maps and the trees of calls still waiting. No size limit is set.
- *A commit is linked however the command reaches its checkout.* A shell call that may change files notes every
  checkout's HEAD; any that moved during the call has its commits linked: in the checkout where the command's own git
  commit runs, all of them; in another (`W=...; cd "$W" && git commit`, a script that commits), those made in that
  checkout during the call, as its own reflog says (not a pull's or a fast-forward's, whose commits were made
  elsewhere, also when another checkout made them meanwhile; with no reflog kept, those committed during the call with
  one parent), and without git commit in the command's words only those that carry the session's changes. A commit
  carries only changes made in its own checkout, and its untied changes take the reasons its command, the agent's
  words before it, or its own message name. A shell call that names a path in another checkout of the project
  (`node gen.mjs D:/.../temp/wt-x/docs/a.md` run from the main checkout) is that checkout's call, so what it writes
  there is recorded there (c-49fdc9b2; a path given only through a variable is still unseen, and the commit check says
  so).
- *A pull is no one's work.* A shell call's change that is wholly its checkout's HEAD moving, with no work committed
  there (a pull, a fast-forward, or a plain merge of commits made elsewhere such as `git merge origin/main` in a pull
  request's worktree; also a long call during which one was pulled; and a switch to another branch or a reset, whether
  or not the new HEAD descends from the old: a commit's changes are measured against HEAD, so nothing the move did can
  reach one) is marked `pull` (from, to): every file it touched was as the
  old HEAD had it before and is as the new HEAD has it after, and the checkout's reflog shows no work committed there
  meanwhile (a plain merge, git's own automatic merge of its parents, is none). No commit carries it, it takes no item,
  and the records check asks no reason for it. A call that pulls and also changes other files (`git pull && npm
  install`, npm rewriting the lock file; found live 2026-11-24, when that made a whole pull reasonless work) is split:
  the files that are as the two HEADs have them are taken off its record into `pulled` (from, to, files), their lines
  are no one's, and the rest is the call's work, with its own diff. A call that commits its own edit, or resolves a
  merge's conflict by hand, stays work, and the merge's commit carries it (its files against its first parent). A
  commit is linked where the checkout's reflog says work was committed, never for commits a merge or pull brought in.
  Records written before pulls were marked are repaired by `sieve tie-old` (changes.repairPulls, kept in
  `repairs.jsonl`): an old shell change is marked a pull when the checkout's reflog shows the same move (HEAD when the
  call ended, back to the HEAD before it could have started, at most 600 s before, the longest a shell call runs), or
  partly a pull when only some of its files are as that move has them (those are taken off its work; its diff still
  shows them), and
  a change a commit's record carried is taken off it when it is a pull, or was made in a checkout whose reflog shows
  that commit never made there. Only checkouts still worktrees of the repository are read (a removed worktree's folder
  left inside the main checkout would read the main checkout's reflog). Each run works from the records as written and
  withdraws its earlier repairs it no longer finds where it can still look (a repair of a change made in a worktree
  since removed stays: its reflog can't be read, which says nothing against it); a merge recorded with no files (before merges were read against
  their first parent) gets the session's changes made in its checkout since the work committed there before it,
  touching its files and carried by no other record; tie-old's untie of a change no commit carried holds only while
  that is so; and a committed change with a reason and code ids but no SemAtlas link to it gets its links back.
- *The check.* `sieve check --records` reports a records file with unreadable lines (null bytes, a cut line) as a
  problem, never as clean (`--set-aside-damage` moves those lines to `<file>.damaged`); reports one commit's changes
  without a reason as one problem naming the commit; and reports a recorded commit carrying files no recorded change
  holds (work written where Sieve didn't look). A merge commit with no record that is exactly git's own automatic
  merge of its parents (`git merge-tree --write-tree` gives its tree) adds no work and needs no record; a merge with a
  conflict resolved by hand or an edit of its own still does (2026-11-24).

## SemAtlas: code identity, behind one interface (owner, 2026-11-23, d-2aab4ebc)

SemAtlas gives every piece of code (a function, a class, a method; and every file) a lasting id and says where that id
is now, or that it is ambiguous or lost, and why. It is code inside the core (`packages/core/src/atlas/`), switched by
`settings.atlas.enabled`; the part `atlas` (`parts/atlas.ts`) and the change memory use it. The owner's decision
(2026-11-23, confirmed read-back) set the standard it was rebuilt to before its faults (group 9 of
`docs/reference-faults.md`) were fixed on it:

**One job: code identity.** SemAtlas keeps the units and their ids, where each id is now (or that it is ambiguous or
lost), which items link to an id, and what part of the unit each link covers. Reasons, approvals, item status and who
wrote what are not SemAtlas's: they are the change record's (`parts/changes.ts`: what each change was, how it was tied)
and the buckets' (each item's words and later status). A link stores only an item's lasting id (a read-back item
`r-...`, a commitment `c-...`, a decision `d-...` linked by an extension, any bucket item), the change's id, when, and how many lines of the unit the change
wrote. The rest of the core reaches SemAtlas only through one module, `atlas/index.ts`; nothing outside `src/atlas`
imports another file in it, and nothing in it imports the change record, the read-backs or the buckets
(`test/atlas-standard.test.ts` checks both).

**Schemas.** Everything it stores has a versioned schema (`atlas/schema.ts`), checked on every read and every write:
the map (`atlas/map.json`, `sieve-atlas-map/2`), the links (`atlas/links.json`, `sieve-atlas-links/2`) and the
corrections (`atlas/corrections.json`, `sieve-atlas-corrections/1`). Files an earlier version wrote (`sieve-atlas/1`,
before 2026-11-23) are migrated when read: a link that held an item's words and how it was tied becomes one link per
item, by its lasting id (worked out from session, time and number where the old record had no id). A file that doesn't
fit is refused, saying what is wrong: links are never dropped or written over unread; a refused map is kept beside
the map rebuilt at HEAD (ids minted at the same tree come out the same), and the next answer says so.

**Correctable.** A wrong id or link is put right by a recorded correction, who made it, why and when, which later
answers respect: `sieve atlas correct is <code id> <unit id> --why ...` (the code id is the unit that now has the
other id: a rename SemAtlas lost, a wrong AMBIGUOUS), `sieve atlas correct lost <code id> --why ...` (the code id
isn't the unit it was given to; the unit there gets its own id) and `sieve atlas correct unlink <code id> <item or
change> --why ...`; `sieve atlas corrections` lists them. The map applies each correction once and records that it did;
a map rebuilt from nothing, or started for another checkout, applies them again, and links are read through them.
Nothing is fixed by editing SemAtlas's files by hand.

**Easily evaluated.** A labelled case set, `packages/core/config/atlas-cases.json` (schema `sieve-atlas-cases/1`): each
case is a short history (file versions, or commits of this repository by their short ids) and the answer a person gave
for one unit at its end. 25 cases: the reference's identity faults (faults-A.md L1-L23: rename in place, rename with a
light edit, replacement reusing lines, unrelated code under the name, split, copies, edit then move, the owner's D1 and
D2) and five from this repository's history (a rename in place with a line edited, two functions moved to a new file,
two units followed through 64 first-parent merges to main). `sieve atlas eval` scores them (exit 1 when any is wrong;
a history case whose commits aren't in the repository it runs in is "not available", never right), and it runs with
the tests. Now: 25 of 25.

**Scalable.** No caps. Measured on the Ubuntu PC (16 cores) on two large repositories, each built at a commit and
stepped through the 1,000 first-parent commits after it one by one (as a pull bringing them in is followed), then line
origins moved through the whole span's diff as one recorded change (2026-11-23, the branch's build):

| Repository (shallow clone, 1,500 commits) | At build | Build | Map | 1,000 commits stepped | Line origins through the span | Peak memory |
|---|---|---|---|---|---|---|
| django (Python; 2,943 code files) | 7,104 files, 46,977 ids | 1.0 s | 11.5 MB | 28.8 s, 29 ms a commit (4,077 file changes) | 5.3 MB diff: read 0.2 s, moved 0.06 s; 1,309 files kept | 780 MB |
| vscode (TypeScript; 16,466 code files) | 21,626 files, 210,382 ids | 20.9 s | 57.8 MB | 329 s, 330 ms a commit (8,998 file changes) | 30.7 MB diff: read 1.0 s, moved 0.24 s; 3,934 files kept | 2.7 GB |

The first run found three faults of scale and they were fixed: each unit rescanned its whole file, the index copied
arrays as it grew, and every stepped commit's code texts were read up front (django: 108 ms a commit and a 1 GB peak
before; vscode didn't finish in 10.6 minutes, at 3.5 GB, and was stopped). What is left: a step's time is mostly
parsing the TypeScript files it changed, before and after (vscode's are large); reusing the previous step's parse of
the same version was added afterwards and is not measured yet (the Ubuntu PC was then at load 87 with 1 GB free, from
other work, so the run was stopped rather than timed). The peak is the build, which reads every code file's text in one
git call; a recorded change reads only its own files. In use here, the before-edit context on this repo's real state
takes about 330 ms (250 ms before the rebuild: it now also reads the read-backs and buckets for each item's words and
status).

**How it works.**

| Hook moment | What happens |
|---|---|
| First session in a repo (SessionStart, background) | The map at HEAD: an id for every unit and file. Once per repository, never blocking the session. |
| After tool (PostToolUse) | The change memory hands each recorded change's trees and diff to SemAtlas: the map moves to the after-tree (changes made outside any call are folded in first, and commits the call brought in, such as a pull, are stepped through one by one along first parents), the lines the change wrote are marked as its own, and the change gets the ids of the units it changed, with how many lines it wrote in each. A line outside any unit (a module constant) puts the file's own id on the change; a line of spaces puts nothing. |
| After a commit | The map moves to the commit; a change the commit ties to an item gets its links then. |
| From an extension (`linkNamed`) | A link whose reason is a decision (2026-11-26, visual-atlas.md §1, core change 2; c-38842f78): an extension that holds a decision against code (the `visual` extension: a look-and-feel decision on the code drawing a region) calls `linkNamed(config, root, folder, change, text)`, and the recorded change's code ids are linked to what `text` names: read-back items and open commitments as a commit names them, and also current decisions by id (`records.decision_ref`, `d-...`); a decision superseded, rejected or not on record names nothing, and the note says why. The link is SemAtlas's own (item id, change, when, lines written), under the same schema; `sieve governs` shows it as "decision d-...: ..., a decision", and as history once the decision is superseded or rejected. A commit's reason is still only an approved item or an open commitment: commits and the records check never name decisions, so a repo with no such extension sees no change. |
| Before tool (PreToolUse) | Before an edit, what governs the code it touches (below). |
| When asked | `sieve where <id or name>`: where an id is now, or ambiguous or lost, and why; for an item id, where its code is now, a link whose lines are all gone said as history. `sieve governs <unit, id or file:line>`: what governs code, and where its lines came from. `sieve units <file>`. Each answers from the map of the checkout it runs in (a git worktree's, caught up to that worktree's files; the main checkout's map is never moved by it), and `sieve where` also names what the repository's other live worktrees have that this checkout doesn't have as they do (2026-11-24, p-4eddc6fa). |

*Ids across checkouts* (2026-11-24, p-02e22fa2). Each checkout's map adopts, for code new to it, the id another
checkout's map gave the same path, kind and name: when the unit holds that checkout's body exactly or more than half of
it (at least 2 lines; the best offer, none when two ids tie), so code both checkouts changed before a merge keeps the
worktree's id; an id this map lost in the same step only when the other checkout changed that unit from what this map
last had (a worktree's rename or rewrite that met the main checkout's own edits, which the rule couldn't follow in one
step; a unit the worktree never touched gets no say, L12); the parts of a split too; a file only by an id this map hasn't
got. The main checkout adopts from the worktrees' maps, and a worktree from the main checkout's and the others', so a
worktree that merges the main checkout's work keeps its ids.

*The identity rule* (`atlas/identity.ts`, rewritten from the reference's contract) follows a unit through each step: in
place by name, else by its body elsewhere (a move), else ambiguous (copies, splits) or lost, always with the reason.
Two rules were added (2026-11-23): place and name alone don't continue a unit (a unit there continues it only when it
keeps more than half its body, or has the same first line apart from the name, said "rewritten", or keeps at least
30%, said "not confirmed"; otherwise it is unrelated code that took the name, L12); and a rename in place, where a new
unit in the same file of the same kind holds the old body lightly edited (every old line there in order, as it was or
with at most a quarter of its characters changed, and the old lines most of the new body), continues it (L19). A
replacement reusing most lines but changing others outright (L2) is not one.

*Line origins* (`atlas/lines.ts`): the map keeps, for every file a recorded change wrote, which change last wrote each
line, or none. A link covers its change's lines in the unit; once they are all replaced, the link is history, naming
the recorded changes that replaced them, or saying they were replaced outside recorded sessions. A change that only
took lines out covers none and stays with the unit. A link made before lines were kept (from the old records) has no
lines on record and is shown as before. A pull's lines (a change marked `pull`) were written by the commits it brought
in, so they are no one's, like a step outside any recorded call; in such a step a line taken out in one place and put
back word for word in another (a function moved into a new file, a block moved down) keeps the change that wrote it.
In such a step a line also takes the change another checkout's map says wrote the same text in the same file: a
worktree's work merged or pulled into the main checkout keeps its recorded changes' lines (found live 2026-11-24: they
had all read "replaced outside recorded sessions"). A line with no word in it (a blank line, a brace, a comment
marker) can't be matched by its text, so it takes the origin of the code it belongs to: a closing line the code
above's, an opening line the code below's, any other only when above and below agree (found 2026-11-24: 33 of 78 lines
of a pulled file read "written outside recorded sessions", all such lines). Work that came in before origins were
carried is given them back by `sieve tie-old`: in the main checkout's map, a line credited to no one takes the origin
another checkout's map keeps for its text in the same file, only from a change carried by a commit in the main
checkout's history (work thrown away in a worktree never reached it), then its wordless neighbours as above (on this
repo, 2026-11-24: 13,995 lines given back, 99.9% of the word lines found among their change's added lines; without the
history test a first try credited 634,891 lines across 78 maps). A fold reads the other checkouts' maps only when commits came in
outside a recorded call (HEAD isn't the commit the map knows); reading them all took about 210 ms here. A change the
records hold as a pull (marked when made, or repaired since by `sieve tie-old`) is credited with no lines: tie-old takes
its tags off the line record of every checkout's map (found live 2026-11-24: 316,926 lines in 78 maps were credited to
120 such changes, so Sieve said one of them "wrote 27 of its 27 lines" of code it never touched).
A recorded change still owns every line it puts in.

*Before an edit* (`parts/atlas.ts`, which brings SemAtlas's answers together with the change record and the buckets):
the items linked to the touched units (their parents, and ids a unit there may be) whose work the code still carries,
first; then history: items whose lines there are all gone, approved items the read-back record says the owner dropped
or replaced (`readback.itemStatuses`, with the item that replaced it), and items the buckets say the owner dropped,
rejected, superseded, retracted or marked outdated (a bucket item that is the item, or carries it out); for a touched
unit with no link, whether its code was written in recorded sessions at all ("unknown: written outside recorded
sessions", or which recorded changes touched it before lines were kept). Only an item with nothing on record (its
read-back isn't in this project's records, and no bucket item carries it) is said to have no status on record. A link
on the file's own id comes only for an edit of
the lines it covers or of the whole file. Each thing said comes once per session (again when a link turns to
history). A project with no links yet gets nothing.

Search by meaning is not a switch in the core: it is the extension `meaning` (below, and in "4. Extending it"), off in
a new repo, because its descriptions cost model calls to write and keep current.

**What is proven and what isn't:** the faults the reference recorded for following code (group 9) pass as tests,
with tests on other languages, shapes and wordings, and the labelled cases score 25 of 25; on a copy of this repo's
real state, the old map and links load (1,111 link records became 1,408 links, one per item), and the before-edit
context and `sieve governs` answer on real files. Not proven: a live trial of whether the before-edit context helps
(the C10 question). Approved items' own status no longer depends on the reading pass (the read-back record keeps it);
the reading pass tied none of this repo's 54 decisions and 70 tasks to a read-back item, because it quoted the owner's
yes or the agent's report, never the read-back's line, and was never shown the items or their ids. It is shown them
now: replayed live over six real confirmations (2026-11-24), it tied 12 of the 24 decisions and tasks it filed, 10 of
them rightly by a reading of each.

**Search by meaning, as the extension `meaning` (owner approved, 2026-11-23, item 4 of the meaning-search plan).**
SemAtlas's method on Sieve's ids: the batch model describes each unit in plain words (what it does, inputs, outputs,
side effects, other names, questions it answers), one call per file, kept by code id with the file's blob, written in
the background at SessionStart and refreshed at Stop; BM25 (no embeddings: they lost in SemAtlas's exp 04) searches one
index of units (name, path, description, code), bucket items (with the code their recorded links tie them to), recorded
changes (the identifiers on added and removed lines) and linked commits; test code ranks lower. A result is a pointer
marked as a guess, never an answer or a link (SemAtlas put the right unit first for only 3 of 11 questions), and
finding nothing is said to be unknown, never "nothing governs". It is used by `sieve find`, before an edit where
SemAtlas's exact links give nothing, and to say which earlier items a newly filed one may be the same as.

## Order of work, each step tested before the next

1. Settings and switches into `settings.json`.
2. Patterns into `rules.json`, each with its examples, and `sieve test`.
3. Model instructions into files.
4. `hooks.json`, and the installer writing Claude Code's hooks from it. The command it writes runs the core's
   launcher, `packages/core/launch.js`, never `dist/hook.js` itself, so a hook never runs a half-written build (found
   live 2026-11-24, problem p-c2a3dea2: a hook that started while `npm run build` rewrote dist file by file loaded a
   mix of old and new modules, and the guards extension failed on an export the old module lacked). `npm run build`
   ends its compile with `launch.js --seal`, which copies the finished dist to a sealed build `.dist-<id>` beside it
   and then points `.dist-current` at it with an atomic rename; the launcher runs the build the pointer names. Nothing
   writes into a sealed build again, so a hook has one complete build, old or new, for its whole run, also for an
   extension's code it loads late (shipped extensions name their code in dist; a sealed build loads it from itself).
   There is no wait and no time limit: a hook that starts during a build runs the last sealed one at once. A running
   hook records itself in its build (`.users/<pid>`); a seal removes an old build only when no live process is
   recorded there. A sealed build sits at the same depth as dist, so the code's paths relative to its own files
   (`../config`, `../extensions`) are unchanged. Where nothing was ever sealed (a published package, which ships a
   finished dist and never builds), the launcher runs dist. A `tsc -b` run by hand isn't sealed: hooks keep the last
   sealed build until the next `npm run build`.
5. The buckets' entries.
6. The layers, `sieve check` and `sieve explain`.

After each step the whole offline suite must pass unchanged. That proves moving something into a file changed no
behaviour.

## A clean start: the new core in its own repository (owner, 2026-11-20)

The owner doesn't want the old system or its follow-up work contaminating the new core. Proposed:
1. **Freeze this repository as reference.** Tag its state, and put a line at the top of its CLAUDE.md: reference only,
   no new work here.
2. **A new, empty repository for Sieve Core,** with its own CLAUDE.md holding only the core aim and the owner's working
   rules, and its own agent memory (Claude keeps memory per folder, so nothing old loads by accident).
3. **Only written designs come across,** each citing its source here: the ten buckets, the four hook moments, the
   read-back, this design, the split between core rules and the user's rules, decision-to-code at the moment of change.
4. **The code is written fresh** against those designs, test first. Old code may be read for lessons but not copied in
   bulk. Anything taken over is rewritten to the new design, tested in the new repo, and its record says where it came
   from.
5. **The faults the old system hit come across as data,** for example as must-not examples in the new rules files,
   each citing the old record.
6. **The owner's working preferences come across deliberately** (plain short reporting, one question at a time, verify
   before stating, at most three delegates, no technical questions), listed in the new CLAUDE.md. Nothing else from the
   old memory.

## Decisions for the owner

1. **The language of the npm package.** Decided (owner, 2026-11-20): TypeScript and Node.
2. **Whether core rules apply by default** in a repo whose CLAUDE.md doesn't state them. Decided (owner, 2026-11-21):
   yes. Core rules apply by default; `sieve check` warns about any rule with `needs_user_rule: true`.

## systems.json: the machines, the models and who does what (owner, 2026-11-21)

A sixth file in the layers, filled in a repository's layer by `sieve setup`:

- **Machines and connections:** OS, CPU, cores, memory and GPUs of this machine and the others named (reached over
  SSH), and each SSH route between them with its network (Tailscale, LAN, internet).
- **The cliproxy and what it offers:** each machine's local cliproxy (or the machine whose cliproxy it reaches
  through a tunnel), the providers and models it lists, each model's effort levels as the cliproxy states them, and,
  from its management interface, whether each model comes through a sign-in (**subscription**) or an API-key group
  (**API**) and whether it is available (owner, 2026-11-21: "it uses subscriptions or API but what tier doesn't
  matter; it's either available or it isn't"). No plan, tier or account is stored. `sieve check` warns when a job
  uses an API model.
- **Keys:** where each is kept (machine, file, the variable or field) and how Sieve reads it (`read_with`: `dotenv`,
  `json`, `json-header`), never the value. Sieve reads a key in memory only for the request that needs it.
  `sieve check` fails on any value that looks like a secret, naming where it is, never what it is.
- **Roles:** which model does each of Sieve's jobs (`default`, `judge`, `batch`, `summarise`; a layer adds more with no
  code): model, effort, time limit, fallbacks in order, and what happens when all fail (`patterns` or `skip`).
  `sieve check` fails on a model the cliproxy doesn't offer or an effort it doesn't have.
- **No silent fallback.** Every switch to a fallback, to the patterns or to skipping a step is announced to the owner
  and the agent, and recorded; a switch that can't be announced is not made.
- **Pictures in a call** (core change 1 of the visual design, `visual-atlas.md` §1; c-38842f78, built 2026-11-26).
  `callRole` takes `images`, each a PNG (bytes or base64) with a label. The user message then becomes content parts:
  the text, followed by the labels in order ("Pictures, in order: 1. ..."), then each picture as an OpenAI-style
  `image_url` part with a `data:image/png;base64,` URL, which is what the cliproxy took when checked. A call without
  pictures is byte-for-byte what it was. Pictures are refused, with an error and no call, unless settings
  `models.images` is on. It is off in the core because no picture goes to a model unless the repo switches it on
  (§16); the visual extension switches it on per repo. A picture that isn't a PNG is refused the same way. A call
  with pictures falls back like any other, and each switch is announced. The models record (`models.jsonl`) notes the
  pictures' count and total bytes (`images`), never the bytes. Checked on real use, 2026-11-26: two 16×16 PNGs (red,
  blue) through the built code and this PC's cliproxy, 3 runs each. `claude-sonnet-5-5` (the judge) answered "Red,
  Blue" in 0.5-0.6 s and `gpt-6-luna` (its last fallback) answered "Red, blue" in 1.1-2.6 s. A model the cliproxy
  doesn't offer fell back to the judge's model, which answered "Red, Blue", and the switch was announced.
- **Chosen with the owner.** When Sieve is set up in a repository, the agent goes through `sieve setup`'s questions
  with the owner one at a time (each can be skipped): it shows what the cliproxy offers and suggests a model and effort
  per role, with a reason. `sieve install` and `sieve check` say which roles have no model yet.

This replaces "model, effort, proxy address" in `settings.json`.
