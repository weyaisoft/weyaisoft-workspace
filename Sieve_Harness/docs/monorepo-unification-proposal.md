# Shared monorepo rules and procedures — proposal

Author: gpt-6.1-sol, on behalf of Owner/Author.

Status: BRN-0085 records the research; BRN-0086 subsequently approves the obvious shared-policy/procedure migration while preserving local differences. Root instructions, shared skills and project/worktree adapters are now implemented under REQ-0019/ARC-0008. [Acceptance](root-unification-acceptance.md) records the scoped checks and limits. The unresolved project-specific staffing/settings choices below were not silently normalized. This work concerns repository development, not harness runtime behavior.

## Inventory and evidence

The tracked root contains six projects: Capsuleer, E-Profiles, Evo_Auth, Sieve_Core, Sieve_Harness and Synapse_HUD. The root README's introductory project list currently names five and is not a complete instruction inventory. Root workflow/publication sources were inspected at `d7a5efc4a9b501a36bf4aee671c0f24b1fcd858f`; Sieve_Harness also has the active BRN-0083/0084 policy discussion on its task branch.

| Project | Inspected instruction sources | Relevant structure |
|---|---|---|
| Capsuleer | [AGENTS.md](../../Capsuleer/AGENTS.md), [CLAUDE.md](../../Capsuleer/CLAUDE.md), applicable development skills | Compact entry points, skill routing, product-specific compiler/UI workflow; the two entry points contain small differences. |
| E-Profiles | [AGENTS.md](../../E-Profiles/AGENTS.md), [CLAUDE.md](../../E-Profiles/CLAUDE.md), research/evidence and consultation skills | Domain-specific evidence rules and mandatory separate-agent review. |
| Evo Auth | [AGENTS.md](../../Evo_Auth/AGENTS.md), [CLAUDE.md](../../Evo_Auth/CLAUDE.md), development skills | Detailed project workflow, thin host-specific entry point and reusable procedures. |
| Sieve Core | [CLAUDE.md](../../Sieve_Core/CLAUDE.md) | Large combined project/runtime/development instruction source, with its own active hooks. |
| Sieve Harness | [AGENTS.md](../AGENTS.md), [CLAUDE.md](../CLAUDE.md), [current comparison](repository-policy-review.md) | Model-agnostic standing rules and explicit exceptions; current tool skills are product artifacts, with no local development-skill directory. |
| Synapse HUD | [AGENTS.md](../../Synapse_HUD/AGENTS.md), [CLAUDE.md](../../Synapse_HUD/CLAUDE.md), project/workflow skills | Identical entry-point copies, with detailed project procedure delegated to skills. |

The `.agents/skills` directories in Evo Auth, Synapse HUD and Capsuleer have 29 skill names in common. Of those, 22 SKILL.md files are byte-identical; seven differ: cleanup, ops, ops-restart, prd-adopt, testing-evaluating-test-run, unslop and workflow. Five relevant families checked in each project's `.claude/skills` view—research, testing-evaluating, implementation, cleanup and data-schemas—also match that project's `.agents/skills` view. These observations establish actual duplication at this snapshot, not demonstrated gains from a future deduplication mechanism.

The identical families include research, testing-evaluating, implementation, reviewing, data-schemas, debugging and prd-spec. The specialized child skills also contain reusable material, but their reminder/hook assumptions need review before centralization. Existing copies include historical examples and project assumptions; byte identity alone is not approval to install all of them everywhere.

## What is actually common, and what should be unified

Identical text in every project is not the right sole test. A rule can already apply to every project through root policy, be shared in substance with different wording, or be a useful required policy still absent locally. Keep those categories visible rather than claiming every candidate is already universal.

