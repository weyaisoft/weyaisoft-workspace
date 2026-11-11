<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository policy: work

These sections remain mandatory repository instructions. “Here” and “this file” in retained clauses refer to AGENTS.md. Load this reference when its AGENTS.md trigger applies.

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
- Complete authorized work before the final update. Say plainly what is done, what was checked, and what is blocked; do not invent further work or ask for permission to do an obvious authorized step.
- Consider creative solutions when conventional approaches are insufficient. Keep experiments bounded, reversible where possible, and checked against the acceptance criteria.


## Git and GitHub workflow

- Use the repository URL, remote name, and default branch recorded in `memory.json`. Verify the actual Git configuration before publishing; keep repository-specific addresses out of this file.
- Work in a local checkout and use the shared remote for collaboration. Keep the default branch working; use short-lived, descriptive branches for substantive changes and pull requests to integrate them. Reuse the current task branch when continuing its work.
- Before starting a branch or integrating remote changes, inspect the working tree and fetch the remote. Start new work from the current remote default branch. Fast-forward the local default branch when possible; investigate divergence rather than resetting it or overwriting local work.
- Preserve unrelated changes. Review the diff and stage only files belonging to the task. Check for secrets, generated output, and scratch files before committing; retain safe environment examples and dependency lockfiles.
- Preserve existing Git hooks. Integrate the optional PRD checks without replacing the repository's hook chain; see `PRD/README.md`.
- Make focused commits with clear messages, written with the installed prose skill where available. Run checks appropriate to the change and review the staged diff before committing.
- Commit each finished logical unit. Push and open a pull request at meaningful checkpoints, a coherent body of work that's done and checked, not for every small change; follow the repository's recorded publishing authorization. Seats and sub-agents don't push; the lead does.
- Pull requests should describe the problem, resulting behavior, relevant validation, and any remaining limitations. Use draft status when work is incomplete. Respect configured checks and review requirements; do not claim branch protections or automation exist unless verified.
- Where publishing authorization permits it, merge once the required checks pass and review findings that affect real use are fixed; answer the rest in the thread rather than chasing them. After merging, refresh the local default branch and remove task branches only when their work is safely retained and they are no longer in use.
- Do not force-push, rewrite shared history, discard changes, change repository visibility, or bypass protections without explicit authorization. Prefer a new corrective commit for already published work.
- After a push, verify the intended remote branch matches the local commit. Report whether work is local, committed, pushed, or merged; these are separate states. A push or merge does not imply deployment.


## Skill creation and maintenance

- Use `skill-creator` when creating or updating a skill. Check existing skills first; extend an appropriate skill we maintain rather than creating an overlapping one.
- Create a skill when a recurring workflow, or one explicitly requested for reuse, needs non-obvious guidance, specialist context, or supporting tools that existing skills do not provide. Do not create skills for routine tasks or generic advice.
- Update a skill when a verified failure, changed tool or API, repeated workaround, or clarified requirement exposes a specific gap. Confirm the cause and make a focused correction; do not turn one unusual example into a universal rule.
- If reuse is uncertain, record the lesson in `patterns.json` first. Keep project facts in `memory.json`, durable choices in `decisions.json`, and repo-wide instructions here. Use `scripts/` for deterministic automation and `templates/` for reusable structures when guidance is not needed.
- Choose scope deliberately. Keep project-specific skills scoped to the repository using a supported discovery location; verify that location before creating one. Create or change global skills only when that broader scope is authorized. Honor authorization already given without asking again.
- Do not edit installed plugin caches as the maintained source of a skill. Use the supported customization mechanism or an authorized source copy, since plugin updates may replace cached files.
- Keep skill descriptions precise about when they apply. Include only useful instructions and supporting resources, preserve existing invocation settings unless a change is requested, and avoid duplicating guidance maintained elsewhere. Skills do not expand task permissions.
- Validate new or changed skills with the Skill Creator validator and run changed helper scripts against safe, representative inputs. For substantial behavioral changes, exercise realistic requests, including cases where the skill should not apply. Follow the fail-fast testing rules; structural validation alone does not prove useful behavior.
- Record the reason, affected skill path and scope, and verification in `changelog.json`. Keep unresolved skill work in the active task record, and remove obsolete guidance only after checking its references and intended use.


## Delegation

- Use parallel subagents when independent subtasks justify the coordination cost; add no arbitrary cap. Keep one owner for each file or shared resource, define acceptance checks, and review their results before integrating them.
- Tell each subagent not to spawn further agents. Stay within the tool's actual concurrency and resource limits.
- If `agents.json` and roadshow-progress are configured, run subagents by the roles they authorize (load its `sub-agents` skill first). Otherwise follow the host's configured delegation method; never invent model permissions. Use only the models and effort ranges that file authorises, starting at the low end of a role's range. Claude roles run as `roadshow-progress:<role>-<effort>` agent types; GPT roles run through the mod's Codex launcher on the ChatGPT login, falling back to the role's Claude type when Codex is out.
- Give each worktree agent a brief with `allow` paths and a checkable `done` line. Agents do not edit the tracking records, push or run the slow suites; the main session reviews, merges and records their results. Do not create separate user-visible chats for internal subtasks.
- InterChat coordination follows the `interchat-protocol` skill: mail, tasks, tickets, handoffs and GPU bookings go through its tools. Do not start GPU work without the project's documented booking authorization.
- Read the adopted team configuration in `memory.json` → `project.team`. Role workflows are `prd-lead`, `prd-developer`, `prd-reviewer` and `prd-qa`; do not assume a team exists or that this session is its lead.
- Delegation does not expand authorization. Give agents only the context and access needed, prevent conflicting edits, and stop redundant work.


## Operations and cleanup

- Keep unrelated services running during ordinary work. When a migration or restart is necessary and authorized, record the handoff and verify service health, persistent state, and data continuity afterward. Where the system requires a single writer, verify ownership or leases before resuming writes.
- During a repository or runtime move, inventory source, uncommitted changes, secrets, ignored runtime data, historical datasets, and process launch paths without exposing secret values. Verify the destination repository and recovery copy before retiring the old checkout. Update launch paths and documentation.
- Limit cleanup to identified obsolete project-owned files and processes. Check resolved absolute targets before recursive operations. Do not delete evidence, current secrets, historical datasets, or user files merely because Git ignores them.
