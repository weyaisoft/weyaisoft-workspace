# Local development delegation

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0087 authorizes the configured local model through this project's own harness for suitable project work, including work on the harness. REQ-0020, ARC-0009 and IMP-0018 define the first operational pilot. This authorization allows the lead to delegate without asking again for each ordinary task. Material scope, privacy, cost and irreversible behavior still follow the shared rules.

## Operating boundary

Keep the model, high reasoning setting, endpoint, credentials, workspace, context budget and tool choices in private validated runtime configuration. Start the worker with `python3 -B -m sieve_harness --config PRIVATE_CONFIG --prompt TASK`; use `--session SESSION_ID` only for an intentional continuation. Do not substitute another agent host when evaluating this harness.

Use a dedicated task branch in a worktree, preserve shared main, and state owned paths and finish conditions in the brief. The lead and worker must not edit concurrently in the same workspace. A separate worktree isolates repository changes; it is not an operating-system security sandbox. Command tools run with host permissions. Start unfamiliar work with read-only tools and add mutation/commands only when the task and observed suitability justify them. No recursive delegation or automatic cloud fallback is authorized.

Monitor the foreground process and authoritative JSONL journal. Inspect requested/dispatched provider bodies, tool attempts/results, interruptions and the final result. Preserve private journals and artifacts until manual deletion. Stop only owned processes; inspect uncertain effects before retrying. The lead independently checks findings, edits and relevant tests before integration, and completes the normal PR, merge and cleanup workflow. The current CLI provides one active turn per process; this procedure does not implement built-in multi-agent streams or a T3 provider adapter.

## First pilot

The first task is a read-only review of a real harness failure path and its tests, producing source-supported findings and a proposed focused regression. File reads, search and metadata discovery are available; writes and commands are disabled. The lead verifies returned claims against source and existing checks before assigning implementation. Repository instructions are delivered through the configured trusted source resolver.

The service advertises a 196608-token context window. The initial pilot used a serialized-byte estimator, which did not establish a model-token budget. BRN-0091 corrects that policy through opt-in provider-managed v3 configuration; [budget evidence](provider-managed-budgets.md) records the counting mismatch, null policies, service-driven compaction and current worker settings. High reasoning must appear in the exact dispatched request; acceptance of that field does not independently prove how the server allocates internal reasoning. Full-window usability remains unverified.

Record completion, failure, latency, provider usage, tool outcomes, context size and lead intervention from the actual run. A successful pilot establishes suitability only for the exercised task. Do not claim broad reliability, subscription savings or optimal budgets without comparison evidence.

## Current evidence

Provider model/capacity discovery succeeded. The first read-only run exhausted its request budget after repeated partial searches; a retry with measured workspace coverage and exact source paths completed. The lead independently reproduced the reported provider response-shape failure. A subsequent worker edited only the provider and focused regression, with commands disabled. The regression fails against the old provider and passes with the fix; two affected existing HTTP tests also pass. [Acceptance](local-delegation-acceptance.md) retains failures, measured usage, limits and suitable next task classes. No shared model roster or new orchestration framework is introduced.
