# E-Profiles

**Evidence-backed engineering intelligence for software-building agents.**

E-Profiles studies attributable work and published reasoning from engineers. It maintains historical, versioned profiles, decisions, methods, outcomes and changes of opinion. Coding agents can query evidence instead of role-playing a famous engineer.

> Status (2026-11-22): **bootstrap, not a completed research system**. All 15 engineers have a quote-verified evidence sample (status `researching`): 484 evidence, 173 decisions, 79 methods and 87 evolution records, tagged into 29 buckets / 84 questions, with 37 cross-engineer comparisons (hypotheses). Every decision, method and evolution record was checked against its raw source by a separate verifier agent (never the extractor) and corrected where it overstated or misattributed: 232 supported, 107 minor-issue (the issue travels with the record); each record's verification status is shown in `context` and `trace` (E8, E17 in [research/EXPERIMENTS.md](research/EXPERIMENTS.md)). Retrieval uses dense embeddings (bge-m3 on a Linux compute host; 29/30 blind queries find a relevant record in the top 3, all 18 off-domain queries rejected) with lexical fallback when the service is unreachable (E9). Research-paper pilot: 8 papers, 61 claims, 42 links (incl. 6 authors' code releases), all 97 claims and links independently verified; claim search is hybrid lexical+dense (E16); engineer matching per implementation role uses a cut-off measured with blind labels (E15). Outcome tests found no decision benefit from paper intelligence yet (E13, E14). No method is marked `validated`. The first prediction experiment was invalid by design (E3).

## Architecture and evidence

