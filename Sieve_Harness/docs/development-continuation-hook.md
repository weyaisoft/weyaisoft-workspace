# Development continuation hook

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0097/REQ-0028 explicitly authorize this project development-host exception to the earlier no-new-enforcement rule. The Owner requested next-step and continuation behavior. ARC-0018's declaration format and hook implementation are lead-authored engineering choices. This does not install enforcement in the Sieve_Harness product or sibling projects.

The project [Codex configuration](../.codex/config.toml) registers synchronous `SessionStart`, `UserPromptSubmit` and `Stop` commands. [The handler](../scripts/continuation_guard.py) supplies concise instructions at startup and prompt submission. At Stop it validates the last assistant message against the owned [version 1 declaration schema](../templates/schemas/continuation.schema.json). [The minimal example](../templates/continuation.example.json) is data, not a separate definition of validity.

The final response ends with a single HTML comment containing the declaration. For a non-null action, an identical visible `Next step: <action>` line is required. The comment keeps protocol metadata separate from the visible explanation. It contains no credential, transcript copy or private machine inventory.

| Disposition | Meaning | Stop result |
|---|---|---|
| `continue` | Authorized executable work remains | Block Stop and request that action now |
| `complete` | Current authorized task is complete and no next step remains; action must be null | Allow handoff |
| `recommendation` | Current task is complete; proposed new work needs separate authorization | Allow handoff with a concrete recommendation |
| `blocked` | An observed external condition prevents remaining work | Allow handoff with visible reason and next action |
| `needs_owner` | A material Owner decision or required approval is necessary | Allow handoff with visible reason and advancing action |
| `paused` | Owner explicitly asked to pause | Allow handoff with the visible pause reason; action may be null |

Missing, malformed, duplicated or schema-invalid declarations, placeholders, absent visible actions and contradictory completion/action fields request correction rather than permitting Stop. Repeated Stop callbacks are evaluated normally: `stop_hook_active` never bypasses this guard. No retry count, model call, secondary judge, approval grant, provider change or recursive delegation is introduced. Native user interruption remains effective and is not registered as a continuation trigger.

The hook enforces the declaration and visible handoff contract. It cannot independently infer whether the task is actually complete, whether a blocker is genuine, or whether every authorized alternative was exhausted. The agent remains responsible for truthful classification, source-backed blockers and continuing independent work. A false `complete` assertion can pass structural validation; this is not a semantic completion oracle. Hook-process failure and another hook's stop decision can also affect host behavior, so this is not an unbypassable policy boundary.

## Activation and scope

