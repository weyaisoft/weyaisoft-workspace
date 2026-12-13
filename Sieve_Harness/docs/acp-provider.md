# ACP provider

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0098/REQ-0029/ARC-0019 authorize a separate Sieve Harness Local ACP command. The Owner approved implementation of the bounded [proposal](t3-acp-provider-proposal.md) on 2026-12-13. This adapter uses the existing Runtime for model calls, tools, sources, context, journals, compaction and hooks. It does not select a physical transcript architecture or enable the optional assessor.

## Installation and configuration

The optional `acp` dependency group pins the qualified official ACP and MCP Python SDKs. The terminal/native runtime does not import them. Install that group in a dedicated environment. Launch the maintained script by absolute path, so T3 can start it from a different worktree:

```sh
/path/to/environment/bin/python -B /path/to/Sieve_Harness/scripts/run_acp.py --config /private/acp.json
```

`python -B -m sieve_harness.acp --config /private/acp.json` also works when the source root is on the module path. The script resolves its own source/schema root; it does not depend on the task's current directory. Keep the registered source and environment available for the provider's operational lifetime.

[ACP schema v1](../templates/schemas/acp.schema.json) owns the private adapter profile and retained session binding. [The minimal example](../templates/acp.example.json) is data, not another contract. Use absolute paths for profile, workspace, state and catalog locations so launching from a task directory cannot reinterpret them. Each `runtime_profiles` entry is an existing validated runtime configuration with a distinct model identity. Model, endpoint, credentials, default effort, tools and optional features remain in those private runtime profiles. ACP adds no cloud fallback or built-in roster. `reasoning_efforts` selects the supported runtime effort values to expose to T3; each profile's default must be included. Changing a selected model or effort between prompts reopens the same runtime journal with retained context. A change during a prompt is rejected.

`workspace_roots` contains existing allowed task roots. ACP resolves paths and rejects task access outside them, including symlink escapes and overlap with its private `state_dir`. This checks the adapter's workspace contract; trusted host commands and MCP processes are not OS-sandboxed. Additional directories are unsupported. The installed T3 consumer probes models from its server working directory. `catalog_workspace` explicitly permits metadata-only session creation there; prompts still require an allowed task workspace. That probe writes no durable session binding and opens no runtime/model connection.

`mcp_stdio_commands` is an explicit allowlist of client-supplied stdio executable strings. An empty list disables MCP process startup and dependency imports. T3 injects its own MCP server during real task sessions, so its installed executable must be allowed for that integration. The client supplies literal arguments and environment; this remains trusted executable code, not an argument sandbox. HTTP/SSE/ACP MCP transports are rejected. Each allowed server is initialized through the official MCP SDK in an owned task; tools enter the existing runtime request/start/result journal and use its artifact/output budgets. Generated wire-name collisions and non-advancing pagination are errors. Authorization/secret environment values are added to the shared runtime redactor before dispatch. MCP server definitions/tokens are not copied into session bindings; the client supplies fresh descriptors on load.

`stdio_buffer_limit_bytes` configures the ACP SDK's frame buffer. The example uses the qualified SDK's 50 MiB default, an external transport constraint rather than a model/context or product-capacity claim. It is adjustable without a new contract version. No new model-request, output-token or elapsed-time cap is added.

## Protocol and continuity

The adapter negotiates ACP v1, including fallback from the installed T3 consumer's v2 preview. Its versioned upstream SDK models own the wire contract. It advertises text prompts, session loading, configured model/effort options and one honest configured-tool mode. Images, audio, embedded resources, unknown model/effort/mode choices and unapproved MCP commands are explicit errors. Native session listing, forking, rewind, arbitrary extra workspaces and token streaming are not advertised. Model output remains buffered; real tool progress is delivered as it happens.

Session IDs bind a resolved workspace, model, effort and the reviewed runtime-profile digest under the owned session schema. Private session/configuration files use owner-only permissions. Loading requires a compatible binding and replays retained user/model/tool events into ACP notifications without making model requests or reexecuting tools. Runtime recovery reports an unconfirmed previous tool outcome as unknown and instructs the next model to inspect before repeating it. T3 checkpoint rollback can start a fresh session with kept conversation history; that client behavior is separate from loading an existing Sieve session and must not be treated as native rewind support.

`Runtime.open(..., event_sink=...)` is the optional asynchronous consumer interface. `Runtime.emit` appends and validates the existing versioned event before delivering it to configured hooks and then the sink. A missing sink adds no imports, dependency resolution or processes. The ACP sink maps persisted tool attempts and model messages to notifications with original journal/stream/event references. Tool arguments are structured `rawInput`; results retain coverage and outcome metadata. ACP has no cancelled/unknown tool status, so those map to failed with their original outcome preserved in `_meta.sieve`. Prompt cancellation cancels the current runtime operation and returns `cancelled`; it does not prove a command had no effects. Process shutdown cancels owned prompts and closes owned runtime/MCP resources. Parent/shared T3 and inference processes are preserved.

Available provider usage is reported from original runtime response records. Missing input/output usage remains unavailable. The adapter does not invent usage, token streaming, completion truth, sandbox protection or subscription savings.

## Verification

Install the optional dependencies and run the focused adapter module:

```sh
python -B -m unittest tests.test_acp -v
```

The module covers the actual stdio command, negotiation, useful invalid-input rejection, real Runtime tool operations and receiving updates, model/effort dispatch changes, retained input/session identity, cancellation, unknown effects, an actual MCP server and credential redaction, and terminal isolation from optional dependencies. [Acceptance](acp-provider-acceptance.md) separates these fixture checks from actual T3 catalog/delegation evidence and retained failures.
