# Architecture overview

The diagrams describe documented component relationships, not a newly tested end-to-end integration. The five projects are independent and can be inspected separately.

## Capsuleer

```mermaid
flowchart LR
  A[Capsule documents and schemas] --> B[Rust compiler]
  B --> C[Compiled world]
  C --> D[Rust / WASM runtime]
  D --> E[Web application and renderer]
  F[Convex-backed store] <--> E
  G[Agent tool] --> F
```

The compiler validates and assembles capsule data; the runtime evaluates declared behaviour. CAS exposes the resulting application and agent editing tools. Read the [compiler](../Capsuleer/crates/capsule-compiler/README.md), [runtime](../Capsuleer/crates/capsule-runtime/README.md) and [store](../Capsuleer/crates/capsule-store/README.md) documentation for the exact contracts.

## Sieve Core

```mermaid
flowchart TD
  A[Claude Code lifecycle events] --> B[Hook entry points]
  C[Core / user / project configuration] --> B
  B --> D[Rules and approval checks]
  B --> E[Context buckets and records]
  B --> F[Optional extensions]
  E --> G[Briefs and compaction repair]
  D --> H[Allow / stop / report]
  F --> H
  I[CLI and local web app] --> C
```

Rules, instructions, settings and hooks are layered configuration; optional extensions add specialised behaviour. Read the [configuration design](../Sieve_Core/docs/design/core-config.md), [buckets](../Sieve_Core/docs/design/buckets.md) and [known faults](../Sieve_Core/docs/reference-faults.md).

## E-Profiles

```mermaid
flowchart LR
  A[Public source material] --> B[Collection and extraction]
  B --> C[Evidence and engineering records]
  C --> D[Independent verification]
  D --> E[Versioned knowledge]
  E --> F[Lexical / dense retrieval]
  F --> G[CLI and agent consumers]
```

Evidence, derived decisions and methods retain source attribution and verification status. The [research charter](../E-Profiles/docs/RESEARCH.md), [evidence rules](../E-Profiles/docs/EVIDENCE.md) and [experiments](../E-Profiles/research/EXPERIMENTS.md) define the method and limits.

## Evo Auth

```mermaid
flowchart TD
  A[Browser and app integration] --> B[Auth routes]
  B --> C[Core authentication logic]
  C --> D[Convex adapter]
  C --> E[Node / SQLite adapter]
  C --> F[Signed tokens and session cookies]
  F --> A
```

The core defines shared authentication logic; storage and framework adapters provide integration points. The [security model](../Evo_Auth/docs/security-model.md) documents cookies, key rotation and limitations; the [standalone server guide](../Evo_Auth/docs/server.md) and [Convex guide](../Evo_Auth/docs/convex.md) describe alternative deployments.

## Synapse HUD

```mermaid
flowchart LR
  A[Coding agents] --> B[MCP / UTCP bridge]
  B --> C[Local tool service]
  C <--> D[Schema-defined SQLite records]
  D --> E[Renderer and Windows window host]
  E --> F[Human operator]
  F --> C
  C --> G[Provider response routing]
  G --> A
```

The framework represents docks, elements, tools, behaviours and permissions as records. Read the [project README](../Synapse_HUD/README.md) and [planning records](../Synapse_HUD/PRD/README.md) for specifics.
