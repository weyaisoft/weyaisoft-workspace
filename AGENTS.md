<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 BRN-0006 REQ-0006 ARC-0006 IMP-0006 -->
# Repository instructions

## CRITICAL: features first (owner, 2026-11-04; overrides everything below where they disagree)

The work is CAS, owner's app shell, made of capsules: schemas and capsule documents make the UI. Progress is what
owner can open, see and use, not tickets merged.

- **Land features first.** Every ticket advances one requirement in `PRD/prd.yaml` towards its acceptance line, and
  lands something owner can see and use. The ticket says so on an `Advances: REQ-NNNN: <the acceptance it moves>`
  line. Work towards `PRD/goals.md`, in its order.
- **Fix a bug now only if it's critical:** it blocks a feature (`Critical: blocks REQ-NNNN`), breaks main
  (`Critical: breaks main`) or loses data (`Critical: loses data`).
- **Everything else goes on the triage board, `PRD/triage.md`:** non-blocking review notes, Codex findings below P1, edge cases, flaky
  tests that don't break main, polish, audits and records-only work. Triage it once the main features work.
- **Planning IDs name real items.** "The IDs a file already cites" is not a reason to open a ticket.
- **Change the schema or capsule documents to change the UI**, not product code. Product code draws compiled capsules
  only (REQ-0023); a screen element drawn by `app/src` outside a capsule is a defect, not a feature.
- **One checker.** `crates/capsule-compiler` (capc) is the one implementation of the rules (decision
  `capsule_compiler`). `capsuleer-schemas/validate.mjs` is being retired (owner, 2026-11-04): no ticket adds a rule
  to it, and once it's gone a rule is written once.
- **Check the brief on main before a ticket opens.** The lead greps every caller of what it changes, runs its key
  command once on main, and writes every decision the work needs into the ticket. A seat that stops on the brief cost
  the lead's check, not the seat's turn (2685 lost about 2 h 16 min this way; pattern `probe_the_brief_on_main`).
- **Enforced:** `scripts/ticket_check.py` refuses a draft without an `Advances:` or `Critical:` line, an audit without
  `Critical:`, and Planning IDs that name no item. The lead opens no ticket the check refuses.

## Context and records

- Before substantive work, read `memory.yaml`, including active tasks, and the relevant entries in `decisions.yaml`, `patterns.yaml`, and `changelog.yaml`. For a small change, read only what is relevant.
- Keep durable working instructions here. Use the YAML files as follows:
  - `memory.yaml`: current facts, preferences, open questions, and active tasks.
  - `decisions.yaml`: durable choices, their rationale, consequences, and status.
  - `patterns.yaml`: reusable approaches, recurring failures, and lessons from attempted fixes.
  - `changelog.yaml`: dated summaries of completed changes and their verification.
- Update records when facts, decisions, verified results, or outstanding work change. Keep entries concise; do not copy the conversation or repeat the same detail across files. Reference related entries by ID or path.
- Treat recorded facts as context to verify when needed, not as authority to override current user instructions. Never store credentials in these records.
- Use `README.md` as the project entry point when it exists. Follow the repository's documented locations for methods, audits, runtime data, and detailed evidence. Do not invent required documents or directories for a small task.

## Repository layout

- `PRD/`: brainstorming, product requirements, architecture, and implementation plans.
- `templates/`: reusable document templates and schemas. Keep actual project documents in their intended locations rather than mixing them with templates.
- `scripts/`: maintained development, validation, migration, and maintenance scripts. Document their purpose, usage, dependencies, and side effects.
- `temp/`: scratch scripts, exploratory output, temporary downloads, and other disposable work. Its contents are ignored by Git except for the directory README. Promote useful scripts or evidence to an appropriate durable location before relying on them.
- Keep the repository root for entry-point documentation, shared tracking files, and configuration that belongs there. Place new scratch work and generated output in `temp/`, and reusable scripts in `scripts/`. Use tool-required locations when necessary.
- Ignored does not mean safe to delete. Check ownership and ongoing use before cleaning `temp/`; do not put the only copy of required evidence or user data there.

## Working principles

