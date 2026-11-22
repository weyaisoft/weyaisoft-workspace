# Research-to-engineering matching — proposed capability

**Status:** Requirements and research questions, **not** an implemented ranking engine.

## Goal

Given a technical problem, proposed method or research paper, identify which **engineering capabilities** are needed, which existing engineer profiles provide relevant *attributable evidence*, and which complementary profile combinations could help coding agents prototype, implement, validate and ship it.

This is a prediction about engineering fit, **never** a claim that a named person endorses a paper, will work on it, or would make a particular decision.

## Input

A task/paper/claim and its context: target runtime, languages, hardware, scale, reliability needs, dependencies, time/budget, data/privacy constraints, acceptance criteria and unknowns. Let callers supply constraints; do not hallucinate them.

## Match evidence and role construction

1. Extract implementable parts of the research: mathematical/algorithmic core, data model, runtime/kernel work, integration, evaluation, security/performance, deployment and maintenance. Not all papers require every role.
2. Identify **capabilities**, not celebrities. Consult existing profiles, decisions, methods, evolution, buckets, comparisons and code/source evidence.
3. For each candidate, distinguish:
   - **Direct**: individually attributable implementation or substantial review of the same method/paper, with evidence.
   - **Adjacent**: attributable code and decisions in similar technical problems under comparable constraints.
   - **Inferred transfer**: plausible capability extrapolation; limited confidence and an explicit test/uncertainty.
   - **No evidence**: insufficient support — do not rank on fame, followers, GitHub stars or inferred employment prestige.
4. Check evidence recency, context mismatch, source authorship, agent-written text, unresolved verification findings and contrary cases.
5. Identify *complementary* roles and disagreements. Prefer a small, justified team over a ritual list of famous engineers. Permit a single profile or none.
6. Return evidence IDs, relevant paper/claim and engineer decision IDs, exact role and applicable constraints, explicit uncertainties and a **cheap experiment** to validate suitability.
7. Keep engineer preferences distinct from **objective method performance**. A good match to implement a method does not validate that method.

## Agent consultation example

> Task: integrate a new indexing algorithm from paper P into a local multi-user agent memory service; CPU + AMD GPU; minimise latency and memory use.

Expected result: required work decomposition; existing related implementations; engineer-profile candidates per role; basis (`direct` / `adjacent` / `inferred` / `no evidence`); citations and historical changes; competing approaches; how to prototype/evaluate; clear disclosure that these are **profile-based recommendations**, not actual participation by the engineers.

## Proposed future tool contracts

Pilot (2026-11-22): `match_research`, `match_capabilities` and `research_team` are one operation, `eprofiles_match` (task, caller-supplied roles, papers in scope): per role, engineers by tier `direct` (a record linked to an in-scope paper by implements/uses/evaluates/replicates/extends), `adjacent` (records retrieved for the role whose best similarity clears a cut-off measured with blind relevance labels, E15), `weak_matches` (retrieved but below that cut-off; mostly unrelated, ids only) or `no_evidence`, with record ids and verification status; no numeric rating. `match_explain` is `paper-trace`/`trace` on the cited ids. `match_feedback` is the existing `eprofiles_record_decision`. The list below is the original proposal.

- `eprofiles_match_research(paper_or_claim_id, task, constraints, as_of, max_chars)`
- `eprofiles_match_capabilities(task, constraints, max_chars)`
- `eprofiles_research_team(task, paper_ids, constraints, max_profiles)`
- `eprofiles_match_explain(match_id)` — source trail and why competing candidates were not chosen
- `eprofiles_match_feedback(match_id, outcome, metrics, version)` — after independent trials, with access controls for private project data

The researcher/consumer skill should determine when to invoke existing `eprofiles_decide`, `eprofiles_wwtd`, `eprofiles_context` and `eprofiles_trace` and when to ask for paper-specific context. A future implementation may combine operations instead of proliferating overlapping tools.

## Feedback and validation

Instrument actual engineering outcomes: successful functional tests, performance against baseline, defects, maintainability indicators, implementation time, cost and token usage. Keep separate measures for (a) retrieval quality, (b) engineer-capability match, (c) correctness of any engineer decision prediction, and (d) performance of the produced software. Avoid using a paper's own results as ground truth for new hardware/workloads.

Compare on held-out tasks: no E-Profiles, existing engineer profiles only, paper evidence only, combined matching. Prevent leakage and reporting bias; don't reward plausible-sounding rationales. Record failed implementations and non-matches as first-class evidence.

**No unsupported weighted ranking.** If a scoring or ranking algorithm is proposed, calibrate it on held-out tasks, test ablations and keep underlying evidence inspectable. Until then, evidence tiers and explicit uncertainty are preferable to fake percentages.

## Integration

Treat papers/claims/implementations as independent entities linked to existing engineer records and `taxonomy/buckets.json` decision questions. Preserve historical versioning and the current repository's provenance model. Do not rewrite existing research records solely to attach a paper relationship; use stable link records if practical.

Start with [the bounded pilot](../research/PAPER-IMPLEMENTATION-PILOT.md). Agents should challenge and design, not interpret this brief as a predetermined architecture.
