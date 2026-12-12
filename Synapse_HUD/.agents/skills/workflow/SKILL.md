---
name: workflow
description: Use when running work as the lead - deciding whether to do a task yourself or start a sub-agent, writing a brief, picking a child's model or provider, choosing how many children run at once, watching them, sizing the review, merging finished work and reporting what is running. Load it before starting or stopping any sub-agent, before a merge, and when work is queued or waiting on something. Not for the reviewer's own pass (reviewing), proving a change (testing-evaluating) or planning what to build (prd-spec).
---

# Workflow

Shared coordination: read the [monorepo orchestration procedure](../../../../.agents/skills/orchestration/SKILL.md). The project-specific roles, providers and review sequence below remain in force.

**Done means the owner can see and use it.** Agents here ran long stretches of process (tickets, records, extra stages)
with no visible product change, and the owner saw no difference. Before calling anything done, ask: if he opened it now,
would it work the way the brief said?

## Who does the work

1. **The owner's setup decides.** If he said for this session or repo that the lead builds and one sub-agent reviews,
   that is the shape: no builder children, no extra scouts or checkers. Check it before every launch.
2. **With no setup given,** do small, understood work yourself. Delegate only work that needs it. Children do their
   own work; a child does not start children of its own unless its brief allows it.
3. **When told to stop children,** stop them and commit each one's unfinished work on its own branch, so nothing is
   lost.
4. **Delegate only this repo's work.** Work for another project is reported to its owner, not handed to a child.

## How many, which model

- At most three children at once unless the project sets another number. Queue the rest; don't queue everything at
  once either.
- Independent work runs in parallel. Don't hold it behind an unrelated run or an unmerged PR.
- Use the host's own sub-agent tool, not an outside tool. A note saying that tool fails is tested before you rely
  on it.
- Use the provider the owner chose for the job, reviewers included. Pick each child's model by its role in
  `agents.json`, not one model for everything. When he says a model's limits are running low, move off it.

## The brief

The child starts cold, so the brief stands alone:

```
Why: the problem and the outcome wanted.
Firm requirements: the few things that must hold.
Skills: the skills it needs, to be read first.
Limits: this repo and branch only; stop only processes you started; no sub-agents of your own unless stated.
In my opinion: how you would approach it. A steer the child may overrule, with a reason.
Stop when: the condition that ends the work, as the owner would observe it.
```

Add the repo, branch, base commit, files other agents own, and the review size.

## While children run

- Watch for each child finishing and act on what it returns. Findings from an audit or review get fixed, not filed
  and left.
- Report a child's real state from the tool, never from what you expect: "finished" means it has stopped.
- A temporary rate limit gets a retry after a short check, not an idle lead.
- Never sit idle while a sign-off, merge or next ticket is yours to do. When you name the next step and it needs
  nothing from the owner, start it. Issues you log get started.

## Review size

Pick the size from the reviewing skill: a simple change gets your own review and no reviewer child. Use only the
stages the owner's workflow has: no QA pass after review, no backups and rollbacks for a simple change. Batch small
fixes in one area into one change with one review, not a ticket each. When each review round finds a new way round
the same check, propose a redesign rather than another patch.

The reviewer brief is fixed. Fill the slots and add only housekeeping (test commands, commit identity, push and merge
rules), never a list of scenarios to hunt for:

```
Review <PR URL>, branch <branch>, worktree <path>, as reviewer <A|B>, review size <normal|security>, round <n>.
Scope: <the whole diff from the base | A's fix commits <SHAs>>.
Purpose: <one line from the implementor brief>.
Ledger so far: <ledger, or none>.
Fix critical bugs, ordinary bugs someone hits in normal use, and security holes an attacker this change must stop
could use. Everything else is an edge case or nice-to-have: list it as triage, don't fix it. Smallest fix, one
regression test per real bug, tests scoped to the change. Reply exactly Clean if nothing qualifies, else the ledger.
```

The findings ledger travels with each handoff so settled points are not raised again:

```
L1 bug      src/sync.ts:88   retry loses the cursor          -> fixed a1b2c3d
L2 triage   src/sync.ts:140  slow on 10k rows                -> issue #52
L3 security api/auth.py:31   token logged on failure         -> open
```

Keep the ids stable; each reviewer marks every earlier entry resolved or open.

## Merge

- Merge only after the checks have run and passed.
- Merge finished work once it is ready; don't leave it for the owner to ask. Then make it live where he uses
  it, or say which step remains.
- Before a push or merge, say what else it publishes (another checkout's commits, for example). A workaround push is
  compared with the local branch, tree hash for tree hash, before you merge it.
- After merging, delete the branch and worktree. Check whether an old branch's work is merged or superseded before
  deleting it.

## Handing back

Say what is done, running and left, from live state. Speak up when work finishes, stalls or fails.

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**At most three children; queue the rest; retry a short rate limit** (2 bad)
- Incorrect: four implementor children at once over the cap; eight agents in parallel hit a rate limit and
  the lead sat waiting instead of retrying.
- Correct: three running, the fourth queued; a short limit retried after a check.

**The host's own sub-agent tool** (2 bad)
- Incorrect: ran sub-agents through opencode; planned outside agents after being told not to.
- Correct: the host's own tool, no outside delegation dependency.

**Test a recorded limitation before relying on it** (1 bad)
- Incorrect: avoided T3 delegation because an old note said T3 worktrees fail, without testing it.
- Correct: a quick probe settles it.

**Experiments run as delegated children** (1 good)
- Correct: the remaining SemAtlas experiments ran as T3 delegated children with their own threads and PRs, so they
  showed in the lineage.

**Only the owner's stages, in proportion; batch small fixes by area** (6 bad)
- Incorrect: a QA stage the owner never asked for; a ticket and full review per minor fix;
  independent reviews for simple changes; nine tickets queued at once.
- Correct: the owner's stages only, one review for a batch of small fixes in one area.

**Stop children without losing their work** (1 good)
- Correct: told to stop, the lead stopped all four builders and committed each one's work on its own branch.

**Check, then merge or delete branches** (1 bad)
- Incorrect: left a mess of branches without checking whether their work was merged or superseded.
- Correct: check each, then merge or delete.

**Visible product progress first** (1 bad)
- Incorrect: a week of process work with no visible product change.
- Correct: product the owner can see, ahead of records and process.

**When a mechanism keeps failing, fix the design** (1 good)
- Correct: seeing each review round find a new way round the same check, the lead proposed a redesign.

## Children

Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `workflow-launch`: starting a sub-agent (Agent, Task, spawn_agent, T3's delegate tool). The owner's set-up, models,
  this repo only, and what the brief carries.

Shared children named after another skill that also hold this skill's lessons:

- `core-idle` (turn end): the turn is about to end while work could go on. Watching children and acting when they
  finish.
- `testing-evaluating-merge`: merging (git merge, gh pr merge, the GitHub merge tool). Checks before a merge, the real
  git consequence.
