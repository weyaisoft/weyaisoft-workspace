---
name: measured-ab-before-adopting
description: "owner values agent prompt/skill changes proven with/without — but start with ONE pair, fail fast, and widen only if it looks worth it"
metadata:
  node_type: memory
  type: feedback
  originSessionId: de2943db-244d-443d-8d0e-74aa7d7a3648
  modified: 2026-10-30T08:58:31.488Z
---

When a prompt, rule or skill change is proposed, test it on a real role case with and without it, graded on accuracy (known faults caught, facts and line refs right) as well as time/tokens. Adopt only what helps, tune what hurts, re-test the tuned version.

Start with ONE run per arm on one case, compare, then decide whether it's worth pursuing. Widen to repeated runs (3+ per arm) only once the first pair shows a signal worth confirming.

**Why:** He wants changes proven by fresh evidence, not asserted (the 2026-10-26 efficiency-header A/B was "the sort of efficiency i like to see"). But on 2026-10-30 he rejected an 18-run design up front: "just start with 1 and compare it then decide if its worth persuing. fail fast remember its a fucking rule". Fail fast applies to experiments, not just test runs.

**How to apply:** First pass = one pair on the case with the clearest known outcome. Report the pair, then recommend widen / drop. Never propose a big run count before a first signal. Related: decision model_per_task.

Recorded in the repo as decision ab_one_pair_first (decisions.yaml).
