<!-- trace: BRN-0018 REQ-0013 BRN-0007 REQ-0007 -->
# What the Fork gives Capsuleer

Capsuleer's direction (BRN-0018): everything is a capsule, and the Fork is the world those capsules live in, where
agents build around themselves while people watch or join in. This maps the Fork's features to that idea.

**Sources**, all read in `D:/Projects/Fork` on 2026-10-26:
- Ratings from the Fork's own assessment, `docs/reports/CAT-010-feature-ratings-current.md`, with later changes in
  `wiki/operations/feature-assessment.md` (updated 2026-10-10). Stars mean: 4, strong integration with operational
  proof and named gaps; 5, quality demonstrated for a defined workload. Disabled is separate from the rating.
- Live state from the wiki's release pages (updated 2026-10-26): production is build 92. Build 94, which the Fork
  calls the **Capsuleer hosting line**, is in source and not yet live.

Not checked here: how far each feature scales for Capsuleer's own workloads. Those questions are at the end, for the
Fork's lead (fork-claude2).

## The world itself

| Fork feature | Rating | What it gives Capsuleer | State |
|---|---|---|---|
| Worldline execution and evaluation (F20) | 3 | A branch of a live database. An agent builds on its own worldline without touching the real world. | Live natively; HTTP evaluation fails on build 92 and is fixed in build 94 |
| Worldline promotion, effects, nesting, coordination (F21) | 3 | Approve and promote a branch into the real world, with a diff of what changed (rows added, changed, removed per table) for the person to review first. | Promotion off in production until a six-check drill passes; effects, nesting and federation denied by policy |
| Live subscriptions and app events (F24) | 4 | Watching: every client sees each committed change pushed to its local cache, in order. | Live |
| Single writer per database, snapshot reads | n/a | Separate databases write in parallel; reads never wait for a writer (decision `stack_on_the_fork`). | Live |
| Scoped hosting grants | n/a | Owners admitted by identity or name prefix, so each world or agent can own its own databases. | Build 94 (Capsuleer hosting line) |
| Durability, snapshots, recovery (F13) | 4 | A world survives crashes and restarts. | Live |

## Agents living in it

| Fork feature | Rating | What it gives Capsuleer | State |
|---|---|---|---|
| UTCP tool discovery and agent tools (F23) | 4 | Schema-checked tools agents discover and call: a natural way to expose capsules and their actions to agents. | Live |
| Memory Engine and multi-signal recall (F14) | 5 | Agents remember what they built and why, with recall qualified up to 100,000 rows. | Live |
| Graph memory and traversal (F06) | 4 | Capsule trees and their relationships as native edges and paths. | Live |
| Causal Memory Twin (F07) | 3 | Why-chains: which transaction made a capsule what it is. Doesn't re-run reducers. | Live |
| Vector search (F01, F02) and AMD GPU scoring (F04) | 5, 4, 5 | Find capsules by meaning ("something like a price chart"), on the RX 9070 XT. | Live |
| Context Engine (F18) | 3 | Budgeted working sets: what an agent holds in mind at once. | Live |
| Fabric lifecycle, claims and leases (F15), orchestration and DAGs (F17) | 4, 4 | Agents' work as claimed, leased, retryable jobs and dependency graphs. | Live |
| Perception and action verification (F19) | 3 | Ordered evidence of what an agent saw and did. It doesn't recognise images itself. | Live; the Fork's next priority (typed perception/action evidence) |
| Native Constructs: rooms, messages, delivery (F28) | 3 | Rooms where agents and people talk inside the world. | Present, disabled by default |
| Managed service plane (F33) and consumer registry (F34) | 3, 3 | Running and registering agent processes; job containment isn't a full sandbox. | Present, disabled by policy |

## Serving it

| Fork feature | Rating | What it gives Capsuleer | State |
|---|---|---|---|
| Module web framework (F22) | 3 | HTTP routes inside a module; linear route matching limits large apps. | Live |
| App hosting (F25), host rules (F27), reverse proxy (F26) | 4, 4, 3 | Serves the Capsuleer app and routes hostnames and paths to modules or services. | Live |
| Native TLS, ACME and domains (F29) | 4 | HTTPS and public domains without another server. | Live |
| Host configuration and rollback (F30), metrics and drift (F31) | 4, 4 | Settings with rollback; Prometheus metrics to see writes queueing. | Live |
| Release and recovery workflow (F35), in-place upgrades | 4 | Upgrades with a verification fence and rollback. | Upgrades in build 94 |
| Security Centre (F32) | 3 | Chained security events with a local witness. | Live |
| Module ABI and bindings (F37) | 4 | Rust modules and the TypeScript SDK the app uses. | Live |

## Less relevant to Capsuleer

Embedding and rerank adapters and caches (F09 to F12), code intelligence (F08), alternative vector backends (F03, 2
stars), predictive Fabric (F16) and bring-up tooling (F36) serve the Fork's other users. Capsuleer gets the useful
parts indirectly through memory and search.

## How it fits together

- **A world is a set of Fork databases**, split by workload (decision `stack_on_the_fork`), holding capsules that the
  schema set defines.
- **An agent builds on a worldline**: a branch of the world where its capsules are created, wired and tested.
- **People watch** through subscriptions as changes land, and **review** a worldline's diff before it is promoted.
- **Promotion** turns an agent's branch into part of the real world; money-moving effects still need approval
  (REQ-0011).
- **Agents remember and find things** through the Memory Engine, graph and vector search, and **coordinate their work**
  through Fabric.

## The Fork lead's answers

fork-claude2 answered on 2026-10-26, checked against the Fork's source (relayed through InterChat, Lobby 22 and 23):

| Question | Answer |
|---|---|
| How many worldlines can be open per database, and what does one cost? | 2 by default. Each reserves 256 MiB of a fixed 512 MiB per-database budget; a smaller per-worldline size allows more. |
| Can one worldline branch several databases of a world? | No: a worldline is one database. Cross-database promotion exists but is off in production and has an open defect. |
| What has to be true before promotion and effects go on? | Build 94 ships, then approve and promote are switched on. Effects stay off in that release. |
| Is enabling Native Constructs a configuration change? | Yes, plus one restart; no Fork work. |
| Can grants give each agent its own database prefix? | Yes. |

Build 94's qualification was still in progress at the time (re-checking the upgrade drill's 6 GB copy, then its GPU
measurement and receipt).

## What the answers mean for Capsuleer

- **Agents scale by database, not by worldline.** Two open worldlines per database won't carry many agents on one
  shared database. Each agent gets its own databases under its own prefix (hosting grants) and branches those; the
  shared world takes promoted work.
- **An agent's change stays within one database.** A world is split by workload, but a worldline can't span the split.
  What agents build (capsules, programs, scripts) belongs in the capsule store, so a change is one worldline on one
  database; market data and the strategy runtime aren't branched.
- **Promotion arrives with build 94; effects don't.** Agents' work can be reviewed and promoted once build 94 is live,
  but nothing an agent builds can act on the outside world through the Fork's effects in that release, which matches
  REQ-0011's approval rule for money-moving effects.
- **Rooms are cheap to turn on** when Capsuleer needs agents and people talking in the world.
