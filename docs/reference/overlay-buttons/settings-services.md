# Settings, Services group

## 1. What the owner sees and does

In Settings, the Services group ("Services the buttons can call, and which ones Synapse runs.") holds one list,
Services: one line per service (its name, its other fields as a summary) with Edit and Remove, a status line under each
service Synapse runs (the Services menu's words, no controls), and Add at the foot. Add and Edit open a form of the
service's fields; the Token field is a password box that says "set" or "not set", is sealed with DPAPI when typed, is
kept when left empty, and has its own Clear. Enabled is not in the form: only the Services menu (and an approved ask)
changes it.

## 2. Behaviour

### The list (overlay-settings.v1 `services`, `$defs/service`)

```
setting services: list of rows, at most 40, row label = name                      (overlay-settings.v1.schema.json:433)
  group "services": "Services the buttons can call, and which ones Synapse runs."   (overlay-settings.v1.schema.json:22)
  row fields, in this order, with their words:                                     (overlay-settings.v1.schema.json:235-257)
    name           "Name"            ^[A-Za-z][A-Za-z0-9_]{0,39}$  "The name buttons use."
    manual_url     "Manual URL"      http(s)://127.0.0.1|localhost|[::1][:port][/path], <= 300  "Its UTCP manual, on this PC only."
    token_variable "Token variable"  ^[A-Za-z_][A-Za-z0-9_]{0,99}$  "The name in its manual's \"Bearer ${...}\"; only the token is supplied under it."
    token          "Token"           secret (x-secret)
    run_exe        "Program"         empty | X:\...\.exe, <= 260, placeholder C:\path\to\service.exe  "Empty: Synapse doesn't run it."
    run_args       "Arguments"       printable ASCII, <= 400  "As typed on a command line."
    run_cwd        "Starts in"       empty | X:\..., <= 260  "Empty: the overlay's folder."
    enabled        "Enabled"         boolean, readOnly  "Starts with Synapse. Change it from the Services menu."
    stop_tool      "Stop tool"       empty | tool name, <= 100  "Empty: Synapse ends its processes."
    status_tool    "Status tool"     empty | tool name, <= 64   "Reports its status to the stack monitor."
    status_path    "Status path"     empty | /path, <= 80, placeholder /status  "Or a status path on its manual's host and port."
    log_file       "Log file"        empty | X:\..., <= 200     "Shown in the monitor's Logs tab."
    restart_tool   "Restart tool"    empty | tool name, <= 64   "Empty: no Restart in the monitor."
    unload_tool    "Unload tool"     empty | tool name, <= 64   "Empty: no Unload in the monitor."
    kept           "Keeps items"     boolean  "It keeps captures while the override is on; they show in Kept items."
```

### Drawing a row

```
row fields drawn: every field but readOnly ones (enabled)                          (cog.py:385-395)
a secret field: whether it is set, never its text                                  (cog.py:396-397)
row status: services_run.row_view(row) -> status only, no controls here            (cog.py:101-112; services_run.py:112, 193-211)
  (the controls are the control dock's Services menu's, REQ-0047)
```

### Add, Edit, Remove (the owner's clicks)

```
_row(setting, fields, old):                                                        (settings.py:2552-2581)
  fields must be an object of the row's fields, else "<title>: a row is an object of its fields"
  a field the row does not have -> "<title>: no field <name>"
  a readOnly field sent (enabled) -> "<title>: Enabled is changed only by its own controls"   (settings.py:2561-2564)
  each other field: row[name] = value
  a secret field: empty keeps what it holds; else checked (1..2000, no control chars) and kept to seal
row_add(fields):                                                                   (settings.py:2638-2652)
  row = _row(.., None); whole list checked against the schema; row check (below)
  each secret field: sealed under services/<name>/<field> if typed, else any old one under that key deleted
  stored
row_edit(index, label, fields):                                                    (settings.py:2654-2671)
  index and label must still name that row ("row N is not X now ... nothing changed")
  row = _row(.., old); checked; row check
  secret typed: sealed under the new name (old key deleted if renamed); not typed and renamed: moved to the new name
  stored
row_remove(index, label):                                                          (settings.py:2673-2680)
  index and label must still name it; row check (old, None); stored; its secrets deleted
row check (services_run._row_check):                                               (services_run.py:124-141)
  new row: overlay-services.v1 schema; its run fields as a program action's (run_exe exists, run_cwd exists)
  renaming or removing a service while Synapse holds its process -> "Synapse is running <name>: disable it first"
list changed: states of services no longer listed are forgotten (not ones it holds) (services_run.py:143-148)
```

### Who may add or change a service

```
only the owner's clicks in Settings add, edit or remove a services row; no agent tool writes the services setting
  (agent_tools.py:1-26: the agent tools that change his setup are each an ask; none adds a service)
the token is read only by Synapse's own code (registry.secret), never in a tool reply or log  (settings.py:2425-2427)
```

## 3. Sources

- Synapse_Overlay `schemas/overlay-settings.v1.schema.json:22, 235-257, 433`; `schemas/overlay-services.v1.schema.json`.
- `synapse_overlay/settings.py:1049` (READ_ONLY services enabled), `2425-2431`, `2552-2581`, `2638-2680`.
- `synapse_overlay/cog.py:101-112`, `385-397`.
- `synapse_overlay/services_run.py:112, 124-148, 193-211`.

## 4. How the HUD holds it (port)

- A service stays a record of kind service under store.services (decision capability-registry; service-secrets). The
  Settings list is drawn from those records: the setting record names `records` (the store and kind) instead of a
  target and path; Add creates a record owned by owner, Edit updates it, Remove deletes it. The record's own schema
  (kind.service) is the row's schema; words, order, hidden and read-only fields are the setting record's.
- The token is a secret field of the row, sealed under `setting.services/<name>/token` (as the linked hosts' rows),
  moved on a rename, deleted with the row; the record's `token_secret` names that key. A token is kept only for a
  record the owner or the HUD owns.
- Arguments are typed on one line and kept as the record's list (`run_args`), split as Windows splits a command line.
- An agent can still add a service record with the generic create tool: the permission defaults ask the owner first, and
  the tool server refuses a secret or run fields on it (tools.guard). That is wider than the overlay, which gives
  agents no way to add one; it is kept, as decision service-secrets settles.
