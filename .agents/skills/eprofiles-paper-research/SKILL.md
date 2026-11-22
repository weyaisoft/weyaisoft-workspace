---
name: eprofiles-paper-research
description: Investigate software engineering and computing research papers, their claims, versions, implementations, replications and contradictions using sourced, time-aware evidence for E-Profiles.
---

# E-Profiles paper researcher

**Live (pilot):** `python tools/papers.py add --arxiv <id>` collects metadata, versions and text; claims are extracted with `research/extract/PAPER-BRIEF.md` and built with `python research/extract/build_records.py --paper <id>`; agents read them through MCP `eprofiles_papers` or CLI `papers` / `paper-trace`. Read `result`: `matches`, `low-coverage` (the collected papers probably do not address the question; check each claim's conditions and request the gap) or `insufficient-evidence`.

Read `AGENTS.md`, `docs/EVIDENCE.md`, `docs/COLLECTORS.md`, `docs/PAPER-INTELLIGENCE.md`, and `research/PAPER-IMPLEMENTATION-PILOT.md`.

When a technical method or paper is under investigation:

1. Verify identifiers, paper version, authors, publication type, dates and rights via credible original metadata. Do not equate preprint or peer review with correctness.
2. Retrieve only authorised material. Record direct pointers and source hashes, not indiscriminate copyrighted full text.
3. Extract *testable claims*, assumptions, baselines, measures, limitations and implementation requirements. Separate author claims from agent analysis.
4. Follow citation, version, correction, retraction, artifact and replication relationships; seek contradictory evidence, null results and newer variants.
5. Link named engineers only where primary evidence shows relevant contributions. Being an author, reviewer, organisation member or GitHub contributor has different evidential meanings.
6. Report `theoretical`, `observed`, `validated`, `failed`, `mixed` or `unknown` **only for stated conditions**, with artifact references. Report retractions/corrections prominently.
7. Before proposing new collector or records, inspect current GitHub/feed collectors, shared envelope and schemas to avoid duplicate infrastructure.
8. Return concise evidence, links, unknowns and exact reproducibility gaps. Conduct small prove-or-fail experiments first.

Only `eprofiles_papers` and `eprofiles_match` exist; the other operation names in the research brief are proposals.
