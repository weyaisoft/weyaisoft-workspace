# Fast prove-or-fail: papers, implementations and engineer matching

**Status:** Pilot in progress. Tracking table below (updated with each commit); measurements in
`research/EXPERIMENTS.md` E12+.

## Implementation tracking

| Stage | State | What exists | Evidence / measurement |
|---|---|---|---|
| P1 acquisition | done | `tools/papers.py add` (arXiv OAI-PMH metadata, all versions, licence, withdrawal signal; version text from arxiv.org/html or PDF via pdftotext; OpenAlex work; Crossref record for corrections/retractions). Collector envelopes under `research/collection/papers/`, raw text gitignored. | 6 papers, 15 versions, 28 requests, 106 s with arXiv's 15 s Crawl-delay honoured; rerun adds nothing (idempotent). E12. |
| P2 claims | extracted; verification pending | `research/extract/PAPER-BRIEF.md`; specs in `research/extract/papers/`; `build_records.py --paper` rejects non-verbatim quotes; `validate` checks the four axes, versions, `validated` ⇒ independent replication. | 44 claims, 141 evidence items, 19 cross-paper links + 9 engineer/comparison links (2 Opus 5.5 extractors). Independent check: not yet run. |
| P3 matching | first version | `eprofiles.py match` / MCP `eprofiles_match`: tiers direct / adjacent / no evidence per caller-given role. One engineer-paper implementation link (antirez, Redis vector sets HNSW). | Evaluation with negative controls: pending. |
| P4 agent access | first version | CLI `papers`, `paper-trace`, `match`; MCP `eprofiles_papers`, `eprofiles_match`; `insufficient-evidence` result. | +1,843 chars of MCP tool schema; 6k pack holds 3 claims. Latency and quality vs `context`: pending. |
| P5 outcome | designed | `research/experiments/pap-0001/` | Not run. |

## Original proposal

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
