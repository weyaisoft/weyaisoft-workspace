# Read-only journal scorecard

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0090 selects this implementation slice after Owner accepted the metrics and timer/detection direction. REQ-0023/ARC-0012 define its scope; IMP-0022 and TST-0009 track implementation and checks. The implemented consumer and evidence are in [scorecard acceptance](scorecard-acceptance.md). BRN-0091 separately approves the corrective provider-managed budget prerequisite; support for its additive v3 journal payloads does not add timer or detector scope.

## Outcome and interface

The implemented command is `python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --format text` or `--format json`. Both render the same validated report without opening a runtime, contacting a model or changing history. This is a standalone consumer, not an automatic hook or runtime tool. The scope and acceptance criteria below describe the delivered slice; [acceptance](scorecard-acceptance.md) distinguishes actual verification from unimplemented following stages.

The slice establishes a safe evidence reader and report contract for later timers and automatic findings. It is preferable to starting with heuristic warnings because existing usage/outcome/coverage facts already answer useful questions, while missing timing and lineage must be visible rather than guessed.

## Scope

- Validate and read current v1–v4 journal envelopes and payload references with existing Contracts and strict JSON behavior. Capture a declared per-segment byte cutoff, process complete records in that prefix and retain source identity/cutoff/digest references. Do not claim an atomic snapshot across independently growing files.
- Count session/turn observations, requested/dispatched/responded requests and unresolved requests. Keep main-turn and summary work distinguishable without removing summary work from totals. Existing journals lack explicit request failure/cancellation terminals; do not infer them from a missing response or a failed turn.
- Report provider-supplied input/output/cache/reasoning usage where supported, alongside missing/invalid observation counts and mapping revision. Known zero differs from absent data; component counts must not be double-counted. Preserve raw usage in its existing source, not a duplicate report payload.
- Correlate tools by existing call/attempt identities and source references. Show outcomes, partial/truncated coverage and tool/manifest revision. Count distinct attempts separately from repeated provider aliases; retain orphan/incomplete evidence instead of assigning it to a convenient prior call.
- Report existing compaction boundaries and serialized request bytes with their true units. Monotonic execution time, independent task acceptance, intervention effort, general task lineage and cleanup status stay unavailable when not recorded. Any UTC lifecycle range is explicitly approximate and includes idle/offline time; it is not execution latency.
- Produce a local text/JSON report with no raw prompts, tool output, credential/configuration content or free-form failure text copied into it. Use source references and safe structural diagnostics. No automatic publication, export or retention change is introduced.

Use a new owned versioned report contract at `templates/schemas/metrics-report.schema.json`, referencing existing event/source definitions. A minimal synthetic `templates/metrics-report.example.json` should scaffold that contract. Keep metric units, basis, denominator/availability and definition revision explicit. Do not add a metric-expression language, registry service, generator, database or dependency.

## Reader and failure boundary

The current Journal constructor creates/locks writer state and can append recovery events. The report reader must not instantiate it, create files, take the exclusive writer lock, repair a partial tail, run hooks or import provider/tool implementations. Reading a session with an active writer must remain possible.

Deduplicate identical event identities and reject conflicting identities, invalid complete records, inconsistent source identity or unsupported contracts clearly. A trailing incomplete record is reported as incomplete evidence and excluded from completed-event counts; it is not repaired. Respect existing explicit recovery boundaries. Detect source truncation/replacement/inconsistency where observed rather than presenting a clean complete report. An incomplete request/tool operation remains unknown; a later restart observation does not supply its original finish time.

No new timers, automatic findings, baseline comparator, resource sampler, live warnings, runtime configuration version or daemon belongs in this slice. Existing published schemas and v1/v2 behavior stay immutable.

## Acceptance through actual consumers

1. Execute the real CLI in text and JSON modes against synthetic valid v1/v2/v3 sessions. Validate the JSON against the owned contract and confirm text/JSON agree on counts and availability. Invalid arguments or records return useful errors without echoing raw content.
2. Verify known passing/failing cases: zero versus missing/invalid usage, successful versus cancelled/unknown tool attempts, summary versus main requests, repeated provider IDs, orphan results, exact duplicates and conflicting duplicates. Totals include failed work rather than only completed turns.
3. Prove read-only behavior: closed source file names/bytes stay identical; no writer lock/recovery/output files are created; a held runtime writer lock does not block the reader. Exercise a growing journal with a partial tail and a declared prefix cutoff through the CLI.
4. Exercise restart/recovery and incomplete operations without replay, fabricated completion time or invented task success. Unsupported/corrupt complete records must not produce a clean-looking scorecard. Unknown measurements remain distinct from zero.
5. Check privacy and isolation using synthetic sentinel content and import/process probes. Reading stats must not invoke model, tool, hook or optional detector code, and must not copy raw payload text to either output or errors.
6. Read retained local-worker journals without modification and independently cross-check their request/response/tool/coverage counts and usage availability. Record actual report overhead and limits without setting an arbitrary performance cap or claiming diagnostic benefit.

Run the new scorecard checks, affected existing contract/read-history checks and canonical/progress checks relevant to the changed files. No full product suite or new live-model benchmark is needed merely to read existing evidence. The acceptance record must distinguish synthetic consumer tests from retained-live-history reporting.

## Implementation ownership and following slices

The lead owns the report contract, source/privacy boundaries and independent acceptance. Delegate suitable reader/projection implementation and focused test work to the already authorized local worker through this harness, with explicit file ownership and isolated sequential writes. Review the exact diff, verify known pass/fail cases and complete ordinary integration/cleanup. Do not rely on the worker's claim that its tests passed.

This slice is complete under IMP-0022/TST-0009 and merged through PR 11. The lead reviewed and rewrote the initial local-worker reader and implemented projection/CLI with independent checks, as recorded in acceptance. The later [supervised-development increment](supervised-development.md) supplies monotonic observations, request terminals, advisory patterns and explicit correctness comparison in report v2. Report v1 remains the default compatibility view. Live in-flight notices and expensive resource attribution remain separately staged. Do not repeat the completed reader/CLI task as the next implementation.
