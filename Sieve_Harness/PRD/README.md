# Planning records

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Canonical stages: `brainstorm.json` (BRN), `prd.json` (REQ), `architecture.json` (ARC), `implementation.json` (IMP/TST). Each document and item has a permanent ID and revision. Dependencies record the upstream revision actually reviewed; semantic changes retain revision history. Retire IDs instead of deleting or reusing them.

All four documents retain draft document status for broader planning; individual records carry their actual approval and completion state. BRN-0072 approves the MVP, BRN-0081 approves the integrated context/tool increment, and BRN-0090/0091 define the implemented scorecard and budget correction. BRN-0093 prioritizes the implemented proactive correction under IMP-0025/0026 and TST-0011. [Project state](../docs/project-state.md) links bounded acceptance and remaining work. Earlier P0–P4 and the broader conformance/experiment matrix remain candidates, mapped in `docs/planning-migration.json`. Draft links do not approve unrelated features, and a completed child does not complete every remaining stage of a parent plan.

Feature/method alternatives and independent decision/approval provenance are owned by [feature-variants.json](../feature-variants.json), an additive schema-backed extension referencing exact stage revisions. Use [the variant consumer](../docs/feature-variants.md) for it; use the shared editor below for the four existing stage records. A slice completing does not adopt its method, and Owner approval does not change the decision maker. Historical untyped prose is not proof of Owner authorship.

Keep durable engineering choices in root `decisions.json`, verified traps in `pitfalls.json`, and technical evidence under `docs/`. `docs/archive/*-v7.json` are exact historical snapshots, not competing live plans. The migration manifest maps old identifiers and sections to current records. Attribution for constrained JSON formats is in `ATTRIBUTION.md`.

The delivered milestone is [supervised local development](../docs/supervised-development-milestone.md): BRN-0094/REQ-0026/ARC-0015 own the approved scope, and IMP-0027–0033/TST-0012–0014 record bounded verification. [Acceptance](../docs/supervised-development-acceptance.md) preserves its conditions and limitations; broader parent plans and optional features remain separate. BRN-0095 records the Owner-authorized follow-up: remaining documentation/transcript reconciliation and a matched real-project trial using the existing native local worker. Approval does not imply implementation of the outstanding transcript engines.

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

The full shared monorepo Git workflow is active in `AGENTS.md`; [the rule comparison](../docs/monorepo-rules.md) maps shared/sibling sources to adopted rules and explicit exceptions. BRN-0073/0074 supersede the original MVP commit/push exclusion and the agent-introduced merge hold. Ordinary authorized work completes through branch, commit, PR review/merge and cleanup. Preserve actual later Owner restrictions where present; do not revive the superseded MVP restriction.

The schema and template development policy in `AGENTS.md` is active. It requires owned authoritative contracts, reuse of applicable schemas/templates, revision and compatibility handling, evidence for limits and verification through actual consumers. Acceptance of that engineering policy did not itself approve runtime implementation. The later scoped MVP authorization is BRN-0072.

BRN-0097 explicitly authorizes the project development-host continuation exception under REQ-0028/ARC-0018/IMP-0038/TST-0018. [Its contract and evidence](../docs/development-continuation-hook.md) distinguish declaration enforcement from semantic completion and installed-host fixture behavior from activation in a currently loaded session. It does not enable product enforcement or complete the outstanding runtime comparisons.
