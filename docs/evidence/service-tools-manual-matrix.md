# Evidence: service, tool records, UTCP manual and matrix (IMP-0012, TST-0008)

Built and tested on the owner's PC inside the repo only: the repo `.venv`, temp databases under the system temp folder
(removed by each test), the tool server on a free loopback port the OS picks (never 8840, Synapse_Overlay's, or 8850,
the HUD's own), never `runtime/hud.db`. Requests are real HTTP; one call goes through the stock UTCP client
(utcp 1.2.0, utcp-http 1.1.15). The hidden service start in `tests/test_service_control.py` launches
`pythonw -m synapse_hud` with `DETACHED_PROCESS | CREATE_NO_WINDOW` on a temp runtime folder and port 0.

## What was built

- **Tool server** (`synapse_hud/service/server.py`): standard library `ThreadingHTTPServer` on 127.0.0.1 only, on the
  config record's port (`config.service`, default 8850). `GET /utcp` is the UTCP manual, generated from the tool
  records each time it is read (same shape as Synapse_Overlay's: args as `body_field`, `Bearer ${SYNAPSE_HUD_TOKEN}`);
  `POST /tools/<name>` runs one. A request with an `Origin` header is refused (403) before anything else unless the
  config record names that page; a named page gets its preflight and CORS headers and still needs a token. Errors are
  `{error, detail}`, never a token or stack trace; 202 means waiting for the owner's Approve.
- **Tokens** (`synapse_hud/service/tokens.py`, `scripts/hud_tokens.py` issue, list, revoke): one principal record per
  agent (`principal.<name>`), only the token's SHA-256 kept, compared with every live principal's in constant time; a
  revoked token ends at once. The caller (`owner` or `<type>:<name>`) comes from the verified token only. Works while
  the service is stopped.
- **Tool records** (`data/seed/tools/`, `store.tools`): describe, find, act, create, move, delete and matrix, each with
  name, description, input and output schema, kinds, permission and capability. `synapse_hud/service/tools.py` maps a
  record's capability name to code; a new record naming an existing capability needs no code. The render tools are
  IMP-0011's and are not added here.
- **Answers for the asking agent**: describe gives where the element is, what it holds, its kind's inputs, outputs and
  actions, its settings and behaviour, and `for_you`: what the caller can do, what needs the owner's Approve and what it
  cannot, read from the permission data (bypass counted). find lists only what the caller may see; matrix adds what
  each tool answers the caller by default.
- **Permission on every call**: the tool's permission and the write the capability makes (`tool:create`,
  `tool:move`, `tool:delete`, `action:<name>`) are resolved on every node touched (both ends of a move, every node of
  a deleted subtree); the strictest stands and its request decides, so a grant is single-use and bound to caller,
  action, node and inputs. A tool must be listed in the node kind's `tools`. Acting on a behaviour also goes through
  the behaviour's own capability check (`Behaviours.run`), and `Behaviours.check()` runs before a behaviour, or an
  element naming one, is created or moved.
- **Never loosened by an agent**: no tool calls `approve`, `refuse` or `set_approval_mode`. A write by anyone but
  the owner is refused when it touches `store.permissions`, `kind.permission` or a principal, removes or changes a
  permission rule, or runs a behaviour that would change a setting on one of those; this holds in bypass too.
  writeOnly fields (a principal's token hash) are never shown and sealed stores are hidden from agents.
- **Matrix** (`synapse_hud/service/matrix.py`, `scripts/hud_matrix.py`): every kind's inputs, outputs, actions, tools
  and capabilities and every tool's permission, generated from the kind and tool records, served by the matrix tool
  and written to `docs/generated/matrix.md`.
- **Service start** (`synapse_hud/__main__.py`, `synapse_hud/service/__init__.py`): loads the seed, builds the store,
  permissions, behaviours (with programs and services) and the tool server, writes the port to `runtime/service.json`
  once it answers; a missing config record or a port that cannot be taken exits 2 with the reason in
  `runtime/service.log`. `scripts/hud_service.py start|status` show the port; `--port` starts a copy on another port.
- **Data**: new `kind.config`, `store.config`, `config.service`, `store.tools` and seven tool records; the principal
  kind's token hash marked writeOnly with an `issued` date; the permission defaults let agents and providers use
  `act` (whose action or capability is still checked) and `matrix` at once; `store.principals` refuses agents and
  providers everything but describe and find.

## Checks

```
.venv/Scripts/python.exe -m unittest -f tests.test_service
.....
Ran 5 tests in 18.658s
OK

.venv/Scripts/python.exe -m unittest discover -s tests -f
Ran 32 tests in 65.727s
OK
```

- `test_manual_lists_exactly_the_tool_records_and_a_new_record_needs_no_code`: the manual's tools are exactly the
  tool records (inputs, outputs and URLs from the records); a `look` record added to the store appears in the manual
  and answers with no code change; the stock UTCP client reads the manual and calls describe, answered for
  `agent:alpha`.
- `test_forged_or_missing_token_and_a_web_page_are_refused`: no token, a forged token and the token's hash all get
  401 on both paths; a valid token with an `Origin` header gets 403; a revoked token gets 401 at once; a page named in
  the config gets its preflight and CORS headers and still needs a token.
- `test_describe_answers_for_the_asking_agent`: the same button described by `agent:alpha`, `agent:beta` and
  `owner` gives each its own can / needs Approve / cannot lists (beta cannot delete under a dock that refuses it);
  a principal's token hash is not shown.
- `test_agent_cannot_loosen_a_permission_or_approve_its_own_ask`: a create asks; a forged grant does not pass; a
  `caller` argument is refused; no tool or capability approves, refuses or sets bypass; the owner's grant lets the same
  call through once and the agent becomes owner. In bypass the agent still cannot lengthen grants through a
  behaviour, move the permission defaults, delete the permission kind, move or create a principal (one as the owner),
  or move a button out of a dock that denies it. A behaviour with bad inputs is refused by `Behaviours.check()`.
- `test_matrix_matches_the_data`: every kind's actions, inputs, outputs, capabilities and tools and every tool's
  permission match the records; changing a kind's tools changes the matrix and what the tools allow with no code
  change; `docs/generated/matrix.md` matches the records (`scripts/hud_matrix.py --check`).
- Each of the five tests failed when its behaviour was patched out (the write guard, the origin check, per-caller
  answers, the records behind the manual, the kind's tools in the matrix).
- `tests/test_service_control.py` round trip: the hidden service starts on a free port, `status` reports it, the tool
  server answers 401 without a token, and stop ends it.

## Security review B, loop 1 (fixes, regression tests)

Main (IMP-0007's security review) merged in first. Each test below failed on the code before its fix.

- The HUD's tool records now list their output properties (open maps such as a node's fields and settings as
  `additionalProperties` schemas, which `services.declared()` now honours), so a HUD tool called through a service
  keeps its answer: `test_manual_lists_exactly_the_tool_records_and_a_new_record_needs_no_code` calls describe through
  the stock client and reads `for_you`, the node's fields and what it holds.
- A request whose Host is not `127.0.0.1:<port>` or `localhost:<port>` gets 403 `host_refused` (DNS rebinding):
  `test_forged_or_missing_token_and_a_web_page_are_refused`.
- Errors name the field and the rule it breaks, never the value sent (REQ-0052), for tool args, an act input and a
  created record: `test_errors_name_the_field_and_rule_never_the_value`.
- `max_body`, `max_depth`, `request_timeout_s` and the new `request_deadline_s` are fields of the config record
  (kind.config); every read of a request waits at most the time left before the deadline, so a client sending a byte
  at a time is dropped: `test_a_client_that_drips_its_request_is_dropped_at_the_deadline`.

```
.venv/Scripts/python.exe -m unittest tests.test_service tests.test_service_control tests.test_behaviours tests.test_store -f
Ran 39 tests in 121.870s
OK
```

## Not covered here

- TST-0015 (an agent through the MCP bridge on the owner's PC) needs IMP-0013's bridge config and providers.
- How the owner's grant reaches the agent (the trusted surface, IMP-0010; answer-back through providers, IMP-0013).
- The render tools (IMP-0011) and the logon task (REQ-0051) are not in this ticket.