The system separates source collection, quote-linked records, independent verification and retrieval. The CLI and agent interface expose the results, including uncertainty and provenance. See the [component map](../docs/architecture.md#e-profiles) and [recorded experiments](research/EXPERIMENTS.md).

## Start here

- Agent instructions: [AGENTS.md](AGENTS.md)
- Research charter: [docs/RESEARCH.md](docs/RESEARCH.md)
- Evidence and proof rules: [docs/EVIDENCE.md](docs/EVIDENCE.md)
- Source collection plan: [docs/COLLECTORS.md](docs/COLLECTORS.md)
- Consumer interface: [docs/AGENT-INTERFACE.md](docs/AGENT-INTERFACE.md)
- Engineer roster: [engineers/index.json](engineers/index.json)
- Research skill: [.agents/skills/eprofiles-research/SKILL.md](.agents/skills/eprofiles-research/SKILL.md)
- Decision consultation skill: [.agents/skills/eprofiles-consult/SKILL.md](.agents/skills/eprofiles-consult/SKILL.md)

## Working bootstrap tool

Requires Python 3.10+; no external packages or network requests. From the repository root:

```sh
python tools/eprofiles.py list
python tools/eprofiles.py sources theo
python tools/eprofiles.py profile poteto
python tools/eprofiles.py search "architecture" --limit 5
python tools/eprofiles.py context "TypeScript desktop coding agent" --engineer theo --engineer poteto
python tools/eprofiles.py trace theo-dec-0006
python tools/eprofiles.py timeline poteto
python tools/eprofiles.py buckets                 # bucket x question x engineer coverage matrix
python tools/eprofiles.py compare q-model-pinning # side-by-side positions + comparison
python tools/eprofiles.py decide "set up review of agent PRs" --constraint "only two model providers"
python tools/eprofiles.py validate
python -m unittest discover -s tests -v
```

Experimental extras: `tools/collect.py` (bounded GitHub/feed/page collector, see [research/README.md](research/README.md)) `tools/advisor.py` (decision suggestions plus a local decision/outcome log) and `tools/eprofiles_mcp.py` (stdio MCP server, registered in `.mcp.json`).

The commands return **JSON on stdout**. This is a **local bootstrap reader**, not a deployed API. Search is semantic (dense bge-m3 embeddings served from a Linux compute host, E9) with a keyword fallback when that service is unreachable; every response says which was used in `meta.retrieval`. Empty or unresearched findings yield empty results, NEVER simulated evidence.

For a remote embedding service, set `EPROFILES_EMBED_URL` to its configured URL and provide credentials through `EPROFILES_EMBED_TOKEN` or `EPROFILES_EMBED_TOKEN_FILE`. The default endpoint is local; lexical retrieval remains available when the service is unreachable.

## Knowledge layout

- `engineers/<id>/sources.json` — source discovery leads and collection status
- `engineers/<id>/profile.json` — evidence-derived, versioned profile (status, summary, principles, research gaps)
- `engineers/<id>/evidence.jsonl` — attributed source observations; immutable references
- `engineers/<id>/decisions.jsonl` — decisions, alternatives, rationale and outcomes
- `engineers/<id>/methods.jsonl` — methods plus **separate observation and effectiveness status**
- `engineers/<id>/evolution.jsonl` — historical changes and links between versions
- `taxonomy/buckets.json` — engineering buckets and the decision questions inside them; every decision and method is tagged with the questions it answers
- `comparisons/*.jsonl` — cross-engineer comparisons per question: where engineers align, the exact variable where they differ, and a test that could settle it. Always `basis: inferred`; hypotheses, not verdicts
- `research/verify/` — independent verification briefs (a separate agent, never the author; same model allowed), verdicts and fix logs; `rounds.json` orders them and drives each record's verification status
- `schemas/` — proposed JSON schemas for structured knowledge
- `research/` — collector and experiment work proposed for agents to implement

Records must cite source IDs; do not use an engineer's reputation as evidence. Git stores structured knowledge. Do not commit cloned histories, mass transcripts, audio/video, private materials or credentials. Raw large/permissioned assets should live in appropriately controlled external storage with references and hashes.

## Intended agents

Research agents ingest, attribute, reconstruct and validate. Engineering agents query compact evidence packs and request deeper source trails on demand. Both follow the shared rules in [AGENTS.md](AGENTS.md). The architecture of future autonomous collectors, storage and MCP/HTTP adapters remains open to evaluation.

## Initial engineers

- **Lauren Tan (Poteto)** (`poteto`) — react, ai-agents, engineering-workflows
- **Theo Browne (T3)** (`theo`) — typescript, full-stack, developer-tools, ai-applications
- **ThePrimeagen** (`primeagen`) — systems, performance, developer-tools
- **Jarred Sumner** (`jarred-sumner`) — javascript-runtime, performance, developer-tools
- **Tanner Linsley** (`tanner-linsley`) — tanstack, react, full-stack, api-design
- **Anthony Fu** (`anthony-fu`) — frontend-tooling, testing, vue, developer-experience
- **Evan You** (`evan-you`) — vue, vite, framework-design, bundlers
- **Mario Zechner** (`mario-zechner`) — coding-agents, tooling, minimalism
- **Simon Willison** (`simon-willison`) — llms, evaluation, databases, developer-tools
- **Peter Steinberger** (`peter-steinberger`) — ai-agents, automation, developer-tools
- **Mitchell Hashimoto** (`mitchell-hashimoto`) — infrastructure, terminal, systems, developer-tools
- **Linus Torvalds** (`linus-torvalds`) — kernel, systems, performance, code-review
- **Salvatore Sanfilippo (antirez)** (`antirez`) — databases, systems, algorithms, performance
- **David Heinemeier Hansson (DHH)** (`dhh`) — rails, web-architecture, developer-productivity
- **Anders Hejlsberg** (`anders-hejlsberg`) — typescript, compilers, type-systems, language-design

## Immediate first experiment

Start with Theo and Poteto. Find a small set of attributable, high-signal decisions, hold out later decisions, measure extraction accuracy and whether profiles improve prediction and engineering task outcomes versus a no-profile baseline. **Fast prove or fail**; no giant scrape first.

## Planned extension: research papers and implementer matching

Requirements for first-class research papers, testable claims, implementation artifacts, study evolution, contradictory evidence and matching research to engineer profiles. A pilot slice is live (8 papers; `papers`, `paper-trace`, `match` in the CLI; `eprofiles_papers`, `eprofiles_match` over MCP); status and measurements in the pilot doc:

- [Research paper intelligence](docs/PAPER-INTELLIGENCE.md)
- [Research-to-engineering matching](docs/RESEARCH-TO-ENGINEERING.md)
- [Bounded prove-or-fail pilot](research/PAPER-IMPLEMENTATION-PILOT.md)
- [Paper research skill](.agents/skills/eprofiles-paper-research/SKILL.md)
- [Paper matching skill](.agents/skills/eprofiles-paper-match/SKILL.md)

Operations not listed as live in the pilot status table are **not live**. The pilot reuses the existing collectors, envelopes, quote-checked record builder, validation, retrieval and MCP server rather than a parallel system.
