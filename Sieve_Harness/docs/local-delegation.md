# Local development delegation

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0087 authorizes the configured local model through this project's own harness for suitable project work, including work on the harness. REQ-0020, ARC-0009 and IMP-0018 define the first operational pilot. This authorization allows the lead to delegate without asking again for each ordinary task. Material scope, privacy, cost and irreversible behavior still follow the shared rules.

## Operating boundary

Keep the model, high reasoning setting, endpoint, credentials, workspace, context budget and tool choices in private validated runtime configuration. Use the [native task workflow](supervised-development.md): `python3 -B -m sieve_harness.development run --task PRIVATE_TASK --config PRIVATE_CONFIG --output-dir PRIVATE_RESULT`. Its status and separate evaluation consumers link the task, attempt, journal, observed artifact and protected checks. The original prompt/session CLI remains available. Resume only an unfinished matching attempt intentionally; closed attempts require a new identity. Do not substitute another agent host when evaluating this harness.

Use a dedicated task branch in a worktree, preserve shared main, and state owned paths and finish conditions in the brief. The lead and worker must not edit concurrently in the same workspace. A separate worktree isolates repository changes; it is not an operating-system security sandbox. Command tools run with host permissions. Start unfamiliar work with read-only tools and add mutation/commands only when the task and observed suitability justify them. No recursive delegation or automatic cloud fallback is authorized.

Monitor the foreground process and authoritative JSONL journal. Inspect requested/dispatched provider bodies, tool attempts/results, interruptions and the final result. Preserve private journals and artifacts until manual deletion. Stop only owned processes; inspect uncertain effects before retrying. The lead independently checks findings, edits and relevant tests before integration, and completes the normal PR, merge and cleanup workflow. The current CLI provides one active turn per process; this procedure does not implement built-in multi-agent streams or a T3 provider adapter.

## First pilot

The original pilot was a read-only review of a real harness failure path and its tests, producing source-supported findings and a proposed focused regression. Its tool selection and finite experimental settings are historical evidence, not standing limits or a required repeat before every task. The lead verifies findings and chooses task-specific file/tool ownership before assigning implementation. Repository instructions are delivered through the configured trusted source resolver.

The service advertises a 196608-token context window. The initial pilot used a serialized-byte estimator, which did not establish a model-token budget. BRN-0091 corrects that policy through opt-in provider-managed v3 configuration; [budget evidence](provider-managed-budgets.md) records the counting mismatch, null policies, service-driven compaction and current worker settings. High reasoning must appear in the exact dispatched request; acceptance of that field does not independently prove how the server allocates internal reasoning. Full-window usability remains unverified.

Record completion, failure, latency, provider usage, tool outcomes, context size and lead intervention from the actual run. A successful pilot establishes suitability only for the exercised task. Do not claim broad reliability, subscription savings or optimal budgets without comparison evidence.

## Current evidence

The initial [pilot acceptance](local-delegation-acceptance.md) retains its failed search attempt, guided retry and verified provider-error fix. Later [scorecard acceptance](scorecard-acceptance.md) records a local-worker reader contribution followed by lead correction, projection/CLI and independent checks. These are bounded observations, not broad worker-reliability or savings claims.

The current private worker uses counted proactive v5, high reasoning and unset model output/request-count/transport policies. Its enabled capabilities are file tools; commands remain disabled. `auto_compact` and timing are true, with service-derived capacity, observed-demand headroom and two recent complete exchanges. Diagnostics remain opt-in. Root and project instructions are delivered from configured trusted roots; exact first requests and dispatch digests were checked in the three native implementation runs. [Proactive acceptance](proactive-compaction.md) retains historical v4 behavior. The replaceable counter supports the validated service build; rejection recovery remains a fallback. Private profiles and service capacity are not shared model rosters or a built-in multi-agent scheduler.

V5 corrects the earlier single-prompt boundary gap by grouping completed assistant/tool exchanges while retaining original user instructions, corrections and unfinished work. [Milestone acceptance](supervised-development-acceptance.md) records controlled repeated live compaction/correction/restart separately from normal-profile work. Three real harness repairs were worker-authored and accepted through protected checks; setup/test repairs and the original lead-heavy staffing deviation remain explicit. Broader reliability and subscription savings are unproven. BRN-0095 now authorizes matched real-project evaluation of source-discovery and intervention friction before expanding demonstrated task classes; its search-enabled arm changes only existing file-tool availability.
