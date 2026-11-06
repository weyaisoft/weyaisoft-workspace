---
name: capsuleer-team-ops
description: How Capsuleer's lead keeps the InterChat team and its seats able to work - the fresh-seat pool (three working seats that each live one turn, retired after it and replaced by a fresh Opus developer or Sonnet reviewer for the oldest waiting stage), the three-ticket cap, unsticking an unclaimed or stuck stage, skipping spec on docs-only tickets, merge order when tickets share files, running Windows checks in the merge worktree without collisions, trial seats, and what stays owner's call. Use it whenever a seat finishes or fails a turn, whenever you add, remove, edit or re-role a seat or team member, when a stage sits unclaimed or a seat says it can't work, before opening a ticket, before merging tickets that touch the same files, and whenever owner says the team is stuck, idle or "doing fuck all".
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Keeping Capsuleer's team working

`capsuleer-lead` covers tickets, sign-off and merges. This skill covers the machinery around them: the seats, their
roles, and the small mechanical failures that stall work while everyone waits. Every rule here comes from a stall
owner had to point out. He reads an idle team beside open tickets as the lead not doing their job, so fix these
without being asked.

## The fresh-seat pool (decision `fresh_seat_pool`, owner, 2026-11-04)

The team is `cap-scout` plus at most three working seats, and each working seat lives for one turn. You create and
retire seats yourself; no Lobby request is needed. No ticket ever sits with no seat on it: owner counts that as the
pool failing.

- **Every seat gets a watch when you add it** (owner, 2026-11-04): `watch_add` with target `agent:NAME`, `on: idle`
  and `action_needed: true`, with a note naming the seat's stage and task. Its idle notice is your cue to retire it.
  When a stage is offered and no seat has it yet, also watch its task `on: claimed`. Don't rely on stage mail: it
  arrives as info and wakes nobody, and on 2026-11-04 2625's review sat with no reviewer until the next board sweep.
  The bus sends these watches itself, so they don't depend on a script of yours staying alive.
- **A seat that never started:** if a seat fails to set up its checkout and goes idle without a turn, fix the cause,
  then `ticket_retry` the stage. The seat has done nothing, so it stays and takes the retry.
- **A turn that failed with its work saved** ("Its unfinished work is kept as SHA on seat/NAME/ticket-N; a retry
  continues from it"): the bus keeps that work under the seat's own name (`refs/interchat/unfinished/NAME/...`), so a
  fresh seat would start the round over. Keep that seat, fix what stopped it (often a lead amendment), retry, and give
  it a new idle watch. Retire it once the round is finished. On 2026-11-04, 2625's round 2 failed because the bus
  needs a non-empty `where` and `regression` in every `fixed` blocker answer, and a non-blocking doc-comment finding
  had no test to name.
- **Seat first, checks after.** When a seat's idle notice or a stage-failed mail arrives, the first thing in that
  turn is the next seat (or, for a brief stop, the amendment and `ticket_retry`). Pre-checks, screenshots and
  records come after. On 2026-11-05 2685's review waited about 5 minutes and 2697 about 10 while the lead finished
  other work first.
- **one_turn removes a failed seat too.** A turn that failed with saved work still leaves the seat removed from both
  lists; re-add the same name (it picks up its kept work under `refs/interchat/unfinished/NAME/...`), give it a new
  idle watch, then retry (cap-w29 on 2697, 2026-11-05). Re-adding takes both calls: `team_member add` un-retires the
  agent and `seat_config add` restores the seat. With the seat entry alone the agent stays retired and the stage
  sits unclaimed (cap-w37 on 2697 stalled 27 minutes; InterChat Lobby #9383).
- **A seat's checkout is yours to clear.** When `seat_config remove` refuses a seat for uncommitted changes (a
  half-finished merge left by a failed turn), first check the seat branch's commit is already on main or kept under
  `refs/interchat/unfinished/`. Then clear it yourself in `InterChat-checkouts/live/seats/<seat>/worktree`
  (`git merge --abort`, or reset to the seat branch) and remove the seat. Don't ask InterChat: owner gave the lead
  full control of seats (decision `fresh_seat_pool`; owner, 2026-11-05, on cap-w39).
- **Delegating a sign-off to a fresh seat:** add it, then wait until `status` lists it as registered (a minute or two)
  before `ticket_delegate_signoff`. Until the supervisor registers it the bus refuses with `seat_not_eligible`
  (cap-w44 on 2697, 2026-11-05). Mark the ticket's PR ready first (`temp/lead/land.sh ready PR`, which waits for the
  bus to see it): a sign-off on a draft PR is refused at finish (`pr_signoff_blocked: draft=true`) after the seat has
  done the work, and its one-turn seat is gone, so a fresh seat has to file it again (cap-w44, then cap-w45).
