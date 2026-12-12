# Sieve Harness — repository instructions

Authorship metadata: see `ATTRIBUTION.md`.

## Efficiency

- Complete the authorized task with focused reasoning, concise communication and the smallest useful tool output. Preserve correctness, evidence and required verification.
- Search narrowly, read only relevant material and reuse current findings. Reread when changes or uncertainty make it necessary.
- Batch independent searches and reads; parallelize independent work when supported. Keep dependent operations and edits sequential. Delegation still requires an explicit request.
- Start with the smallest meaningful check or experiment and fail fast. Broaden only when results or changed scope warrant it; repeat passed checks only when new changes invalidate them.
- Stop investigating when the available evidence resolves the task. Record remaining uncertainty without claiming unmeasured benefit.

## Purpose and scope

- Build a small, extensible harness from demonstrated user benefit. Existing Sieve implementations are reference material; their rules, hooks and feature defaults are not automatically adopted here.
- Read `docs/project-state.md` and the shared `../README.md` sections on public content, clone workflow and hooks at session start and after compaction. Read `docs/monorepo-rules.md` for adopted sibling guidance and explicit exceptions; do not treat an omitted local copy as absence of a shared rule. Consult only audit sections relevant to the current task.
- Keep canonical planning in `PRD/brainstorm.json`, `PRD/prd.json`, `PRD/architecture.json` and `PRD/implementation.json`. Resolve substantive open choices and obtain approval of the relevant current revisions before implementation. One decision may approve the agreed set; ordinary steps within the approved plan do not require fresh confirmation.

## Working with Owner

- Keep answers and progress updates brief, plain and factual. Put supporting detail in repository records when needed.
- During ongoing work or planning, end substantive replies with the concrete recommended next step, or the specific decision or blocker needed to advance. Continue actionable work already authorized instead of stopping to offer it. Do not end with only a status recap or a generic offer to continue. Do not invent follow-up work or force a question when the task is complete, Owner pauses, or only a direct answer is needed.
- Get approval for a new direction or material scope change before implementation. One clear approval covers the agreed work and its verification; do not demand repeated confirmations for routine steps.
- Resolve ordinary implementation choices within approved scope. Ask when a missing decision materially changes the outcome.
- Treat established modern harness capabilities with clear relevance as expected design requirements without demanding an immediate use case. Prepare their shared schema contracts and extension points in the foundation; phase runtime implementations separately. Ask about material behavior, cost, privacy or scope choices rather than whether an expected capability should exist. Keep this preparation explicit in planning and preserve disabled-feature isolation.
- Respect pauses and corrections immediately. Preserve unfinished approved work in the project state.

## Keep planning records current

- Update the affected planning documents in the same turn whenever decisions, scope, constraints, evidence or open questions change. Do not defer updates until implementation or record conversation excerpts.
- Use the staged PRD records for ideas/questions, requirements, architecture and implementation/checks respectively. Record durable engineering choices in `decisions.json` and verified traps in `pitfalls.json`; avoid duplicate progress logs. Keep `docs/project-state.md` as a short consistent current-state summary. Historical files under `docs/archive/` are evidence, not active instructions or plans.
- Preserve permanent IDs, item revision history, dependency links and evidence. Review downstream effects when an upstream item changes; acknowledge only the upstream revision actually reviewed. A link to a draft does not approve it. Read the relevant current records before substantive work and after compaction.
- Follow `PRD/README.md` for the existing shared editor and validators. The initial approved migration uses file-editing tools; subsequent canonical JSON record changes use the shared editor with `--root .` from this project. This is a narrow exception to the file-editing rule, not authorization to edit sibling projects or install Fleet. Inspect proposed changes and validate the affected records.
- Record approval only when Owner has actually given it, against the agreed content revision. A material change to direction, scope or acceptance criteria needs approval before the affected implementation; routine progress updates and editorial corrections do not require fresh confirmation.
- Before ending substantive work, record completed work, evidence, remaining questions and the next unfinished step as applicable. Do not mark a step complete without verification or silently drop unresolved work. Keep updates concise and technical.

## Schema and template driven development

