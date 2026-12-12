# Private storage and recovery — draft

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Confirmed policy: BRN-0070 and REQ-0015 approve private local transcripts outside Git, retained until manually deleted, with configured credentials excluded. The approved MVP now implements a private journal, credential filter, partial-tail recovery and context reconstruction; [the guide](mvp.md) states exact behavior and [acceptance evidence](mvp-acceptance.md) records checks. Richer ownership, deletion and crash guarantees below remain proposals.

## Storage and ownership

Use a configurable private storage root outside tracked project content. Keep machine paths and credentials in private configuration. Group each session's journal, referenced artifacts and owned derived state under explicit session ownership so export/deletion does not depend on guessing filenames. Content addressing may deduplicate bytes but must not merge event identity; shared artifacts require ownership/reference accounting before deletion.

Restrict newly created session storage to the current account using the host's permissions model. A private path or ignore rule alone is not proof of access control. Filesystem, backup and encryption guarantees require actual platform verification and must not be inferred from the storage schema.

Retention has no automatic expiry. Compaction replaces a context projection and does not delete original journal history or referenced content. Summaries, indexes and checkpoints remain derived state with source identity and explicit coverage. A future change to expiry policy requires an explicit policy revision.

## Configured-credential boundary

Separate provider/hook credentials from serializable runtime configuration. Persist opaque configuration references and safe metadata rather than authentication headers, secret environment values or credential-bearing URLs. Apply the boundary before persistence to journal payloads, artifacts, diagnostics and error paths, including streamed content split across chunk boundaries. Never persist the unfiltered copy as a supposedly private debug aid.

When filtering changes captured input/output, record a redacted status and a source-content transformation. Do not retain an original-content digest or claim exact byte spans against unavailable secret-bearing text merely to preserve apparent fidelity. Internal handling of a secret is not permission to include it in a provider-request observation or hook result log.

The approved policy covers configured credentials. Reliable detection of every arbitrary secret pasted into user input or emitted by a tool is not established. Broader detection/redaction remains a separate design question; private retention must not be described as automatic universal sanitization.

## Proposed durable boundaries

Use the native identity, sequence, tool-attempt and compaction contracts in [transcript-contract.md](transcript-contract.md). One owner serializes each physical journal. A reader checkpoint identifies a completed event, not just a byte offset.

| Boundary | Proposed guarantee |
|---|---|
| Accepted input | Record and synchronize the accepted input before acknowledging durable acceptance. Do not report unsaved input as safely recoverable. |
| External action | Record and synchronize execution intent before dispatch. Keep the logical request separate from its actual execution attempt. |
| Streaming | Persist bounded chunks/checkpoints and terminal coverage. Avoid one disk synchronization or hook invocation per token. Unacknowledged lost deltas remain an explicit partial capture. |
| Referenced artifact | Make retained bytes durable before committing a journal reference that promises availability. Missing/redacted content remains explicit. |
| Compaction | Make the candidate source references/artifacts durable, then append a durable commit. The active context changes atomically or is reconstructible from that commit. |
| Derived checkpoint | Advance only after the consumer's output and coverage are committed. Source replay must not repeat external actions. |

The schema and writer must distinguish an appended record, an acknowledged durable record and observed delivery. Host-backed synchronization of new files and directory entries is part of the actual implementation check; a successful serialization or process exit does not prove crash durability. Measure synchronization latency before choosing batching defaults.

On a write failure, report the affected operation as unsuccessful and preserve uncertainty. An action whose durable intent cannot be recorded is not dispatched. This is storage correctness, not an optional hook approval gate. A crash after dispatch but before a confirmed result leaves an unknown outcome; restart does not automatically repeat it.

## Recovery and manual deletion

Read complete valid records in source order. A partial final line is incomplete capture, while interior corruption is an integrity failure. Do not skip malformed interior records and report complete recovery. Preserve original evidence when isolating incomplete bytes; the writer's continuation representation must be specified with the event/storage schema before implementation.

Rebuild the active context from the latest valid compaction commit plus its retained tail. Resolve result/call correlation across reader checkpoints. A failed candidate never replaces the previous active context. New input and stop requests remain distinguishable from old restored context.

Manual session deletion must account for the owned journal, artifacts, summaries, indexes and checkpoints, including active writers and outstanding readers. Report partial failures and shared content still referenced by another retained session. Do not promise deletion of independent exports/backups or secure physical erasure of storage media. Exact deletion/export interfaces remain draft.

## Foundation and verification work

The owned runtime schema covers the MVP configuration, journal/source/checkpoint and recovery payloads. Retention is fixed to the approved manual policy; managed artifact ownership and deletion remain future work. This explanatory document is not another machine-readable contract.

The full future matrix includes credential handling across normal/error/streamed/artifact paths, storage configuration, acknowledged-input/dispatch/commit crash boundaries, failed synchronization, partial tails/interior corruption, missing artifacts, unknown effects and deletion ownership. The MVP has passed selected real-I/O credential, partial-tail, synchronization-failure, restart and non-replay tests. It has not established power-loss durability or managed deletion; retain those uncertainties rather than inferring them from schema validity.