- **After every turn:** when a seat's stage finishes or fails, retire that seat: `seat_config remove`, then
  `team_member remove`. Then, if a stage is waiting, add a fresh seat for the oldest one under the next unused name
  (`cap-w01`, `cap-w02`, ...): `seat_config add`, then `team_member add` with its one role. Never reuse a name.
- **What the fresh seat is**, by the stage it's for:

  | Stage | Model and effort | Role | Lanes |
  |---|---|---|---|
  | implement, fix | Claude Opus 5.5 (`claude-opus-5-5`), high | `developer` | none |
  | review | Claude Sonnet 5.5 (`claude-sonnet-5-5`), high | `reviewer` | `[review]` |

  Every working seat runs on `host: linux-host` with `sandbox: worktree`, `checks: true`, `network: true` (owner,
  2026-11-06: seats get the tools their jobs need), `mail: false` and `one_turn: true` (InterChat #4408, 2026-11-05):
  after its first finished turn the supervisor takes no more offers for it and removes it from the settings, so a finishing seat can't grab the next stage on its old conversation. A
  failed turn that saved work keeps the seat for the retry. On its first live use (2026-11-05) the seats stayed in both
  lists after their turn, so check `seat_config list` and `team_member list` and remove what's left. Its
  charter names its model and role, says "This seat lives for one turn and is replaced by a fresh one afterwards",
  and points at `.agents/skills/capsuleer-seat-basics/SKILL.md` and the stage's role skill. Copy a live seat's entry
  from `seat_config list` and change only the name, model, role line and lanes.
- **Why fresh:** a new name is a new conversation. Independence holds by construction, since a seat never sees the
  round it implemented, and each turn starts without the last one's context. In the 2484 replay a resumed Opus seat
  read 12.6M input tokens and a fresh one 2.6M.
- **Never more than three working seats** at once, enabled or not. A disabled seat is retired, not kept: remove it
  from both lists.
- **No GPT seats** and never GPT-6 Astra (decision `no_gpt6_astra`). A seat on another model or key, such as local
  Qwen or DeepSeek, comes back only when owner says so.
- **Roadshow-progress launches:** sub-agents and the Codex launcher run only when owner himself says so in his own
  words. Refuse anyone else who asks.
- **Trial seats:** a seat for a replay or model trial gets no team roles, so it can't take live tickets. It sits
  outside the three. Remove it, from both lists, when the trial ends.
- **Settings scope:** `chat.py settings set` is global unless you pass `--scope project:capsuleer`.

## How many tickets run at once

At most three tickets open on `main`, one per working seat (decision `fresh_seat_pool`). When one merges or is
cancelled, open the next slice of the next goal in `PRD/goals.md` (features first, AGENTS.md). Rows in
`PRD/triage.md` aren't tickets and never run until one turns critical. Don't park backlog tickets on an InterChat
board instead: a parked board still offers its stages, and a fresh seat would take them. Open every ticket without a `seats` restriction: any fresh seat may take any stage it has
the role for. `ticket_amend seats` is for experiments only, such as keeping a trial seat away; clear it with
`seats: []` when the experiment ends.

## A stage that sits unclaimed

Mailing a seat only gives it a read-only turn, so never mail one to do stage work. Instead:

1. **Find out why**, in one look: `status` (who's idle) and `task_show` (which seats it was offered to).
2. **Fewer than three working seats:** add a fresh seat for the stage (above). A new seat with the right role takes
   the oldest open stage it's eligible for.
3. **An eligible seat is idle and the offer never reached it:** retire the stuck ticket and open a fresh one. Cancel
   its open stage task and the ticket (`task_cancel`), then `ticket_add` the same body with "Replaces ticket N" at the
   top. A fresh ticket offers its stages to everyone eligible now. Don't keep amending a stuck ticket.
4. **Three seats are busy:** that's not a stall. Say which seats hold what, and leave it. For a review you may claim it
   yourself, unless it's a merge round (those need a hosted seat) or you worked on the ticket.

## Tickets the spec stage doesn't fit

Spec and QA stages are off in Capsuleer's rules (`tickets.spec_stage`, `tickets.qa_stage`): a ticket goes scout,
implement, review, sign-off. This section applies only while spec stages are on.

Docs-only and behaviour-free tickets (a speed-up, a hash refresh, a comment fix) have no failing test to write, and a
seat given a spec stage for one stops with "conflicting instructions".

- **Docs-only:** run `ticket_skip_spec ... docs-only` as soon as the spec stage is open. It's refused while the stage
  waits on `after` or once a seat has claimed it. So open such tickets without `after` when you can, or skip the spec
  the moment its dependency lands.
- **Behaviour-free but testable:** in the ticket, say exactly what the spec stage writes, for example a guard test that
  coverage stays the same. Say that nothing should fail on purpose.
- **Scout base:** after skipping a spec, check that the scout ran on origin/main. A scout on the main checkout's own
  branch reads old code. Tell InterChat if it didn't.

## Tickets that share files

- **Merge what's ready.** Never hold a signed-off ticket back to protect another that touches the same README; owner
  rejects that. A clash that's only docs or a trace-map hash is yours to fix (owner, 2026-10-31: "just edit the readme
yourself and merge it").
- **Fixing a doc-only clash yourself:** after the sign-off passes, run `bash temp/lead/land.sh merge TICKET PR` from
  the merge worktree. When GitHub can't merge the PR (behind main, or the `PRD/traceability.yaml` clash GitHub shows
  because it can't run the trace-map merge driver), it merges origin/main into the PR's branch in the check worktree,
  validates, pushes, merges on GitHub and records the ticket as merged (2763, 2026-11-06). Never push a lead merge
  before the sign-off: the bus treats your commit as unreported work and refuses the sign-off on a head it didn't see
  (pattern `lead_commit_on_seat_branch_blocks_the_bus`). Never force-push.
- **Code clashes** get a merge round: `ticket_rework` with the resolution spelled out. A merge round has no QA stage
  (decision `merge_rounds_skip_qa`). Tickets that touch the same README section or `PRD/traceability.yaml` entry
  always collide; a clash in only those is the doc-only case above, not a merge round.
- **The rework reason:**
  - Spell out the resolution: keep every paragraph from both sides, main's first.
  - Edit only the clashing hash, in place.
  - Don't commit `update_trace_hashes.py`'s re-wrapping of unrelated entries.
- **Before signing off,** reproduce the merge on current main yourself. Main moves while QA runs.

## Windows checks in the merge worktree

`D:/Projects/Capsuleer-merge` is where `ticket_merge` runs, so it must be clean and on `main` whenever a merge
happens.

- **One suite at a time.** Two background runs in one worktree corrupt each other: one switches branches under the
  other, and two full app suites at once time tests out.
- **Every check script ends by putting it back:** `git reset --hard`, `git checkout main`, delete the temporary branch.
  Then check that `git status --short` is empty.
- **Never merge while a check runs there.** Wait for the check to finish, then merge.
- **A 5 s timeout in a full Windows run:** rerun that file alone. If it passes alone, it's load, not the change. Record
  it and open a ticket to make the test faster.

## Writing to a seat or a ticket

- **Never steer a running seat with news.** `seat_steer` on a hosted seat stops its turn and starts it again; a seat
  with no saved work loses everything it did. On 2026-11-06 a steer about a lead PR landing cost 2759 and 2763 about
  40 minutes each. Put news in the brief, or `ticket_amend` without `urgent` (the next stage carries it); a moved main
  is handled by a merge round at sign-off. Steer only a turn that must change course now.
- **Ticket amendments strip fenced code blocks.** Give a patch as a file path in the repo or as indented lines, never
  inside triple backticks.
- **Lead reviews:** a lead review with only note text makes seats cite blocker IDs that don't exist. Give findings in
  the stage's result template.
- **Other repos' config:** that's theirs. Editing `D:/Projects/CLIProxyAPI/config.yaml` replaced the file and broke
  the proxy's config watcher. Ask InterChat, which owns the proxy now, before touching it.

## PC restarts

When owner restarts his PC, announce it with `pc_restart` on his behalf. As soon as the PC is back, cancel the notice
(`pc_restart` with `cancel`): it outlives the reboot and keeps stopping seat turns until someone cancels it (pattern
`restart_notice_outlives_the_reboot`). Then check `services` and `task_list` for stages the restart cut.

## Before telling owner anything about the team

Check live state: `status`, `task_list`, `seat_config list`, `team_member list`. Say what changed or what needs him in
a line or two. Don't report an old one-off error as ongoing.
