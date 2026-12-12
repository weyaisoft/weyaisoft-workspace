# Synapse HUD

Synapse HUD is a Windows desktop overlay that lets coding agents surface notifications, questions and review requests to a human operator, then route responses back to the originating agent. Its interface is driven by records rather than a separate implementation for each panel.

## Capabilities

- A dock-based desktop interface with configurable layouts and themes.
- Notifications, questions and review requests routed through a local tool server and MCP bridge.
- Schema-defined records for UI elements, behaviours, tools, providers and permissions.
- A render tool and recorded Windows VM interaction tests.

## Architecture and evidence

Python hosts the tool service and Windows windows through pywebview/WebView2. SQLite stores the records; the rendering and permission layers interpret them. T3 and herdr integrations route responses through provider records.

See the [component map](../docs/architecture.md#synapse-hud), [planning records](PRD/README.md) and [recorded notification and review tests](docs/evidence/bell-mute/final/README.md). The latter links to actual interaction captures and states what passed. Individual features have their own evidence; these records are not a blanket claim of production readiness.

## Local setup

Use a Windows environment with CPython 3.12 and WebView2. From the project directory, create a virtual environment and install the pinned dependencies:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

The entry point is `pythonw -m synapse_hud`; it opens the desktop interface and starts configured services. Use an isolated test environment and review the local configuration before running it. The `--no-windows` and `--runtime` options support isolated service testing. For a scoped store test:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_store -f
```

## Development

Development uses Fleet 1.0.0 and structured JSON planning records. See [AGENTS.md](AGENTS.md) for project rules, [PRD/README.md](PRD/README.md) for requirements and [the workspace README](../README.md#development) for the worktree workflow. Fleet checks and generated starter records are not product acceptance. Never commit real environment secrets.

## Agents through the MCP bridge (ARC-0008, ARC-0009)

Agents in Claude Code and Codex reach the HUD's UTCP manual through `@utcp/mcp-bridge` 1.1.0, installed in this repo
only: `npm ci --prefix bridge` (exact versions in `bridge/package-lock.json`). `bridge/start.mjs` runs it on
`bridge/hud.utcp.json`; `.mcp.json` connects Claude Code sessions in this repo. The token is passed by variable name
only (`SYNAPSE_HUD_TOKEN`, issued with `scripts/hud_tokens.py`), never written into a file. Both config files are made
from the records by `scripts/hud_bridge.py write` (`check` compares them). `scripts/hud_bridge.py snippet` prints the
user-level entries for Claude Code and Codex, and `install --claude --codex --write` adds them; that writes outside the
repo, so it runs only with explicit maintainer approval. Maintainer answers go back to T3 threads and herdr panes as the provider records
in `data/seed/providers/` say, to the thread or pane the asking agent claimed when it asked (a later claim never
moves it); the line names the asking agent, so one that lands in the wrong thread shows whose it is. A token issued
with `scripts/hud_tokens.py issue NAME --answer-to provider.t3 <thread id>` (or `provider.herdr <pane id>`) sends its
answers there instead of the claimed one. The agent always collects the grant through the answer tool. Outcomes are logged to `runtime/providers.log`.