- Define data, configuration, records and public module/event contracts through owned, versioned schemas with one authoritative definition and location. Code implements reusable capabilities; configurable choices and supported behavior selections come from validated data.
- Before creating a new record, hook, module or configurable surface, inspect the existing schemas and maintained templates. Reuse or extend the applicable contract and template instead of making a one-off shape. Maintain a minimal reusable template when a recurring pattern needs one.
- Templates provide scaffolding and reference the authoritative contracts; they must not become competing schema definitions. Derive generated types, validators and documentation from the same definition where used. Do not introduce a general-purpose generator or template engine without a demonstrated need and approved scope.
- Version contract changes, retain history and document compatibility or migration effects. Keep published contract revisions immutable. Support schema bounds with evidence and record the rationale for defaults; do not invent arbitrary limits to make a check pass.
- Verify behavior through the actual consumer: a valid changed setting takes effect, invalid input is rejected with a useful error, and schema/template changes do not silently diverge from their consumers. Schema validity alone does not prove the feature works.
- Keep reusable state and evidence in the schema records or storage their consumers read, with source identity and uncertainty preserved. Follow the repository's privacy boundaries for private runtime state, credentials and machine configuration.
- Keep mutable provider, model and environment choices in configuration. This policy does not import another project's framework, model roster, release workflow or automatic enforcement hooks.

## Engineering and verification

- Keep the runtime small. Features use explicit public module contracts and own their configuration, state and dependencies. Disabled features must not load or run.
- Initial continuity features must not impose approval holds, tool vetoes or completion/commit/merge gates. Enforcement is a separate, explicitly approved direction.
- Preserve source identity, current revisions and uncertainty. A summary or agent claim is not original evidence; a later explicit Owner decision supersedes an earlier one.
- Distinguish observed behavior from inference, use from measured benefit, and current evidence from historical or superseded evidence. Keep untested and inconclusive outcomes explicit; schema validity alone does not establish effectiveness.
- Prove behavior at the actual host boundary. Writing context does not establish delivery, and delivery does not establish that the agent acted on it.
- Fix causes rather than weakening checks. For measured failures, distinguish implementation, source/label, extraction and experiment-design errors. Use unseen cases when claiming general improvement.
- Before handoff, review changed behavior through its callers, state transitions, input bounds, trust boundaries and failure paths. Keep review proportional; this does not authorize additional agents or review stages.
- Check evidence-producing tools against known passing and failing cases before trusting their verdicts. Inspect rendered changes on the actual consuming view before claiming visual correctness.
- State what was actually checked. Separate historical results, replay/fixture results and live behavior. Report latency, context volume and user friction as well as correctness where relevant.
- Use file-editing tools for edits. Keep changes scoped and preserve unrelated user work.
- Keep development tools and tests headless without opening extra consoles or windows unless Owner requests a visible run. Preserve user-requested terminal and visual workflows.

## Repository boundaries

- Follow the monorepo's shared-checkout policy: branch work takes place in a dedicated worktree. Keep the shared checkout on `main`; do not commit or switch branches there.
- Limit this project's changes to `Sieve_Harness/`. Do not change another project, shared configuration, hooks, processes or root documentation without separately approved scope. Preserve other active branches and worktrees.
- Keep credentials, personal machine configuration and runtime state out of Git and logs. Use synthetic fixtures; ignore files are not a substitute for reviewing what is committed.
- No force-push, history rewrite, destructive cleanup or publication without explicit authorization. A request to initialize Git does not authorize a remote, push or release.
- Do not install the old Sieve hooks or add automatic workflow enforcement. Do not copy project-specific model rosters, agent quotas or commit identities from reference projects.
- Delegation requires an explicit request. Keep any authorized work visible and tracked.

## Monorepo Git workflow

