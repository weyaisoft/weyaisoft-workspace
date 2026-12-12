# Provider-managed budgets

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0091/REQ-0024/ARC-0013 define the correction to the development worker's unsupported context and output policies. Configuration v3 is opt-in; published v1/v2 schemas and their consumers remain compatible. The owned contract is [runtime-v3.schema.json](../templates/schemas/runtime-v3.schema.json), with scaffolding in [runtime-v3.example.json](../templates/runtime-v3.example.json).

The subsequent [v4 proactive correction](proactive-compaction.md) adds validated before-request counting and is now selected by the private worker. V3's rejection-driven behavior and the historical observations below remain unchanged.

## Configuration and behavior

The former worker profile placed an advertised 196608-token capacity into an estimator that counts serialized bytes, then added reserves in different units. It also inherited an 8192-token output allowance. Neither established a usable model budget. Those failed attempts remain retained; their caps are not model capability evidence.

In v3, `context.accounting` is `provider_managed`. `advertised_context_tokens` is informational and nullable. It never gates requests or converts bytes to tokens. The legacy byte-estimator fields are rejected. `provider.output_tokens: null` omits `max_tokens`; nullable `timeout_seconds`, `max_response_bytes` and `turn_max_requests` remove those harness policies. Positive values remain explicit configurable policies. Removing a harness policy does not remove the inference service's limits or defaults. Existing tool/file capture settings remain separate.

`context.auto_compact: true` enables the harness's own summarization after a confirmed service context rejection. The harness retains original history, summarizes the older exchanges and preserves the configured recent complete exchanges. It retries once with the committed replacement. If the replacement is also rejected for capacity, it records a restoration event and restores the previous context plus later accepted input; restart reconstructs the restoration. Summary failure or cancellation preserves the previous context. Without an exact counter this mode does not promise proactive compaction before the service rejects a request. A summary request can itself exceed service capacity.

`summary_output_tokens` and optional assessment `output_tokens` are independently nullable. The selected local provider and replaceable summarizer interface remain unchanged. External summary providers continue through the existing hook boundary.

The response observation retains the service's `finish_reason`. A reported `length` retains the incomplete response only as journal evidence: it cannot execute tools, become active assistant context on restart, commit a summary or validate an assessment. This handling does not truncate output or add a cap. Other/absent finish reasons do not establish that arbitrary provider text is semantically complete.

At the PR 11 smoke checks, the private worker used v3, high reasoning and nullable generation-output/request/transport policies, but its inherited `auto_compact: false` was preserved. That was an experimental carry-forward, not a service requirement or Owner restriction. The current profile now has `auto_compact: true`; the operational follow-up below records its separate activation checks. Model, endpoint, credentials and machine paths remain private.

## Evidence and limits

The local service advertised 196608 tokens and rejected an oversized plain-input request with reported prompt usage 210023 tokens, explicitly stating requests are never truncated. Its available count endpoint returned 210024 for that input and expects a different message/tool format. Converted tool-bearing counts 3761/8863/9017 disagreed with observed OpenAI-compatible prompt usage 3771/8873/9027; a tool-only conversion also differed. No conversion factor or exact tokenizer claim is used. Unavailable tokenize/template endpoints did not supply an alternative exact counter. These probes establish rejection/counting limitations, not full-window usability.

Two retained live smoke sessions against tested model `qwen4-35b-a3b-ud-iq4_xs` each returned exactly `READY` with one request and `finish_reason: stop`. Exact journal bodies contain high reasoning and omit `max_tokens`. Reported prompt/completion/reasoning counts were 3319/26/24 and 3320/22/20. These establish basic live operation, not broad coding suitability or a full-capacity test. Private configurations and original journals remain outside Git until manual deletion.

Focused HTTP/runtime checks cover omitted output fields, a request larger than the former byte threshold, nullable transport policies, explicit finite output/request policies, more than sixteen requests, length responses without tool execution or restart replay, service-driven compaction, rejected replacement restoration including newer input, failed/cancelled summaries and invalid configuration. A valid JSON assessment reporting `length` is also rejected before commit. Removing the shared length-response guard in an isolated source copy makes both summary/assessment regression controls fail at their expected assertions; restoring it passes. Initial control setup errors were corrected before drawing that conclusion.

Affected existing v1/v2 checks cover real HTTP/tool execution, restart/unknown outcomes, configuration, provider cancellation/response validation, summary selection/failure/cancellation/exhaustion, local assessment, repair and reused provider call identities. No new live benchmark, exact token counter, timer or detector is claimed.

## Worker activation follow-up

During the documentation audit follow-up, the private worker's `auto_compact` flag changed from false to true. The real configuration loader accepted the setting; high reasoning and unset output/request limits remained unchanged. No worker was active, so the next launch consumes it normally. No runtime code or published schema changed.

Two focused controls exercised Runtime using the actual profile's setting with isolated synthetic provider/workspace/state inputs. A structured capacity rejection with the enabled flag produced one committed harness summary and a successful retry; the disabled control produced no committed summary and reported context exhaustion. Neither path sent `max_tokens`. The synthetic provider replaced live inference explicitly; these checks prove configuration consumption and the existing state transition, not live service overflow, full-window compaction or proactive counting. Disposable synthetic fixtures were removed; original worker histories remain retained.
