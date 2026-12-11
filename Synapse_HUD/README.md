# Synapse_HUD

Synapse HUD provides an interaction surface for agents to route requests and collect user responses through an MCP bridge. Development uses Fleet 1.0.0 and structured JSON planning records.

On GitHub this project is the `Synapse_HUD/` folder of the monorepo [weyaisoft/weyaisoft-workspace](https://github.com/weyaisoft/weyaisoft-workspace). Work is plain git and gh: that folder stays on `main` and each branch, named `hud/<what>`, has a worktree of its own; pull requests titled `Synapse_HUD: ...` against `main`, merged with a merge commit (the procedure is in the synapse-hud-rules skill).

Start with `PRD/README.md` and record the project intent before implementation.
Run the Fleet skill with `--check` to inspect setup (`/fleet` in Claude, `$fleet` in Codex). Generated starter files are not product acceptance or sign-off.

Local hooks give a brief at SessionStart (current and open branches, open pull requests and issues through `gh`, the note the last session left and the decisions and pitfalls counts), write `.fleet/last-session.md` at SessionEnd (branch, commits made and uncommitted files, from Git), rebuild the code map `.fleet/codemap.md` (every folder and file with its purpose, entry points and callers; generated, git-ignored, never edited by hand; `scripts/code_map.py` rebuilds it on demand) and run a completion check at Stop (open promises, test claims without a test run, unmentioned uncommitted changes). A prose check at Stop sends a final reply back once when it holds an unambiguous AI-writing tell (stock chatbot phrases, staged openers, not-X-but-Y contrasts), ignoring code and quotes; the unslop skill covers the rest. A deterministic hard-line hook runs before tool calls and on the final reply (secrets, hidden child processes, force-push, writes outside the repository, fail-fast tests, models in `agents.json`, timescales); if it breaks it allows the action and logs why. `.env` is copied whole from the machine's master env file; `.env.example` lists its key names without values. Never commit `.env`.

`agents.json` sets which sub-agents may run here (the claude preset): each kind of work names its provider, model and effort range.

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
