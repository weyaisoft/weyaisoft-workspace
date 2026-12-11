# Sieve Core

Sieve keeps the right things in an agent's context and enforces the owner's rules. It is built around **ten buckets**
(`docs/design/buckets.md`) and **four hook moments**:

| Moment | Claude Code events | Job |
|---|---|---|
| Before execution | SessionStart, UserPromptSubmit | Load the rules, goals and open work that apply; ask for the read-back in the proposal itself, and after an answer that changes it |
| Before tool | PreToolUse, PermissionRequest | Check the proposed action; stop one that breaks a rule; hold changes until a read-back is confirmed |
| After tool | PostToolUse, PostToolUseFailure, PreCompact, PostCompact | Record what really happened; update state; repair what a compaction summary lost |
| On stop | Stop, SubagentStop, SessionEnd | Check completion and unfinished commitments |

The designs are in `docs/design/`: the buckets, the approval read-back, and the core's configuration design (settings,
buckets, rules, hooks and instructions as editable files in three layers; extendable; tested by examples).

**Stack (owner, 2026-11-20):** TypeScript and Node for the core, its hooks and the npm package; React for the app that
displays and configures Sieve once the core works. One repository, three packages: `packages/core` (the npm package),
`packages/cli`, `packages/app`.

**Sieve runs in this repository (owner, 2026-11-20):** agents working here use Sieve Core. Each piece is switched on in
`.claude/settings.json` as soon as it is built and tested here. The first piece is the read-back and the hold on
changes; the owner switched both off in this repo on 2026-11-26 (r-9133718a: the hold kept misjudging whether and to
what the owner said yes), `readback.enabled` false in `.sieve/config/settings.json`. The read-back rule under "Working
with the owner" still applies to the agent.

## Starting a session here

