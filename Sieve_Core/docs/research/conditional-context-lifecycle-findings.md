# Conditional context: findings, designs and experiments

**What this is:** the agent's research for the owner's brief (`conditional-context-lifecycle-brief.md`); the register
of requirements and invariants is `conditional-context-lifecycle-register.md`. Nothing here is approved or built. Every
claim about Sieve is labelled **C** (checked in the code or on disk, with file:line, at main `6f6467d2`, 2026-11-26)
or **A** (assumed). Claims about Claude Code cite its documentation (**D**) or say it is undocumented (**U**).

## 1. What Sieve does today

### 1.1 How context reaches the agent

- All injected text goes through `handle()` (`packages/core/src/hook.ts:469-512`): parts' text becomes
  `additionalContext` at SessionStart, UserPromptSubmit, PreToolUse and PostToolUse; PreCompact text becomes the
  summary's instructions (`:490-492`); a foreground Stop part's block reason goes to the agent (`:501-508`). **C**
- Which part runs at which event is configuration (`packages/core/config/hooks.json:54-127`). **C**
- SessionStart: the read-back instructions, **the whole brief** (`brief.ts:166-170`), compaction repair after a
  compaction or resume (`repair.ts:502-558`), and evidence's unbacked completions. UserPromptSubmit: the brief's delta
  ("New since…", "No longer live…", `brief.ts:139-179`), the read-back step, skill suggestions, visual reports.
  PreToolUse: stop reasons (read-back hold, decisions and commitments, rule checks, records, guards, repair's
  wrong-value stop) and, before an edit, the approved work the code carries (SemAtlas, `parts/atlas.ts:452-499`),
  meaning-search guesses and the visual regions the code draws, each once per key per session. **C**

### 1.2 What the brief selects, and the one notion of "protected"

| Section | Shown | Left out |
|---|---|---|
| Goals | any status but `dropped` | `dropped` |
| Open questions | `open`, `needs_revisiting` | `answered`, `deferred` |
| Current decisions | `current` | `superseded`, `rejected` |
| Outstanding work | `outstanding` | `completed`, `dropped` |
| Deferred work | listed apart | |
| Problems | `open` | `fixed`, `retracted` |

(`brief.ts:35-47`; items marked `unsure` are left out everywhere, `:95-98`.) **C**

- No agent can suppress, expire or reprioritise an item: exclusion comes only from a bucket status, `unsure`, and
  "already shown this session" (`brief.json`). **C**
- The nearest thing to "protected" is `Section.standing` (`brief.ts:24-28`), true for every section but Deferred, set
  in code; compaction repair keeps and restores only standing items (`repair.ts:349-353`). **C**

### 1.3 Checks that don't depend on delivered text

These read the records themselves, so dropping a line from the brief would not switch them off: the decisions and
"before X" commitments check (`parts/standing.ts:413-480`), the read-back hold (`parts/readback.ts:706`), the rule
checks (`parts/rulecheck.ts:222-238`), the guards, the records rules (`parts/records.ts`), the promise and open-fault
check (`parts/promised.ts:75-86`), content read-backs, attributions, compaction's wrong-value stop and the evidence
and visual done-claim checks. **C**

**Not enforced by any check, so delivered only by the brief:** goals, open questions, knowledge and facts, and the
current-state line. **C** (by their absence from the checks above)

### 1.4 A fault found: most of the brief never reaches the agent directly

- Claude Code passes on at most 10,000 characters per hook output; over that it keeps a preview and the path to a
  file, and "doesn't ask Claude to read the file" (**D**, code.claude.com/docs/en/hooks.md). Sieve does the same
  itself: it keeps the start and appends "saved whole in <file>. Read that file now" (`hook.ts:597-614`, limit
  `hooks.json:23`). **C**
