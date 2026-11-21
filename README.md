# E-Profiles

**Evidence-backed engineering intelligence for software-building agents.**

E-Profiles studies attributable work and published reasoning from engineers. It maintains historical, versioned profiles, decisions, methods, outcomes and changes of opinion. Coding agents can query evidence instead of role-playing a famous engineer.

> Status (2026-11-21): **bootstrap, not a completed research system**. All initial source links are discovery candidates, NOT verified evidence. No engineering methods are marked proven.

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
python tools/eprofiles.py validate
python -m unittest discover -s tests -v
```

The commands return **JSON on stdout**. This is a **local bootstrap reader**, not a running MCP server or deployed API. The query search is keyword-based until the agent team evaluates a better retrieval implementation. Empty or unresearched findings yield empty results, NEVER simulated evidence.

## Knowledge layout

- `engineers/<id>/sources.json` — source discovery leads and collection status
- `engineers/<id>/profile.json` — evidence-derived, versioned profile (currently unresearched)
- `engineers/<id>/evidence.jsonl` — attributed source observations; immutable references
- `engineers/<id>/decisions.jsonl` — decisions, alternatives, rationale and outcomes
- `engineers/<id>/methods.jsonl` — methods plus **separate observation and effectiveness status**
- `engineers/<id>/evolution.jsonl` — historical changes and links between versions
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