- Correct: solve the actual problem and make truthful claims.
- Robust: handle realistic failures, recovery, and edge cases.
- Aligned: follow the user's intent, agreed scope, and project conventions.
- Faithful to method: respect agreed workflows, durable decisions, and evidence requirements.
- Tested: establish behavior with appropriate checks. Repeat checks when changes invalidate their evidence.
- Efficient: deliver the intended result with the least necessary work, code, and complexity. Do not quietly reduce scope.
- Secure: protect data, credentials, and permissions. Use least privilege and fail closed at security boundaries.
- Bounded: keep scope, ownership, resource use, and operational limits explicit. Avoid uncontrolled or open-ended work.

## Scope and autonomy

- Continue authorized, reversible work without repeated permission requests. Choose an obvious default when it stays within scope. Ask when a necessary choice is unresolved or an action exceeds the user's authorization.
- Downloads a requested task needs are already authorized: if completing it means downloading something (a library, an upstream file, a model, a fixture), download it without asking. Take it from the source the task points to or the project already uses, keep it in its own folder under `temp/` until checked, and say in one line what came from where. Seats without network access report the download as needed instead.
- Work within the repository and its documented runtime/output directories. Using a dependency, backend, or another project does not authorize changing that project's code, worktrees, builds, or services. Report reproducible integration failures and continue independent work within scope.
- Preserve established product rules and behavior. Do not introduce new gates, limits, automated actions, or policy changes as incidental fixes. Measurements remain observational unless the user authorizes using them to control behavior.
- Preserve current sessions, historical data, and audit records during maintenance. Resetting or discarding them requires authorization. Corrections must preserve the original evidence and explain what changed.
- Hard rule: never launch a terminal, console or window the user can see, whether from your own commands, from code you write, or from tools and services you set up. Start every child process hidden (`CREATE_NO_WINDOW` or `DETACHED_PROCESS` in code, `windowsHide: true` in Node, `-WindowStyle Hidden` for `Start-Process`, `STARTUPINFO` with `SW_HIDE` in Python). If something can't run hidden, launch it off-screen without focus (`STARTF_USEPOSITION` at -32000,-32000 with `SW_SHOWNOACTIVATE`, or minimised with `SW_SHOWMINNOACTIVE`) and say so. Long-running work runs as a background task; no `start` or `wt`. A window flashing up is a bug to trace to its process and fix.
- Never put credentials in logs, screenshots, documentation, Git history, or chat. Track `.env.example` with variable names and safe placeholders; ignore files containing actual environment secrets.
- If you commit to carrying out an action, do it before ending the turn or explain the concrete blocker. Do not stop at diagnosis when the requested fix can be completed within scope.
- End every substantive update with a concrete recommendation and a brief reason, so the user does not have to ask what to do next. Do not merely name the next open item. Complete already authorized work before suggesting further work; if no further action is warranted, say so rather than inventing a task.
- Consider creative solutions when conventional approaches are insufficient. Keep experiments bounded, reversible where possible, and checked against the acceptance criteria.

## Task tracking and completion

- Record substantive requested changes and unresolved commitments in `memory.yaml` under `active_tasks`. New messages usually add to or steer the active task; they do not erase it unless the user cancels or replaces it.
- Use task statuses `open`, `in_progress`, `blocked`, and `verified`. Each task should have a stable ID, a concrete outcome, an acceptance check, and references to evidence or blockers.
- A plan, code change, build, or deployment verifies only what it actually demonstrates. Mark the task verified when evidence meets its acceptance check. For a documentation-only task, reviewing the saved content may be sufficient.
- Before feature implementation for a release, complete its accepted PRD and architecture with user behavior, system boundaries, failure handling and acceptance checks. Use a bounded feasibility spike to resolve a specific uncertainty when needed, then revise the documents before building the product against them. Keep the implementation plan and trace links current as the design changes.
- A spike, prototype, or vertical slice proves only its stated scope. Do not call the first release complete until its accepted scope and linked checks pass in every required deployment profile and supported host. The first release must be useful through working capabilities and real data, not a façade of placeholders. Do not call the product finished when the first release ships; keep accepted later capabilities and unresolved work visible with their IDs and statuses. Change release scope explicitly through the planning revisions, not by relabelling a partial build.
- For substantive changes, record relevant evidence such as test results, API observations, screenshots, saved artifacts, or the process/deployment version tested. State unavailable checks plainly.
- Before the final update, compare the request with the task record. State what is verified and what remains. Do not describe unfinished work as ready.
- Report blockers with the evidence and next action needed to resolve them. Continue independent authorized work instead of repeating generic disclaimers.
- Move completed task outcomes into `changelog.yaml` and remove them from `active_tasks` once their useful context and evidence are retained. Keep durable decisions and reusable lessons in their designated files.

