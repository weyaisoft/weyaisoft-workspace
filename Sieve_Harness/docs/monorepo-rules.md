# Monorepo rule adoption

Author: gpt-6.1-sol, on behalf of Owner/Author.

Compared on 2026-12-12 following the previously authorized shared-rule adoption. [AGENTS.md](../AGENTS.md) is the active project instruction source, imported by [CLAUDE.md](../CLAUDE.md). This document maps inspected sources to adopted rules and explicit project exceptions; it does not define another runtime contract or authorize publication.

BRN-0086 subsequently approves shared root unification. [Root AGENTS.md](../../AGENTS.md) now owns common policy and routes to maintained root skills; the local file retains project-specific requirements. [The shared workflow](../../docs/agent-workflow.md) owns common command procedure and [acceptance](root-unification-acceptance.md) records actual loading checks. Section-name mappings and fingerprints below describe their original comparison snapshot; they are not a second current policy or proof of future agent adherence.

The later [repository-policy discussion](repository-policy-review.md) checks testing, research, evaluation, skill organization, engineering decisions and general limits/caps. It identifies gaps this summary did not make explicit. Its obvious shared subset is now approved and implemented; explicit project differences remain. This crosswalk alone is not evidence of skill loading or measured benefit.

## Shared sources and adoption

The [shared README](../../README.md) defines the clone-wide workflow. [Evo Auth](../../Evo_Auth/AGENTS.md), [Synapse HUD's rules](../../Synapse_HUD/.agents/skills/synapse-hud-rules/SKILL.md) and [Sieve Core](../../Sieve_Core/CLAUDE.md) document the existing branch/PR flow. Project differences in review staffing, record formats or tools do not remove those shared Git rules.

| Source rule | Active adoption here |
|---|---|
| Shared README: primary checkout stays on `main`; only fetch and fast-forward pull change it | Repository boundaries and Monorepo Git workflow; all branch work stays in a dedicated worktree |
| Shared README and Evo Auth/Synapse HUD: task branches start from current `origin/main` | Monorepo Git workflow; new branches use the existing remote and the project's prefix; existing work is preserved |
| Shared README: edit, commit and push within the worktree, then open a PR | Full local checkpoint and branch-to-PR sequence is now explicit; untracked files are not checkpoints |
| Evo Auth/Synapse HUD: scoped commits/PRs against `main`, lead-owned merge after review/checks | The lead merges approved finished work when ready without a further Owner prompt; use merge commits only, review the full outgoing scope and do not push directly to main |
| Shared README: merged branch/worktree cleanup, then shared checkout update | Only owned, fully merged work is eligible for authorized cleanup; shared checkout moves with `pull --ff-only` |
| Shared README: no private identifiers/secrets; existing pre-commit and message checks | Git professionalism rules plus explicit check of existing hook/pattern readiness; no bypass or claim that a skipped scan passed |
| Evo Auth/Synapse HUD/Capsuleer: Git issues, branches and PRs; shared staged records | Existing canonical PRD editor and validators; Git supplies implementation history and authorized remote tracking; no duplicate manual progress logs |
| Shared [implementation guidance](../../Evo_Auth/.agents/skills/implementation/SKILL.md) | Project-only scope, current instructions, delegated ordinary choices, preserved configurable settings, cause fixes and usable results |
| Evo Auth/Synapse HUD: hidden development processes | Tools/tests stay headless without extra consoles or windows unless a visible run is requested; user-requested terminal and visual workflows remain supported |
| Shared [review guidance](../../Evo_Auth/.agents/skills/reviewing/SKILL.md) | Review callers, state/order, bounds, trust/failure paths and evidence; proportionate review with honest attribution; no invented extra review stages |
| Shared [testing guidance](../../Evo_Auth/.agents/skills/testing-evaluating/SKILL.md) | Smallest relevant checks, fail-fast repair, actual consumer/use verification, known-pass/known-fail evidence-tool checks and explicit limits |
| Shared [schema guidance](../../Evo_Auth/.agents/skills/data-schemas/SKILL.md); accepted schema rules in Synapse HUD/Capsuleer | Owned versioned definitions, reusable templates, validated configurable behavior, current source revisions and actual-consumer valid/invalid checks; already adopted under BRN-0065/REQ-0011 |
| Shared [planning guidance](../../Evo_Auth/.agents/skills/prd-spec/SKILL.md) | Scoped approval, recorded decisions, stable IDs/revisions, downstream review and agreement-to-result verification; ordinary approved steps continue |
| Shared [workflow guidance](../../Evo_Auth/.agents/skills/workflow/SKILL.md) | Owner's authorized setup controls staffing/stages; keep actual task state visible, preserve unfinished work and act on actionable approved next steps |
| [E-Profiles instructions](../../E-Profiles/AGENTS.md) | Preserve original source identity; separate observation, rationale, inference and measured benefit; retain uncertainty and superseded evidence |
| Synapse HUD/Capsuleer instructions and published schema examples | Configurable behavior and reusable shapes remain schema/data driven; product-specific UI/compiler implementations are not copied |

The implementation, reviewing, testing, schema, planning and commit/PR child skill files compared across Evo Auth, Synapse HUD and Capsuleer are byte-identical. Evo Auth and Synapse HUD share the same workflow skill; Capsuleer's workflow differs in review roles and product screenshot tooling. The comparison does not treat those divergent staffing/tool details as universal requirements. Sibling skill files were inspected as reference material; their hooks and workflow runtime were not activated here.

## Preserved exceptions

| Source-specific practice | Applicable project decision |
|---|---|
| Mandatory builder/reviewer delegation, alternating reviewer loops, fixed lane counts and model presets | BRN-0044 and AGENTS.md require explicit delegation authorization; do the authorized work and proportionate self-review, identifying that limit honestly |
| E-Profiles always requires another reviewing agent | Relevant evidence discipline is adopted; its independent-review staffing requirement is not imported over this project's explicit delegation boundary |
| Mandatory repeated conversational read-backs and approval/Stop hooks | BRN-0044 excludes these; one approval covers agreed work, with new approval only for material scope/direction changes |
| Fixed development/runtime model rosters, TypeScript/Convex defaults, VM-only testing, capsule-only UI or project screenshot utilities | Keep the approved Python/local-provider MVP and configurable runtime choices; those are other projects' implementation/deployment constraints |
| Fleet/Sieve installation and automatic workflow gates | No installation or new enforcement is authorized; existing shared Git safeguards still apply |
| Ready repository merge versus release publication | Merge-on-ready is conditional on review/checks and belongs in the adopted completion workflow. It is not an unconditional publication exception. Releases/tags/packages remain separate; only actual Owner task holds override ordinary completion. The checkpoint interpretation excluding merge was an agent-introduced hold and is corrected |
| Reference commit identities and personal Git defaults | Attribute the actual executing model under ATTRIBUTION.md and use only an approved nonpersonal Git identity; do not copy a sibling identity |

## Observed readiness and verification

At comparison time the dedicated worktree was on a project branch tracking `origin/main`, the primary checkout was on `main`, and no Sieve_Harness files were tracked or committed. Existing `core.hooksPath` was `.githooks`, and the shared pre-commit/message scripts were present. The worktree had no `.public-content-patterns`; the inspected scanner explicitly skips in that condition. Configured hooks alone therefore did not establish an active public-content scan. Shared/private setup was not modified. Later checkpoint preparation is recorded separately in [the review proposal](checkpoint-review.md).

The current checkout was subsequently refreshed to the newer monorepo base `6d00579852b7312904bc3e7fff6492a9d1a6538c`. Its [publication instructions](../../docs/publication.md) and checker support inherited primary-checkout patterns. The current worktree loads ten active patterns despite having no local pattern file; the previous skip inference does not apply to this version. The root README SHA-256 is now `d8a9347ce6fdb6d08abeb6a1340493b1f6018b309790bcf902ce8cd877929202`, and checker SHA-256 is `a47fd4c2e90759ffac8de71568cbc0953971eb442712ee0921966968f2ef1338`. Shared files were not edited. Recheck active sources after a base change instead of treating an earlier comparison as permanent adoption proof.

The inspected [workflow merge section](../../Evo_Auth/.agents/skills/workflow/SKILL.md) explicitly assigns ready merges to the lead without another Owner request. The local crosswalk previously misclassified that conditional completion rule as an unconditional action and introduced an additional permission hold. That omission is corrected in AGENTS.md and BRN-0074; review/checks still apply, and independent review is not claimed where delegation was not authorized.

Instruction inspection verifies that each adopted row is represented, explicit exclusions remain intact, CLAUDE.md still imports AGENTS.md, and no source requires an agent to rediscover already adopted policy. Record and planning validators check the corresponding permanent items and dependency revisions. These are documentation/configuration observations; no commit, push, PR, merge, cleanup or new runtime test is claimed. Historical migration/repository-review reports describe their original snapshots and did not establish full rule adoption.

Source content fingerprints at comparison time:

| Source | SHA-256 |
|---|---|
| Shared README | `146370eeadcbc6b0b6a8708991a78465aa72d999ac421d8ac3eeba8fb597e36b` |
| Evo Auth AGENTS.md | `1272a24edaab5967c6163f6bd09e95a3bb0f2d284144c7b6d6614d3b6f70a7f6` |
| Synapse HUD AGENTS.md | `28c04b88b873eb708249005fd0d647f5247373eba430fcca5058ae5cb8762b19` |
| Capsuleer AGENTS.md | `608ebc4a9875c512ebb55baafd9b3dbf0caf3ce7af1b8d9d0f3c486badee16e5` |
| E-Profiles AGENTS.md | `b8c031864e3199593da18a88808858022bf789c6b3a0e14627367df50fbc8b08` |
| Sieve Core CLAUDE.md | `175995e88c2ca87ebf89a93937be822e8bb0498cd6e4ae37c5ad7dd0eb0e1491` |
