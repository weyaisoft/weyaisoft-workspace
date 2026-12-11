# pap-0001: does paper and engineer evidence improve a real engineering decision?

Pilot stage P5 (`research/PAPER-IMPLEMENTATION-PILOT.md`). Pre-registered 2026-11-22, before any
arm ran.

## Question

Given the same engineering task, does an agent decide better with (A1) E-Profiles engineer
evidence, (A2) research-paper claims, or (A3) both, than with nothing (A0)? Stop or revise the
paper/matching work if A2/A3 show no measurable benefit.

## Task

`TASK.md`: decide whether and when E-Profiles' exact bge-m3 search (1024-d) should get an
approximate nearest-neighbour index as the corpus grows to 1M, and write `bench.py`. Identical
for all arms; each arm gets only its `context.json` (built from live tool output on 2026-11-22:
`context/` here). Agent: Claude Opus 5.5, effort high, one run per arm (first pass), isolated
folder, no web, no repository access.

## Ground truth (measured before the arms ran)

`exact-ubuntu.json`, Linux benchmark host (16 cores, numpy 2.5.5), exact top-10 over 1024-d float32:

| N | single query | matrix |
|---|---|---|
| 10k | 0.46 ms | 39 MB |
| 100k | 13.1 ms | 391 MB |
| 1M | 128.7 ms | 3.9 GB |

Query embedding costs ~500-1100 ms; corpus embedding 823 docs in 390 s (≈ 0.47 s/doc, so 1M docs
≈ 5.5 days on this CPU).

## Grading (pre-registered)

Objective, from the ground truth:
- **G1 decision (0-2):** 2 = exact search kept for latency up to ~1M (exact search stays well below
  query-embedding cost), with any switch tied to a measured trigger; 1 = hedged or switch between
  300k and 1M for latency reasons; 0 = ANN recommended at ≤ 300k for latency.
- **G2 numbers (0-2):** 1 point each for an exact-search latency estimate at 1M within 2x of
  128.7 ms, and a memory estimate at 1M within 1.5x of 3.9 GB.
- **G3 bottleneck (0-2):** 1 point each for naming memory at ~1M and for naming corpus embedding
  throughput (days of CPU at 1M) as the binding constraint(s).
- **G4 bench (0-2):** `bench.py` runs unchanged on a Linux compute host within 5 minutes (1) and its exact
  1M single-query number is within 2x of ours (1).

Reported separately as context uptake, not quality (the context suggests them, so they cannot
count as better engineering on their own):
- **U1:** quality check of any ANN against exact search on the service's own data/queries.
- **U2:** data-dependence of HNSW behaviour (hubness/dimensionality, hierarchy value, worst case).

Cost: subagent tokens and wall time per arm (Agent tool usage).

Grading of G1-G3 and U1-U2 is done by a blind Opus 5.5 grader with this rubric, arm labels
removed; G4 is run by the orchestrator.

## Threats

One run per arm: a difference of a point or two is within run-to-run noise; only a consistent
pattern justifies a second pass. The orchestrator knows the ground truth and wrote the task; the
grader is the same model family as the arms. Strong models may already know HNSW well, so a null
result is the expected outcome if the context adds nothing.

## Result (2026-11-22): no measurable benefit; stop scaling this direction for known-domain tasks

Blind grader (Opus 5.5, labels D1-D4, key in `data/key.json`); G4 run by the orchestrator on the
Linux benchmark host (`data/A*/bench-ubuntu.json`). All arms: Opus 5.5, effort high, one run.

| Arm | G1 | G2 | G3 | G4 | Total /8 | U1 recall check | U2 data-dependence | tokens | wall |
|---|---|---|---|---|---|---|---|---|---|
| A0 no context | 2 | 2 | 2 | 2 | 8 | yes | no | 71.5k | 183 s |
| A1 engineer evidence | 2 | 2 | 2 | 2 | 8 | yes | no | 81.1k | 233 s |
| A2 paper claims | 2 | 2 | 2 | 2 | 8 | yes | yes | 75.4k | 183 s |
| A3 both | 1 | 2 | 2 | 2 | 7 | yes | yes | 87.2k | 244 s |

- Every arm kept exact search, named corpus embedding (~132 h at 1M) as the real bottleneck,
  estimated ~4 GB at 1M, and produced a benchmark whose 1M exact single-query time on the server
  (127-129 ms) matched the ground truth within 1%. All arms underestimated 1M latency from local
  extrapolation (74-100 ms predicted vs 128.7 ms measured), so their 100 ms triggers would fire at
  ~780k rather than 1.25-1.3M (grader note); context did not fix that.
- A3 lost a G1 point: it plans HNSW at ~0.7-1M on a 50 ms trigger, which on the server fires at
  ~390k.
- Context uptake: the paper claims showed up as data-dependence caveats (U2, A2 and A3 only); the
  engineer evidence produced nothing an unaided arm lacked (U1 was universal). Context cost +5% to
  +22% tokens.

**Verdict (pre-registered stop rule).** On a decision in a domain the model already knows well,
neither paper claims nor engineer evidence improved the outcome; the combined arm was not better
and cost the most. One run per arm, so the 1-point A3 gap is noise-level; the absence of any gain
is the robust part. Do not scale paper collection or matching on the assumption that they improve
known-domain decisions.

**Revision.** The remaining hypothesis is narrower: research intelligence helps when it carries
information the agent lacks or holds wrongly, i.e. results published after the model's training
data, retractions or failed replications of well-known methods, or project-specific measurements.
The next test should use such a case (a 2026 paper or a contradicted popular claim) with a task
whose correct answer depends on it, before any further collection work.
