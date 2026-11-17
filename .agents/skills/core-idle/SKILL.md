---
name: core-idle
description: Use when you are about to end a turn while work could still go on - waiting on a sub-agent, a test run, checks or a rate limit, after naming a next step, after logging issues, or with finished children or a ready merge not yet acted on. Says what to do instead of going idle (start the next step that needs nothing from the owner, act on finished sub-agents and ready merges, or say exactly what blocks you), with real incidents of each mistake. Also for a sub-agent or delegated child whose test, suite or VM run is still going, since its turn end is its report. Not for the question you are about to ask (core-question).
---

Parent: core, the owner's always-on rules (his global rules, not a kit skill). Shared: also draws on workflow.

# Before ending the turn

"Why are you idle?" is the owner's most repeated correction. Each time, work was left that needed nothing from him.

1. **Named a next step?** If it needs nothing from the owner, start it now, in this turn.
2. **Waiting on something?** Keep working on whatever does not depend on the wait. Retry a short rate limit after a
   quick check rather than waiting.
3. **Children running?** Watch for each one finishing and act on what it returns: merge ready work, fix what an
   audit found, start the next unit. Report a child's real state from the tool.
4. **Logged issues you own?** Start them.
5. **Truly blocked?** Say exactly what on, and what is done, running and left.

## As a sub-agent or delegated child

Your turn end is your report: the lead (and T3) take the turn ending as the work finishing. Don't end it while a
test, suite, VM or other run you started is still going. Wait for it (in T3, `t3_background_wait` on its task id,
again if it returns before the run ends; otherwise the tool that watches the task), then read its result and report.
Stop a run you no longer need before you report. The hook names this skill at a stop while one of your runs is open.

## Correct and incorrect

**Ended the turn with work it could do** (31 bad)
- Incorrect: a lead ended its turn idle with an active goal while waiting on a child or a test run, again and again; recommended a next step and did nothing about it;
  logged five issues and started none; wrote that "whoever picks this up" could do its own next step; did not put the API key in after the owner said yes; waited on a temporary rate limit
  without retrying.
- Correct: start the step that needs nothing from the owner in the same turn, or name the exact blocker.

**A sub-agent ended its turn while its own run was still going** (22 bad)
- Incorrect: children handed the lead unfinished reports ("I'll be re-invoked when the mutation run finishes",
  "the local-backend suite is running on it and I'll send the ledger when it finishes", "a watch will report when the
  run ends") while their own test, suite or VM run was still going, 38 times in 18 sessions (b-133 to b-150), and
  three more in T3's records (b-151 to b-153); the orchestrator had to restart a child that ended mid-run with its VM
  still up (b-154).
- Correct: wait for the run, read it, then report; or stop it and say so.

**Did not watch children or act when they finished** (12 bad)
- Incorrect: audits came back unseen because nobody watched for sub-agents finishing; eight mergeable
  tickets left until the owner asked repeatedly; finished fixes left unmerged until he asked why they
  were not live; held every agent idle until one unrelated PR merged; ran three audits
  and fixed nothing they found; said an agent had finished while it was still running.
- Correct: act on each child the moment it returns, run independent work in parallel, and report status from the
  tool.