1. Read `docs/open-commitments.md`: what is built, what is next, and the open questions for the owner.
2. **Built so far:** the approval read-back with the hold on changes (switched off in this repo since 2026-11-26), and the core's
   files as designed in `docs/design/core-config.md`: settings, rules, hooks, buckets and instructions in three layers,
   with `sieve test`, `sieve check`, `sieve explain` and `sieve install` (`node packages/cli/dist/sieve.js`); and
   `.sieve/config/systems.json` from `sieve setup`: both PCs, both cliproxies and their models, where keys are kept
   (never values), and which model does each of Sieve's jobs. The app (`packages/app`, `sieve app`) displays and
   configures Sieve on 127.0.0.1. Also built and switched on here: the model judge for the read-back (patterns as
   the last fallback); the ten buckets filled by the reading pass at Stop, and the brief from them at SessionStart and
   before each owner message; compaction repair; the on-stop check (a turn that ends on a promise, "I'll do X next", or with the agent's own
   work outstanding is sent back to do it: `no_stop_on_promise`; one asking the owner to approve a delete, publish,
   history rewrite, overruled decision or open choice with no read-back in it is sent back to write it:
   `readback_same_reply`); rule checks before tools (and on replies, and at the
   permission dialog), with each CLAUDE.md rule's kind, when it applies and what enforces it (`sieve rules`; the rules
   nothing enforces are listed by `sieve check`); decisions and open "before X" commitments checked before tools, by
   the model judge (a call that puts back a replaced decision is stopped until the owner's yes; the owner's own later
   messages that order what a decision ruled out overrule it, and it is marked superseded); skills (import, the
   owner's choice per repo, suggestions, measuring: `sieve skills`), and skill checks for any skill in any repo, the
   first being the documents check (`docs_current` with the `keep-docs-current` skill Sieve ships, a warning at
   commit, pull request and publish, and at the end of a turn); the change record (`sieve changes`, `sieve
   where`, `sieve units`, `sieve governs`; SemAtlas's corrections and labelled cases: `sieve atlas`); the records rules (a commit whose changes have no reason, a merge whose records aren't
   clean, and a reply saying work is done before its records are clean are stopped: `sieve check --records`, `sieve
   commitment add`); the known-faults gate (`sieve check` counts the tests still marked as known failures in the paths
   a repo names, `known_faults.paths`; a reply saying the whole system works or all its faults are fixed is sent back
   while any remain); content read-backs (a design, plan, proposal or research written under an approval to write
   it is sent back, and its merge stopped, until its content has its own confirmed read-back: `content_readback`);
   attributions (a reply saying the owner said or asked something their messages don't say is sent back:
   `no_false_attribution`; items approved in a read-back are listed as the agent's wording); the extensions `evidence` and `guards` (the hard rules below stopped before the tool: a
   stopped call goes through once only after the owner confirms a read-back naming its `guard-` id or the exact
   command, and again if that call fails), and `meaning`
   (search by meaning: `sieve find`, guesses before an edit where no recorded link exists, never an answer); and
   `visual` (`docs/design/visual-atlas.md`, built as designed; renders beyond web UIs, §10, not yet): `sieve visual capture` and `captures`:
   declared screens of this repo's app captured in a hidden headless browser, regions, masks, comparison context;
   lasting region ids, comparability and diffs, structural and pixel apart: `sieve visual diff`, `regions`, `eval`;
   pictures in model calls, behind settings `models.images`, off unless a repo switches it on; region -> code:
   `sieve visual where`, `govern`, the regions an edit's code draws shown before it, and a visual done-claim with no
   capture after the last change sent back; masks checked by V10, screens whose drawing code changed captured at Stop
   (`visual.auto_capture`, on here), an event log and `sieve visual record`, and `sieve visual clean` under
   `visual.keep_images`; references, approved only by the owner's confirmed read-back naming them, and the latest
   capture compared against them, where a clean diff never counts: `sieve visual reference add`, `references`,
   `compare`; a pasted picture matched to its screen and region: `sieve visual look`; and origins beyond code:
   declared data diffed entry by entry, each region's ties and attribution level in `sieve visual diff`, the
   reproduction `sieve visual attribute`, and the described diff behind `visual.described`, off here). The packages are on npm (`sieve-core`, `sieve-app`, `sieve-core-cli`), unlicensed by the
   owner's choice.
   **Next:** no new piece is planned; `docs/open-commitments.md` has the details. The standing job is to make sure
   everything Sieve does works, here and on agents, and to fix any fault found without asking first.
3. **Reaching the other PC** (SSH, Tailscale, PowerShell quirks, GitHub limits): your global `~/.claude/CLAUDE.md`
   on either PC says how. Don't ask the owner.
4. **Questions for the session that set this project up** (on the designated Linux host, in T3): send them with
   `t3_thread_send`, `environmentId` `7e3d21a5-5817-4e42-879c-2d4ee7946909`, `threadId`
   `1436e8c5-6bac-4cc3-b2ee-2ca97a0906d0`. Questions about goals or permissions go to the owner instead.

## Working in this repository

- This is the `Sieve_Core/` project of the `weyaisoft-workspace` monorepo. Follow the monorepo's README: its shared
  folder takes no commits; work in a worktree, push a branch, open and merge a pull request.
- Install, build and test from this folder: `npm install`, `npm run build`, and the tests that cover the change
  (`npx vitest run <file> [-t <name>]`; `npm test`, the full suite, only when the owner asks). On the designated Linux host,
  where npm isn't installed system-wide, run npm through corepack with caches in temp:
  `COREPACK_HOME=/tmp/claude-1000/corepack npm_config_cache=/tmp/claude-1000/npm-cache corepack npm@10.9.2 <command>`.