## Git and GitHub workflow

- Use the repository URL, remote name, and default branch recorded in `memory.yaml`. Verify the actual Git configuration before publishing; keep repository-specific addresses out of this file.
- Work in a local checkout and use the shared remote for collaboration. Keep the default branch working; use short-lived, descriptive branches for substantive changes and pull requests to integrate them. Reuse the current task branch when continuing its work.
- Before starting a branch or integrating remote changes, inspect the working tree and fetch the remote. Start new work from the current remote default branch. Fast-forward the local default branch when possible; investigate divergence rather than resetting it or overwriting local work.
- Preserve unrelated changes. Review the diff and stage only files belonging to the task. Check for secrets, generated output, and scratch files before committing; retain safe environment examples and dependency lockfiles.
- Keep the Git hooks on (`git config core.hooksPath .githooks`, see `PRD/README.md`) and never bypass them with `--no-verify`. If one refuses a commit or push, fix the cause.
- Make focused commits with clear messages, written with `unslop-commit` in Codex or the vendored `unslop` skill in Claude Code. Run checks appropriate to the change and review the staged diff before committing.
- Commit each finished logical unit. Push and open a pull request at meaningful checkpoints, a coherent body of work that's done and checked, not for every small change; don't ask first (decision `push_and_merge_without_asking`). Seats and sub-agents don't push; the lead does.
- Pull requests should describe the problem, resulting behavior, relevant validation, and any remaining limitations. Use draft status when work is incomplete. Respect configured checks and review requirements; do not claim branch protections or automation exist unless verified.
- Merge without asking once the required checks pass and review findings that affect real use are fixed; answer the rest in the thread rather than chasing them. Codex findings follow decision `codex_findings_to_backlog`: only a P1 that would corrupt data, leak a secret or break main blocks; every other Codex finding becomes a github-review ticket and the merge goes ahead. After merging, refresh the local default branch and remove task branches only when their work is safely retained and they are no longer in use.
- Do not force-push, rewrite shared history, discard changes, change repository visibility, or bypass protections without explicit authorization. Prefer a new corrective commit for already published work.
- After a push, verify the intended remote branch matches the local commit. Report whether work is local, committed, pushed, or merged; these are separate states. A push or merge does not imply deployment.

## Planning IDs, revisions, and traceability

- Follow `PRD/README.md` and the schemas in `templates/schemas/`. Every substantive planning item has a permanent ID, revision history, and explicit upstream links. Define it once in its owning PRD document. Preserve original brainstorm IDs through `origin_ids`; never encode changing hierarchy into IDs or reuse retired IDs.
- Before changing an upstream item, inspect its impact with `python scripts/validate_traceability.py --impact ID`. Update affected requirements, architecture, implementation, tests, and file mappings in the same change. A cascade requires review, not automatic product changes.
- Increase item revisions for contract, status, dependency, or evidence changes and append history. Increase document revisions when parsed document content changes. Review acknowledgements alone need not change item revisions. Update `reviewed_revision` only after inspecting the upstream change and recording a specific review note, including when no downstream change is needed.
- Map every tracked or new nonignored file in `PRD/traceability.yaml`. Use native `trace:` comments in comment-capable files and function/block annotations where different requirements share a file. Non-commentable formats and generated files need explicit mappings and reasons; generated files also identify their sources. Keep source, test, and original brainstorm links connected.
- After reviewing file changes and their mappings, run `python scripts/update_trace_hashes.py` to record their content hashes. Never use hash refresh or review-version updates to conceal an unexplained failure. Inspect the resulting diff.
- Before committing or declaring traceability work complete, fetch the base branch and run `python scripts/validate_traceability.py --base origin/main` using the documented validation environment. Run the fail-fast regression tests when the validator, schemas, or supporting scripts change. The `Traceability` PR check must pass before merge; verify whether GitHub actually enforces it and report any enforcement limitation.
- Draft ideas may lack implementation. Mark requirements implemented or verified only when the validator's stage-specific artifact and evidence rules are satisfied. Structural validation cannot prove semantic correctness; acceptance tests and review still establish behavior. Preserve retired records and original evidence.

