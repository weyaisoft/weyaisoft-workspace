# Scorecard implementation boundaries

Author: gpt-6.1-sol, on behalf of Owner/Author.

REQ-0023/ARC-0012 and docs/observability-first-slice.md own scope. The authoritative report shape and field semantics are in templates/schemas/metrics-report.schema.json; templates/metrics-report.example.json is scaffolding, not another schema. Do not edit published runtime schemas or the report contract during delegated implementation.

Status: the interfaces below are implemented and merged through PR 11. Imperative wording records the implementation constraints, not pending assignments. [Acceptance](scorecard-acceptance.md) owns the actual execution history; future timing/detection work must reuse these boundaries without presenting it as another unfinished scorecard task.

## Reader interface

Implement `read_session(session_dir, contracts=None)` in `sieve_harness/stats_reader.py`. It returns an internal object with `events`, `source` and `warnings`. Source is the report schema's source definition; events are validated, unique, ordered records. Internal raw events never go to CLI output. Define `StatsError` as a ValueError subclass with safe fixed diagnostic text. No source payload, file content, arbitrary exception text or private path should be interpolated into an error.

Open only regular `segment-NNNNNN.jsonl` files beneath the explicitly selected directory, read-only and without following entry symlinks or blocking on special files. Existing writer lock files are neither read nor opened. Capture the selected file list and each file's byte cutoff, parse complete newline-terminated records and record any excluded trailing bytes/digest. The prefix digest covers all cutoff bytes including partial tail. Source replacement, truncation or changed captured prefixes must fail clearly when observed; append growth beyond a cutoff is permitted. Per-file cutoffs are not an atomic cross-file snapshot.

Validate the existing event envelope and referenced payload with Contracts. Known event kinds consumed by projection must also use the corresponding runtime v1/v2/v3 payload definition; arbitrary supported schemas cannot be substituted to bypass their shape. Preserve one consistent journal/session/main-stream identity, increasing sequence, exact-identity duplicate handling and explicit recovery boundaries. A partial prior segment followed by nonempty later storage requires that later segment to begin with a matching recovery event including the partial-byte digest/count. Do not repair the tail or infer completion from recovery.

Duplicate identical event objects count once; conflicting identities fail. Sequence gaps and backwards UTC observations are warnings, not invented durations. Unsupported schemas/complete invalid records fail without a traceback or source text. A partial final record is reported, not parsed as complete JSON. Empty journal segments can produce an empty report; a missing directory or absent segments is an input error. Do not instantiate/import Journal, Runtime, providers, tools or hooks, create files, change permissions, acquire locks or add limits/dependencies.

## Projection and CLI interfaces

Implement `build_report(snapshot, contracts=None)` in `sieve_harness/stats_projection.py`, and `python -m sieve_harness.stats --session-dir PATH --format text|json` in `sieve_harness/stats.py`. Render one validated report; text must show the same full report information in readable sections. Labels/identifiers and structural references are permitted, raw prompt/tool/configuration/error text is not. Safe CLI failures return nonzero without a traceback. Preserve normal runtime CLI behavior; this is an explicit separate command.

Use existing request and attempt identities. Distinct provider aliases do not replace attempt IDs. Correlate terminal observations only to preceding matching operations, reject conflicting repeated operations/identity misuse clearly, and keep orphan observations explicit. A new turn start leaves an earlier unterminated turn unresolved. Turn closure on restart is not implied. Tool outcomes count terminal observations; requested attempts with no matching result contribute separately to unresolved counts. By-tool counts must reconcile with totals, including orphan observations under known tool evidence or an unknown category.

Preserve purpose for main, summary and assessment requests. Validate dispatch digests against matching recorded request bodies. Count every response's usage, including orphans, while retaining orphan warnings. Supported usage paths and total/availability rules come from the report contract. Nonnegative integers excluding booleans are valid counts; absent paths are missing and malformed containers/values are invalid. Unknown total is null; known reported zero is zero. Do not add component cached/reasoning counts to input/output totals. Source history remains the raw authority.

No monotonic latency, task acceptance, lead effort, cleanup result or general lineage is available from these existing events; the report explicitly lists these measurements as unavailable. Compaction cancellation is a subset of failed compaction observations. Do not guess causes from free-form error messages except the existing exact cancelled marker. No provider calls, hooks, automatic detectors, configuration mutation, external upload or optional dependencies are part of these interfaces.

## Delegated ownership and validation

The lead owns schemas/templates, tests/test_stats.py, canonical planning and acceptance/integration. A reader worker owns only stats_reader.py and tests/test_stats_reader.py; a following projection/CLI worker owns only stats_projection.py, stats.py and tests/test_stats_projection.py. No commands, Git, source comments or recursive delegation are enabled. Report unexecuted tests honestly. Use precise edits or complete writes only on explicitly owned files, and retain model-run journals outside Git. The lead runs checks and resolves review findings independently.

Actual execution used a local-worker reader contribution followed by a lead rewrite, independent tests and lead projection/CLI implementation. No second worker is claimed. See [acceptance](scorecard-acceptance.md) for retained failures and the separate budget correction.
