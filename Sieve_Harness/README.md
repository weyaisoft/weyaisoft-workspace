# Sieve Harness

Author: GPT-6.1 Sol, on behalf of Owner/Author.

A minimal, modular harness informed by measured results and failure analysis from earlier Sieve implementations.

The first terminal MVP is implemented and tested against the configured local model. It owns the model/tool loop, private journal, restart, automatic compaction and optional internal/external hooks. BRN-0072 records the scoped implementation approval; unrelated planning candidates remain drafts.

BRN-0081 approves the opt-in integrated increment: scoped source context, logical tool histories, local summary assessment/repair, tool manifests and skills, discovery, precise edits and bounded evidence access. Use the [v2 setup guide](docs/integrated-runtime.md) and [acceptance evidence](docs/integrated-acceptance.md). Configuration v1 remains supported; broader identity and retrieval engines remain drafts, and no general improvement or new default is claimed.

From this directory, start the retained synthetic acceptance workspace:

```sh
python3 -B -m sieve_harness --config ~/.local/state/sieve-harness/acceptance/latest-runtime.json
```

That private configuration is created by the live acceptance runner on the development machine. For another workspace or machine, follow the [MVP setup and usage guide](docs/mvp.md). Python 3.11+ and `jsonschema` are required. Use `/exit` to leave, Ctrl+C to cancel, and `--session SESSION_ID` to resume the session printed on stderr.

[Acceptance evidence](docs/mvp-acceptance.md) separates automated checks from bounded real-model behavior. The [live graph](http://127.0.0.1:18765/) derives completion from canonical records and evidence. The MVP uses estimated context accounting and trusted workspace commands; it is not a command sandbox or a general reliability claim.

- [Planning guide and commands](PRD/README.md)
- [Brainstorm](PRD/brainstorm.json)
- [Requirements](PRD/prd.json)
- [Architecture](PRD/architecture.json)
- [Implementation plan](PRD/implementation.json)
- [Project state](docs/project-state.md)
- [Runtime contracts and limits](docs/mvp.md)
- [Feature audit](docs/feature-audit.md)
- [Compaction research](docs/compaction-research.md)
- [Native transcript contract — draft](docs/transcript-contract.md)
- [Repository instructions](AGENTS.md)
- [Shared monorepo rule comparison](docs/monorepo-rules.md)
- [Claude entry point](CLAUDE.md)
- [Attribution and tool provenance](ATTRIBUTION.md)

Work in a dedicated monorepo worktree and keep changes within `Sieve_Harness/`. The shared checkout and other projects retain their existing workflows.
