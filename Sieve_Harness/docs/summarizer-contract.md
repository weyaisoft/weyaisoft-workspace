# Local summarizer contract — draft

Author: GPT-6.1 Sol, on behalf of Owner/Author.

BRN-0071 and REQ-0016 approve the local-model default, replaceable summarizer interface and previous-context/exhaustion failure policy. The later approved MVP implements that policy; [its guide](mvp.md) identifies the authoritative runtime transactions and [its evidence](mvp-acceptance.md) distinguishes live behavior from fixtures. The opaque request/result fields below remain the unchanged earlier design draft.

The authoritative machine-readable draft is [summarizer.schema.json](../templates/schemas/summarizer.schema.json). The minimal [configuration template](../templates/summarizer.json) is an instance of its configuration definition. Existing maintained schemas were inspected; none owns a runtime summarizer contract. The schema owns configuration, invocation and outcome validation; this document explains their consuming semantics rather than defining another shape.

## Selection and invocation

Resolve the default binding to the active local provider/model configuration. An explicit local override can name private provider/model records. Neither binding hardcodes a model roster, endpoint or credential. Resolve actual locality and capability through the provider configuration consumer; a schema-valid reference alone does not prove the server is local. There is no automatic remote or metered fallback.

A request correlates invocation, compaction and immutable source-snapshot identities. It references the prior context, optional previous summary, resolved safe input and configuration snapshot. These are opaque lookup keys into shared native source/content contracts, not a competing event envelope. The adapter must resolve and deliver actual content, with current applicable instructions and relevant newer input preserved. A pointer alone is not model delivery.

The context-budget consumer supplies positive input/output budgets and the accounting method/revision, marked measured or estimated. The schema imposes no invented capacity ceiling, fixed percentage or model limit. Unknown capacity/accounting is an explicit preparation failure until a justified budget is available; do not claim that an unmeasured request fits. Provider-reported usage is later observation, not proof an earlier estimate was exact.

## Candidate and failure handling

Candidate outcomes retain generator/configuration and source identity, content references, captured-input coverage and known limitations. Structural validity does not establish semantic fidelity. Partial coverage must be visible; the context consumer must not commit a candidate that silently omits required sources. Match the response to its invocation, compaction and exact source snapshot before considering commit.

Failed/cancelled outcomes are separate schema branches and cannot contain a candidate summary. Diagnostics reference safe retained content under REQ-0015; the schema cannot itself detect every credential in arbitrary text.

On failure, keep the prior context and journal unchanged, then recompute the complete pending request including new input and instructions. If it fits, continue with a visible failure observation. If it cannot fit, report context exhaustion. Preserve the retained history; do not silently drop messages, promote an invalid candidate, switch provider, repeat uncertain actions or enter an unbounded retry loop. Cancellation does not consume queued Owner corrections or stop requests.

The runtime validates and durably commits a successful candidate using [the compaction transaction](transcript-contract.md); the summarizer does not own journal state. Host-backed durability remains proposed in [storage-recovery-contract.md](storage-recovery-contract.md).

## Verification scope

Validate the draft template, default/override selections, requests and distinct outcome branches, and reject extra credential-bearing configuration fields, malformed budgets, contradictory selection fields and failed outcomes carrying summaries. These are schema conformance checks only.

Run `python3 -B tests/check_summarizer_contract.py` from the project root. The retained synthetic corpus passed 10 valid and 16 invalid cases. Its token values are fixture inputs, not configured defaults or measured model limits. These results establish draft-schema conformance only.

The draft corpus itself does not exercise runtime behavior. Separate MVP consumer checks now cover changed summary selection, rejected invalid references, local delivery, source correlation, failure/cancellation, continued fitting context and exhaustion without history loss. Bounded live compaction preserved a later correction. Wider unseen-summary evaluation and measured general benefit remain open; model calls, latency, context volume and friction are retained in the acceptance evidence.
