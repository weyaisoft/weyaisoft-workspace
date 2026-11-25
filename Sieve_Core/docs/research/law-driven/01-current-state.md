# 1. What Sieve and our systems do today (R0)

Read from `main` at **9ec57813** (2026-11-25, after PR #521), with the published packages at **0.2.1** (installed and
checked from npm on Windows and in WSL Ubuntu, 2026-11-25). Every row names the code it rests on. "Reported" marks a
result the repository's own records give and this research did not re-run; "checked" marks something run during this
session.

The brief's §3 snapshot was taken at `5fe6230ade6b` (PR #473, 0.2.0). Everything it lists still exists; what changed
since is in §1.3.

## 1.1 The matrix

Disposition: **reuse** (as it is), **adjust** (reuse with an evidence-backed change), **extension** (a new optional
part), **core** (a change to the core), **outside** (another system: T3, the cliproxy, the built application),
**unknown** (not settled by reading; needs an experiment).

| Capability the vision needs | What exists (code, line at 9ec57813) | What it does and doesn't do | Disposition | V |
|---|---|---|---|---|
| Durable memory of decisions, goals, tasks, facts, problems | 10 buckets, `config/buckets.json:16-186`; reading pass `src/reading.ts`; brief `src/brief.ts:165` | Filed from what was said, each with author and session. Session memory, not application domains: no bucket holds "a domain" or "a law" | reuse for agent memory; extension or core for laws | V02, V15, V39 |
| Read twice, disagreement visible | `config/settings.json:27-28` (`reading.runs: 2`, `tiebreak: true`); tie-break `src/reading.ts:642,701` | Two readings by the same model and a third on disputes; split items kept unsure. Same model each time, so not independent | adjust (other-family readers) | V25, V36 |
| Human authority over approvals | read-back and hold `src/parts/readback.ts:492` (prompt), `:584` (tool); judge `src/judge.ts:64`; earlier read-back shown `src/transcript.ts:65` | Nothing changes until the owner confirms a numbered read-back; items get ids (`r-…`), and approvals last until replaced or withdrawn (`isOpen`, `:89`) | reuse for accepting laws; a law isn't yet its own kind of item | V11, V12 |
| Who said what | `src/author.ts:248` | Owner, agent, relayed, pasted; only the owner's words confirm | reuse | V12, V13 |
| Stop a call that goes against a decision or a "before X" commitment | `src/parts/standing.ts:347` (candidates), `:363` (judge), `:268` (input, now with newer confirmed read-backs, #519) | Model judge over the call's text, patterns as fallback, released by the owner's yes. Judges agent tool calls in this repo only; knows nothing of the built application's behaviour | adjust: a precedent for "a law the agent must not break" (V30), not a law engine | V11, V30 |
| Rules with stated enforcement | `src/parts/rulecheck.ts:117` (findings), `:222`; rule shape `src/config.ts:84-112`; 14 core rules `config/rules.json:5-344` | A rule is a regex pattern on a tool call's text (tools, paths, skill used, files changed, owner asked), action stop or warn. Can't express a property of a program | adjust for agent laws; unsuited to application laws | V30 |
| Records: every change has a reason; merge only when clean; done only when clean | `src/parts/records.ts:308` (check), `:671` (on stop); reason judge `:850`; `settleCommitment` `:878` (#518) | Shows that each change is tied to an approved item or commitment and committed. Says nothing about whether the change is correct | reuse for provenance; never as evidence of correctness | V13, V30 |
| Claims checked against what ran | evidence extension `src/extensions/evidence/index.ts:449` (claims), `:506` (`checkClaim`), `:549` (brief); claim reader `src/claims.ts:185` | Reads "tests pass / builds / done" claims and checks them against test, lint, build and check runs (`:95-98`), including "the code changed after the last run". Kinds of run are fixed; one session's runs only | adjust: the seed of a typed evidence record | V24, V27 |
| Evidence going stale | `checkClaim` "code changed after the last test run" (`:515`); SemAtlas ids follow code (`src/atlas/`) | Staleness is computed only for a claim in the turn, from that session's runs. No stored result that is invalidated later when code, law or dependency changes | core or extension (new) | V27 |
| Known failures counted, "all works" refused | `src/faults.ts:82`; rule `known_faults` `config/rules.json:239` | Counts tests marked `it.fails` in named paths | reuse; could count failing laws the same way | V25, V33 |
| Decision → turn → changes → code | `src/decision-work.ts:208`; change record `src/parts/changes.ts:1434,1603`; SemAtlas `src/parts/atlas.ts:73` (`where`), `:504` (`governs`), `:451` (before an edit) | Recorded links from approved items and decisions to the changes and code units that carried them, followed across edits and checkouts | reuse as the trace spine (law → code) | V13, V27 |
| Search by meaning | `src/extensions/meaning/search.ts`; describe `describe.ts:248` (batch model) | Ranked guesses, marked as guesses | reuse for discovery only; never authority | V14 |
| Extensions as plug-ins | `src/extensions.ts:28-46` (manifest: parts, background, metrics, commands, answers), `:196` (found by `path`, any folder), `:341` (commands), `:361` (questions) | Optional parts per repo, config as a layer, own CLI words, numbers in the app, answering core questions | reuse: the natural home for new evaluators and a laws module | V16, V40 |
| Skills: import, per-repo choice, checks | `src/skills.ts:254-290,515`; skill rules (`requires_skill`, `changed`) in `rulecheck` | Finds skills (project, user, plugins), owner allows per repo, measures use; a rule can require a skill at commit/PR/publish | reuse to bring in PStack or tstack skills under Sieve's control | V14, V16 |
| Model roles and fallbacks | `.sieve/config/systems.json` roles: judge, default, batch, summarise = Sonnet 5.5; **review = GPT-6.2 Sol**; calls in `src/models.ts` | Every model call in the core today goes to judge, batch or summarise (10 call sites; Sonnet 5.5 first, with announced fallbacks that can reach an OpenAI model, d-75800693). The configured `review` role (GPT-6.2 Sol) is **called nowhere** | adjust: an unused second-family role already exists | V36 |
| Several models reviewing one thing | none in Sieve | No cross-family judging anywhere in the core | outside (T3) + extension | V04, V09, V36 |
| Delegating to other providers' models | T3 `delegate_task` (checked 2026-11-25 with `orchestrator_capabilities`): Claude (Opus 5.5, Sonnet 5.5, Fable 5.2, Haiku 5.5), Codex (GPT-6.1 Sol, GPT-6.2 Sol, GPT-6.2 Astra), Abliteration (incl. DeepSeek V4.1 Flash); Grok, Muse, Cursor, Antigravity configured but disabled | Child agents on another provider, cross-provider allowed, up to 20 batch threads. DeepSeek comes through the "Abliteration" provider via DeepInfra, which may not go through the cliproxy the hard rule requires (owner decision D2) | outside: the route to a council of two families for certain, three if D2 allows | V04, V36, V40 |
| Model access for Sieve's own calls | cliproxy 127.0.0.1:8317: Anthropic and OpenAI models, plus the "abliteration" set (checked from `systems.json`) | No Google model through the cliproxy today. The owner runs the cliproxy and can add providers to it (owner, 2026-11-25), so more model families are a configuration step within the hard rule | outside | V36 |
| Guards on the agent | `src/extensions/guards/index.ts` (force-push, outside writes, >3 delegates, foreground runs, detached runs) | Hard rules stopped before the tool, released once by a named read-back | reuse; shows how a stop-with-release works | V30 |
| A turn ending on a promise, or with own work open | `src/parts/promised.ts:59`, judge `judge-next.md` (#510, #521) | Sends the turn back | reuse | V28 |
| Scoped tests only | rule `scoped_tests` `config/rules.json:212` (#515) | Stops a whole-suite run unless the owner asked | reuse | — |
| Compaction repair | `src/repair.ts:572,607` | Restores what a summary dropped; stops a write that uses the summary's wrong value | reuse | V39 |
| App and command line | `packages/app` (served by `sieve app`, follows new builds, #517); `packages/cli/src/sieve.ts` | Shows and configures layers, rules, buckets, extensions, skills; `sieve check`, `rules`, `changes`, `where`, `governs`, `commitment add/done` | reuse as surfaces | V40 |
| Laws of a built application, enforced at runtime | none | Nothing in Sieve runs inside the application being built | outside (the application's own code: types, state machines, database constraints) | V29, V31 |
| Evaluators for UI, 3D, games, animation | none in Sieve; T3 has a browser preview and device tools; Playwright, Blender not present | — | outside + extension | V19–V22 |
| Decomposition of a proposal into domains | none | — | unknown (experiment) | V03–V05 |
| A law as a first-class object (owned, versioned, approved, challenged) | none; nearest: decisions bucket + read-back ids | — | unknown (experiment) | V06–V12 |

## 1.2 What the matrix says, in short

- **Built and reusable as it is:** the read-back and its ids, authorship, the change record and SemAtlas links, the
  records rules, guards, the known-fault gate, the extension and skills systems, the app and command line. These are
  the substrate the brief hoped for, and they are real (0.2.1 on npm, installs checked today).
- **The precedents, not the thing:** the decisions judge, the rule checks and the evidence extension all govern *the
  agent's own calls and claims in this repository*. None of them can state or check a property of the application the
  agent builds. Extending them is the natural route for laws about agents (V30); laws about applications need
  something new.
- **The three biggest gaps:** (1) no law object: nothing to own, version, challenge and trace a law as distinct from a
  decision; (2) no stored evidence: results aren't kept with what they covered, so nothing can go stale later; (3) no
  second opinion from another model family, although an OpenAI role is configured and unused, and T3 can already
  delegate to three families.

## 1.3 Changes since the brief's snapshot (PR #473 → #521)

About 48 pull requests. Those that bear on this research:

| PR | What it adds | Why it matters here |
|---|---|---|
| #474-#511 | reading tie-break, decision → turn → work links, `sieve find` answers from records first, worktree origins, the promise check (`no_stop_on_promise`) | trace spine and agent self-correction |
| #512, #520 | published 0.2.0 and 0.2.1 after a full documents check | the fresh-project route can install from npm |
| #513 | a test runs under the shell Claude Code uses | — |
| #514, #515 | scoped tests: CLAUDE.md rule and core rule with "unless the owner asked" | a rule conditioned on the owner's words: a pattern laws about agents can reuse |
| #516 | a yes after only questions confirms the read-back | approval of laws without double rounds |
| #517 | the app follows new builds | — |
| #518 | `sieve commitment done --by <PR or commit>`: settled only with merged evidence | first case of Sieve requiring git evidence before marking work done; a template for "evidence before a law is called satisfied" |
| #519 | the decisions judge sees the owner's newer confirmed read-backs | a judge given the human's latest word; needed for laws that evolve |
| #521 | a standing duty isn't a promise | — |

## 1.4 Revision note (2026-11-25)

After the owner's review, the subject is the whole loop in `05-end-to-end-workflow.md`, not a laws extension. The
matrix above still holds as a record of what exists; §1.5 and §1.6 add what the loop needs. One correction: the T3
row's "owner decision D2" is closed, since the owner can add providers to the cliproxy.

## 1.5 Evaluation tools on this PC (checked 2026-11-25, read-only)

| Tool | Present | Use in the loop (`05` step 10) |
|---|---|---|
| Blender | 5.1, `C:\Program Files\Blender Foundation\Blender 5.1\blender.exe` | 3D and animation checks through its Python, headless; renders for judges |
| Playwright browsers | Chromium builds cached in `%LOCALAPPDATA%\ms-playwright`; `@playwright/test` 1.65.0 is a dependency of another project in the monorepo, not of Sieve | frontend interaction, accessibility tree, screenshots; browser games |
| Chrome 158, Edge 158, Chromium | yes | headless screenshots (used before for the app) |
| Node 26.3, Python 3.14, Docker 29.6, .NET, Go, Cargo | yes | test runners, small models, scripted checks, isolated runs |
| ffmpeg, ImageMagick, glTF-Validator, Godot, Unity | not found on the PATH or in the usual folders (`convert` on the PATH is Windows' disk tool) | video frames, image diffs, glTF checks and game engines would need installing |
| Ubuntu PC | offline (GPU away for repair) | heavy runs would go there when it's back; WSL Ubuntu 24.04 is available here meanwhile |

## 1.6 The loop's steps against what exists

| Step (`05`) | Exists and reusable | Exists but governs only the agent, in this repo | Missing |
|---|---|---|---|
| 1 Frame | read-back ids, goals bucket, authorship | — | an intent record taken as the only input downstream |
| 2–3 Discover, challenge | model calls through the cliproxy; T3 delegation; the reading tie-break as a pattern | — | protocol, independence, comparable output, stop rule |
| 4–5 Laws, challenge | — | rules, decisions, "before X" commitments | laws about the creation; counterexample search |
| 6 Accept | read-back and hold, approvals until replaced, newer word to the judge | decisions judge | whether a law is its own kind of item (open) |
| 7 Evidence plan | evidence extension's run kinds | claims checked against this session's runs | per-law plans; check-of-the-check |
| 8 Architecture | — | — | all |
| 9 Build | brief, SemAtlas, guards, records | decisions judge, rules | laws in context; stopping law-weakening |
| 10 Evaluators | skills discovery and per-repo choice, extension manifest, meaning search (guesses) | skill checks | capability descriptions, selection, measurement |
| 11 Assess | — | evidence extension (in-session) | stored typed evidence |
| 12 Iterate | promise check, done check, known-faults gate | — | hidden checks, stop rule |
| 13 Diagnose, revise | problems bucket keeps causes | "cause shown" rule, by hand | routing to levels; law and domain revision |
| 14 Keep | change record, SemAtlas, buckets | in-turn staleness | stored evidence, staleness, libraries |

## 1.7 Documentation drift found

- `config/instructions/bucket-*.md` still say the bucket definitions are "a draft the owner has not yet approved"
  (e.g. `bucket-results_evidence.md:2`). Whether that's still true is for the owner; the code treats them as settled.
  *Revised 2026-11-25: not a question for the owner. The definitions have been in use since the start and every change
  to them went through approved work; the label is out-of-date wording, to be corrected in Sieve's own files
  (`docs/design/buckets.md` and the ten `bucket-*.md`) as a documentation fix.*
- The `review` role is documented as a decision (d-207a06a1: "a code review job: GPT-6.2 Sol at high effort") but no
  code calls it.
- The brief says `docs/open-commitments.md` reports 1,350 tests; that number is the repository's, from 2026-11-24, and
  wasn't re-run (the owner's rule: no full suite unless asked).
