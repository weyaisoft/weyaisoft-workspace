# Security (address, tokens, scopes, origins, what never leaks, reserved ids, no client HTML, hidden processes)

## 1. What the owner sees and does

Nothing on screen. He gives each agent or service its own token with `scripts/overlay_tokens.py add NAME --scopes ...`
(shown once, never again), lists them (never a token) and revokes one, which stops it at once. A web page can call
the overlay only if he names its origin in runtime/config.json. Nothing he sees ever pops a console window or steals
the keyboard, and the overlay's windows stay out of screen recordings.

## 2. Behaviour

### Where it listens

```
the tool server: a ThreadingHTTPServer on 127.0.0.1 only (port from runtime/config.json, default 8840)
SO_EXCLUSIVEADDRUSE: a second server on Windows cannot bind the same port
paths: GET /utcp and POST /tools/<name>; the screens' /screen paths and the cameras' /camera paths are served on the
  same port with their own keys (a screen's page token, reached through adb reverse; a camera window's key)
  (screens.md, cameras.md)
```

### Tokens

```
add_principal(name, scopes): name 1-64 letters, digits, . _ - starting with a letter or digit; a name with a live
  token refused ("<name> already has a token; revoke it first"); a revoked name may get a new one
  token = token_urlsafe(32); only SHA-256(token) kept in principals {name, token_sha256, scopes, created, revoked}
  the token is printed once: "Token for <name>. It is shown only now: put it in the client's .env as
  SYNAPSE_OVERLAY_TOKEN."
list: names, scopes, created, live|revoked (never a token or its digest)
revoke: revoked = now; every request looks the token up again, so it ends at once
principal_for(header): "Bearer <token>" -> look up by SHA-256, refuse a revoked row, compare digests with
  hmac.compare_digest -> (name, scopes + io); else 401 bad_token "a valid bearer token is needed"
a token's scopes are fixed when it is added: revoke and add again to change them
the principal's name is the owner every hub call records
```

### Scopes

```
items, styles, approvals, programs, settings, attention, scene, control, lights, io
each tool needs its one scope (agent-tools.md), else 403 out_of_scope "<tool> needs the <scope> scope"
programs as well: any item that starts a program (container_create's items, item_add, item_update; layout_show checks
  its saved items), and dock_slot_start
items as well: layout_save, layout_show
io: every live token holds it whatever it was issued with; the io-grants setting is the real permission (feed.md)
scopes are parsed strictly: each known, each once ("scopes are one or more of ..., comma-separated, each once")
```

### Requests from web pages

```
a request carrying an Origin header -> 403 origin_refused "requests from a web page are refused unless owner allows
  it", before the token is looked at, unless the origin is in allowed_origins
allowed_origins: exact origins only (scheme://lower-case-host[:port]); a path, wildcard, "null" or upper case is
  refused at start, never guessed
an allowed page: OPTIONS preflight (only with an Origin; else 405 not_preflight) -> 204 with Allow-Methods GET, POST,
  Allow-Headers Authorization, Content-Type, Max-Age 600, and Allow-Private-Network when Chrome asks; replies carry
  Access-Control-Allow-Origin <origin> and Vary: Origin; every call still needs a token
```

### What replies and logs never carry

```
errors: {error "code: reason", detail reason}; never a token or a stack trace
  a schema refusal names the field and the message cut to 500; a hub refusal cut to 2000
  anything unexpected -> 500 internal with the exception's kind only (nothing the caller sent)
the default per-request stderr line is switched off; the service log gets one line per call: the path (80 chars),
  the principal, the status and an error's code; never a token, a header or the inputs (logging.md)
a grant is never echoed: grant_redeem's schema checks only that it is text, and a malformed one is refused without
  being repeated; a grant never goes in an event, a log, a record or another reply (approvals.md)
settings_get never returns a secret; scene_get and part_get never give a secret, a button's tool or inputs, or a
  camera stream's address; docks_list never a path; services_list never a token or command line; cameras_list never a
  stream address
blocks reach the host cut down to the fields the page draws, so the page never sees a tool's inputs
the services.json import, the settings registry and the tokens CLI log names and whether a token came, never a token
```