| Candidate | Current evidence | Recommended home and treatment |
|---|---|---|
| Shared checkout/worktrees, scoped publication, merge and cleanup | [Root README](../../README.md), [publication guide](../../docs/publication.md) and existing hooks already govern all projects. | Root responsibility now. Maintain one authoritative policy and shared command procedure; project files supply prefix, commands and approved exceptions. |
| Secrets, personal data, truthful publication and preserved history | Root publication rules apply across the clone; project instructions add safeguards. | Root invariant. Preserve local secret handling and approved evidence/retention details. A scanner result does not replace review. |
| Authorized scope and ordinary autonomy | Repeated project/skill guidance, with different approval/read-back behavior. | Root principle: complete authorized work, investigate routine choices, ask about material consequences. Keep project-specific approval mechanisms explicit. |
| Scoped tests, fail-fast repair and proof through real use | Shared testing procedures and project rules; exact full-suite permission differs. | Shared testing skill plus a short root obligation. Agree the full-suite rule explicitly rather than letting a general skill weaken stricter local policy. |
| Research before claims, blockers and limits | Shared research skill, E-Profiles evidence discipline, Sieve Core/Harness verification requirements. | Shared research procedure and root source-integrity obligation. Reuse existing tools/configuration and check primary evidence. |
| Fair evaluation and honest benefit claims | Shared evaluation skill, E-Profiles evidence model and Harness acceptance practices. | Shared evaluation procedure: define the question, use comparable controls, verify activation/evaluators, retain contrary results, measure costs and distinguish use from benefit. Keep domain scoring local. |
| Schema ownership, reusable templates and mutable configuration | Shared data/schema skill; strong explicit rules in several projects and schema-backed evidence elsewhere. | Root engineering principle where applicable; project schema ownership, format, compatibility and validators remain local. Do not claim one product's data architecture is universal. |
| General limits/caps require evidence | Explicit in Sieve Core and shared implementation/schema skills; Harness has narrower current wording; not uniformly stated in every entry point. | Candidate root requirement reflecting the requested policy direction. Explain need/value, external versus adjustable constraints and partial/exhaustion behavior. Owner restrictions and small research pilots are distinct. |
| Cleanup when resources cease to be needed | Root post-merge requirements; dedicated cleanup skill in three projects; Owner explicitly reaffirmed broader cleanup. | Root responsibility plus shared cleanup skill covering stage, ownership, verification and justified retention. Preserve required raw evidence/private transcript policies. |
| Durable decisions and no duplicated mutable state | Repeated schema/planning guidance and E-Profiles provenance discipline; record formats vary. | Root principle and shared procedure. Keep each project's canonical record format and actual consumer; do not force every project into one planning database. |
| Proportional review, current briefs and ownership | Common goals but conflicting staffing and review loops. | Shared baseline for scope, evidence, review of callers/failures and accurate handoff; staffing/delegation/loop policy stays explicit per project until separately agreed. |

No exact full-suite, model quota, reviewer count or repeated-approval rule is currently common to all six projects. Absence from one file also does not prove absence of applicable root/skill guidance. The matrix therefore avoids numerical claims about universal local adoption.

## Required policy versus demonstrated mechanism

Owner-required behavior such as privacy, authorized scope and timely cleanup does not need a speed benchmark before it can be a rule. Existing root Git/publication safeguards have actual code and exercised project workflows. Shared procedural skills contain accumulated guidance, but their duplication and reported incident histories do not establish measured effectiveness across every project.

For a proposed shared system, record what is required, what already works at a checked boundary and what remains an improvement hypothesis. Unifying copies can reduce maintenance duplication; reduced context cost, better adherence and lower failure rates remain outcomes to verify. Do not describe automatic compliance or universal superiority based on file presence.

## Orchestration, sub-agents and settings

Orchestration is part of the repository-policy proposal, not a request to launch agents. Separate the standing obligations, the repeatable coordination procedure and the changeable execution settings.

