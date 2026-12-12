# Terminal MVP

Author: gpt-6.1-sol, on behalf of Owner/Author.

Version 0.1.0 is a source-run terminal harness. Run commands from the project root with Python 3.11+ and the existing `jsonschema` dependency. It does not require another harness at runtime. Shared planning tools remain a development dependency only.

This guide describes the original v1 configuration and its legacy byte-budget semantics. [Runtime settings](runtime-settings.md) routes to all supported versions, including integrated v2 and provider-managed v3. V3 can omit inherited generation/request/transport policies and has service-rejection-driven compaction; do not apply the v1 accounting discussion below to v3. The [scorecard](observability-first-slice.md) is a separate implemented read-only command.

## Start and resume

The retained live acceptance run creates a private configuration targeting its isolated synthetic workspace:

```sh
python3 -B -m sieve_harness --config ~/.local/state/sieve-harness/acceptance/latest-runtime.json
python3 -B -m sieve_harness --config ~/.local/state/sieve-harness/acceptance/latest-runtime.json --prompt 'Inspect totals.py and report its behavior.'
```

The CLI prints a session identity to stderr. Add `--session SESSION_ID` with the same private state directory to resume. `/exit` ends an interactive conversation; Ctrl+C cancels the current operation and exits with code 130. Provider calls are closed and running command groups receive termination followed by forced cleanup after the configured grace period. Cancellation cannot undo a completed filesystem or command effect.

For a different workspace, copy [runtime.example.json](../templates/runtime.example.json) to private storage outside the workspace. Set `workspace` to an existing directory, `state_dir` outside that workspace, and the local provider's `base_url` and `model`. Keep private configuration and authentication outside Git. Supply a credential through `provider.credential_env` or an owner-only `provider.credential_file`; authentication is optional. An owner-only file must have no group/other permissions. State directories must also be owner-only; newly created ones use mode 0700 and journal files use 0600.

Use `python3 -B -m sieve_harness --config PRIVATE_CONFIG` to start that configuration. Relative workspace paths resolve from the launch directory. Configuration is loaded on startup; restart to apply edits. Invalid schemas, duplicate JSON keys, impossible reserves, unresolved summarizer references and invalid credential-file permissions fail with a location or useful error.

## Runtime boundaries

The owned [runtime schema](../templates/schemas/runtime.schema.json), identity `urn:sieve-harness:runtime:1`, defines configuration, events, messages, sources, tools, requests, compaction and hooks. Consumers validate these definitions through [contracts.py](../sieve_harness/contracts.py); tool parameter definitions are read from this same schema. The earlier [summarizer draft](../templates/schemas/summarizer.schema.json) remains unchanged and supplies shared configuration/reference definitions. Its opaque invocation/result proposal is historical preparation; current runtime transactions use the runtime schema's `summary_input`, `summary_proposal` and compaction payloads. This is the first runtime format; no earlier runtime journal migration is required.

| Module | Responsibility |
|---|---|
| [runtime.py](../sieve_harness/runtime.py) | Turn loop, accepted input, source tracking, request composition and restart projection |
| [provider.py](../sieve_harness/provider.py) | Direct local HTTP(S) completion, cancellation, response budgets and dispatch digest |
| [tools.py](../sieve_harness/tools.py) | Workspace read/write and command dispatch |
| [journal.py](../sieve_harness/journal.py) | Single-writer JSONL, synchronization, source spans and checkpoints |
| [compaction.py](../sieve_harness/compaction.py) | Summary transaction and context replacement |
| [hooks.py](../sieve_harness/hooks.py) | Optional internal asynchronous modules and external JSON processes |

File tools resolve paths inside the configured workspace. `run_command` executes a shell command there with the current account's host permissions; this is a trusted development tool, not an OS sandbox. Enabled hooks are trusted code too. The provider accepts local/private resolved addresses and has no automatic public/cloud fallback. Private addressing alone does not establish provider ownership, billing or trust.

## Context and recovery

The journal keeps original captured events, ordered identities, tool intentions/results, provider request bodies and serialized dispatch hashes. Configured credentials are filtered before persistence and provider-message delivery, including split command output before truncation. This does not detect every unrelated secret. No authorization headers or private configuration bodies are journaled.

