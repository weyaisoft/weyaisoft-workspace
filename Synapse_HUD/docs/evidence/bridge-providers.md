# Evidence: MCP bridge and providers (IMP-0013, TST-0010, TST-0008 through the bridge, TST-0015 precursor)

Built and tested on the owner's PC inside the repo only: the repo `.venv`, `bridge/node_modules` from
`npm install` in `bridge/` (exact versions in `bridge/package-lock.json`, nothing global), temp databases under the
system temp folder, the tool server on a free loopback port the OS picks (never 8840 or 8850). The real bridge runs as
`node bridge/start.mjs`, started hidden (`CREATE_NO_WINDOW`) and driven over stdio as an MCP client would. No thread on
the owner's T3 and no pane in his herdr was created or touched: the host commands are `tests/doubles/host_double.py`,
named in the provider records' `command` field, and the bridge's environment is cleared of every real T3, herdr,
Claude and Codex variable.

## What was built

- **Bridge config** (`bridge/`): `package.json` pins `@utcp/mcp-bridge` 1.1.0; `start.mjs` runs it on
  `hud.utcp.json` (the manual `hud` at `http://127.0.0.1:8850/utcp`, the config record's port). UTCP looks a manual's
  variables up with the manual's name in front, so `start.mjs` hands `SYNAPSE_HUD_TOKEN` to it as
  `hud_SYNAPSE_HUD_TOKEN`, in its own process only; the token is never in a file. It sends the bridge's own log lines
  to stderr so stdout carries only MCP.
- **Project `.mcp.json`**: Claude Code sessions in this repo start the bridge with `${SYNAPSE_HUD_TOKEN:-}` and the
  identity variables filled from Claude Code's environment.
- **`scripts/hud_bridge.py`**: `write`/`check` make both files from the records (port from `config.service`, identity
  variables from the provider records); `snippet` prints the user-level entries for Claude Code and Codex; `install
  --claude --codex` prints what it would do and writes only with `--write` (the owner's yes needed).
- **Provider records** (`data/seed/providers/`, `kind.provider` extended): T3 Code (`T3CODE_THREAD_ID`; answer by
  `t3 thread send <thread> -`, which T3 queues as the thread's next turn; status by `t3 thread show --json`), herdr
  (`HERDR_ENV`, `HERDR_PANE_ID`, `HERDR_WORKSPACE_ID`; answer held until `herdr agent get` reports idle or done, then
  `herdr agent prompt <pane> <line>`; arrival checked with `herdr agent read`), Claude Code (`CLAUDECODE`) and Codex
  (token and repo only): no answer sent, the agent waits through the answer tool. Status words map to working, done,
  waiting (on the owner) or unknown in data.
- **Identity and answer-back** (`synapse_hud/service/providers.py`, `server.py`): the bridge sends
  `X-Synapse-Identity` (its identity variables and working folder) on `GET /utcp`; the server checks it (400
  `bad_identity` otherwise), picks the host from the records and puts the checked identity into each tool's call
  template, so the agent's calls carry it. An ask is remembered with that identity; when the owner answers, one delivery
  is queued and a worker sends it hidden, ending the whole process tree at the record's timeout, and checks whether a
  timed-out send arrived before sending again. The line carries the answer and the ask id, never the grant. Only
  provider records in `store.principals` owned by owner or synapse are used, because their command is run.
- **Where an answer goes** (review A loop 2, replacing loop 1's token-only binding; the orchestrator's decision
  `provider-answer-back`): to the thread or pane the asking agent claims in its identity header, as the old overlay
  trusted `reply_to`. The claim is bound when the ask is made, from that call's own header, and only for the caller's
  own pending ask; a later header, or the same ask named again with another claim, never moves it. The line names
  the asking agent (`{agent}`, its principal name), so an answer that reaches the wrong thread shows whose it is. A
  principal's `answer_to` (set only by the owner with `scripts/hud_tokens.py issue NAME --answer-to PROVIDER TARGET`)
  overrides the claim when present. An answer to an ask made under a token since revoked or issued again is not
  sent (review B loop 2). Host commands get the service's
  environment without `SYNAPSE_HUD_*`/`hud_*`, so the token never reaches t3 or herdr.
  `bridge/.npmrc` sets `ignore-scripts=true` (no locked package has an install script).
- **Review B loop 1**: `hud_tokens.py issue --answer-to` refuses, in plain words, a provider that sends no answers
  (or does not exist) and a thread or pane id its record's `target_pattern` does not take. A batch-file host (t3 is
  `t3.cmd`) is never started with an argument holding a character cmd.exe reads as its own (`"%!^&|<>()` or a
  control character); the T3 line already goes on stdin. A send that timed out is sent again only when the host shows
  its whole recent history without the line (herdr: fewer lines than read; T3: fewer messages than read); when the line
  may have scrolled out of reach it is dropped, never sent twice, and the agent collects through the answer tool.
  Herdr's arrival check no longer names ready words in code: it is reached only once the record's `ready_statuses`
  hold. The bridge's `@modelcontextprotocol/sdk` is overridden to 1.32.2 (npm overrides, exact), clearing its eight
  advisories; zod stays 3.25.76 because zod 4 makes `@utcp/sdk` 1.2.0 reject the bridge config (GHSA-mrhx-c7xc-m3w5
  needs oversized input to a zod schema, which only the agent the bridge serves could send it).
  `npm config get ignore-scripts --prefix bridge` from the repo root is `true` (the project `.npmrc` is read).
  `run_hidden(['t3.cmd', '--version'])` and `run_hidden(['herdr', '--version'])` with a fake `SYNAPSE_HUD_TOKEN` set
  answer `t3 v0.1.7` and `herdr 0.9.5`, so the scrubbed environment still runs both.
- **Review B loop 2**: an ask records the SHA-256 of the token it was made under, and an answer is queued and sent
  only while that is still the principal's live token. Before this, issuing a name's token again (which ends the old
  one) let answers to the old token's asks go out. `test_no_answer_is_sent_for_an_ask_made_under_a_token_issued_again_since`
  covers both a queued answer and one given after the new token.
- **Review A loop 3**: the token an ask is bound to is the one its call was made with (the server passes the
  SHA-256 of the bearer token it verified), not whichever token is live when the ask is recorded, so a token issued
  again while the call is answered cannot carry the old token's ask. `test_an_ask_is_bound_to_the_token_its_call_was_made_with`
  failed on the old code (the answer was sent).

## Host commands on this PC (read-only checks: `--help`, `--version`, `herdr api schema --json`)

- herdr 0.9.5 on PATH (`~/.herdr/packages/standalone/releases/0.9.5-fork.ee5bfb5-x86_64-pc-windows-msvc`). `agent
  prompt <TARGET> <TEXT>` rejects a blocked agent with `agent_blocked` and does not queue; targets are a pane id
  (`w1:p1`) or a live agent name. Its bundled API schema gives `agent get` as `result.agent.agent_status` (idle,
  working, blocked, done, unknown) and `agent read` as `result.read.text`.
- t3 v0.1.7 at `T3CODE_CLI_PATH` (`%USERPROFILE%\.t3\bin\t3.cmd`), not on PATH. `thread send <thread> <message|->`:
  "A busy thread gets it as its next turn; nothing is interrupted." `thread show --json --messages N <thread>`; the JSON
  shape (`thread.threadId`, `thread.activeRunId`, `messages[].role/text`) is the one Synapse_Overlay's delivery.py reads.

## Checks run

`.venv/Scripts/python.exe -m unittest tests.test_bridge -f`: 14 tests OK (review A loop 2).

- `test_manual_through_the_bridge_lists_exactly_the_tool_records_and_answers_per_agent`: `list_tools` through the
  bridge is exactly `hud.<name>` for every tool record; describe through two bridges answers `agent:alpha` and
  `agent:beta`.
- `test_no_token_a_forged_token_or_a_web_page_is_refused`: a bridge with no token or a forged one registers no tools
  and its calls fail; `GET /utcp` with an `Origin` is 403 and with a malformed identity 400.
- `test_t3_answer_reaches_the_asking_thread_once` (TST-0010): the ask is tied to `provider.t3`, thread
  `thread-test-1` and the bridge's working folder (T3 wins over `CLAUDECODE` by order); status is waiting while the
  ask is open, then done; the owner's Approve gives exactly one `thread send thread-test-1 -` whose line names the ask and
  holds no grant; a second step sends nothing. A send that hangs is ended at the timeout, then found in the thread and
  not sent again (two sends in all for two asks).
- `test_herdr_answer_waits_for_the_turn_to_end_and_reaches_its_pane_once` (TST-0010): tied to `provider.herdr`, pane
  `w1:p1`; held while the agent is working (no prompt), sent once when it is idle, then nothing.
- `test_an_answer_goes_to_the_thread_the_asking_agent_claimed_and_names_it`: alpha's token binds nothing; the owner's
  Approve gives one `thread send thread-test-1 -` (the thread alpha claimed) whose line says `from agent alpha` and
  holds no grant.
- `test_a_later_header_cannot_redirect_an_answer`: alpha asks from `thread-test-1`, then calls with a header claiming
  `thread-test-2` and the same ask is named again with that claim; the one send goes to `thread-test-1`. It fails
  (the send goes to `thread-test-2`) when `asked()` records the ask again.
- `test_answer_to_overrides_the_claimed_thread_or_pane`: `in_herdr` (bound to pane `w1:p1`) claims a T3 thread and
  `in_t3` (bound to `thread-test-1`) claims the herdr pane; each answer goes where its token is bound, naming its agent.
- `test_claude_code_and_codex_alone_get_nothing_sent_and_wait_through_the_answer_tool`: no host command runs; the
  answer tool gives waiting, then approved.
- `test_an_agent_uses_the_hud_through_the_bridge` (TST-0015's automated precursor): through the bridge an agent
  describes a dock (where, holds, kind inputs and outputs, for_you), finds a button, presses it, creates a button,
  moves it to another dock and deletes it (each after the owner's Approve and the grant collected through the answer
  tool), and reads the matrix.
- `test_the_bridge_config_files_match_the_records`.

Each provider test failed with its behaviour patched out (arrival check always false: a second send; the herdr hold
removed: sent while working; the identity not echoed into the manual: no answer-back).

Impacted modules: `unittest tests.test_service tests.test_service_control tests.test_store tests.test_host
tests.test_smoke tests.test_bridge -f`: 37 tests OK (TST-0008 unchanged and passing). `scripts/hud_matrix.py --check`:
matrix.md matches the records. `scripts/hud_bridge.py check`: the bridge config matches the records.

## Not exercised here; the final proof on the owner's PC must

1. Install the bridge in the main checkout (`npm ci --prefix bridge`), issue a token (`scripts/hud_tokens.py`;
   `--answer-to` only to send its answers somewhere other than the thread or pane its agent claims), set
   `SYNAPSE_HUD_TOKEN` in his user environment, and, with his yes, add the user-level entries
   (`scripts/hud_bridge.py install --claude --codex --write`).
2. In a real Claude Code session (TST-0015), check that `${VAR:-}` in `.mcp.json` and the user-level entry is filled
   from Claude Code's environment, the bridge starts from the project root (`bridge/start.mjs` is relative) and the
   agent can describe, find, act, create, move, delete and read the matrix with each change on screen.
3. In a real T3 thread: `T3CODE_THREAD_ID` reaches the bridge, the HUD service (started by `scripts/hud_service.py`,
   which may not have `T3CODE_CLI_PATH`) finds `t3.cmd` at `%USERPROFILE%\.t3\bin\t3.cmd`, and the owner's Approve lands
   once in that thread as its next turn.
4. In a real herdr pane: `herdr` resolves from the HUD service's PATH and reaches his herdr server outside a pane,
   `agent get <pane>` gives `result.agent.agent_status` as the schema says, the answer waits for the turn to end, and
   `agent read` output is JSON or text (both are read).
5. Codex: whether its MCP server environment has `SYNAPSE_HUD_TOKEN` through `env_vars` (Codex's app-server daemon
   builds MCP environments from its own process, not the thread's), and that a Codex agent is seen as `provider.codex`.