| Layer | Proposed shared responsibility |
|---|---|
| Root rules | Follow the Owner-approved project/session staffing; preserve scope, provider/cost/privacy choices and ownership; keep delegated work visible; retain lead responsibility for result verification, integration and cleanup. Do not add agents, review stages or child delegation just because a general workflow permits them. |
| Shared orchestration skill | Decide whether delegation is useful and allowed; prepare a self-contained current brief; isolate concurrent writes; track real task state; handle failures/cancellation; verify handoff evidence; integrate changes and clean up completed resources. |
| Validated configuration | Supported role/provider/model/effort bindings, allowed execution modes, concurrency/resource budgets, checkout strategy and review profile. Keep credentials/private machine bindings outside Git. Do not bury mutable settings in standing prose or maintain competing values in a skill. |
| Project/session overrides | Explicit authorization to delegate, required independent review, staffing/review sequence, permitted providers and special environment restrictions. Preserve their scope and actual precedence during migration. |

Current settings are not unified across all six projects. [Root agents.json](../../agents.json) describes itself as Fleet's root model allowlist, with role definitions kept in project files. [Evo Auth](../../Evo_Auth/agents.json), [Synapse HUD](../../Synapse_HUD/agents.json) and [Capsuleer](../../Capsuleer/agents.json) each have role/platform configuration; Evo Auth also references [sub-agent rules](../../Evo_Auth/.agents/sub-agent-rules.md). These sources currently prescribe one provider family. E-Profiles, Sieve_Core and Sieve_Harness have no project agents.json in the inspected tree. Absence does not imply permission to select arbitrary providers: their instructions and the active session still apply. The Fleet project files inspected contain runtime/setup metadata, not a single complete cross-project orchestration profile.

The [shared launch skill](../../Evo_Auth/.agents/skills/workflow-launch/SKILL.md) explicitly requires checking Owner setup before each launch, selecting the configured role/provider, scoped checkout/process ownership, current skills and records, verifiable stop conditions and test designs that do not leak answers. Shared workflow wording generally favors doing small understood work in the lead, while the project workflows prescribe different review arrangements. Defaults in a general skill do not erase those differences.

Recommended common behavior:

- The lead owns the outcome and ordinary completion; delegation does not transfer responsibility for missed work or unsupported claims.
- Brief each child with the problem, authorized scope, current base/branch, owned paths, relevant instructions/skills, resources and observable finish conditions. Verify referenced files and constraints before launch or redirect.
- Run independent authorized work concurrently where safe. Isolate conflicting writes and name integration ownership; a new worktree is not automatically needed for every read-only question.
- Keep each delegated task in actual host lineage/tracking; report observed state rather than presumed progress. Children do not launch further agents unless explicitly allowed.
- Honor cancellation and staffing reductions, preserve unfinished work, stop only owned resources and remove completed task/worktree leftovers at the right stage. Do not silently change provider or spend more because a role is unavailable.
- Check results against the agreed brief and actual commit/test/artifact evidence, attributing anything not independently checked. Keep review independence and iteration requirements explicit.

Before centralizing settings, agree a schema and actual consumer for each supported setting, with source/override explanation, invalid-combination errors and unavailable-role outcomes. Test that valid changes affect the real launch, review and cancellation boundaries; a JSON file alone does not prove orchestration consumes it. Preserve intentional Owner quotas, distinguish host constraints from chosen budgets, and avoid arbitrary new concurrency caps. Exact provider/model choices remain configuration, not a root instruction roster.

No common fixed reviewer count, provider, concurrency number, permission mode or automatic-delegation policy is proposed. First agree the shared coordination behavior and how explicit local profiles override defaults; do not silently normalize the conflicting existing arrangements.

## Proposed structure and behavior

