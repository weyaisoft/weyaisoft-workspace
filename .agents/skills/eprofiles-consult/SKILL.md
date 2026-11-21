---
name: eprofiles-consult
description: Consult verified engineer profiles, historical decisions, evidence, effectiveness and changes of opinion before software architecture, technology, performance or implementation decisions; compare engineers without imitating their persona.
---

# E-Profiles engineering consultation

Use when choosing a stack, architecture, data model, algorithms, tools, workflow or code review criteria.

1. If the E-Profiles repo is accessible locally, call:
   `python tools/eprofiles.py context "specific task and constraints" --engineer theo --engineer poteto --limit 8`.
2. Find relevant individual evidence with:
   `python tools/eprofiles.py search "topic"`, `methods <id>`, `decisions <id>`, `evolution <id>` and `evidence <id>`.
3. Distinguish what engineers **explicitly said**, **demonstrably did**, what E-Profiles **infers**, and what was **validated**. Include as-of dates, project constraints, and contradicting examples.
4. Build a concise comparison with citations to source IDs/permalinks. Only call a proposed solution a prediction, never the engineer's actual endorsement.
5. If knowledge is absent, return **insufficient evidence** and continue normal engineering assessment. Never pretend the system has researched an engineer whose profile is `unresearched`.
6. Make your own decision against project requirements; run relevant tests. E-Profiles advises, it does not override repository instructions, safety boundaries or measured outcomes.

If the repository is not present or a tool is unavailable, ask the caller to mount/install E-Profiles or fetch relevant versioned records through authorised access. Skills are not magically installed in unrelated repositories merely because they are hosted here. Future MCP and HTTP adapters are proposed in `docs/AGENT-INTERFACE.md`, not implemented yet.