## Skill creation and maintenance

- Use `skill-creator` when creating or updating a skill. Check existing skills first; extend an appropriate skill we maintain rather than creating an overlapping one.
- Create a skill when a recurring workflow, or one explicitly requested for reuse, needs non-obvious guidance, specialist context, or supporting tools that existing skills do not provide. Do not create skills for routine tasks or generic advice.
- Update a skill when a verified failure, changed tool or API, repeated workaround, or clarified requirement exposes a specific gap. Confirm the cause and make a focused correction; do not turn one unusual example into a universal rule.
- If reuse is uncertain, record the lesson in `patterns.yaml` first. Keep project facts in `memory.yaml`, durable choices in `decisions.yaml`, and repo-wide instructions here. Use `scripts/` for deterministic automation and `templates/` for reusable structures when guidance is not needed.
- Choose scope deliberately. Keep project-specific skills scoped to the repository using a supported discovery location; verify that location before creating one. Create or change global skills only when that broader scope is authorized. Honor authorization already given without asking again.
- Do not edit installed plugin caches as the maintained source of a skill. Use the supported customization mechanism or an authorized source copy, since plugin updates may replace cached files.
- Keep skill descriptions precise about when they apply. Include only useful instructions and supporting resources, preserve existing invocation settings unless a change is requested, and avoid duplicating guidance maintained elsewhere. Skills do not expand task permissions.
- Validate new or changed skills with the Skill Creator validator and run changed helper scripts against safe, representative inputs. For substantial behavioral changes, exercise realistic requests, including cases where the skill should not apply. Follow the fail-fast testing rules; structural validation alone does not prove useful behavior.
- Record the reason, affected skill path and scope, and verification in `changelog.yaml`. Keep unresolved skill work in the active task record, and remove obsolete guidance only after checking its references and intended use.

## Delegation

- Delegated work goes through InterChat by default: tickets and tasks to the team's seats, which are also the cap on how many run. Use agents-info sub-agents (roadshow-progress, `agents.json`) only when owner asks for them, and then within the number agents.json sets. Keep one owner for each file or shared resource, define acceptance checks, and review their results before integrating them.
- Tell each subagent not to spawn further agents. Stay within the tool's actual concurrency and resource limits.
- When owner asks for agents-info sub-agents, run them by role from `agents.json` through the roadshow-progress mod (its `sub-agents` skill has the steps). Use only the models and effort ranges that file authorises, starting at the low end of a role's range. Claude roles run as `roadshow-progress:<role>-<effort>` agent types; GPT roles run through the mod's Codex launcher on the ChatGPT login, falling back to the role's Claude type when Codex is out.
- Give each worktree agent a brief with `allow` paths and a checkable `done` line. Agents do not edit the tracking records, push or run the slow suites; the main session reviews, merges and records their results. Do not create separate user-visible chats for internal subtasks.
- InterChat coordination follows the `interchat-protocol` skill: mail, tasks, tickets, handoffs and GPU bookings go through its tools. This project books no GPU work unless `memory.yaml` records otherwise.
- Capsuleer's InterChat team works by role: each role's workflow is a skill in this repo. Seats read theirs by path: `.agents/skills/capsuleer-developer`, `capsuleer-reviewer` and `capsuleer-qa`, plus `capsuleer-seat-basics` for the traps every seat hits. The lead uses `.claude/skills/capsuleer-lead`, and `capsuleer-team-ops` for seats, roles and stalled stages. `memory.yaml` → `interchat` lists the members, models and fallbacks. Change a role's workflow in its skill (with `skill-creator`), not in a seat's brief.
- Delegation does not expand authorization. Give agents only the context and access needed, prevent conflicting edits, and stop redundant work.

## Evidence and data integrity