1. A root AGENTS.md provides concise shared obligations, source precedence, skill routing and explicit project boundaries. Keep policy model-agnostic and avoid mutable provider/host facts. The root README stays the human entry point. During migration, designate one authoritative source for each Git obligation and remove duplicate normative copies rather than introducing a competing owner.
2. Maintain common development procedures once under a root skill location. Projects reference those procedures and retain small local skills for real differences. Do not copy all 22 files blindly: review content, dependencies, host assumptions and project exceptions first. Preserve the existing skill format rather than inventing a generator/framework.
3. Project AGENTS.md files contain domain rules, local commands/references, canonical record locations and explicit approved exceptions. Domain skills such as evidence research, authentication security and capsule compilation stay with their projects. Explicit Owner/session instructions and applicable higher-priority requirements remain authoritative; relocation does not rescind them.
4. Host-specific entry points and generated worktree wrappers load the common rules plus the correct project rules and shared/local skill paths. A reference or an on-disk skill is not proof the agent received it. Do not require another approval of ordinary authorized operations merely because a common procedure is now loaded.
5. Promote existing useful checks/utilities only where they implement the agreed shared obligation. Unification does not authorize enabling Sieve/Fleet enforcement, adding stop gates, switching every project to one stack or creating a new always-running policy service.

An exception should name the shared rule, scope, reason and relevant approval/evidence in the project's existing decision/instruction records. Do not add a new general registry until a real consumer needs one. Local instructions must not silently weaken an agreed shared invariant; genuinely conflicting Owner-approved policies require an explicit scoped resolution.

## Conflicts to settle before migration

- **Testing:** Synapse HUD and Sieve Core explicitly reserve full-suite runs for Owner requests. The general testing skill has wide-impact wording; E-Profiles' research skill names a full discovery command. Decide shared defaults and explicit local overrides. No automatic full-monorepo suite is proposed.
- **Delegation/review:** Harness requires explicit delegation permission; E-Profiles requires another agent for review; Evo Auth and Capsuleer specify different reviewer arrangements. Sharing evidence standards must not silently change staffing, providers or approval boundaries.
- **Approval behavior:** Several project entry points request repeated read-backs; Harness deliberately excludes repeated ordinary confirmation. Do not centralize either as an accidental universal rule.
- **Cleanup/evidence:** The generic cleanup skill favors concise reports and removal of bulky artifacts. Scientific reproducibility and Harness's explicit private retention can require original evidence. Remove disposable scaffolding, not evidence a consumer or Owner policy still requires.
- **Tooling:** Build/test commands, browser/VM arrangements, ports, model roles, language defaults and operational deployment remain scoped/configured. Fleet's instruction-file cap is not a generic policy limit.

## Loading and migration risk

The current [post-checkout hook](../../.githooks/post-checkout) writes ignored project-specific root CLAUDE.md/.claude files for matching worktree layouts. It exits if either root CLAUDE.md or .claude already exists. The [root ignore file](../../.gitignore) explicitly ignores those generated paths. Simply committing a new root CLAUDE.md would therefore interfere with the current initialization path; changing prose alone is not a complete migration.

Any approved implementation must preserve existing project hooks/setup and verify root/project instruction loading and shared/local skill discovery when starting at the monorepo root, inside a project and in a new/existing worktree. Check that unrelated project rules are not selected and active worktrees are preserved. Plan scoped compatibility changes to generation/ignore behavior only after reviewing those actual consumers. This finding is source inspection, not an executed new-worktree experiment.

## Recommended first decision

Agree the root invariants and explicit exception policy first, starting with existing Git/privacy obligations, scope, evidence integrity, justified limits, timely cleanup and orchestration responsibility. Then review shared procedures—research, testing/evaluation, cleanup and coordination—against each project's current restrictions and role settings. Only after that should an approved cross-project migration centralize files and adjust loaders. Verify actual loading, scoped checks, consumed settings and cleanup of migration artifacts; measure adherence or maintenance improvement separately from the textual migration.

The initial inventory was read-only. The subsequently approved migration centralizes nine reviewed procedures and replaces 48 duplicate bodies with source adapters, wires all six project entry points and fixes worktree preparation around the tracked root wrapper. It changes no role/provider configuration or enforcement behavior. The original inventory did not need code tests; the implemented loader changes have scoped executable checks documented in acceptance.