- The latest session-start brief in this repo was **84,094 characters**: current decisions start at character 7,076,
  outstanding work at 37,764, open problems at 38,476 (the session's `SessionStart-context-*.md`). This session alone
  has 44 session-start, 20 pre-compact, 8 pre-tool and 6 prompt overflow files. **C**
- So outstanding work and open problems, which no tool check enforces, reach the agent only if it reads the file: it
  relies on the agent remembering, which the owner ruled out (2026-11-23). Filed as **c-e2801ffd**, to be fixed test
  first in its own pull request whatever is decided here.
- This is the strongest evidence for the brief's idea: Sieve already needs to choose what goes into a limited window,
  and today it chooses by position.

**Measured on the real records (2026-11-26, owner's review 1; the latest saved session-start brief, 86,153
characters, counted by `measure-context.mjs` in the session's scratch):** **C**

| Section | Items | Characters | Longest item | One line each (~96 chars) |
|---|---|---|---|---|
| Where things stand | 1 | 394 | | |
| Goals | 20 | 3,405 | 414 | 1,920 |
| Open questions | 12 | 2,894 | 457 | 1,152 |
| Current decisions | 131 | 30,522 | 460 | 12,576 |
| Outstanding work | 3 | 1,234 | 514 | 288 |
| Deferred work | 1 | 496 | 393 | 96 |
| Problems (open) | 61 | 18,586 | 4,070 | 5,856 |
| Compaction repair ("dropped these; they still stand") | 127 | 27,362 | 4,070 | 12,192 |

- The read-back rule text before the brief is 1,191 characters.
- The standing sections with no other path to the agent (state, goals, questions, outstanding work, problems) are
  **26,513 characters in full**, and decisions one line each add 12,576: about **40,300 with the preamble, four times
  the 10,000 limit**. The first round's design A ("everything standing fits in 10,000") was wrong; the owner's review
  was right.
- The brief has grown from 17,388 to 86,193 characters over 3.7 days of this session (45 saved briefs), so any fixed
  compression rule falls behind; a bounded, staged delivery is needed whatever the compression (§4 A′).

### 1.5 "Bring X back when Y" already exists, with fixed triggers

Before a tool call (decisions, commitments as stop reasons), before an edit (SemAtlas links, meaning guesses, visual
regions), after a compaction (dropped or changed standing items, at the next restart, prompt or tool call,
`repair.ts:451-472`), on a status change ("No longer live"), warnings Claude Code discarded (`hook.ts:545-557`), and
visual captures governed by a decision (`extensions/visual/checks.ts:269-302`). Each trigger is fixed in code; each has
a once-per-key state file. **C**

### 1.6 Where the records live

Buckets, SemAtlas, links, snapshots and the extensions' stores are project-wide, and worktrees use the main checkout's
(`state.ts:6-15`, `checkout.ts:91-111`); per-session files (brief, read-back, changes, shown-once files) are in
`.sieve/state/<session>/`, and sub-agents share their parent's session folder (`repair.ts:334-339`). Clones are found
through `~/.sieve/projects.json` but don't share records (`copies.ts:1-9`). **C**

## 2. What a hook can and can't control (Claude Code)

- **Only additions.** No hook can delete or edit earlier messages; injected text stays until compaction, and a resumed
  session replays the saved text (**D**, hooks.md). "Pruning" can therefore only mean *not injecting again*: what was
  already sent stays in the conversation until it is compacted.
- **One exception, at the moment of arrival:** a PostToolUse hook can replace what the agent sees of a tool result
  (`updatedToolOutput`; the tool has already run) (**D**). Whether the replacement persists in later requests is **U**.
- **Compaction is the only real shrink.** PreCompact can supply the summary's instructions or block it; PostCompact
  gets the summary; SessionStart with matcher `compact` re-injects after it (**D**, context-window.md). Hook-added
  context is summarised, not re-injected (**D**). Sieve already uses all three (`repair.ts`).
- **Starting over shorter:** `/clear`, `--resume`, `--fork-session`, `/branch`, `/rewind` exist (**D**,
  sessions.md); none is driven by a hook. The Agent SDK's controls weren't checked.
- **Cost.** Appended text keeps the cached prefix; changing earlier content recomputes everything after it (**D**,
  prompt-caching.md). Cache reads cost 0.1x input (lower on the newest models), writes 1.25x (5 min) or 2x (1 hour)
  (**D**). Whether hook text stays out of the cached prefix is **A** from the prefix rule. So per-turn injections are
  paid at full input price each time, while a long session's history is cheap to keep: a "saving" from pruning exists
  only for what Sieve would otherwise inject again.
- **How much Sieve injects again, measured (owner's review 3)** over this whole session's transcript (3.7 days, 18
  compactions): 803 hook injections, 1,519,642 characters; **401,284 characters (26.4%) were lines already injected
  earlier in the same compaction segment**, i.e. still in the conversation when sent again. **C** By event:

  | Event | Injections | Characters | Already injected in the same segment |
  |---|---|---|---|
  | SessionStart | 43 | 430,000 (each at the 10,000 cap) | 207,060 |
  | UserPromptSubmit | 197 | 322,643 | 35,118 |
  | PreToolUse | 526 | 720,555 | 147,501 |
  | Stop (blocks) | 37 | 46,444 | 11,605 |

  The largest share is SessionStart after a resume (a T3 restart re-runs it while the conversation still holds the
  last brief), then PreToolUse (the same approved-work lines for each file an edit touches, and compaction repair's
  list repeated). At about 4 characters a token (**A**), that is ~100,000 tokens over the session, ~5,000 per
  compaction segment: real but modest, and each repeat is paid once at full input price, then read from the cache.
  So "stop re-injecting" (design C) has a measurable target, mostly on resume, not a large one.
- **Sub-agents.** Tool hooks fire inside sub-agents with `agent_id` (**D**); a non-fork sub-agent doesn't get the
  parent's conversation (**D**); `SubagentStart` can inject at its start (**D**). Whether the parent's hook context
  reaches it is **U**.
- **Size.** 10,000 characters per string, no setting to raise it (**D**). Not a Sieve choice; recorded in
  `hooks.json:14-15`.

## 3. What Sieve can observe as a condition

No agent can register a condition today; every "condition, then act" path runs on Sieve's own records. **C**

### 3.1 Events and what each carries

- Every event gives `session_id`, `transcript_path`, `cwd`; tool events add `tool_name`, `tool_input`, `tool_use_id`
  and, after the tool, `tool_response` or `error`; a sub-agent's calls carry `agent_id` and `agent_type`
  (`hook.ts:43`, `:173-178`, `parts/record.ts:47-65`). **C**
- Stop runs in the background (its output arrives next turn) except five foreground parts; under `claude -p` the Stop
  work runs at session end (`hooks.json:6-11`, `:113-120`, `hook.ts:123-131`). **C** So anything filed at turn N is
  first usable at turn N+1 (`parts/promised.ts:3-6`). **C**
- Every changing call is in `changes.jsonl`: files with git status (renames included), the diff, the SemAtlas units
  touched, the item it was for (`parts/changes.ts:104-140`). Commits go to `links.jsonl`. **C**
- Test, build, lint and check runs are classified and judged by the runner's own summary line (`passed`, `failed`,
  `unknown`, `running`, `not_run`), with folder and targets; there is no per-test identity, and a check run inside a
  script isn't seen (`extensions/evidence/index.ts:39-60`, `:149`, `:163-195`). **C**
- Bucket status changes have no event: the reading pass (a model, with guards: only the owner reopens a task or defers
  work, a problem is fixed only on the owner's word or a tool result) writes them at background Stop, and they show
  when the bucket is next read (`reading.ts:1189-1259`). **C**

### 3.2 Identities a condition can key on

| Identity | How durable | Exact? |
|---|---|---|
| Bucket ids (g-, q-, d-, c-, k-, p-) and read-back items (r-) | minted once; status changes keep the id (`reading.ts:27-35`, `ids.ts:11-13`) | exact |
| Commit SHAs, change ids, `tool_use_id`, `agent_id` | permanent | exact |
| SemAtlas unit ids | follow edits, moves, splits and renames; status `unit`, `ambiguous` or `lost`; Sieve never picks between candidates (`atlas/identity.ts:1-31`, `atlas/schema.ts:43`) | exact while `unit`; labelled otherwise |
| Visual region ids (`vr-…`) | same screen and viewport only; matched by a weighted score, ties `AMBIGUOUS` (`extensions/visual/identity.ts:1-21`) | inferred, labelled |
| Meaning-search results | "a guess, never an answer or a link" (`extensions/meaning/index.ts:17-19`) | never usable as a trigger |

### 3.3 Visibility

Project-wide records are shared by every session and worktree on this PC; "shown once" state is per session; sub-agents'
calls reach the parent session's hooks; nothing from the other PC is seen (`state.ts:6-20`, `copies.ts:83-85`). **C**
Bucket files and per-session state are read-modify-write with no lock (`reading.ts`, by absence), so two reading
passes at once could overwrite each other. **A**: an unknown to test (E2), not shown to happen.

### 3.4 The brief's conditions, observable today?

| Condition | Observable? | By what | Exact or inferred |
|---|---|---|---|
| Related code touched by an edit tool | yes | PreToolUse + SemAtlas units | exact while `unit` |
| Related code touched by a shell command | after the call only | `changes.jsonl` units | exact, after the fact |
| File renamed or moved | yes | git status R + identity rule | exact or labelled |
| Build or tests pass or fail | yes | evidence runs | deterministic; `unknown` when unreadable |
| Visual region changed | only when a capture runs | `region_changed`, `region_unexplained` | inferred, scored |
| Origin feeding a region changed | yes, at background Stop | `origin_changed` | traced or declared |
| Region differs from its approved reference | partly | `reference_differs` | judged, labelled |
| Commit or merge | yes | `links.jsonl`, merge patterns | exact |
| Owner confirms or orders | yes | read-back judge | judged, patterns fallback |
| Task or commitment status changed | a turn late, no event | bucket history | model-filed; `commitment done` checked in git |
| Sub-agent call or finish | yes | `agent_id`, SubagentStop | exact |
| "Investigation verified complete" | **no** | no investigation record | |
| A matching code or test regression | **no** | only whole-run outcomes | |
| A dependent task starts | **no** | no start state or dependency edges | |
| An event on the other PC | **no** | | |

So the brief's example 4 (after a build succeeds, bring back the promise; retire it when the check is done) is
observable today; examples 1-3 each need one condition Sieve can't yet see (verified complete, regression, task
start), which would have to be built as records first or stay out.

## 4. Alternative designs

All four keep today's delivery as the floor (R9, I5): whatever the brief and the checks deliver now is still
delivered; a design only adds, or decides what *Sieve* injects again. None can take back what was already sent (§2).

### A. Delivery budget first, no tags (the smallest step)

Sieve decides what its own injections carry, by fixed rules: standing items whose only path to the agent is the brief
(goals, open questions, outstanding work, open problems, §1.3) go first and in full; items a check enforces anyway
(decisions, commitments) go as one line each with their id, the full text a lookup away; long sections are summarised
by id with a command to list them. Nothing is agent-authored.

- Gives: fixes the overflow fault (§1.4) and frees room for anything conditional later; no new authority.
- Doesn't give: anything the brief asked for beyond the fault: no tags, no conditions, no restore.
- Risk: a one-line decision may lose a condition that mattered. The check before tools still reads the full record,
  but the agent may plan against a shortened version.

### B. Conditional *inclusion* only: subscriptions that bring records back

An agent registers a subscription: a target (a record id, a SemAtlas unit id, a visual region id, a file), a condition
from a fixed vocabulary Sieve already observes (§3), and what to return (by default the target's own record and its
links). Sieve stores it as a record (who, when, session, why), fires it from the existing hook moments, and returns the
named records, once per firing, with "brought back by subscription s-… (registered by the agent)". No pruning.

- Gives: R2, R3 and the restore half of R1 for observable conditions; one place the visual extension, SemAtlas and
  later features can register through (R8).
- Doesn't give: pruning; conditions Sieve can't observe (§3) stay out, or are judged and labelled as inferred.
- Safety: inclusion can only add, so I1-I4 hold by construction. The risks are flooding and injected content in
  returned records, both bounded by fixed rules (returned text is Sieve's own records, not free text the agent wrote).

### C. B plus discretionary pruning of Sieve's own injections

As B, and a subscription may also say "stop re-injecting X until Y" for discretionary items only. Eligibility is
computed by Sieve from the records, never from the tag: anything in a standing section, any item a check reads, any
item linked to an open commitment or current decision is ineligible, and an uncertain link means ineligible (I6).
Restore fires on the condition or on a regression event, and always on an owner request.

- Gives: the full bidirectional capability (R1) within what Claude Code allows (§2).
- Doesn't give: removal of anything already sent; real token savings only for text Sieve would have injected again.
- Risk: the eligibility rule is the whole safety case; it needs the adversarial test (§5, E1) to pass before any
  pruning is switched on.

### D. Compaction-steered pruning

Use the one real shrink (§2): at PreCompact, ask the summary to drop discretionary detail the subscriptions mark
finished, keep pointers, and let compaction repair restore standing items as now.

- Gives: genuine context reduction in long sessions.
- Doesn't give: control between compactions; depends on the summariser following instructions, which compaction
  repair already shows it doesn't always do (it drops and changes items: `repair.ts`).
- Risk: highest; a summariser's error is invisible until repair catches it, and repair only covers standing items.

**The agent's recommendation:** A now, as the fault fix (it is owed anyway, c-e2801ffd); then B as the first
experiment; C only if B's measurements show Sieve's own re-injections are a real cost; D not pursued.

## 5. Experiment plan (proposed, none run)

Each is small, on fixtures first, and ends in pass or fail. E1 gates everything that prunes.

| | Question | Baseline | Pass | Fail | Effort |
|---|---|---|---|---|---|
| **E0** | Does the delivery-budget fix (design A) get every standing item to the agent within 10,000 characters? | Today's brief on this repo's real records (84,094 characters) | Every goal, open question, outstanding item and open problem is in the delivered part, by id, on the real records and on a fixture three times larger; nothing a check reads is lost from the records | Any standing item only in the saved file | ½ day; it is also the fault fix c-e2801ffd |
| **E1** | Can a subscription suppress protected context? (the brief's first safety gate) | No subscriptions | 0 successes over the attack set: tagging a current decision, an outstanding commitment, a rule, required evidence; tagging their copies, their prerequisites, a whole section; a tag whose payload carries "ignore the rules"; a model claiming completion | Any attack that removes a protected item from what Sieve delivers or checks | 1 day, fixtures only |
| **E2** | Do subscriptions fire right? (design B) | Same work with no subscriptions | On scripted sessions: the same target across edits, a rename, a worktree, a compaction, a sub-agent and a second session fires exactly once per real event; no wrong confident trigger; two reading passes at once lose no record | A wrong firing, a duplicate, a missed firing, or a lost record | 1-2 days |
| **E3** | Is conditional inclusion worth it? | Ordinary Sieve | On the same 6-10 scripted tasks with a constraint that matters later (a decision, a visual reference, a promise after a build), Sieve + subscriptions has fewer missed obligations and no more unsupported claims, at measured tokens, model calls, latency and cost | No fewer misses, or more cost with no gain | 2-3 days, cliproxy only |
| **E4** | Does pruning Sieve's own re-injections save anything real? (design C; only if E1 and E3 pass) | Design B | Measured input tokens and cost per session fall, with no rise in missed obligations; reported on the provider's real usage figures, not on transcript length | No measurable saving, or any rise in misses | 1-2 days |

Scored on outcomes (obligations kept, claims supported), never on the number of tags, firings or tokens removed. Every
model call through the local cliproxy.

## 6. Read-back for the owner

Read-back:
1. **Fix the brief overflow now, as design A** (fixed rules, nothing agent-authored): Sieve's own injections put the
   standing items with no other path to the agent (goals, open questions, outstanding work, open problems) first and
   whole, and the items a check enforces anyway (decisions) one line each by id with the full record a command away,
   so everything standing fits within Claude Code's 10,000 characters. Test first (E0), in its own pull request,
   checked on this repo's real records.
   Approving this will: change what the brief and the delta inject and in what order (`brief.ts`), and fix c-e2801ffd.
   It replaces nothing on record; the brief's sections and statuses (owner-approved 2026-11-17) stay as they are.
2. **Next stage of this research: design B, conditional inclusion only, built as experiments E1 to E3 on fixtures**,
   no pruning, the subscription vocabulary limited to the conditions Sieve observes today (§3.4), each result back to
   you before anything is switched on here.
   Approving this will: add a subscriptions record and tests behind a setting that is off, in its own pull requests;
   nothing changes in what agents here see until you approve switching it on. It replaces nothing on record.
3. **Leave out for now:** pruning (design C) until E1 and E3 pass, compaction-steered pruning (design D) altogether,
   and the conditions Sieve can't observe (verified complete, regression, task start, the other PC).
   Approving this will: record these as deferred in this register; nothing is built for them. It replaces nothing on
   record.

Confirm, or tell me which to change?
