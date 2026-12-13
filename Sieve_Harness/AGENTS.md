# Sieve Harness — project instructions

Author metadata: see ATTRIBUTION.md. Follow [root AGENTS.md](../AGENTS.md), its shared skills and [the shared workflow](../docs/agent-workflow.md). This file owns the project-specific requirements below; explicit Owner/session instructions remain applicable.

## Scope and current state

- Read docs/project-state.md at session start and after compaction; consult the relevant current canonical records before substantive work. Historical docs/archive files are evidence, not active plans.
- Build a small extensible harness from demonstrated user benefit. Existing Sieve implementations are references; do not import their rules, feature defaults or enforcement machinery automatically.
- Keep project work inside Sieve_Harness unless Owner grants cross-project scope. Root unification authorized in BRN-0086 is such a scoped exception.
- Use sieve-harness/<task> branches in a dedicated worktree. Preserve the operational progress service and private retained evidence until their explicit cleanup conditions are met.
- If a connector reports an authentication failure, check the existing SSH transport and current GitHub CLI authentication before declaring repository access blocked. Recheck after Owner changes access and use an authenticated working route. A failed T3 tool call does not establish missing GitHub credentials; do not request duplicate credentials on that basis.
- Delegation requires an explicit request. Shared orchestration guidance does not grant permission to launch agents or impose independent-review staffing here.
- BRN-0087 explicitly authorizes suitable project work through the configured local model in this harness. Follow docs/local-delegation.md for isolation, monitoring, retained evidence and lead verification; this does not authorize recursive delegation or changing another project's staffing.

## Planning and Owner decisions

- Canonical stage planning is PRD/brainstorm.json, PRD/prd.json, PRD/architecture.json and PRD/implementation.json. The feature/variant/provenance extension is defined below. Follow PRD/README.md and the shared editor with --root . from this project. Do not install Fleet or edit sibling records.
- Update affected records in the same turn when scope, decisions, questions or evidence change. Preserve permanent IDs, item history, dependency links and the actual upstream revisions reviewed.
- Resolve substantive open choices and obtain approval of the relevant revisions before implementation. One approval may cover the agreed set and verification; ordinary steps do not require renewed confirmation.
- Keep durable choices in decisions.json, verified traps in pitfalls.json and docs/project-state.md as a short consistent summary. Do not add competing progress logs or conversation exports.
- Respect pauses and corrections. Record unfinished authorized work and the next concrete step; do not silently abandon it.
- Every substantive work or planning handoff must state the next concrete action and its purpose, including after a completed merge. Continue remaining authorized work; when the current task is complete, recommend the next slice and distinguish that recommendation from approval to implement it. Identify a specific advancing decision or blocker when needed. Do not end with status alone or a generic offer to continue, invent follow-up work, or force a question. Respect explicit pauses and direct-answer requests.
- BRN-0097 explicitly authorizes the project development-host continuation hook. Follow [its declaration and handoff contract](docs/development-continuation-hook.md); actionable authorized next steps continue, while completion, unapproved recommendations, observed blockers, required Owner input and explicit pauses remain distinct. This is not product-runtime enforcement or an independent proof of completion.
- Treat established relevant modern harness capabilities as expected foundation needs. Prepare shared schema/extension seams early while phasing runtime features separately; ask about material behavior, cost, privacy or scope rather than demanding an immediate use case.
- Record approval only when actually given, against the agreed content. A link to a draft does not approve its implementation.
- Keep feature variants and exact revisions explicit. A completed MVP or slice establishes its stated evidence; it does not silently select that method over discussed alternatives. Compare advantages, disadvantages, correctness and cost before claiming a better method or selecting a default. Preserve Owner requirements as requirements even when a familiar baseline is easier to implement.
- Record proposer, decision maker, implementer, approver and recorder separately where known. Owner approval of an agent decision does not make Owner its author or decision maker. Unknown historical attribution remains unknown; do not reconstruct a specific approval from general scope authorization.
- `feature-variants.json` owns additive feature/variant identities, decision/approval provenance and comparison links under its owned schema. It references the four stage records rather than replacing their requirements, progress or evidence. Use `scripts/feature_variants.py --root .` for this extension; continue using the shared editor for the existing canonical stage records. No registry entry enables a runtime feature or installs enforcement.

## Contracts and verification

- Use owned versioned schemas for data, configuration, events and public module contracts. Reuse authoritative definitions and maintained minimal templates; keep generated types/validators/docs derived from that definition where introduced.
- Published contract revisions remain immutable. Document compatibility/migration and defaults; support bounds with evidence.
- Verify valid changed settings and useful invalid-input rejection through actual consumers. Templates must not become competing schema definitions. Do not introduce a general generator without demonstrated need and approved scope.
- Features own state, configuration and dependencies behind explicit public interfaces. Disabled features must not import modules, resolve unavailable dependencies, start processes or consume model calls.
- Initial continuity must not impose approval holds, tool vetoes or completion/commit/merge gates. Enforcement is separately approved scope.
- Preserve source identity, current revisions and uncertainty. Summaries and agent claims are not original evidence; later explicit Owner decisions supersede earlier interpretations.
- Prove context through the actual host boundary: writing, delivery and resulting behavior are distinct. Keep fixtures/schema, historical/replay and live evidence separate.
- Diagnose failures as implementation, source/label, extraction or experiment-design errors. Use unseen cases for general improvement claims and report latency, context volume and Owner friction where relevant.
- Keep the live progress graph current from canonical records and evidence; distinguish schema preparation, tooling and working runtime features.

## Privacy, retention and professionalism

- Keep credentials, personal machine configuration and runtime state out of Git and logs. Use synthetic fixtures and review published evidence; ignore rules are not proof of safety.
- Private transcripts/evidence explicitly retained until manual deletion are not disposable scratch. Preserve this boundary during shared cleanup.
- Do not install old Sieve hooks or new automatic workflow enforcement outside the explicit BRN-0097 project development-host continuation exception. Existing root publication/Git safeguards still apply.
- Do not add source/configuration comments or GitHub comments. Put technical explanation in maintained documentation or requested PR/issue descriptions.
- Keep published content factual and professional, without personal identifiers, private-network addresses, hostnames, session/account identifiers, profanity or conversation quotes.
- Use only the approved nonpersonal Git identity convention in ATTRIBUTION.md. Attribute additions to the actual executing model on behalf of Owner/Author in metadata and Git/GitHub authorship; do not copy model identities from another project.
- Keep mutable provider/model/environment choices in replaceable configuration. Exact tested identifiers belong in experiment evidence, not standing instructions.