Restart reconstructs the latest committed context and later messages. Tool calls without a retained result receive an explicit unknown result; startup does not execute them. The model is instructed to inspect before deciding on further action. This verifies harness non-replay, not a guarantee that every model will obey that instruction.

The writer synchronizes journal appends and the session directory. A partial final line stays in its original sealed segment; continuation creates a segment with a recovery boundary. Invalid complete records fail recovery. A synchronization failure stops that writer rather than retrying uncertain data. Power-loss durability, network filesystems and every crash boundary have not been measured.

Automatic compaction preserves the configured number of recent user turns, including complete tool exchanges, and replaces older context with a source-linked derived summary only after a durable commit. Failed or cancelled preparation leaves the old projection. Failure continues only if the complete pending request fits; otherwise the CLI reports exhaustion. Original events stay retained until manual deletion. Stop the writer before manually removing a session directory; managed deletion/export and backup erasure are not implemented.

Legacy v1/v2 accounting estimates input cost as serialized UTF-8 bytes plus `protocol_overhead`, then adds output and tool reserves. The `_tokens` names in those versions are estimator budget units, not actual model tokens or evidence of server capacity. The v1 template's finite values were bounded initial development settings; the historical live test used a separately configured 24000 budget and observed trigger. These do not establish suitable production/worker policies. [Provider-managed v3](provider-managed-budgets.md) corrects the worker's unsupported byte/token and inherited output policy; provider usage remains a separate observation.

Default summaries use the active local provider. To select another configured local model, add private `summary_provider` settings with the provider shape, and set `summarizer.selection` to `configured_local_model`, `provider_ref` to `summary_provider` and `model_ref` to that record's exact model value. An active-model selection with a competing `summary_provider` is rejected. A configured `context.summary_hook_id` selects an enabled hook with `summary_provider` capability instead of a model summarizer. No fallback is attempted after summary-provider failure.

## Hooks

Start from the maintained [internal](../templates/hooks/internal-observer.json) and [external](../templates/hooks/external-observer.json) registration templates. Observers receive lifecycle events and return an acknowledgement. A selected summary provider returns a correlated proposal; it cannot commit journal state. Hook completion and failure are recorded. Observer failure does not veto the turn or create an approval gate.

Internal entrypoints must be asynchronous and return the runtime schema's `hook_result`. Cancellation is cooperative. External hooks receive one versioned JSON invocation on stdin, return one JSON result on stdout, and keep diagnostics on stderr. Hook, invocation and attempt identities must match. External execution uses an argument array, the workspace directory, a configured environment allowlist, timeout and output cap. Malformed/truncated results fail. Disabled registrations do not import modules, launch processes or resolve missing dependencies.

The template's 60-second command timeout, one-second termination grace and 4096-byte file/output limits bound this first development slice. They are replaceable settings, not universal recommendations; actual consumer tests exercise changed timeouts, output limits and enabled tools. Internal arbitrary blocking code cannot be forcibly cancelled safely. Background execution, persistent hook workers, automatic retries and parallel turns are outside this MVP.

## Verification

```sh
python3 -B -m unittest discover -s tests -p 'test_*.py'
python3 -B tests/check_summarizer_contract.py
python3 -B tests/live_acceptance.py --report docs/mvp-live-results.json --author 'EXECUTING_MODEL, on behalf of Owner/Author'
```

The live runner explicitly reads existing private local-provider settings and creates isolated synthetic workspaces plus retained private journals. It does not require that source of configuration for normal runtime use. It writes only sanitized aggregate evidence to the requested repository report. Repeated runs retain their private data until manual deletion. See [acceptance evidence](mvp-acceptance.md) for what passed and what remains unproven.

The separate fresh-project trial is reproducible with `python3 -B tests/live_project_trial.py --report docs/disposable-project-trial.md --author EXECUTING_MODEL`. It repairs a disposable invoice CSV CLI, verifies protected files and checks additional CLI cases independently. Its report retains failed tool outcomes as well as the final verdict. Its private configuration is retained separately from the original acceptance workspace.
