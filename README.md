# E-Profiles

**Evidence-backed engineering intelligence for software-building agents.**

E-Profiles studies attributable work and published reasoning from engineers. It maintains historical, versioned profiles, decisions, methods, outcomes and changes of opinion. Coding agents can query evidence instead of role-playing a famous engineer.

> Status (2026-11-21): **bootstrap, not a completed research system**. Theo and Poteto each have a small, quote-verified evidence sample (status `researching`). The other 13 engineers are unresearched, and their source links are unverified candidates. No method is marked `validated`. The first prediction experiment was invalid by design; see [research/EXPERIMENTS.md](research/EXPERIMENTS.md).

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

The commands return **JSON on stdout**. This is a **local bootstrap reader**, not a deployed API. The query search is keyword-based until the agent team evaluates a better retrieval implementation. Empty or unresearched findings yield empty results, NEVER simulated evidence.

## Knowledge layout

- `engineers/<id>/sources.json` — source discovery leads and collection status
- `engineers/<id>/profile.json` — evidence-derived, versioned profile (currently unresearched)
- `engineers/<id>/evidence.jsonl` — attributed source observations; immutable references
- `engineers/<id>/decisions.jsonl` — decisions, alternatives, rationale and outcomes
- `engineers/<id>/methods.jsonl` — methods plus **separate observation and effectiveness status**
- `engineers/<id>/evolution.jsonl` — historical changes and links between versions
- `taxonomy/buckets.json` — engineering buckets and the decision questions inside them; every decision and method is tagged with the questions it answers
- `comparisons/comparisons.jsonl` — cross-engineer comparisons per question: where engineers align, the exact variable where they differ, and a test that could settle it. Always `basis: inferred`; hypotheses, not verdicts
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
