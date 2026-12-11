---
name: capsuleer-review
description: How Capsuleer's builder gets each change independently reviewed by one internal reviewer sub-agent before it lands - which agent to use, what goes in the brief (and what stays out of it), the findings format, and how to act on the verdict. Use it whenever a change in this repository is ready to land, a review comes back, a UI change needs checking at phone width or by keyboard, or owner asks whether something was reviewed, even if the request just says "check this" or "is it ready?".
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Reviewing a change with one internal reviewer

The builder can't review their own work with fresh eyes, so every change gets a sub-agent's read before it
lands. Reviews run only through this session's own Agent tool, on Claude models. Never Codex or GPT, `claude -p`,
InterChat seats, or any agent outside this session, even where `agents.json` maps a role elsewhere (owner,
2026-11-07).

## One builder, reviewers on the side

owner: the builder does all the work and sub-agents review and check it, at most 3 running at once in total, never a
4th (owner, 2026-11-10), and never a sub-agent for building, scouting, lookups or bulk reading; those are the
builder's.

The reviewer is `roadshow-progress:review-high` (Opus, no edit tools); if it isn't available, `general-purpose` with
`model: "opus"`, told in the brief that it must not edit. One run covers the code review and, for anything owner will
see, the UI check too. It runs in the background while the builder carries on; a fix gets a fresh reviewer only after
the last one has ended.

## The brief

The brief is all the agent knows. Give it what it needs to judge the change, and nothing that tells it what to
think: no reasoning of yours, no expected verdict, no "I think this is fine". An agent handed a conclusion tends
to return it.

Include:

- the goal and the acceptance line from `PRD/prd.yaml` the change moves, and the decisions made for it;
- where to look: the worktree path, base and head commits, `git diff BASE..HEAD`;
- what to judge: correctness against the acceptance line, edge cases and refusal of bad input, tests that prove
  the behaviour (and fail without it), nothing changed outside the change's purpose, UI changed through capsule
  documents rather than product code, new files mapped in `PRD/traceability.yaml`, needless work;
- the scoped test commands it may run (skill `capsuleer-build`, step 4), including the runtime build;
- the rules: read and run only; never edit files, commit, push, start agents or run whole suites. Run commands in
  the foreground; start no background shells or watcher loops, and stop (TaskStop) any you did start before replying.

When the change is visible, also give the running app's address on a copy of owner's store (never his store), the flows to
try, the widths (1440, 375, 320) and the keyboard-only path, and where to save screenshots.

Ask for this reply:

```
Verdict: pass | fail
Findings (most serious first):
- blocking | non-blocking — path:line (from a fresh grep -n) — what's wrong — the failure it causes — the fix
Tests: each command run and its result
Not run: anything it couldn't check, and why
```

## Acting on the verdict

- **Blocking** means the change breaks its acceptance line, loses or exposes data, breaks main, or behaves wrongly
  for a realistic input. Fix it, add a test that fails without the fix, and send a fresh agent the findings and the
  new diff.
- **Non-blocking** findings become rows on `PRD/triage.md`; the change lands.
- If a finding is wrong, show why with evidence (a command and its output) in the changelog entry, not by
  overruling it silently.
- Record the verdict and what the reviewer ran in the change's `changelog.yaml` verification (skill
  `capsuleer-records`).
