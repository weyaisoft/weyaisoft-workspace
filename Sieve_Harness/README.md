# Sieve Harness

Author: GPT-6.1 Sol, on behalf of Owner/Author.

A minimal, modular harness informed by measured results and failure analysis from earlier Sieve implementations.

The first terminal MVP is implemented and tested against the configured local model. It owns the model/tool loop, private journal, restart, automatic compaction and optional internal/external hooks. BRN-0072 records the scoped implementation approval; unrelated planning candidates remain drafts.

BRN-0081 approves the opt-in integrated increment: scoped source context, logical tool histories, local summary assessment/repair, tool manifests and skills, discovery, precise edits and bounded evidence access. Use the [v2 setup guide](docs/integrated-runtime.md) and [acceptance evidence](docs/integrated-acceptance.md). Configuration v1 remains supported; broader identity and retrieval engines remain drafts, and no general improvement or new default is claimed.

The [read-only scorecard](docs/observability-first-slice.md) and opt-in [provider-managed v3 budgets](docs/provider-managed-budgets.md) are implemented and merged through [PR 11](https://github.com/weyaisoft/weyaisoft-workspace/pull/11). The supervised-development increment adds opt-in timing, advisory findings and explicit selected-baseline correctness comparisons; performance regression confidence remains unproven. [Project state](docs/project-state.md) owns the current result and next work; dated acceptance reports retain the scope of the runs they describe.

The [supervised-development milestone](docs/supervised-development-milestone.md) implements native task handoffs, active-task compaction, operation evidence and advisory diagnostics. [Its guide](docs/supervised-development.md) gives runnable commands; [acceptance](docs/supervised-development-acceptance.md) records bounded live work, 63 scoped checks, failed controls and limits.

The runtime is currently an experimental baseline, not a demonstrated differentiated replacement for other harnesses. [Method comparison](docs/harness-method-comparison.md) distinguishes shared capabilities, implemented candidates, inactive features and missing Owner directions. [Feature variants and decision provenance](docs/feature-variants.md) now identify competing methods and keep proposer/decision maker separate from approval; no current architecture is silently treated as a winner.

The separately invoked [ACP provider](docs/acp-provider.md) exposes this same runtime as **Sieve Harness** in T3. The approved bounded integration includes model/effort discovery, real delegated file-tool work, cancellation and retained-session continuity; [acceptance](docs/acp-provider-acceptance.md) preserves failed attempts and limits.

## Runtime settings and scorecard

[Runtime settings](docs/runtime-settings.md) is the configuration entry point. The [v5 schema](templates/schemas/runtime-v5.schema.json) and [example](templates/runtime-v5.example.json) retain counted proactive compaction and add completed-exchange retention and observability settings. Actual values live in a private JSON file passed with `--config`. The current private worker enables v5 counting, automatic compaction and timing without generation-output or request-count caps; diagnostics remain opt-in. Its validated counter currently supports the tested Strata build. V1–v4 remain compatible with their earlier semantics. Choose settings explicitly and restart after changes.

Read an existing private session without opening a runtime or changing its files:

```sh
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --format text
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --report-version 2 --format json
```

The report distinguishes missing usage and unresolved outcomes from zero or success. [Scorecard evidence](docs/scorecard-acceptance.md) records synthetic consumer checks and retained-history reporting separately.

## Historical MVP demonstration

From this directory, start the retained synthetic acceptance workspace:

```sh
python3 -B -m sieve_harness --config ~/.local/state/sieve-harness/acceptance/latest-runtime.json
```

That private configuration is created by the live acceptance runner on the development machine. For another workspace or machine, follow the [MVP setup and usage guide](docs/mvp.md). Python 3.11+ and `jsonschema` are required. Use `/exit` to leave, Ctrl+C to cancel, and `--session SESSION_ID` to resume the session printed on stderr.

[MVP acceptance evidence](docs/mvp-acceptance.md) separates automated checks from bounded real-model behavior for the original v1 demonstration above. The [live graph](http://127.0.0.1:18765/) derives completion from canonical records and evidence. Legacy v1/v2 context accounting estimates serialized bytes; v3 delegates capacity decisions to the service; v4 measures composed input with a validated counter. Workspace commands remain trusted host code, not an OS sandbox.

- [Planning guide and commands](PRD/README.md)
- [Brainstorm](PRD/brainstorm.json)
- [Requirements](PRD/prd.json)
- [Architecture](PRD/architecture.json)
- [Implementation plan](PRD/implementation.json)
- [Project state](docs/project-state.md)
- [Runtime contracts and limits](docs/mvp.md)
- [Runtime settings and version selection](docs/runtime-settings.md)
- [Provider-managed budgets and compaction](docs/provider-managed-budgets.md)
- [Proactive compaction and evidence](docs/proactive-compaction.md)
- [Supervised development commands and settings](docs/supervised-development.md)
- [Development-host continuation hook](docs/development-continuation-hook.md)
- [T3 ACP provider setup and supported capabilities](docs/acp-provider.md)
- [T3 ACP provider acceptance](docs/acp-provider-acceptance.md)
- [Supervised development evidence](docs/supervised-development-acceptance.md)
- [Implemented journal scorecard](docs/observability-first-slice.md)
- [Feature audit](docs/feature-audit.md)
- [Compaction research](docs/compaction-research.md)
- [Native transcript contract — draft](docs/transcript-contract.md)
- [Repository instructions](AGENTS.md)
- [Shared monorepo rule comparison](docs/monorepo-rules.md)
- [Claude entry point](CLAUDE.md)
- [Attribution and tool provenance](ATTRIBUTION.md)

Work in a dedicated monorepo worktree and keep changes within `Sieve_Harness/`. The shared checkout and other projects retain their existing workflows.
