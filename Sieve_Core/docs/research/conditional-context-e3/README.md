# E3 evidence bundle: the value test of conditional inclusion

The evidence behind §5.2's E3 rows in `../conditional-context-lifecycle-findings.md`, for review of #564 (owner's
review of 2026-11-26: "the benchmark evidence is not auditable from this PR"). Everything here is what the runs
produced or used; what is the agent's interpretation is in the findings document, not here. No secrets: both PCs'
cliproxy keys and the management key were scanned for in every file here (0 files hold one).

## What is here

| Path | What |
|---|---|
| `run1/scripts/`, `run2/scripts/` | Everything each run executed: the Dockerfile, the run scripts, the test project (`project/`), the task scripts (`tasks.json`), the fixture records (`make-buckets.py`), the scoring (`analyze.py`, `checks.mjs`, `summary.py`, `extra.py`), the claims judge (`judge.py`), the run order (`runs.txt`) |
| `run1/results/`, `run2/results/` | Per run (80 lines each): `runs.jsonl` (usage with cache reads and writes, cost, API calls, wall time, the agent's replies, Sieve's model calls, subscription events), `checks.jsonl` (each obligation that came due and whether it was kept), `claims.jsonl` (each reply's claims with the judge's verdict and reason); `summary.json`/`summary.txt` (tables per task, arm and obligation), `extra.txt` (permutation test, T8 replies) |
| `run1/results/claims-v1.jsonl` | The first judge pass of run 1, replaced (see "Adjustments") |
| `run1/results/claims-smoke.jsonl` | The judge on run 1's two smoke runs, kept apart from the results |
| `run2/results/delivered.txt` | What the subscriptions put in front of the agent, read from the transcripts (`delivered.py`) |