- Record enough inputs, configuration, versions, and timestamps to reproduce significant measurements or calculations. Identify missing inputs explicitly; do not substitute later observations and present them as original evidence.
- Check facts twice, speak them once: before any update, record, document, PR description or stage result goes out, list its concrete facts (dates, ages, counts, versions, IDs, durations, statuses, numbers) and match each to where it was seen in this session. Work out derived facts (ages, differences, totals) from those sources, never from memory or a nearby value. Check the final text a second time just before sending. Cut or mark "unverified" anything that can't be matched.
- Distinguish modeled, simulated, and directly observed results. A check at one point in time does not prove later behavior. State coverage, approximation methods, and unavailable checks.
- Missing evidence means unknown, not success or failure. Apply retrospective corrections consistently and retain an audit trail linking the original result to the correction.
- For accounting or aggregate data, reconcile components before reporting totals. Preserve losses and exceptional states; avoid double-counting costs or treating corrections as gains.
- Do not fill historical gaps with invented observations. Label estimates and interpolation, reconstruct from retained inputs when possible, and expose remaining coverage gaps.
- Do not present simulations, selectively edited histories, or hindsight results as demonstrated production performance. Explain material limitations and track the work needed to resolve them.

## Interface and writing

- Apply the installed `unslop` skill to user-facing prose. Keep visible copy short and specific. Put longer explanations behind working help controls, while keeping errors, current status, and action-blocking rules visible.
- Follow existing layout, spacing, typography, and colour conventions. Group related form fields, align labels and units, and make actions predictable. Reuse shared fields and settings forms.
- Avoid displaying duplicate controls or metrics that serve the same purpose on the same screen.
- Modals must fit the viewport, scroll content without hiding actions, have a clear title and close control, preserve edits during live refresh, and work at supported desktop and narrow/mobile widths.
- Field-help icons must be accessible buttons. Verify keyboard focus, click/tap, and hover where supported. Keep explanations legible, within the viewport, above dialogs, and accessibly associated with their fields. A `title` attribute alone is insufficient.
- Use visible labels and units, accessible icon names, sensible tab order, and focus return. Modal dialogs need focus containment and Escape-to-close behavior, with an explicit way to handle unsaved changes. Do not rely on colour alone to convey identity or state.
- Check changed UI in a real browser, covering applicable default, validation, loading, saved, and error states. Capture the changed layout after checking it. If browser access is unavailable, record that limitation; a build does not establish visual or interaction correctness.
- Follow the locale preferences recorded in `memory.yaml` and existing product conventions. Label currencies, units, conversion dates, and timezones. Preserve source values and unambiguous timestamps in exports.

## Verification and research

- Stop a test run at its first failure using the runner's fail-fast option. If a long run has no such option, monitor its output and stop it when a check fails. Fix the cause, rerun the failing check, and only then run relevant wider checks.
- Pick tests by impact analysis: follow what depends on the changed code (imports, call graph, `cargo test -p`, `--findRelatedTests`) and run the tests that cover it; widen to the full suite for shared core, build, schema or test-infrastructure changes, or when impact can't be traced. Report what the analysis found, what ran and why the rest didn't.
- Start with the quickest useful check. Keep tests scoped to the affected behavior and dependencies; avoid duplicate tests and checks that merely repeat the implementation. Do not rerun an unrelated full suite without a reason. Run mandatory repository gates even when they are broader.
- Exception: a gate may explicitly require the complete failure list, such as a release report. State when using that exception.
- Verify meaningful invariants and representative edge cases for calculations and state transitions. Verify UI interactions in-browser. Complete required checks before deployment.
- When uncertainty could materially affect the approach, consult repository evidence and authoritative documentation before repeatedly guessing. Use online research for unfamiliar methods or current external facts; never include secrets or private project data in searches.
- During complex work, track attempted approaches, failures, and supporting evidence in the active task. Consult those records before retrying an approach. Move reusable lessons into `patterns.yaml`; do not preserve a full trial-and-error transcript.

## Operations and cleanup

- Keep unrelated services running during ordinary work. When a migration or restart is necessary and authorized, record the handoff and verify service health, persistent state, and data continuity afterward. Where the system requires a single writer, verify ownership or leases before resuming writes.
- During a repository or runtime move, inventory source, uncommitted changes, secrets, ignored runtime data, historical datasets, and process launch paths without exposing secret values. Verify the destination repository and recovery copy before retiring the old checkout. Update launch paths and documentation.
- Limit cleanup to identified obsolete project-owned files and processes. Check resolved absolute targets before recursive operations. Do not delete evidence, current secrets, historical datasets, or user files merely because Git ignores them.