- The shared `../README.md` owns clone-wide Git and public-content rules. This project adopts its full worktree, branch, commit, push, pull-request and shared-checkout update workflow. Relevant sibling adaptations and sources are recorded in `docs/monorepo-rules.md`; project-specific differences do not cancel the shared rules.
- Approval of project work under this workflow covers ordinary completion through commit, push, review and merge when ready. The lead owns that completion; do not wait for another Owner prompt or add a fresh merge-permission hold. Preserve only an actual Owner-imposed task restriction, not a narrower boundary inferred by the agent. Releases, tags and package publication remain separate actions.
- After fetching or changing the checkout/base, check the active shared instructions and tool versions again where they changed. Historical comparison fingerprints and an earlier checkout's behavior are evidence for that snapshot, not proof of the current clone's rules or safeguards.
- Before Git work, check the current project directory, branch, worktree, staged paths, upstream and existing remote. Use this monorepo's existing `origin` and `main`; do not initialize a separate repository or add/change remotes to publish this folder.
- The primary checkout stays on `main`; only `git fetch` and `git pull --ff-only` may change it. Do not create/switch branches or commit there. Start new task branches from freshly fetched `origin/main` in dedicated worktrees, using `sieve-harness/<task>` names. Preserve existing worktrees and unfinished changes; a new session does not justify recreating or resetting them.
- For authorized commit work, make focused, reviewable checkpoints in the task worktree, changing only `Sieve_Harness/`. A worktree and untracked files are not Git checkpoints. Review all staged paths and the exact staged diff before each commit; leave unrelated work unstaged.
- Before an authorized push, inspect the complete outgoing commit range and the selected remote/base so another project's or checkout's commits are not published unnoticed. Push the task branch to `origin` with upstream tracking; open its PR against `main`, using a `Sieve_Harness: <summary>` title and factual scope, verification and limitations. Do not push changes directly to `main`.
- Reuse verified repository access before declaring an authentication blocker. The established route uses existing SSH authentication for pushing and an authenticated GitHub integration for PR operations; the GitHub CLI is also authorized and installed. A connector failure does not establish that GitHub credentials are missing or invalid. Check the actual boundary and the existing supplied credential integration before requesting another token. Do not persist a remote/configuration change merely to select a working transport.
- Before merging, review the complete PR and changed consumers, resolve blocking findings, verify the relevant checks and account for current `main`. Merge finished approved work once ready without a new Owner prompt. Use a merge commit, never squash or rebase. Do not claim independent review when only the executing agent reviewed its own work; the existing explicit delegation boundary still applies.
- After merging, complete normal owned branch/worktree cleanup and update the shared checkout with `git pull --ff-only`. Check ancestry, active uses and uncommitted work first; preserve active/dirty work and report an actual cleanup/update blocker. Do not force a divergent shared checkout forward, rewrite history or remove unrelated work.
- Respect existing monorepo hooks and public-content checks. Verify `core.hooksPath` and effective private patterns through the current checker: conventional worktrees inherit primary-checkout patterns and may add local patterns. Absence of a local pattern file alone does not establish a skipped scan. If no effective patterns load, the scan is skipped, not clean. Do not bypass checks, install Fleet or Sieve hooks, or alter shared configuration/hooks without separate scope.
- Use Git history for implementation history and project-prefixed issues/PRs for authorized remote tracking. Preserve canonical planning records and technical evidence; do not add duplicate hand-kept progress logs. A request to adopt these rules does not authorize creating remote issues or other publication.
- Distinguish an actual Owner restriction from the standing workflow and agent-authored proposals. Record the source and scope of a real restriction in `docs/project-state.md`; do not preserve an agent-invented approval hold as Owner policy or repeatedly reopen an authorized ordinary step. Creating a release, tag or package publication requires its own authorization.

## Git and GitHub professionalism

- Keep repository files, branch names, commit messages, issues, pull requests, reviews and release notes strictly relevant, factual and professional.
- Do not include personal information: names, personal handles, contact details, personal hostnames, private-network addresses, account/session identifiers or machine-local paths. Refer to people only as Owner or Author, as applicable.
- Do not include profanity, personal comments, conversational chatter, chat exports or transcripts. Do not quote Owner; express the relevant technical requirement neutrally.
- Do not add source/configuration comments or GitHub comments. Put necessary technical explanation in the relevant documentation or requested issue/PR description.
- Use concise technical commit and PR descriptions: the problem, resulting behavior, verification and material limitations. Omit conversation history, praise, complaints and agent narration.
- Cite technical source files, revisions and published evidence instead of copying conversations. Use portable repository links and synthetic examples; do not invent evidence to replace excluded material.
- Review the exact staged diff and proposed GitHub text before committing or publishing. Exclude restricted content; passing a scan does not replace that review.
- Keep standing instructions model-agnostic. Model choices belong in replaceable configuration; exact tested model/build identifiers belong in experiment evidence.
- Attribute additions to the actual executing model identified by the runtime, on behalf of Owner/Author. Never copy a model identity from repository instructions or earlier attribution. If the runtime does not identify the model, record that it is unavailable rather than guessing. Do not impersonate Owner or use personal names/emails or invented identities.
- Put attribution in document/artifact metadata and Git/GitHub authorship text, not source comments. For formats without suitable metadata, record attribution in accompanying documentation. Use only an approved nonpersonal identity for any Git email requirement; resolve it before the first commit.