Codex must load and trust the exact definitions before they execute. Its [official hook documentation](https://learn.chatgpt.com/docs/hooks) describes project discovery, `/hooks` review, hash-bound trust and Stop's continuation response. Existing user hooks are separate and remain unchanged. Review the three project entries through `/hooks` on hosts where trust has not been recorded. Trust is private host state, not a checked-in hash or repository approval. Do not globally bypass hook trust to activate this feature.

In linked worktrees, inspect the receiving host's hook list rather than assuming the current file was loaded; Codex can resolve project hooks from the primary checkout. During development, a linked-worktree probe saw only the feature setting and no hook declarations. The post-merge host diagnostic then identified the actual activation blocker: the shared Git root was untrusted, so the project configuration layer was disabled. This is distinct from hook-definition trust.

Owner separately approved trusting the monorepo root and activating the three hooks after that broader effect was explained. The supported host configuration API applied that trust and the exact definition hashes. Fresh host discovery verified `sessionStart`, `userPromptSubmit` and `stop` as enabled and trusted in both operational and primary checkouts. A structural before/after comparison verified that unrelated user configuration was preserved; the unrelated user hook file's content hash was unchanged. Machine paths, keys and the installation receipt remain private. Existing loaded sessions may need their hook configuration reloaded or the session resumed; these discovery observations do not prove that this already-running conversation invoked the new hook.

The first actual T3 conversation Stop attempt subsequently failed: a final response declaring `continue` returned control to Owner. Delivery was therefore reopened under IMP-0038/TST-0018. The exact same final message passed through the handler's real command produces `decision: block`; a fresh process using the executing host's binary also lists all three definitions as enabled and trusted. Neither observation inspects the already-loaded session's registry. The retained native session contains no hook events for the attempt, but that file is not established as a complete hook audit stream. A stale loaded registry is a hypothesis, not a verified root cause. The current T3 provider process and the original fixture used different installed patch versions; that difference alone is not evidence of a version defect.

The remaining acceptance after that failure required a supported reload of the actual provider session followed by an observed live Stop continuation. Another fresh fixture, disk trust or a handoff that stopped again could not satisfy it. Conversation history and unrelated sessions had to be preserved when selecting reload handling.

The lead subsequently selected T3's supported fresh-provider-session mechanism in the same conversation, supplying an explicit continuation brief and retaining original T3/native history and files. This is a scoped reload choice, not an Owner instruction to erase history, a provider/model change, a machine move or permission to restart a shared server. A successfully queued reload was not itself passing acceptance. The subsequent controlled actual Stop test supplied the receiving-boundary evidence below.

The command resolves the active Git root. The handler only applies when the hook event's working directory is inside that checkout's `Sieve_Harness`. It does not control other projects, user interruptions, Git merge readiness or the native local worker's own runtime hooks. Disabling this host hook prevents its command from running; it is not imported by the product runtime.

## Actual conversation acceptance after session reload

On 2026-12-13, against source revision `a47916c35df4ddfac80138e301f6a5b13f45044c`, the fresh provider session in the existing T3 conversation emitted one controlled final with a valid `continue` declaration and its identical visible next-step line. The intended action was to inspect the real Stop continuation and record its result. The host delivered that action in a `hook_prompt`, and the native session recorded the matching `HookPrompt` item with the same hook-run reference. Its definition source resolved through the primary checkout, consistent with the linked-worktree discovery behavior above.

The native final was recorded at 16:46:40.647 UTC and the delivered hook prompt at 16:46:40.728 UTC, an observed interval of approximately 81 ms. This is one delivery observation, not a latency benchmark. The assistant then resumed the intended evidence inspection in the same active T3 run. The separately queued observer had not started, and neither that observer nor the reload brief supplied this hook continuation. No manual handler invocation or fixture substituted for the actual Stop boundary. Startup and prompt guidance also reached the receiving session; the successful live Stop is separate from the eight earlier fixture/command methods.

Original final, delivery and native `HookPrompt` records are retained privately with source-line references and digests; the original native history and earlier failed receipt remain retained until manual deletion. Public documentation contains the bounded outcome rather than private paths, hook-run/session identifiers or conversation exports. The live result completes IMP-0038/TST-0018 for this loaded session. It does not prove the cause of the earlier failure, hot reload of already-loaded sessions, all future sessions, repeated live Stop behavior or semantic truthfulness of completion declarations. The stale-registry explanation remains unverified. No shared configuration, provider, staffing or product runtime changed during qualification.

## Verification and limits

```sh
python3 -B -m unittest tests.test_continuation_guard -v
python3 -B -m unittest tests.test_continuation_host -v
```

Eight scoped test methods passed. Seven cover direct/command input, schema/example consumption, each handoff disposition, repeated stops, bad declarations, hidden actions/reasons, placeholders, context delivery and sibling/interrupt scope. The eighth uses the installed Codex app-server with a credential-free synthetic Responses transport and the actual copied project registration/handler/schema. It records trust for those exact fixture definitions through Codex's configuration API, verifies the loaded thread's trusted hook list, and observes four real host Stop callbacks: an absent declaration, two actionable stops and a valid completion. Exactly four synthetic requests occur; continuation feedback reaches the subsequent requests and a terminal declaration ends processing. Startup and prompt instructions reach the first request. No inference model or delegated worker is used in this host test.

Initial probes did not activate untrusted declarations; a trust-bypass invocation alone did not establish execution. A fixture with the package's version metadata omitted also failed its hook process. The final test uses explicit fixture trust and complete copied dependencies, asserts hook outcomes and retains the original continuation requirement. Disposable fixture repositories, private test homes, processes and HTTP listeners are cleaned on exit. These test conditions do not prove that the currently running T3 session hot-reloaded new hooks or that an agent always makes truthful semantic judgments. No whole-product suite was run.

The progress graph continues to describe product schemas and runtime groups. This host workflow hook is development tooling, not an additional implemented product-runtime feature. The tool-history variants and live-model comparisons remain unfinished under their existing records.