### Size and shape limits

```
body at most 4,000,000 bytes (attention_post 16,000,000) -> 413 too_large; Content-Length must be a whole number
JSON in UTF-8 only; nesting deeper than 64 refused (counted without recursion)
inputs checked against the tool's own schema before the hub sees them
a refused request's unread body is read and dropped (up to the largest body, for 2 s) so the caller gets the reply
```

### Ids only the overlay may use

```
overlay-owned display keys have no owner/ before them: approvals- (asks, standing warnings), settings- (the cog and its
  panels), attention- (the bell, its panel), programs- (launcher, his docks), monitor- (the stack monitor), camera-
  (his camera windows), io-feed (the PC feed panel), io-voice (the speaking panel)
a container id or item id starting with any of them -> refused "ids starting with ... belong to the overlay"; the tool
  schema refuses container ids starting approvals-, settings- or attention- first
clicks, closes, losses and frame resets on those keys go to their own module only, never to a container; an ask is
  answered only by a click in its own window (approvals.md)
no tool answers, dismisses or expires an attention item; only the owner's click in the attention panel answers one
the overlay's own block types (settings_group, find, bell, media, camera, header, tabs, section, tiles, rows and the
  dock's own) are refused in a client's item
```

### No HTML or script from clients

```
the host's page builds every part from DOM nodes with textContent only; no network, no navigation, no HTML from an
  assistant; skin values arrive checked (colours #rrggbb, the font one of a fixed list) or nothing is drawn
the one innerHTML in the page copies the page's own ⋯ menu DOM into the menu window (not client content)
an attention review's HTML mock: the srcdoc of an iframe with an empty sandbox and its own policy (no script, network,
  form or navigation); images as data: URIs after their bytes are checked as PNG, JPEG or WebP
attention media arrive base64 inside the post and are written under runtime/attention/media/<item>/<media id>.<ext>,
  names made from the ids only; no path a caller names is ever read; the host reads item files only from there
the Feed's view templates are refused if they hold a script, a style attribute or an event handler; slots are filled
  with textContent; a link only for http or https with a host
io entries' text is plain or Markdown and never run as code
```

### Hidden processes and windows

