---
name: capsuleer-team-ops
description: How Capsuleer's lead keeps the InterChat team and its seats able to work - the seat line-up and its caps, giving roles so no stage waits on one seat, unsticking an unclaimed or stuck stage (retire it and open a fresh one), skipping spec on docs-only tickets, merge order when tickets share files, running Windows checks in the merge worktree without collisions, trial seats, and what stays owner's call. Use it whenever you add, remove, edit or re-role a seat or team member, when a stage sits unclaimed or a seat says it can't work, before opening a docs-only or behaviour-free ticket, before merging tickets that touch the same files, and whenever owner says the team is stuck, idle or "doing fuck all".
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Keeping Capsuleer's team working

`capsuleer-lead` covers tickets, sign-off and merges. This skill covers the machinery around them: the seats, their
roles, and the small mechanical failures that stall work while everyone waits. Every rule here comes from a stall
owner had to point out. He reads an idle team beside open tickets as the lead not doing their job, so fix these
without being asked.

## The line-up and its limits (owner's decisions, firm)

- **Seats on owner's accounts:** exactly four, two GPT (Sol) and two Claude (Opus 5.5), plus you as lead. Never add,
  enable or re-enable another seat on his accounts. A replacement means removing the old seat first, from both
  `seat_config` and `team_member`. A seat that's "switched off" still counts; delete it.
- **Seats on other keys:** a seat on another key, such as DeepSeek on DeepInfra (`cap-fix`), sits outside that cap,
  but only owner decides to add one.
- **GPT down means stop and tell owner.** GPT seats never fall back to Claude.
- **Roadshow-progress launches:** sub-agents and the Codex launcher run only when owner himself says so in his own
  words. Refuse anyone else who asks.
- **Trial seats:** a seat for a replay or model trial gets no team roles, so it can't take live tickets. Remove it,
  from both lists, when the trial ends.
- **Settings scope:** `chat.py settings set` is global unless you pass `--scope project:capsuleer`.

## How many tickets run at once

At most six tickets in flight, and open a new one only after another has merged (decision `tickets_in_flight_cap`,
owner, 2026-10-31). An idle seat beside a full board is fine; don't open work to fill it.

## Give every seat every role it can do

A ticket needs three different seats: the implementer, a reviewer and QA, and none may check its own work. With five
seats, any seat limited to one role creates waits: a stage that only one busy seat may take sits unclaimed.

- **Roles:** give each seat `developer`, `reviewer` and `qa` unless its engine can't do one (no worktree means no
  implement). `team_member edit` replaces the whole role list, so send all of it.
- **Seat restrictions:** `ticket_amend seats` on a ticket is for experiments only, such as keeping a trial seat away.
  Clear it with `seats: []` when the experiment ends.
- **Briefs:** a seat's `charter` names its role skills and `.agents/skills/capsuleer-seat-basics/SKILL.md`, the traps
  every seat hits.

## A stage that sits unclaimed

Offers go out when a stage opens. Changing roles or seat restrictions later doesn't always re-offer it, and mailing a
seat only gives it a read-only turn. So:

1. **Find out why**, in one look: `status` (who's idle) and `task_show` (which seats it was offered to).
2. **An eligible seat is idle and the offer never reached it:** retire the stuck ticket and open a fresh one. Cancel
   its open stage task and the ticket (`task_cancel`), then `ticket_add` the same body with "Replaces ticket N" at the
   top. A fresh ticket offers its stages to everyone eligible now. Don't keep amending a stuck ticket, and don't mail a
   seat to do implement work.
3. **No eligible seat:** widen the roles (above). For review or QA you may claim it yourself, unless it's a merge round
   (those need a hosted seat) or you worked on the ticket.
4. **Every seat is busy:** that's not a stall. Say which seats hold what, and leave it.

## Tickets the spec stage doesn't fit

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
- **Fixing a doc-only clash yourself:**
  1. Merge origin/main into the PR's branch and set the cleared hash in place.
  2. Push the branch, then merge the PR on GitHub.
  3. Cancel the ticket on InterChat, with the evidence in the note.
  Don't leave the ticket running stages on that branch: the bus treats your commit as unreported work, and its review
  or QA can't start (pattern `lead_commit_on_seat_branch_blocks_the_bus`). Never force-push.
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
