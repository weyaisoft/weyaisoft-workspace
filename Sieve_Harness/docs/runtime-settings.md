# Runtime settings

Author: gpt-6.1-sol, on behalf of Owner/Author.

The runtime JSON schema defines valid settings; a private JSON configuration file stores their selected values. Start with `python3 -B -m sieve_harness --config PRIVATE_CONFIG`, adding `--session SESSION_ID` to resume. Configuration is loaded at startup/resume and changes require restart. The CLI does not edit settings. [Contracts](../sieve_harness/contracts.py) validate the selected version and cross-field behavior before opening the runtime.

| Configuration | Authoritative contract | Maintained example and behavior |
|---|---|---|
| v1 | [runtime.schema.json](../templates/schemas/runtime.schema.json) | [runtime.example.json](../templates/runtime.example.json), original [MVP guide](mvp.md) |
| v2 | [runtime-v2.schema.json](../templates/schemas/runtime-v2.schema.json) | [runtime-v2.example.json](../templates/runtime-v2.example.json), [integrated context/tools](integrated-runtime.md) |
| v3 | [runtime-v3.schema.json](../templates/schemas/runtime-v3.schema.json) | [runtime-v3.example.json](../templates/runtime-v3.example.json), [provider-managed budgets](provider-managed-budgets.md) |
| v4 | [runtime-v4.schema.json](../templates/schemas/runtime-v4.schema.json) | [runtime-v4.example.json](../templates/runtime-v4.example.json), [counted proactive compaction](proactive-compaction.md) |

V4 references shared v1–v3 definitions instead of redefining them. Published contract revisions remain immutable. The schema's `config` definition owns workspace/state locations, provider and optional summary-provider selection, instructions, context/compaction, tools, hooks, summarizer selection, continuity and request-count policy. Tool manifests, argument schemas, report schemas and canonical development records have their own contracts; they are not additional runtime settings stores.

Keep actual model/endpoint/machine choices and credentials private, outside Git and the workspace. Credentials can be referenced through the supported environment variable or owner-only file. Referenced instruction/record contents and the inference service's own settings are separate inputs; a schema-valid harness file does not establish service capability or effective activation. Examples are scaffolding and experiment choices, not evidence-backed universal limits.

In v3, `context.accounting: provider_managed` does not equate serialized bytes with model tokens. Nullable generation-output, transport and request-count policies defer to the service when unset; configured finite values remain explicit policies. Provider/model selection is still required. Tool/file capture settings remain separate. The runtime retains the reported response finish reason; handling `length` preserves the incomplete response as evidence rather than cutting output or committing an incomplete summary.

`context.auto_compact` is an actual feature toggle. The examples and current private worker profile enable it. The worker's inherited experimental false value was corrected during the documentation follow-up; historical smoke evidence retains its original setting. V3 still reacts to service rejection. V4 adds `accounting: provider_counted`, a replaceable `counter`, nullable `context_window_tokens` and nullable `headroom_tokens`. Null capacity uses selected-model metadata; null headroom learns from observed usage/growth. Explicit values are operational policies, not new model capacities or generation caps. [Proactive behavior and limits](proactive-compaction.md) explains counter compatibility, summary packing, retained context, failure and restoration. The current worker uses v4, high reasoning and null capacity/headroom/output/request policies; actual values remain private.

The [scorecard CLI](observability-first-slice.md) reads an explicitly selected session without loading runtime configuration or contacting a model. Monotonic timers and automatic bottleneck/regression policies are planned in [the timing design](timing-detection-design.md); their settings and runtime consumers are not implemented yet.
