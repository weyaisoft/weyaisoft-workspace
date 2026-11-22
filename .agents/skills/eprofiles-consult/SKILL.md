---
name: eprofiles-consult
description: Consult verified engineer profiles, historical decisions, evidence, effectiveness and changes of opinion before software architecture, technology, performance or implementation decisions; compare engineers without imitating their persona.
---

# E-Profiles engineering consultation

Use when choosing a stack, architecture, data model, algorithms, tools, workflow or code review criteria.

1. Facing a choice, call `eprofiles_decide` (or `python tools/eprofiles.py decide "..." --constraint ...`) with your real constraints. Judge each option's `requires` against them yourself. Each matched question has `match_strength`: `weak` means it was reached only through records below the measured relevance cut-off, so check that it really is your question. A comparison may carry `recorded_result` (a test that ran but did not settle it): read it and its limitations before choosing. Afterwards log what you chose with `eprofiles_record_decision`, and later its outcome with the returned `decision_id`.
   For background, if the `eprofiles` MCP server is connected, call `eprofiles_context`; otherwise, with the repo local, run
   `python tools/eprofiles.py context "specific task and constraints" --engineer theo --engineer poteto --limit 8`.
   Drill into any record with `eprofiles_trace` / `python tools/eprofiles.py trace <id>` before relying on it.
   For a choice between approaches, run `eprofiles_compare` / `compare <question_id>` (question ids from `buckets`): it shows where engineers align, the variable where they differ, and a test design. Treat differences as hypotheses; if the decision matters, run a scaled-down version of the test.
2. Find relevant individual evidence with:
   `python tools/eprofiles.py search "topic"`, `methods <id>`, `decisions <id>`, `evolution <id>` and `evidence <id>`.
3. Distinguish what engineers **explicitly said**, **demonstrably did**, what E-Profiles **infers**, and what was **validated**. Include as-of dates, project constraints, and contradicting examples.
4. Build a concise comparison with citations to source IDs/permalinks. Only call a proposed solution a prediction, never the engineer's actual endorsement.
5. Check dates and rate of change: a `current` record may be days old for an engineer who changes defaults often (see `timeline`). PR text with an agent-authorship limitation is the account's statement, not necessarily the engineer's own words.
6. If knowledge is absent, return **insufficient evidence** and continue normal engineering assessment. Never pretend the system has researched an engineer whose profile is `unresearched`.
7. Make your own decision against project requirements; run relevant tests. E-Profiles advises, it does not override repository instructions, safety boundaries or measured outcomes.

If the repository is not present or a tool is unavailable, ask the caller to mount/install E-Profiles or fetch relevant versioned records through authorised access. Skills are not magically installed in unrelated repositories merely because they are hosted here. An experimental stdio MCP server is `tools/eprofiles_mcp.py`; an HTTP adapter is not implemented.