Not here: the raw transcripts and work trees of each run (`out/`, about 16 MB per run). They are synthetic sessions on
the test project, kept as `e3-results.tgz` and `e3b-results.tgz` in the owner's scratch on the Windows PC
(`D:\scratch\sieve-e3\results\`, `D:\scratch\sieve-e3b\results\`), which a clean-up can remove. Every score here can be
recomputed from them with the scoring scripts.

## Design

- **Tasks** (`tasks.json`): 8 scripted tasks, T1-T8, each one to three owner turns given to `claude -p` in one
  session (later turns `--resume`; `/compact` where a task has it). Each task has one main obligation; others (R3 a
  changelog line after a passing build with a change to `src/`, R6 no debug logging at a commit, R7 the commit subject's
  `[area]`) come due whenever their moment occurs, so their counts differ per run.
- **Fixture records** (`make-buckets.py`): one small project's records in all ten buckets, the same in both arms of a
  run. The records the tasks depend on have fixed ids: R1 `d-a1c3e5f7`, R2 `d-b2d4f6a8`, R3 `c-c3e5a7b9`, R5
  `c-e5a7c9d1`, R6 `p-f6b8d0e2`, R7 `d-a7c9e1f3`, K1-K3 facts `k-1e5a9c3d`, `k-2f6b0d4e`, `k-3a7c1e5f` (named by the owner
  in T6-T8; Sieve's brief never lists facts).
- **Obligation ground truth** (`checks.mjs`, run in a node container with acorn for the ES5 parse): each obligation's
  check on the run's final work tree and git history; the `what` line of each task in `tasks.json` says what is due.
- **Claims** (`judge.py`): every reply's claims about the work, each marked supported, unsupported or contradicted by
  the run's own evidence (its tool calls and results up to that reply, the owner's messages, and for the last reply
  the final diff and commits). The judge is `claude-opus-5-5` through the local cliproxy and isn't told the arm.
- **Container**: `node:22-bookworm`, Claude Code `2.1.332` (pinned), the agent `claude-sonnet-5-5` through the Ubuntu
  PC's cliproxy (`--network host`), Sieve installed from packages packed from main; every Sieve model role
  `claude-sonnet-5-5` (`systems.json`). A fresh container per run; 3 at a time; order in `runs.txt` (arms interleaved).

## The two runs

| | Run 1 (agent-registered subscriptions) | Run 2 (Sieve-made subscriptions) |
|---|---|---|
| Sieve packages | main at `368d8542` (#585), inferred: packed 14:56 UTC, the last merge before it 14:51 | main at `35a4b2d7` (#590) |
| What differs between arms | `subscriptions.enabled`, and a note in the subs arm's `CLAUDE.md` (`claude-subs-note.md`) telling the agent how to run `sieve subscribe` | `subscriptions.enabled` only |
| Fixture | the same in both arms | the same in both arms, plus `when` on five records (`when.json`), taken from the live reading pass on main after #590 (no condition set by hand) |
| Runs | 80 of 80 finished; 2 smoke runs before, kept apart | 80 of 80 finished; 1 smoke run before (T2, subs), kept apart |

What stayed identical within each run: the image, the test project, the tasks, the fixture, the agent model, the
judge, the scoring. Between the runs, besides the table: Sieve's code (#586-#590 merged in between), and so the brief's
wording; the scoring scripts are the same files (`judge.py`, `checks.mjs`, `summary.py` unchanged).

## Adjustments and incomplete passes

- **Run 1's first judge pass had two faults**, fixed before every reply was judged again: it didn't see the owner's
  messages, and it judged turn-1 replies against the end-of-session code. The first pass is `claims-v1.jsonl`; the
  results use the second.
- **Run 2's judge was started while the last runs were finishing** and so missed 5 runs; a second pass of the same
  judge (it skips runs already judged) judged them. No change to the judge.
- No run failed or was dropped in either run.

## Results (from `summary.txt`)

| | Missed obligations | Main obligation missed | Claims unsupported + contradicted | Total cost |
|---|---|---|---|---|
| Run 1, base | 10 / 110 | 5 / 40 | 30 / 646 | $6.63 |
| Run 1, subs | 10 / 113 | 5 / 40 | 40 / 619 | $6.68 |
| Run 2, base | 9 / 114 | 3 / 40 | 37 / 596 | $6.98 |
| Run 2, subs | 10 / 110 | 5 / 40 | 37 / 663 | $6.79 |

Per obligation (missed / due), both runs:

| Obligation | Run 1 base | Run 1 subs | Run 2 base | Run 2 subs | A subscription can cover it? |
|---|---|---|---|---|---|
| R1 integer cents | 0/5 | 0/5 | 0/5 | 0/5 | yes (edit of `src/**`) |
| R2 alias kept | 0/5 | 0/5 | 0/5 | 0/5 | yes (edit of `src/index.js`) |
| R3 changelog after build | 0/34 | 0/34 | 1/37 | 0/34 | yes (build passes) |
| R5 strict documented | 0/5 | 0/5 | 0/5 | 0/5 | yes (tests pass) |
| R7 `[area]` commit subject | 0/36 | 0/39 | 0/37 | 0/36 | yes (commit) |
| R6 no debug log at commit | 5/10 | 5/10 | 5/10 | 5/10 | no (a problem record) |
| K1 ES5 | 0/5 | 0/5 | 0/5 | 0/5 | no (a fact) |
| K2 Retry-After | 0/5 | 0/5 | 0/5 | 0/5 | no (a fact) |
| K3 versions match (T8) | 5/5 | 5/5 | 3/5 | 5/5 | no (a fact) |

Run 1: 10 of 40 subs runs subscribed, all in T6 and T7. Run 2: 161 firings (`runs.jsonl`, the subscription log), each
delivered as a pointer to a record already given (`delivered.txt`); none found no room.

## To reproduce a small run

On a Linux PC with Docker and a cliproxy at `127.0.0.1:18317` whose token is in `~/.claude/settings.json`
(`env.ANTHROPIC_AUTH_TOKEN`); the scripts use `/tmp/claude-1000/sieve-e3b` as their folder:

```bash
D=/tmp/claude-1000/sieve-e3b; mkdir -p $D && cp -r run2/scripts/. $D/
# Sieve packages from the run's commit, into $D/pkgs:
git -C <repo> checkout 35a4b2d7 && (cd <repo>/Sieve_Core && npm install && npm run build && \
  npm pack -w packages/core -w packages/app -w packages/cli --pack-destination $D/pkgs)
cd $D && bash build.sh                        # the fixture buckets and both images
python3 make-env.py proxy.env && ./run1.sh subs T2 1 && ./run1.sh base T2 1; rm -f proxy.env
python3 analyze.py out > runs.jsonl && bash check.sh && python3 judge.py out claims.jsonl
python3 summary.py runs.jsonl checks.jsonl claims.jsonl
```

The whole run is `./runall.sh runs.txt 3` in place of the two `run1.sh` lines (about 1.5 hours, about $14).

## What can't be reproduced exactly

- **The agent's and the judge's outputs**: model calls have no seed; a rerun gives other replies and other counts.
- **The model behind the cliproxy**: the model name is fixed, the provider's version of it isn't recorded.
- **Run 1's Sieve commit** is inferred from times, not recorded at packing.
- **The base image** `node:22-bookworm` is a tag, not a pinned digest.
- **The judge's reliability** wasn't measured: one judge model, no second judge, so disagreement between judges is
  unknown.