```
the service runs under pythonw; scripts/overlay_service.py starts it DETACHED_PROCESS | CREATE_NO_WINDOW
the host process: pythonw with CREATE_NO_WINDOW and pipes
a program action: no shell, CREATE_NO_WINDOW, arguments as Windows splits them; a dock's script runs hidden through
  its interpreter (program-slot.md); schtasks and the build tools run hidden
every overlay window: WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST, excluded from capture
  (WDA_EXCLUDEFROMCAPTURE); focus only from the owner's click into a text field or the launcher's hotkey, given back after
scene_capture lets the windows into captures for under a second (3 s at most) and says if they may still be
  capturable (scene-capture.md)
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- Server, origins, tokens, scopes, errors: `synapse_overlay/service.py:1-44` (contract), `service.py:75-101`,
  `service.py:104-186`, `service.py:733-740`, `service.py:791-854`, `service.py:1082-1160`.
- Tokens CLI: `scripts/overlay_tokens.py:1-24`, `overlay_tokens.py:58-77`; table `synapse_overlay/store.py:42-43`.
- Never echoed or returned: `service.py:24-28`, `service.py:452-460`, `service.py:505-511`, `service.py:545-562`;
  `synapse_overlay/approvals.py:16-18`, `approvals.py:291-292`; `synapse_overlay/main.py:233-244`.
- Reserved ids: `synapse_overlay/hub.py:14-17`, `hub.py:28-34`, `hub.py:65-73`, `hub.py:115-124`,
  `hub.py:339-350`, `hub.py:761-764`, `hub.py:870-876`; `service.py:230`; `synapse_overlay/protocol.py:45-62`
  (overlay block types); `synapse_overlay/attention.py:11-14`.
- No client HTML: `synapse_overlay/host/panel.html:3-10`, `panel.html:1418-1419`, `panel.html:3475-3479`;
  `synapse_overlay/protocol.py:3-7`; `attention.py:1-10`; `main.py:359`; `synapse_overlay/feed.py:60`,
  `feed.py:63-69`, `feed.py:83-92`; `schemas/io-entry.v1.schema.json` (description).
- Hidden: `scripts/overlay_service.py:34`, `overlay_service.py:65-66`; `synapse_overlay/client.py:29`,
  `client.py:281-288`; `synapse_overlay/actions.py:358-363`; `synapse_overlay/host/host.py:10-12`, `host.py:76`,
  `host.py:82`, `host.py:1210-1211`, `host.py:34-38`.
- Settled: archive/PRD/prd.json REQ-0007 rev 7 (web pages refused unless named), REQ-0008 rev 7 (a token per agent,
  SHA-256 only, never in logs, events, replies or records), REQ-0013 rev 2 (hidden, never takes focus).

## 4. What the HUD does not have yet

Has:

- 127.0.0.1 only (`synapse_hud/service/server.py:1`, `server.py:50`), plus a Host header check that refuses anything but
  127.0.0.1:<port> or localhost:<port> (`server.py:21-22`, `server.py:157-159`), which the overlay does not have.
- Away from home (issue 335, `synapse_hud/service/remote.py`): a second listener on this PC's Tailscale address only
  (100.64.0.0/10 on the Tailscale adapter, found at run time; never 0.0.0.0, loopback or a home network), serving
  only the screen pages and Synapse Screen's /phone/ calls, each with a paired screen's own device token (SHA-256
  at rest); the agents' tool routes stay on loopback and refuse a tailnet Host. Bodies, images and answers go there
  only while the owner's Answer from your phone is on (read at each request); agents cannot set it, nor the screens'
  pairings (screens_known) or where they are served (screens_remote).
- A token per principal, only its SHA-256 kept, compared with every live principal's in constant time, revoked at once;
  `scripts/hud_tokens.py` issue, list, revoke, the token printed once (`synapse_hud/service/tokens.py:1-9`;
  `scripts/hud_tokens.py:1-11`).
- Origin refused unless in the config record's allowed_origins, preflight and read headers for an allowed page
  (`server.py:22-25`, `server.py:163-168`, `server.py:251-254`).
- Errors {error "code: reason", detail}, never a token, stack trace or the request body; the default request log off
  (`server.py:25-28`, `server.py:230-231`).
- Body, nesting and time limits from the config record (max_body, max_depth, request_timeout_s, request_deadline_s;
  `server.py:30-33`; `data/seed/config/service.json`).
- No client HTML in the page: drawn with textContent (`synapse_hud/pages/draw.js:25`, no innerHTML under
  `synapse_hud/pages/`); an attention HTML mock as its own sandboxed page with a strict policy
  (`synapse_hud/core/attention_pages.py`; bell.md).
- Hidden processes and windows: CREATE_NO_WINDOW across the HUD's starters (`synapse_hud/core/programs.py`,
  `core/screens/adb.py`, `core/linked.py`, `supervisor.py`, `scripts/hud_service.py` and others); windows
  WS_EX_NOACTIVATE and excluded from capture (`synapse_hud/host/win32.py:5`, `win32.py:24-29`, `win32.py:159`).

Partial:

- Scopes: the HUD has no per-token scopes; each tool record names a permission checked against rules on the element
  tree (`synapse_hud/service/tools.py:34-60`; `data/seed/stores/permissions.json`), so agents' reach is set per tool and
  node, not per token.
- Reserved ids: the trusted ask surface and other sealed stores are hidden from agents and shipped ids stay reserved
  (`tools.py:57`, `tools.py:289`; `synapse_hud/core/store.py:20`, `store.py:343`); there is no list of id prefixes
  refused to clients.

Lacks:

- The per-call log line: the server builds it (path, caller, status, error code; `server.py:243-244`) but
  `build()` is called without an emit, so it goes nowhere (`synapse_hud/service/__init__.py:10`,
  `synapse_hud/__main__.py:58`) (logging.md).
