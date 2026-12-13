# Local delegation acceptance

Author: gpt-6.1-sol, on behalf of Owner/Author. Provider guard and regression authored by the local worker identified below; lead performed independent reproduction, review and integration.

BRN-0087 authorizes local development delegation through this harness. REQ-0020/ARC-0009 and IMP-0018/0019 track the operating pilot and first narrow code task. The source baseline was monorepo revision `1e658e78edfb2e127c15c5bcd49096a4e64a848d`; work used a dedicated task branch in the existing nonprimary worktree. No sibling project or shared configuration changed.

## Live local runs

The serving model identifier was `qwen4-35b-a3b-ud-iq4_xs`; service metadata advertised 196608 context tokens. Private v2 profiles configured `reasoning_effort: high` and a 196608-unit runtime budget, with 8192 output and tool reserves and automatic compaction disabled. Existing byte estimation remains unchanged: this is not proof of full token-window use. Output allowance accommodates a high-reasoning pilot, not a new product cap or optimum.

All 24 recorded requests included high reasoning; their dispatch digests match the exact retained bodies. Provider usage reported nonzero reasoning tokens. These observations establish request delivery and reported usage, not internal server allocation semantics. Sources were delivered through the existing trusted resolver; command tools were never enabled.

| Run | Outcome | Seconds | Requests / tools | Complete / partial tool results | Peak request bytes | Peak prompt tokens | Summed prompt / completion tokens | Reported reasoning tokens |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Initial read-only review | Request budget exhausted, no finding | 48.12 | 16 / 30 | 2 / 28 | 142894 | 30700 | 298978 / 1282 | 204 |
| Guided read-only retry | Source-supported finding returned | 33.23 | 2 / 3 | 3 / 0 | 67728 | 14174 | 17510 / 2690 | 1656 |
| Narrow implementation | Provider and regression edited | 48.68 | 6 / 7 | 7 / 0 | 68473 | 15244 | 71035 / 4962 | 2887 |

Elapsed times span session creation through closure. Token counts are provider-reported and repeated/cached input contributes to sums; they are not unique context sizes or lead subscription usage. All three CLI processes closed. Private configurations, authoritative journals and artifacts remain outside Git until manual deletion; no original transcript was published.

The initial profile inherited the synthetic example's 100-file search cap. Actual traversal contained 639 files, including 514 retained temporary/evidence files; test sources occurred at positions 635 and 638. Broad searches therefore returned partial coverage and the worker repeated them instead of directly reading known paths. The lead retained the failure, measured traversal, configured 639-file coverage and increased read/output allowance to hold the inspected files. The retry brief named exact paths. No turn cap, assertion or runtime behavior was weakened. Because both settings and guidance changed, the retry does not isolate their individual benefit.

## Finding and code verification

The read-only worker identified malformed provider response shapes escaping as raw exceptions. The lead independently exercised a real local HTTP server before the edit: a top-level array raised TypeError, a string message raised AttributeError, missing choices raised ProviderError, and the well-formed control succeeded. The worker's secondary address-resolution speculation was not needed or treated as a verified defect.

The edit worker could read and precisely edit files, but could not execute commands. Its three successful edit calls touched only `sieve_harness/provider.py` and `tests/test_runtime.py`; the lead made no concurrent workspace edits. New shape guards reject nonobject responses, unusable choices and nonobject messages with useful ProviderError diagnostics. No retries, limits, schemas or cancellation behavior changed. The worker explicitly reported that it had not run tests.

The new real-HTTP regression covers a nonobject response, nonobject message, missing choices and valid response. It drains request bodies and closes its connections/server. Executing that regression with the prior provider method loaded from the baseline produced the expected TypeError, without unrelated failures. With the fix, the regression passes. The affected existing HTTP tool-loop and provider-cancellation tests also pass:

```sh
PYTHONPATH=tests python3 -B -m unittest \
  test_runtime.RuntimeTests.test_malformed_provider_response_raises_provider_error \
  test_runtime.RuntimeTests.test_real_http_tools_and_independent_artifact \
  test_runtime.RuntimeTests.test_provider_cancellation_closes_connection_without_retry -f
```

Three scoped tests passed; no full product suite was run. The lead reviewed provider extraction, runtime caller/failure behavior, cancellation, valid tool responses, test cleanup and the complete file diff. Canonical record/revision validators passed. Publication checks and exact staged review remain part of ordinary integration.

## Suitability and remaining limits

Observed suitability: source-path-guided reading, a concrete response-handling review and a narrow two-file implementation using precise edits. The first failed search-heavy attempt prevents claiming reliable open-ended repository exploration. Lead interventions included measuring search coverage, changing the retry profile/brief, reproducing the issue, checking the diff and running tests. No new Owner input was needed after authorization.

Prefer similar bounded, source-backed tasks for local delegation and expand responsibility from observed results. Keep integration, sensitive/cross-project changes and acceptance decisions with the lead. Arbitrary command execution and broad refactoring remain untested worker capabilities; worktree isolation is not a host sandbox. This pilot proves neither full context-window operation, general coding improvement nor measured Codex subscription savings. The recommended next evaluation is another bounded real-project task, recording exploration friction and lead effort before expanding command privileges.
## Service recovery and forwarded-consumer acceptance

Author of this appended evidence: gpt-6.1-sol, on behalf of Owner/Author. Observed 2026-12-13.

Owner explicitly directed linked-PC tasks through T3 delegation while keeping the parent conversation on the harness host. Two scoped infrastructure tasks used the existing lead model/profile for diagnosis and one service start. This temporary infrastructure authorization does not replace the native Sieve worker workflow for product implementation. A rejected launch inherited an unsupported provider option and never created a task; the successful retry used the same model and supported high-reasoning options. Original remote reports and logs remain private.

The configured loopback endpoint was an established SSH reverse forward whose destination had no listener. A raw connection closed before any HTTP request. PC-side service state, guard data and journals then established the cause: an agent-created total-GPU VRAM guard killed the engine when usage exceeded its desktop-reserve threshold by about 82.5 MiB. The model service's dependency on the guard stopped its HTTP server. Its on-failure restart policy did not recover that dependency-driven stop; the independent tunnel remained active. This was not an observed model/API credential failure.

Existing notes document a 3 GiB desktop reserve, but the exact numerical calibration is unknown. No Owner authorship of that numerical policy is inferred. The guard and service configuration were preserved. One ordinary start of the existing model service succeeded. PC-side observations after 142 seconds showed the engine, HTTP listener and guard running, zero restarts and no new guard trip; observed VRAM peak was about 19.91 GiB under the unchanged approximately 20.98 GiB threshold. These are bounded observations, not sustained-load qualification.

Independent checks from the harness host then passed through its actual configured route: health returned `ok`, model-list returned the expected configured model, and metadata reported the validated Strata engine build 0.1.76. The separate control/service bundle was 0.1.78. The real `StrataCounter.count` consumer returned a valid 26-token count and service capacity 196608 for a small verification input, with no generation call. Private original responses, configuration references and before/after evidence were retained. Credential/TLS checks were preserved; existing secure peer entrypoints were verified after a plain-HTTP link attempt was rejected.

The restored route subsequently completed the 23 generation requests in [the fresh fidelity comparison](harness-method-comparison.md#recovered-service-fidelity-outcome). That establishes execution of those bounded tasks, not full-window reliability or the suitability of the guard's numerical policy. No limit was raised, service unit rewritten, automatic restart loop added or alternate provider selected. A durable resource/recovery policy still needs evidence beyond this recovery.
