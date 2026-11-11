# Memory scout

`memory_scout_hook.cjs` is the host adapter; `memory_scout.py` is its worker.
The adapter locates the repository above `scripts/` and launches its
`temp/traceability-venv/` interpreter hidden, without a child shell.

The scout reads the configured record sources, entry-point documentation and
`.agents/skills/*/SKILL.md`. It does not index arbitrary files or `.env` contents.
Credentials and secret values used for redaction come from the target's process
environment or private `.env`; never distribute those values with the source.

Normal retrieval sends redacted context to the inherited TypeSafe integration.
Use requires authorization for that provider/model. `--offline` exercises local
fallback without a provider call. Retrieval failures return a manual-search
notice rather than a verified retrieval claim. Brief excerpts remain untrusted
context and require source verification.

The compaction hook checks whether the saved brief's sources are still current
before replay. State and redacted run audits live in the target's
`temp/memory-scout/<session-hash>/`; they remain private runtime data.

The included defaults use JSON records. Inspect bindings and consumer shapes
before adopting in a project using YAML or a different task layout. See the
Fleet hook kit's ADOPT.md for consolidation and host checks. The source tests
exercise synthetic transports and do not establish automatic host delivery.