- **This project's own hooks run `packages/core/launch.js`** (`.claude/settings.json`, written by
  `node packages/cli/dist/sieve.js install` from `hooks.json` and this repo's layer `.sieve/config/hooks.json`: never
  edit the hooks there by hand; the command finds it whether
  the session starts in this folder or one above it, as T3 worktrees do). The launcher runs the last build that
  `npm run build` sealed (`packages/core/.dist-<id>`), never a build in progress. Build with `npm run build` after
  changing the core, or the hooks keep running the old build (a bare `tsc -b` isn't sealed). Sieve's state for sessions here is in `.sieve/state/` (not committed), in the main
  checkout's folder also for sessions and commands run in a worktree.
- The core's rules, patterns, settings and instructions are files in `packages/core/config/`. Every pattern carries
  examples it must and must not match, and the tests run them all.

## The reference repository

`<workspace>/memory-like-a-sieve` on the designated Linux host (tag `reference-2026-11-20`) holds the old system and its follow-up work.
From Windows, read it over SSH, for example
`ssh linux-host "git -C <workspace>/memory-like-a-sieve show reference-2026-11-20:stages/core-recheck.md"`.
It is **reference only**: read it for lessons; never copy its code in bulk. Anything taken from it is rewritten to the
new design, tested here, and its record says where it came from. Faults it found come across as test examples.

## Working with the owner

- **Short, plain replies.** The answer first, a few lines, no jargon or test codes. Details go in the records.
- **One question at a time,** and only about goals or permissions, never code-level questions: decide those cautiously
  yourself.
- **Verify before stating.** Check git, the records and the tests before any claim about where things stand. Label
  anything unchecked.
- **A clear order is acted on straight away** (owner, 2026-11-26, r-92ba77ca, replacing "read back before acting on an
  approval"). Read back first only when the order is unclear, or it deletes something, publishes, rewrites history or
  overrules an earlier decision: then list what you take the owner to have approved, what it will do and what it
  replaces, as a finished read-back in that same reply, and wait for their yes.
- **Fix any fault found without asking first** (the standing job, above). Sieve enforces this at the end of a turn
  (`no_stop_on_promise`): a fault the agent filed in the session (`sieve commitment add`) or recorded as a problem, still
  open, sends the turn back to fix it or say why it can't be done now.
- **Done means checked on real use** (owner, 2026-11-23). Passing tests don't make work done: check it on this repo's
  real records (`sieve check --records`, and `--pr <number>` before a merge) and say what it shows. Sieve enforces
  this (`done_means_checked`, `merge_when_clean`, `reason_per_commit`).
- **No mechanism may rely on the agent remembering** (owner, 2026-11-23). A piece of Sieve must work when the agent
  does nothing special, shown by a test where it doesn't; a reminder after the fact is not a mechanism.
- **Fix the mechanism, not the test.** A fix must hold for other wordings and other repos, shown by tests on cases
  that weren't the one that failed.
- **A failure isn't finished until its cause is shown:** the system under test, the label or reference, the data, or
  the test's design, with evidence.
- **No limits or caps without proof they are needed** (owner, 2026-11-21). Where something outside sets one (Claude
  Code, a model, the cliproxy), record where it is documented or how it was measured.
- **Edit files with the Edit and Write tools, never shell commands** (owner, 2026-11-21): the tool halves backslashes
  on the way to the shell. Run a script only from a file written with Write. Sieve's `edit_with_tools` rule stops it.
- **Open commitments** are in `docs/open-commitments.md`. Read it at the start of every session and after any
  compaction.

## Hard rules

- No secrets in code, commits or logs. Never print `.env` values, tokens or `~/.codex/config.toml` whole.
- Model calls only through the cliproxy on the machine itself (127.0.0.1:8317 on Windows; on Ubuntu, 127.0.0.1:18317 is a tunnel to the same one;
  `systems.json` says where each one's key is kept); never a provider API key. Never print a key: read it in memory.
- Every child process starts hidden (`windowsHide: true` in Node).
- No force-push, no history rewrite.
- No writes outside this repository except scratch and temp.
- Tests run fail-fast; test first for every fix. Run only the tests that cover the change; never the full suite
  unless the owner asks for it (owner, 2026-11-25; Sieve's `scoped_tests` rule stops it).
- At most three sub-agents or delegates at once; long runs are the delegate's own tracked task, never detached.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
