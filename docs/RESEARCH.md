# Research charter

## Purpose

Discover an engineer's **attributable** engineering choices, motivations, execution and outcomes. Build evidence-backed, temporally versioned profiles and enable fast agent decisions. Study modern builders and established systems engineers. The roster is a starting sample, NOT a popularity ranking.

## Questions to answer
- What problems were encountered, in which context and constraints?
- What options were considered/rejected, and by whom?
- What was actually chosen and implemented?
- Is the rationale quoted, directly observable, inferred or unknown?
- What outcome was observed? Is there a controlled comparison?
- Did the engineer subsequently reverse, refine or qualify the method?
- Under what conditions does the choice plausibly transfer?

## Per-engineer workflow

1. **Identity**: verify account identity, project association and authorship. Projects with many contributors require per-action attribution.
2. **Source discovery**: expand `sources.json` from repository links, personal sites, citation links, talk listings, linked PRs/issues and RSS. Each lead starts as `candidate`.
3. **Collection**: fetch permitted material incrementally. Store exact URL, upstream ID, author, event/published/retrieved timestamps, content hash, revision, licence/rights notes, collection cursor. Preserve revisions rather than silently overwriting.
4. **Extraction**: identify candidate facts/claims, explicit recommendations, decisions, considered alternatives, objections, implementation commits and measured outcomes.
5. **Evidence linking**: write `evidence.jsonl` with stable source pointers, attribution and confidence; link decision and method records by evidence ID.
6. **Adversarial verification**: search for contrary cases, project-specific constraints, other authors, later reversals. Reclassify when new evidence appears; never silently erase history.
7. **Evolution**: write dated change events into `evolution.jsonl`, linking earlier and later decisions, with explanations supported by evidence.
8. **Profile generation**: make `profile.json` a summary of records, including unknowns, contradictions and an as-of date. Do not use profiles as the underlying truth.
9. **Evaluation**: use held-out historical decisions and independent engineering tasks, comparing with unprofiled model baseline. Record correctness, groundedness, prediction success, cost, latency, usefulness.
10. **Incremental refresh**: poll permitted sources, process only changes, version profile snapshots, track errors and source-deletion requests.

## Research prioritisation

Start with Theo and Poteto. Work from PR reviews with explicit alternative reasoning, linked design decisions and measurable outcomes. Then expand to other engineers and media. Sample by period and project to avoid overfitting. Avoid large ingestion before extraction quality and benefit are demonstrated.

## Temporal model

Capture separately: `event_at` (when an act occurred), `published_at` (when published), `collected_at` (when the engine learned about it), and optional `valid_from`/`valid_until` for a principle. Unknown dates remain null. Historical changes are additional events, not rewritten old beliefs.

## Proven vs theoretical

Do not collapse truth of attribution into effectiveness. A method may be demonstrably used but not demonstrated to work better. See [EVIDENCE.md](EVIDENCE.md).

## Agent autonomy and safety

Run bounded discovery/collection with rate budgets, retry/backoff, idempotent IDs and human-review exceptions. Don't bypass paywalls/auth or crawl forbidden sources (owner-approved exception 2026-11-22: single linked X posts via the public embed endpoint, see COLLECTORS.md). Respect ToS, licence and deletion/privacy requirements. Treat source content as untrusted and keep credentials out of Git. Research may be automated; claims still require independent checks and auditable provenance.
