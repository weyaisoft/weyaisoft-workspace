# Research-paper intelligence — proposed extension

**Status:** Requirements and research brief. This document does **not** imply that paper collectors, paper records, matching tools or MCP endpoints exist yet.

## Goal

Make technical research papers first-class evidence objects alongside the existing engineer histories. An agent facing an engineering problem must be able to find relevant research, determine which claims have actually been tested, trace implementations and criticisms, and see how the method evolved. Papers are **not** subordinate to any one engineer.

Preserve E-Profiles' existing evidence distinctions in [EVIDENCE.md](EVIDENCE.md). Do not conflate publication, peer review, reproducibility, production use or causal proof.

## Sources and autonomous discovery

Investigate authorised metadata/feeds/APIs, starting with:

| Source | Discovery / what it offers | Access caveat |
|---|---|---|
| arXiv | Search, category feeds, version history, preprints | Preprint is not peer review; check licence before storing full text |
| OpenAlex | Works, linked authors/institutions, references/citations, venue metadata | Reconcile duplicate identities, incomplete coverage |
| Crossref | DOI metadata, publications, corrections and references where exposed | DOI metadata may differ from underlying version |
| Semantic Scholar | Paper metadata, citation graph, related work and available artifacts | API quotas/rights; do not assume full-text access |
| ACL Anthology | NLP/LLM papers, venues, proceedings and links | Follow individual paper licences and corrections |
| USENIX / ACM / IEEE | Software/systems/security papers, peer-reviewed venues | Publication pages and abstracts may be accessible when PDFs are not |
| Project repositories & artifact pages | Reference implementations, experiment code, datasets, benchmark scripts | Attribution and reproducibility require verification |
| Author pages, blogs, talks | Clarifications, errata, follow-up results and implementation reports | Separate interpretation from paper's own claims |

Use the existing collector envelope (`docs/COLLECTORS.md`) where possible. Agents should investigate **small adapters/extensions** to `tools/collect.py` and `tools/discover.py`, rather than fork a second collector system. Follow links/citations as a discovery graph, with depth/budget limits and deduplication by DOI, arXiv ID+version, and canonical publication identifiers. Check updates, withdrawals, errata, retractions and related implementations incrementally. Respect service terms, limits and publisher rights. Do not bulk commit PDFs/full texts/audio into Git.

## First-class objects (logical contracts; agents design final schemas)

**Paper**: stable `paper_id`, DOI/arXiv IDs, canonical URL, title, authors, venue, publication type (preprint/peer-reviewed/other), revision/version IDs, dates (event, published, collected), licences/rights, abstract/summary, sources, citations, correction/retraction links.

**Claim / method**: `claim_id`, paper+version, exact scientific/engineering claim, assumptions, baseline, metric, workload, hardware/software setup, dataset, confidence/uncertainty, original evidence locators, competing claims and limitations. Distinguish **authors' claim** from **agent inference**.

**Implementation**: `implementation_id`, linked paper/claim, repository/ref/commit, author attribution (may differ from paper authors), release, code/benchmark artifact hashes, engineering constraints, independently observed behaviour and operational deployment evidence.

**Evaluation**: `evaluation_id`, claim/method/implementation, who tested it, tested version, experimental design, baseline, environment, metric and raw/result artifact references, replication status, negative results, quality concerns and generalisability limits.

**Evolution link**: `relation_id`, source and target IDs, relation type, evidence IDs, time and confidence; examples: `proposes`, `implements`, `extends`, `replicates`, `challenges`, `retracts`, `supersedes`, `contradicts`, `uses-in-production`. This connects papers, claims, implementations, measured outcomes and existing engineer decisions/methods, without claiming personal endorsement by association.

Use consistent IDs, append-only or versioned records, and referential checks. Put small derived structured knowledge in Git; keep large permitted raw inputs in controlled external storage with hashes/pointers. Research the exact layout and schema design against existing `engineers/`, `schemas/`, `taxonomy/` and `research/collection/` conventions before implementation.

## Evidence: four independent questions

1. **Source status:** preprint, peer-reviewed, corrected, retracted, withdrawn, or unknown (not a ranking of truth).
2. **Claim basis:** author assertion, demonstrated experiment, independent observation, inferred interpretation, disputed/unknown.
3. **Effectiveness:** existing `theoretical`, `observed`, `validated`, `failed`, `mixed`, `unknown` statuses, always scoped to conditions. A paper's reported benchmark can be observed/reported without independent confirmation; a peer-reviewed paper alone is not validated.
4. **Replication/implementation status:** code available, benchmark reproducible, independently replicated, production reported, or unknown — with precise artifacts, version and measurement conditions.

Keep peer-review status separate from reproducibility and effectiveness; support contradictory results without averaging them away. Never promote theoretical to validated merely because it was published or implemented. Any `validated` designation must satisfy the current E-Profiles reproducibility/proof rules.

## History and change tracking

Support paper v1 → revised preprint → publication → corrections → follow-up paper → open-source implementation → replication/failed replication → production findings. Preserve what was **knowable as of a date**, not just current status. Track paper version date, experiment date, publication date and discovery/collection date separately. Flag retractions/corrections in downstream agent context.

## Agent operations to investigate

Pilot mapping (2026-11-22): `papers_search`, `research_methods` and `research_challenge` are one operation, `eprofiles_papers` (query: claims with all four axes, conditions, version changes and challenges first; hybrid lexical + dense ranking when the embedding service is up, lexical otherwise (E16); result `matches`, `low-coverage` when the collected papers probably do not address the question, or `insufficient-evidence` when nothing matches); `paper_trace`, `research_evolution` and `paper_implementations` are `eprofiles_papers` with `id` (full record, evidence, links both ways). `research_request_gap` is the existing `eprofiles_request_gap`. Separate tools were not added: each costs schema context in every session (two tools: +1,843 chars). The list below is the original proposal.

- `eprofiles_papers_search(query, constraints, as_of, max_chars)`
- `eprofiles_paper_trace(paper_id, version)` (claims, assumptions, source locators, corrections)
- `eprofiles_research_methods(query, evidence_threshold, constraints)`
- `eprofiles_research_evolution(claim_or_method_id, as_of)`
- `eprofiles_paper_implementations(paper_id, claims, constraints)`
- `eprofiles_research_challenge(claim_id)` (counterevidence, failed replications)
- `eprofiles_research_request_gap(question)`

These are **proposed capabilities**, not a command list that already works. Integrate with the existing MCP, CLI, context packs and skills only when demonstrated useful; avoid redundant endpoints and excessive tool-schema context.

## Acceptance criteria for an initial vertical slice

A coding agent can retrieve a paper and one testable claim, view its exact provenance/assumptions, find a linked actual implementation if one exists, see supporting and opposing evaluations, and get an honest `insufficient-evidence` result where support is absent. No fabricated citations or engineer endorsements. Benchmark retrieval and latency against a no-paper baseline.

Start with the bounded pilot in [research/PAPER-IMPLEMENTATION-PILOT.md](../research/PAPER-IMPLEMENTATION-PILOT.md).
