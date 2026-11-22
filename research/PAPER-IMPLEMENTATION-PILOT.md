# Fast prove-or-fail: papers, implementations and engineer matching

**Status (2026-11-22):** pilot slice built and measured; **recommendation: stop scaling.** Two
pre-registered outcome tests (E13, E14) found no measurable decision benefit from paper claims or
engineer matching. Keep the slice as an on-demand capability; revisit only with a case where a
decision demonstrably turns on a research result. Measurements in `research/EXPERIMENTS.md`
E12-E14.

## Implementation tracking

| Stage | State | What exists | Evidence / measurement |
|---|---|---|---|
| P1 acquisition | done | `tools/papers.py add` (arXiv OAI-PMH metadata, all versions, licence, withdrawal signal; version text from arxiv.org/html or PDF via pdftotext; OpenAlex work; Crossref record for corrections/retractions). Collector envelopes under `research/collection/papers/`, raw text gitignored. | 6 papers, 15 versions, 28 requests, 106 s with arXiv's 15 s Crawl-delay honoured; rerun adds nothing (idempotent). E12. |
| P2 claims | verified | `research/extract/PAPER-BRIEF.md`; specs in `research/extract/papers/`; `build_records.py --paper` rejects non-verbatim quotes; `validate` checks the four axes, versions, `validated` ⇒ independent replication; `research/verify/PAPER-VERIFY-BRIEF.md`, `paper-rounds.json`; packs show each claim's verification status. | 8 papers, 61 claims, 36 links. Pilot 6 papers: 3 verification rounds (Opus 5.5, same model as extractors) to 55 supported, 3 fixed-awaiting-recheck; the one `validated` claim was wrong and is now `observed`. 2026 papers: one round (16 supported, 10 fixed). Closing rounds (separate agents) checked the 13 never-checked paper-to-paper links and every fixed record: all 97 claims and links supported. E12, E14. |
| P3 matching | evaluated (v1) | `eprofiles.py match` / MCP `eprofiles_match`: tiers direct / adjacent / weak_matches / no evidence per caller-given role, with rank; `adjacent` uses a cut-off measured with blind labels (E15). One engineer-paper implementation link (antirez, Redis vector sets HNSW). | `research/eval/match-v0.json`: expected direct 2/3, no false direct 6/6, negative controls excluded 12/13, off-domain empty 1/1; `adjacent` too broad on agent-workflow roles (8-12 of 15), E12. Fixed in E15 (48 roles, 581 labelled pairs): precision of `adjacent` on held-out tasks 0.35 → 0.947 dense, 0.13 → 0.818 lexical; below-cut engineers listed as `weak_matches`. |
| P4 agent access | evaluated | CLI `papers`, `paper-trace`, `match`; MCP `eprofiles_papers`, `eprofiles_match`; results `matches` / `low-coverage` / `insufficient-evidence`; hybrid lexical+dense claim ranking (E16). | +1,843 chars of MCP tool schema; 6k pack held 3 claims (no default budget since E17). Claim search nDCG@3 on held-out answerable queries 0.688 → 0.749; low-coverage flags 4/5 unanswerable vs 1/15 answerable held-out queries. Latency: claims 114 ms (hybrid) / 3 ms (lexical), match 125 ms per role. E16. |
| P5 outcome | run twice: no benefit; stop | `research/experiments/pap-0001/` (known-domain decision, measured ground truth) and `pap-0002/` (this repo's verification decision, using a Sept 2026 paper the model lacks) | pap-0001: A0 8/8, A1 8/8, A2 8/8, A3 7/8. pap-0002: A0 7/8, A1/A2/A3 8/8, paper arms repeated a pipeline status error (fixed). Context +5-23% tokens. Stop rule met both times (E13, E14). |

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
