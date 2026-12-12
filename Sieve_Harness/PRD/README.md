# Planning records

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Canonical stages: `brainstorm.json` (BRN), `prd.json` (REQ), `architecture.json` (ARC), `implementation.json` (IMP/TST). Each document and item has a permanent ID and revision. Dependencies record the upstream revision actually reviewed; semantic changes retain revision history. Retire IDs instead of deleting or reusing them.

All four documents retain draft status for broader planning. BRN-0072 revision 1 approves the bounded first terminal MVP; REQ-0017 and accepted architecture items define that scope. IMP-0004–0008 track its contracts, runtime, continuity, hooks and acceptance. The development monitor and earlier summarizer preparation have separate records. Earlier P0–P4 and the broader conformance/experiment matrix remain candidates, with their mapping in `docs/planning-migration.json`. Draft links do not approve unrelated features. Current runtime evidence and limitations are in `docs/mvp-acceptance.md`.

Keep durable engineering choices in root `decisions.json`, verified traps in `pitfalls.json`, and technical evidence under `docs/`. `docs/archive/*-v7.json` are exact historical snapshots, not competing live plans. The migration manifest maps old identifiers and sections to current records. Attribution for constrained JSON formats is in `ATTRIBUTION.md`.

Use the existing sibling tools from this project directory; `--root .` scopes their writes here. Python 3 with `jsonschema` and `PyYAML` is required; both were already available during adoption. `-B` prevents sibling bytecode writes. No Fleet installation is required.

```sh
python3 -B ../Evo_Auth/scripts/records.py --root . --help
python3 -B ../Evo_Auth/scripts/validate_records.py --root . --ready
python3 -B ../Evo_Auth/scripts/validate_planning.py --root . --base HEAD
python3 -B ../Evo_Auth/scripts/validate_planning.py --root . --impact BRN-0001
```

After initial migration, change canonical JSON records through `records.py`. The editor validates before writing and maintains IDs, revisions, history and origins. Commands are explicit development actions; nothing is installed as a tool veto, completion gate or automatic hook. `--ready` checks tracking adoption, not approval or readiness of the product design.

Review relevant upstream changes before acknowledging their revisions. Requirements derive from brainstorm items; architecture implements requirements; implementation tasks implement both requirements and architecture; tests verify requirements. Keep links acyclic and evidence tied to the actual artifact and observation. A draft link does not grant approval, and a successful check does not prove a feature is useful.

Use Git for implementation history and eventual issue/PR references. Do not add duplicated memory/changelog records, source trace comments, fixed model rosters or repeated read-back approvals.

The full shared monorepo Git workflow is active in `AGENTS.md`; [the rule comparison](../docs/monorepo-rules.md) maps shared/sibling sources to adopted rules and explicit exceptions. Record-format differences do not remove the shared branch/commit/push/PR workflow. Follow actual task authorization: the MVP goal's exclusion of commits and pushes remains scoped to that work until superseded.

The schema and template development policy in `AGENTS.md` is active. It requires owned authoritative contracts, reuse of applicable schemas/templates, revision and compatibility handling, evidence for limits and verification through actual consumers. Acceptance of that engineering policy did not itself approve runtime implementation. The later scoped MVP authorization is BRN-0072.
