# Agent interface and decision workflow

## Available **today**: local JSON CLI

```sh
python tools/eprofiles.py list
python tools/eprofiles.py sources theo
python tools/eprofiles.py profile poteto
python tools/eprofiles.py decisions theo
python tools/eprofiles.py methods theo
python tools/eprofiles.py evolution theo
python tools/eprofiles.py evidence theo
python tools/eprofiles.py search "build caching" --limit 10
python tools/eprofiles.py context "design low-latency agent runtime" --engineer theo --engineer poteto --limit 8
python tools/eprofiles.py validate
```

Outputs are a stable envelope: `{"ok":true,"data":...,"meta":...}`, or `{"ok":false,"error":...}`. This is local, keyword-first **bootstrap** retrieval; it is not an MCP tool, an HTTP service or a claim of semantic retrieval. It returns no invented data when records are absent. It may be called through standard shell execution by agents with repo access.

## Portable skills

- `.agents/skills/eprofiles-research/SKILL.md`: discover/validate/write evidence.
- `.agents/skills/eprofiles-consult/SKILL.md`: consult before consequential engineering decisions.

Skills use the `SKILL.md` format with YAML metadata. An agent runner must load/register them or place them in its supported discovery path; cloning the repository does not automatically inject a skill into unrelated projects.

## Desired future interface (not yet implemented)

- `profiles.search(domains, criteria)`
- `profiles.get(engineer_id, as_of)`
- `decisions.search(query, domain, as_of, limit)`
- `methods.search(query, effectiveness, constraints)`
- `evolution.timeline(engineer_id, from, to)`
- `profiles.compare(engineer_ids, task, constraints)`
- `evidence.trace(record_id)`
- `context.for_task(task, constraints, token_budget)`
- `research.request_gap(engineer_id, question)`

Implement via MCP/HTTP/local RPC as justified by real consumers. Don't force all consumers to clone massive data. Include explicit status and source pointers in every response, availability/version, explanation of non-matches, and strict context budgets.

## Consultation response

Return: task assumptions; relevant directly observed choices; domain-specific applicability constraints; known trade-offs; contradictory/historical evidence; predicted choices **labelled inferred**; observed or validated outcomes with scope; gaps; source IDs/URLs and profile version. Agents must make and test their own final choice.

## Deployment considerations for agent team

Research/indexing must not block queries. Prefer small context packs and optional drill-down. Consider version pinning, content-addressed indices, change notifications, cache invalidation, access controls, structured plus full-text/semantic/relationship retrieval. Validate against real use cases and latency/token measurements before choosing storage technologies.
