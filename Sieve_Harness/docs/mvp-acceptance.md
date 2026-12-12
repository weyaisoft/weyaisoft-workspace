# First MVP acceptance

Author: gpt-6.1-sol, on behalf of Owner/Author.

Checked on 2026-12-12 against the scoped approval in BRN-0072 revision 1. The source-run version is 0.1.0. The retained [live report](mvp-live-results.json) records the served model identifier, timestamps, request volumes, provider usage, call counts and elapsed times. Weight identity, server build and full context capacity were not independently established in this acceptance run.

## Automated results

`python3 -B -m unittest discover -s tests -p 'test_*.py'` passed 41 checks: 21 runtime checks, 8 hook checks and 12 progress projection/HTTP checks. `python3 -B tests/check_summarizer_contract.py` separately passed 10 valid and 16 invalid schema cases. These counts do not include historical reference-project tests. The parsed test definitions confirm this split, superseding the earlier 20/9 runtime/hook split recorded during closeout; the passing total is unchanged.

| Boundary | Retained evidence and observed result |
|---|---|
| Provider and tools | [Runtime tests](../tests/test_runtime.py): actual loopback HTTP requests, credential header, changed temperature, matching dispatch hashes, file repair and independently executed tests |
| Restart | Restored messages; a command whose result was lost changed a counter once and was not repeated on resume; the next request carried an unknown result |
| Failure and cancellation | Command timeout and child-group cleanup; provider connection cancellation without retry; cancelled/failed summaries preserve prior context; exhaustion preserves history |
| Persistence and sources | Source byte-span and checkpoint lookup, retained partial-tail recovery, credential-file permissions, split-output redaction before truncation and fail-stopped synchronization failure |
| Configuration | Invalid output reserves and duplicate JSON rejection; actual enabled-tool/time/output changes; separate summary model receives selected settings; missing or contradictory summary references are rejected |
| Hooks | [Hook tests](../tests/test_hooks.py): real external observer side effect and result-provider proposal, internal asynchronous observer, disabled missing module/executable isolation, malformed/mismatched output and timeout including blocked stdin |
| Progress | [Progress tests](../tests/test_live_progress.py): synthetic records drive actual projection/HTTP changes; completion requires existing evidence; invalid graph data fails; routes remain scoped |

The first combined run exposed monitor fixtures that depended on the old canonical graph and omitted new evidence files. Fixtures now explicitly build their intended synthetic work states and use the graph's current work references. Production evidence checks were preserved. A new consumer regression test also reproduced acceptance of unresolved summarizer references; the configuration loader now checks both references and rejects conflicting active-model configuration.

## Real local model results

[live_acceptance.py](../tests/live_acceptance.py) passed all four cases with the real configured local service. These are bounded synthetic tasks with actual runtime tools and processes.

| Case | Observation | Elapsed | Model calls |
|---|---|---:|---:|
| Terminal startup | CLI returned the requested readiness response | 0.374 s | 1 |
| Seeded repair and hooks | Agent read, edited and ran tests; test source stayed unchanged; independent tests and additional unseen numeric cases passed; both internal/external observers completed | 4.138 s | 7 |
| Restart | A reopened session returned the exact earlier artifact and audit filenames | 1.374 s | 2 |
| Automatic compaction and correction | Configured trigger caused a summary commit; the next request delivered exactly that committed context; the reply used the later database correction and retained filename | 4.194 s | 4 |

Compaction timing and the four-call count include both setup turns, the summary and the subsequent answer. Input/output accounting estimates were 4182 and 1251; they are serialized-byte-based estimates, not measured token counts. The final request was 1145 bytes by the report's JSON encoding and the server reported 203 prompt tokens. The runtime's canonical serialization uses a different whitespace encoding, so its estimate and report byte count are not interchangeable. These observations do not measure general latency improvement.

Every recorded request in the non-startup cases matched its serialized dispatch SHA-256. The HTTP fixture separately inspected the bytes received by its server. The live compaction case compared the committed message list with the very next provider request and independently checked the resulting answer. Recorded delivery and successful behavior are separate observations.

No runtime approval prompts occurred in these cases. Private run workspaces, configurations and journals remain retained outside Git, with owner-only access; only the sanitized aggregate report is included here. The runner checked that the configured provider credential was absent from its journals. The latest private configuration can launch the retained synthetic workspace using the command in [the usage guide](mvp.md).

## Scope and remaining uncertainty

All nine MVP acceptance areas have evidence above: launch, coding repair, restart/non-replay, triggered compaction/request delivery, failure paths, hook execution/isolation, configuration consumers, automated/live checks and record-derived progress. Failure/cancellation and uncertain-side-effect checks use scripted models and real local I/O; the live model run does not repeat those failure scenarios.

Broader conformance and comparative evaluation remain drafts under IMP-0001, TST-0001 and TST-0002. Multi-agent streams, background tools, richer artifacts, general summary fidelity on unseen projects, power-loss durability, OS command isolation, managed deletion/export and long-session scaling are unverified or unimplemented. The runtime uses buffered responses rather than streaming and estimates context without a model tokenizer. The bounded results do not establish general model reliability or benefit.

The current graph represents implemented MVP components, not completion of every broader design candidate. Its projection and running HTTP service were checked against current canonical data; historical browser interaction checks remain documented separately in [the monitor guide](progress/README.md). No fresh browser interaction or visual-layout claim is made by this acceptance run.

## Follow-up PR review and disposable-project trial

A targeted self-review reproduced a normal file-tool failure: if the configured byte limit split a UTF-8 character, decoding could reject an otherwise valid text file. The regression in `tests/test_runtime.py` failed before the change. The reader now decodes its bounded input incrementally and returns only complete characters after redaction/truncation; complete malformed input remains rejected. No schema or tool interface changed. Five scoped runtime/tool/privacy checks passed, including the actual HTTP/tool consumer. The original 41-test acceptance run above is retained as historical evidence; it was not repeated for this scoped file-read correction.

The approved [fresh CSV-project trial](disposable-project-trial.md) also passed through the real terminal harness: six independent CLI cases, unchanged protected files, eight model calls and 9.301 seconds. Two unavailable-command attempts and a test failure against the seeded defect preceded recovery; all three remain recorded. This is one additional synthetic project, not proof of general reliability. The review was performed by the executing agent; no independent review or merge is claimed.
