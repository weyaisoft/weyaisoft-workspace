# Sieve Harness as a T3 provider

Author: gpt-6.1-sol, on behalf of Owner/Author.

Status: agent-authored proposal responding to the Owner question; Owner approved this bounded implementation and verification slice on 2026-12-13. BRN-0098/REQ-0029/ARC-0019/IMP-0039/TST-0019 retain that distinction. FTR-0006/VAR-0013 identify this proposed method; the approval covers implementation and distinct provider registration, while transcript architecture adoption remains separate.

The smallest supported route is an ACP front-end around the existing Runtime. The installed T3 build exposes an ACP provider configuration with a local executable and literal argument list. Its [official provider guide](https://t3.codes/docs/providers-acp) documents adding a Local ACP command, agent-reported models/options and protocol negotiation. No T3 source fork or public agent-registry publication is needed for that registration path.

T3 would create and supervise delegated work; the proposed ACP front-end would translate protocol requests/events; Sieve would continue to own the model/tool loop, workspace operations, context composition, private history, compaction and configured hooks; the configured local inference service would generate responses. Keeping these responsibilities separate preserves the harness under evaluation.

## Proposed first slice

1. Add a separately invoked ACP module over the current Runtime and native session interfaces. Use maintained [ACP contracts](https://agentclientprotocol.com/protocol/overview) for negotiation, session creation/prompting, updates and cancellation; reuse owned runtime/configuration schemas. Evaluate the official Python SDK before selecting a dependency. Advertise only the negotiated protocol and capabilities actually supported.
2. Map T3's supplied workspace to a validated runtime session, preserving task/session/source identity. Forward real tool starts/results, final outcomes and available usage. Map cancellation and restart to existing continuity behavior and retain unknown action outcomes. Keep this mapping independent of the unresolved physical transcript variants.
3. Read endpoint, credential reference, model, effort and context policy from private replaceable configuration. Expose the supported model/options to T3. Keep the local-only policy and existing optional-feature settings. Unsupported modes, MCP inputs and capabilities must be explicit errors or separately implemented support; do not silently ignore them or claim an OS sandbox that is absent.
4. Register a distinct **Sieve Harness** Local ACP command on the T3 server machine using a project-local executable/environment and literal arguments. A proposed command is `python -m sieve_harness.acp --config PRIVATE_PROFILE`; the maintained executable and current capabilities are documented in [the provider guide](acp-provider.md). Installation must make the module resolvable when T3 launches it from a task worktree. Do not change existing provider profiles or put credentials in the command or Git.
5. Refresh the actual T3 provider catalog and check its instance identity, available model/options and delegation capability. Then use `delegate_task` against that instance in an isolated synthetic project. Require actual Sieve tool operations, independently checked results, cancellation/restart observations and linked original evidence. A visible provider entry or passing protocol fixture alone is insufficient.

This first slice should expose honest text/tool progress even if the runtime still buffers model responses. Token streaming, native conversation rewind, arbitrary MCP clients and broader T3 features are separate capabilities. T3's ACP checkpoint behavior may replay kept history into a fresh session; the adapter must verify receiving behavior and avoid duplicating original inputs or replaying uncertain effects.

The existing terminal/native development interface remains usable independently. The ACP module should not import or start when disabled. Its public boundary should consume runtime interfaces rather than cement the current journal layout as an Owner-selected architecture. The Codex Stop-hook qualification remains separate host-tooling evidence.

## Acceptance and remaining decisions

Freeze the negotiated ACP version/schema and supported modes after a minimal handshake/model/session probe against the installed T3 consumer. Then qualify one actual delegated repair, its protected checks, event delivery, cancellation, retained continuity and private artifacts. Record latency, model/context usage and intervention without an arbitrary pass threshold or general subscription-saving claim. Verify both valid configuration changes and useful rejection through the adapter and T3 consumers.

Owner subsequently approved implementation and provider registration for this bounded slice. ACP, module shape and verification sequence remain lead-authored choices; the original question alone was not that approval. The proposal does not approve a different model/provider, select a transcript architecture or enable the optional semantic assessor by default.
