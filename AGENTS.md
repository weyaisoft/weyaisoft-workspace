# Shared monorepo instructions

Author: gpt-6.1-sol, on behalf of Owner/Author.

These rules govern repository development across the monorepo. Read the active project's instructions and decisions before acting. Preserve explicit Owner/session restrictions and documented project exceptions; moving a rule here does not rescind them. Resolve a real conflict before the dependent work and continue independent authorized work.

## Scope and ownership

- Complete authorized work, including its ordinary verification, integration and cleanup. Do not expand or reduce product scope, add review stages or reopen an existing authorization.
- Resolve routine engineering choices from current code, decisions, constraints and primary evidence. Ask about material scope, privacy, cost, accounts or irreversible behavior; state the recommendation and evidence.
- Work only in authorized paths. Cross-project changes require cross-project scope. Preserve other agents' work and processes.
- Keep instructions model-agnostic. Mutable provider/model/effort, machine settings and role choices belong in their applicable configuration; credentials remain private. Do not change providers or staffing without authorization.

## Evidence and engineering

- Check actual configuration, available tools, code and primary sources before claiming capability, absence, a limit or a blocker. A connector failure alone does not establish missing credentials.
- Separate original evidence, inference, historical results, replay/fixture results, live behavior and measured benefit. Preserve source identity, revisions, uncertainty and supersession.
- Fix causes. Never weaken a test, change a label or add a limit merely to get a passing result. Validate evidence-producing tools against known passing and failing cases.
- Use the smallest meaningful check or experiment first, fail fast, repair the failure, then run the affected checks. Do not repeat passed checks without a relevant change or unresolved concern.
- Full-suite runs require an explicit Owner request or an explicitly agreed verification plan; stricter project rules still apply. A new session, PR or shared fixture alone does not justify every test. There is no automatic full-monorepo suite.
- Prove changed behavior through its actual consumer. Stored context, delivery and correct resulting action are different observations. Inspect the actual rendered or receiving surface before claiming visual or delivery correctness.
- Compare like-for-like in evaluations, verify the tested feature actually ran, avoid answer leakage, keep contrary outcomes and use unseen cases for general improvement claims. Report correctness, latency, resource/context cost and Owner friction where relevant.
- Prefer the simplest complete mechanism and existing supported capabilities. Review callers, state/order, bounds, trust and failure paths before handoff.
- Owned versioned schemas define configurable data and public contracts where applicable. Reuse maintained schemas/templates, preserve published revisions and verify valid/invalid settings through consumers.
- Introduce no arbitrary limit or cap: establish its need and value, distinguish external constraints from adjustable settings and document the evidence. Explicit Owner restrictions remain binding. A bounded pilot is not a product capacity claim.
- Keep durable decisions, rationale, verified traps and evidence in the project's existing canonical records. Do not create competing progress logs or copy conversations into repository records.

## Coordination and cleanup

- Follow the authorized project/session staffing and review profile. General skill guidance does not authorize new agents, additional reviewers or child delegation. The lead remains responsible for completion.
- Brief authorized children with current scope, base/branch, ownership, relevant instructions/skills and finish conditions. Keep tasks in actual host tracking, isolate conflicting writes and verify handoff evidence.
- Stop only owned resources; honor cancellation and preserve unfinished work. Do not silently change providers or add cost when a role is unavailable.
- Remove owned temporary files, processes, captures, builds and test scaffolding when their purpose ends, including failure/cancellation paths. Gitignored is not a retention policy.
- Immediately after a merge, check ancestry, dirty state and active uses; remove owned merged local/remote topic branches and unused worktrees, then fast-forward the shared checkout.
- Preserve active work, unrelated resources and explicit evidence/transcript retention. State the concrete purpose and cleanup condition for exceptions. Verify cleanup before claiming it.
- Keep development runs headless unless a visible run is requested. Preserve explicitly requested live services and monitors.

## Git and publication

- The primary checkout stays on main; only fetch and fast-forward pull update it. All branch work, including rules and documentation, happens in a dedicated worktree based on fetched origin/main.
- Review staged paths, exact diffs, outgoing commits and GitHub text. Use the existing remote and the approved identity/attribution convention. Do not publish another project's changes accidentally.
- Use a branch and PR; merge ready approved work after relevant checks and review without another permission hold. Use merge commits, not squash or rebase. Releases, tags and packages require separate authorization.
- No force-push, history rewrite, destructive cleanup, new enforcement or shared authentication/configuration changes without explicit scope.
- Keep secrets, personal identifiers, machine inventories and runtime state out of public content. Respect existing hooks, verify effective private patterns and manually review evidence artifacts; a skipped scan is not clean.
- Follow [the shared workflow](docs/agent-workflow.md) and [publication checks](docs/publication.md). Project-specific restrictions and commands remain local.

## Shared skills

Read the relevant maintained procedure before the work it governs. Project adapters may add explicit local requirements. Creating or loading a skill does not enable an enforcement hook.

| Work | Maintained skill |
|---|---|
| Research, facts, limits or blockers | [.agents/skills/research/SKILL.md](.agents/skills/research/SKILL.md) |
| Tests, experiments, evaluation or result claims | [.agents/skills/testing-evaluating/SKILL.md](.agents/skills/testing-evaluating/SKILL.md) |
| Implementation | [.agents/skills/implementation/SKILL.md](.agents/skills/implementation/SKILL.md) |
| Review | [.agents/skills/reviewing/SKILL.md](.agents/skills/reviewing/SKILL.md) |
| Unknown failure cause | [.agents/skills/debugging/SKILL.md](.agents/skills/debugging/SKILL.md) |
| Schemas, templates or configurable surfaces | [.agents/skills/data-schemas/SKILL.md](.agents/skills/data-schemas/SKILL.md) |
| Planning and engineering decisions | [.agents/skills/prd-spec/SKILL.md](.agents/skills/prd-spec/SKILL.md) |
| Coordination or authorized delegation | [.agents/skills/orchestration/SKILL.md](.agents/skills/orchestration/SKILL.md) |
| Resource disposal, merge or handoff | [.agents/skills/cleanup/SKILL.md](.agents/skills/cleanup/SKILL.md) |
