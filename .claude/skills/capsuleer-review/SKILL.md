---
name: capsuleer-review
description: How Capsuleer's builder gets each change independently reviewed by internal sub-agents before it lands - which agent types to use, what goes in the brief (and what stays out of it), the findings format, and how to act on the verdict. Use it whenever a change in this repository is ready to land, a review comes back, a UI change needs checking at phone width or by keyboard, or owner asks whether something was reviewed, even if the request just says "check this" or "is it ready?".
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Reviewing a change with internal sub-agents

The builder can't review their own work with fresh eyes, so every change gets a sub-agent's read before it
lands. Reviews run only through this session's own Agent tool, on Claude models. Never Codex or GPT, `claude -p`,
InterChat seats, or any agent outside this session, even where `agents.json` maps a role elsewhere (owner,
2026-11-07).

## Which agent

| Check | When | Agent type |
|---|---|---|
| Code review | every change | `roadshow-progress:review-high` (Opus, no edit tools) |
| UI check | anything owner will see | `roadshow-progress:qa-high` (Opus, no edit tools) |

If a type isn't available, use `general-purpose` with `model: "opus"` and say in the brief that it must not edit.
One builder, one reviewer (owner, 2026-11-10): only one review sub-agent runs at a time - the code review first, then the UI check after it ends. It runs in the background; keep building meanwhile. Never use a sub-agent to build, scout or look things up.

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

For a UI check, also give the running app's address on a copy of owner's store (never his store), the flows to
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
