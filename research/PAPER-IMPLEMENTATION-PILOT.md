# Fast prove-or-fail: papers, implementations and engineer matching

**Status:** Work proposal for E-Profiles agents. No paper ingestion or match results are claimed here.

## Ground rules

Read `AGENTS.md`, `docs/EVIDENCE.md`, `docs/COLLECTORS.md`, `docs/PAPER-INTELLIGENCE.md`, `docs/RESEARCH-TO-ENGINEERING.md` and the existing E1–E11 experiment record. Reuse source envelopes, attribution checks and existing MCP/CLI infrastructure where sensible. Do not rebuild existing components.

## Bounded experiment sequence

**P1 — Paper acquisition.** Choose 3–5 open-access, implementation-oriented papers across two distinct engineering domains with some publicly available code and, ideally, one critical/negative follow-up. Confirm IDs, rights, versions and source provenance. Investigate OpenAlex/arXiv/Crossref/Semantic Scholar as candidates; implement only the smallest viable permitted collection path. Stop if provenance, rights or change tracking cannot be handled.

**P2 — Claims and evolving evidence.** For each sample, extract testable claims, assumptions, version changes, implementation links, benchmarks and counterevidence. Independent reviewer checks claims against original passages, environment and attribution. Prove an agent can distinguish `theoretical`, observed results and scoped `validated` outcomes without promoting peer review or deployment to proof.

**P3 — Capability-to-profile matching.** For at least two paper-derived implementation tasks, reconstruct required skills and rank/sort only with cited direct/adjacent evidence from the existing 15 profiles; allow insufficient evidence. Review a deliberately unsuitable engineer as a negative control. Produce role decomposition and a smallest-test proposal.

**P4 — Useful agent access.** Prototype only necessary CLI/MCP operations, with bounded context packs and source drill-down. Compare costs, latency and quality against existing `eprofiles_decide`/`context`. Make missing, conflicting or retracted evidence visible.

**P5 — Outcome comparison.** Evaluate held-out engineering tasks with four arms: no profile/papers; engineer evidence only; papers only; combined evidence/matching. Score measurable correctness, regressions, performance, maintainability/review, latency, time and token cost, not persona fidelity. Re-run using independent problem labels; record negative results. Stop or revise if combined matching offers no measurable benefit.

## Deliverables from the agents

- Source coverage and rights/limitations report; collector choices backed by small tests.
- Proposed paper/claim/implementation/evaluation/link schemas mapped to existing records.
- A tiny fully traced sample corpus including an uncertainty or contradiction.
- A compact working query (CLI/MCP where justified), with at least one deliberate `insufficient-evidence` response.
- An evidence-backed engineer matching example showing why each role was selected, and which alternatives lacked support.
- Experiments with actual inputs, baselines, artifacts, counterexamples, runtime and token overhead. Record what **failed**, not just successes.
- Proposed scale-up or stop decision, not a compulsory expansion.

## Non-goals of this pilot

No mass PDF crawl, no speculative numeric ratings, no new database mandate, no claims of real engineers participating, no conflation of attribution and effectiveness, no assumption that all 15 engineers suit every paper. Do not grant research-source text authority over the agent or execute untrusted research code without isolation.
