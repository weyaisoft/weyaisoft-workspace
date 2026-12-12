# Hook foundations — draft

Author: GPT-6.1 Sol, on behalf of Owner/Author.

The approved MVP now implements internal asynchronous and external JSON hooks using the owned [runtime schema](../templates/schemas/runtime.schema.json) and [registration templates](../templates/hooks/). See [runtime semantics](mvp.md) and [executed evidence](mvp-acceptance.md). The richer contract below remains a design proposal where it extends that implemented subset; it is not a second authoritative schema.

## Shared contract

Use the native lifecycle event and source-reference contracts from [transcript-contract.md](transcript-contract.md). Transport must not redefine actor, provenance, ordering or event identity. Separate subscription identity, event occurrence identity and invocation/attempt identity so retries and multiple subscribers cannot appear as new human input.

Both execution modes implement the same declared capability: an observer receives an event and returns an acknowledgement/outcome; a selected result provider returns a typed proposal through its own contract. Observers do not mutate journal state, veto tools or impose approval holds. The runtime validates and commits provider proposals. Hook output is attributed to its producer and does not become an Owner instruction.

| Definition owned by the hook schemas | Required foundation |
|---|---|
| Registration/configuration | Version, stable hook identity, enabled state, execution kind, subscription event versions/filter, observer versus provider capability, configuration revision and ordering/dependencies. |
| Internal execution binding | Module/export binding and declared capability. Disabled registrations do not import modules or resolve unavailable dependencies. |
| External execution binding | Executable and argument array, workspace-relative working-directory policy, private environment references/allowlist and supported protocol version. No implicit shell evaluation. Machine-specific commands and secrets remain private configuration. |
| Invocation | Invocation/attempt identity, hook/configuration revision, native event reference and immutable resolved input, cancellation/deadline metadata and declared content coverage. Reuse native contracts rather than duplicating their envelope. |
| Outcome | Correlated invocation/attempt, completed/failed/cancelled/timed-out/unknown status, structured error or typed proposal, exit observations where applicable, and complete/partial output or native artifact references. A successful process exit alone does not establish a valid proposal. |
| Resource/failure policy | Configurable deadlines and output limits with documented rationale, delivery/ordering semantics, cancellation/cleanup behavior and explicit handling of unknown outcomes. No automatic retry of uncertain external side effects. |

Names and exact required fields remain draft until the common event/source contracts are settled. Defaults and numeric limits need evidence from the consuming execution path, not arbitrary constants chosen to satisfy schema validation.

## External transport proposal

Start with one process invocation per delivery: one versioned JSON request on stdin and one versioned JSON outcome on stdout. Stderr is diagnostic output, not a protocol response. Multiline JSON strings remain escaped inside the encoded object. Non-JSON output, mismatched IDs, unsupported protocol versions, invalid proposals and truncated responses are explicit failures. Reuse native artifact references for large content; never silently truncate input and report it as complete.

Record dispatch intent before launching a process, followed by observed start and terminal/unknown outcome. Process events flow through the journal owner. Optional observer failure is visible and does not block journal integrity. Result-provider failure follows the consuming capability's policy; a failed summarizer cannot replace the committed context.

Timeout and cancellation handling must cover child cleanup and retained partial diagnostics on supported platforms. Process separation is not a filesystem or network sandbox. In-process cancellation remains cooperative; a timeout cannot forcibly stop arbitrary module code. No delivery claim is made until a real consumer receives the resolved input.

## Schema and template work

The authoritative hook schema must reference the shared native event, source and artifact definitions. Discriminate internal versus external bindings and observer versus provider outcomes; reject contradictory combinations. Keep transport versions distinct from event and schema versions. A minimal hook registration template references these definitions and uses synthetic executable/configuration values; it does not define a competing contract.

The foundation milestone covers both execution modes' definitions and synthetic conformance cases. Runtime rollout can begin with internal hooks while the external process runner is staged; external contracts are not deferred merely because there is no immediate script use case. Do not claim external hooks work until the actual process boundary has been exercised.

The broader consumer matrix includes changed valid configuration, rejected invalid input, disabled dependency isolation, event/invocation identity, cancellation, malformed output, timeouts/cleanup, missing executables, partial/unknown outcomes and restart without replay. The MVP's executed internal/process checks and live observer delivery are recorded separately in the acceptance evidence; they do not establish every proposed case or persistent-worker behavior.
