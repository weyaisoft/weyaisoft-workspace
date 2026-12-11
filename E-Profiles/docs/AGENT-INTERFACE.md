# Agent interface and decision workflow

## Available **today**: local JSON CLI and an experimental MCP server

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
python tools/eprofiles.py context "..." --as-of 2026-08-01      # only what was knowable then
python tools/eprofiles.py trace theo-dec-0006                    # record -> evidence -> collection hashes/revisions
python tools/eprofiles.py timeline poteto --from 2026-01-01
python tools/eprofiles.py buckets --engineer theo --engineer poteto   # coverage per decision question
python tools/eprofiles.py compare q-review-who                       # align/differ + test design
python tools/eprofiles.py validate
```

**MCP (experimental).** `tools/eprofiles_mcp.py` is a stdio MCP server over the same functions. Its tools are `eprofiles_context`, `eprofiles_search`, `eprofiles_trace` (engineer records, papers, claims and links), `eprofiles_timeline`, `eprofiles_profile`, `eprofiles_list`, `eprofiles_buckets`, `eprofiles_compare`, `eprofiles_decide`, `eprofiles_wwtd`, `eprofiles_papers`, `eprofiles_match`, `eprofiles_record_decision` and `eprofiles_request_gap` (14). Tools carry MCP `annotations`: all are read-only except the two logging tools, which append to local files. Context packs put relevant comparison records (reached only through records at or above the measured relevance cut-off, E15) ahead of individual records. `.mcp.json` registers it for Claude Code sessions opened in this repo. For another project, add `python <path-to-repo>/tools/eprofiles_mcp.py` as a stdio server in that client's MCP config (Claude Code, Codex, Cursor and T3 Code's providers all accept stdio servers). Measured: about 5 ms per call, 2.6 KB of tool schemas, packs about 1,400 tokens at a 6,000-character budget (`research/EXPERIMENTS.md` E2). Since 2026-11-22 no tool has a default size limit (owner rule: no limits without evidence they are needed; the 6,000-character default pushed the relevant record out of a pack in an agent trial). `context`, `papers`, `decide` and `wwtd` take an optional `max_chars`; `buckets` takes `compact`. It has no auth, so it is only meant for local use.

Outputs are a stable envelope: `{"ok":true,"data":...,"meta":...}`, or `{"ok":false,"error":...}`. This is local **bootstrap** retrieval: semantic (dense) when the embedding service answers, keyword otherwise, as reported in `meta.retrieval`; it is not an HTTP service. It returns no invented data when records are absent. It may be called through standard shell execution by agents with repo access.

## Decision support (`decide`) and the feedback loop

```sh
python tools/eprofiles.py decide "set up automated review of agent-written PRs" \
  --constraint "only Anthropic and OpenAI models" --constraint "PRs merge same day"
python tools/eprofiles.py record-decision '{"decision": "...", "chosen": "...", "question_ids": ["q-review-who"], "influenced_by": ["cmp-0001"], "agent": "..."}'
python tools/eprofiles.py record-decision '{"decision_id": "dlog-...", "outcome": "...", "metrics": {"bugs_caught": 3}}'
python tools/eprofiles.py request-gap '{"question": "How does Theo coordinate parallel agents?", "engineers": ["theo"]}'
python tools/eprofiles.py feedback
```

MCP equivalents: `eprofiles_decide`, `eprofiles_record_decision`, `eprofiles_request_gap`.

`decide` maps the decision to every relevant decision question (questions scoring under half the best match are dropped, because unrelated comparisons attached otherwise: E4). For each it returns every engineer's option: what they chose, rationale, `requires` (stated constraints and conditions), context, evidence URLs, strength (explicit records, evidence count, agent-written evidence, best method effectiveness) and volatility (every recorded change with its date, and days since the last one). It also returns the comparison (shared ground, differing variables, hypothesis, test design) and a **suggestion**:

| kind | when | confidence |
|---|---|---|
| `insufficient-evidence` | no records for the question | none |
| `single-source` | one engineer has records | low (medium if a method is validated) |
| `adopt-shared-practice` | comparison says aligned | low/medium |
| `fork` | engineers differ; names the variables and the test design | low/medium |
| `adopt-tested-result` | a comparison has a recorded test result | medium |

Suggestions are transparent rules, not a model call, always `basis: inferred`, never `high`. E-Profiles does **not** judge fit to the caller's constraints. A word-overlap matcher was tried and removed because it matched noise ("only", "models"). The calling agent reads `requires` and decides. Unmatched decisions return no suggestion.

`record-decision` and `request-gap` write only to `data/feedback/` (gitignored; override with `EPROFILES_FEEDBACK_DIR`), because they may describe private projects. Outcomes reported later are the route to measuring whether advice helps, and eventually to moving methods from `observed` to `validated` under stated conditions.

## `/wwtd` (what would they do)

User-invoked skill (`.claude/skills/wwtd/` for Claude Code, `.agents/skills/wwtd/` for Codex; kept identical by a test). The agent frames the decision and its real constraints, then calls `eprofiles_wwtd` (CLI `wwtd`). It excludes options that do not fit (`exclude`) and adopts the result:

1. Apply the **consensus** (what every engineer with records shares).
2. Order the remaining options by **evidence tier** from `docs/EVIDENCE.md`: effectiveness (validated > observed/mixed > theoretical/unknown > failed), then basis (explicit > observed > inferred). No numeric weights.
3. **Clear choice** only when the pick is in a higher tier than the runner-up. In the same tier it is **no clear choice**: the agent takes the pick unless its context favours the alternative, names the alternative, and cites the test that would settle it.
4. Single-engineer questions are `single-source` (uncompared). No usable records means normal engineering judgement plus a gap request.

The agent then acts without asking about the choice, except where the user's or project's rules require approval. It logs the decision with `record-decision`.

## Portable skills

- `.agents/skills/eprofiles-research/SKILL.md`: discover/validate/write evidence.
- `.agents/skills/eprofiles-consult/SKILL.md`: consult before consequential engineering decisions.

Skills use the `SKILL.md` format with YAML metadata. An agent runner must load/register them or place them in its supported discovery path; cloning the repository does not automatically inject a skill into unrelated projects.

## Desired future interface (partly implemented: `get` via profile, `trace`, `timeline`, `context` with `as_of` and a size budget)

- `profiles.search(domains, criteria)`
- `profiles.get(engineer_id, as_of)`
- `decisions.search(query, domain, as_of, limit)`
- `methods.search(query, effectiveness, constraints)`
- `evolution.timeline(engineer_id, from, to)`
- `profiles.compare(engineer_ids, task, constraints)`
- `evidence.trace(record_id)`
- `context.for_task(task, constraints, token_budget)`
- `research.request_gap(engineer_id, question)`

Implement via MCP/HTTP/local RPC as justified by real consumers. Don't force all consumers to clone massive data. Include explicit status and source pointers in every response, availability/version, explanation of non-matches, and optional context budgets for callers that want them.

## Consultation response

Return: task assumptions; relevant directly observed choices; domain-specific applicability constraints; known trade-offs; contradictory/historical evidence; predicted choices **labelled inferred**; observed or validated outcomes with scope; gaps; source IDs/URLs and profile version. Agents must make and test their own final choice.

## Deployment considerations for agent team

Research/indexing must not block queries. Prefer small context packs and optional drill-down. Consider version pinning, content-addressed indices, change notifications, cache invalidation, access controls, structured plus full-text/semantic/relationship retrieval. Validate against real use cases and latency/token measurements before choosing storage technologies.
