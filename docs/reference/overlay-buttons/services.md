# Services (control dock)

## 1. What the owner sees and does

The fifth key on the control dock, tooltip "Services". Clicking it opens the Services menu in its own panel: one line
per service in his Services setting, with a status line (Enabled or Disabled, then its state, its pid, or why it
failed) and its controls: Enable, or Disable and Restart. Enable acts at once; Disable and Restart first raise an
Approve/Deny ask on the trusted surface. A second press or the panel's × shuts it.

## 2. Behaviour

### The key

```
KEY services ON control dock:
  id "services", label "Services", icon "service", no hotkey; tooltip = label
  left click -> service (settings-cog, "services", {}) -> open_or_shut_menu("services")
```

Menu panel mechanics (own panel `settings-control-services`, region settings-panel stepped 4 x 32 px, second press or
× shuts it, "Not done: …" notice, redraw after each click, lines named by index and label): as in
[docks.md](docks.md), "Menu panel".

### The Services menu

```
draw Services menu:
  rows = the "services" setting's rows (name, manual_url, token_variable, run_exe, run_args, run_cwd, stop_tool,
         enabled ...)
  box "Services", items row "Services": per row:
    label = row name
    if the row has no run_exe: text "Not run by Synapse", no controls
    else status line (plain ASCII, cut to the row status limit):
      "<Enabled|Disabled>, <doing | state words>"
         state words: stopped | starting | running | failed | "running (not started by Synapse)"
         doing: "stopping" / "starting" while an approved Disable or Restart runs
      + " (pid N)" while Synapse holds its process and it is starting or running
      + ": <reason>" when there is one
      or, running elsewhere, enabled, no stop tool, nothing doing:
         + ": to disable it, first stop it where it runs (it has no stop tool)"
    controls (none while something is doing):
      not enabled          -> Enable
      enabled & stoppable  -> Disable, Restart     (stoppable = not (running elsewhere and no stop tool))
  no rows: hint "No services yet. Add one in Settings, Services."
  the menu is drawn again whenever a service's state changes

click a control (op run, row index + label + act):
  the row at that index must still have that label, else refused "the list changed; try again"
  act must be among the controls the row offers now, else refused "<name>: <act> is not offered now"
  Enable:
    set the row's enabled = true (settings registry)
    off the lock: start it unless it already answers (then it shows "running (not started by Synapse)")
    reply "enabled"
  Disable / Restart:
    raise an ask on the trusted surface (an Approve/Deny toast above everything, from "overlay"):
      Disable: "Disable <name>: Synapse stops it (<how>) and no longer starts it when Synapse starts."
      Restart: "Restart <name>: Synapse stops it (<how>), waits for it to end, then starts <program line> again."
      <how> = "with its stop tool <tool>" | "by ending the process tree it started, pid N" | "it is not running"
    reply "asked"
    on Approve (checked again):
      row gone or no run_exe -> refused "<name> no longer says how to run it"
      already doing something -> refused "<name> is already <doing>"
      Disable: enabled = false; then stop
      Restart: stop, wait for it to end, start again
    on Deny / expiry: nothing happens

start: the program run hidden (no window, own process group, no shell); "starting" until its manual URL's host and
  port accept a connection, then "running"; not answering in 60 s -> "failed" (process kept so it can be stopped)
stop: its stop tool if it has one, else end the process tree Synapse started (taskkill /T), forced (/F) after 10 s or at
  once if it cannot be asked; never any other process
a service Synapse holds no process for is checked every 5 s for an answer
at service start every enabled service not already answering is started; at a clean stop each one Synapse started is
  stopped
```

### Agents

```
services_list (scope scene):                                                       (agent_tools.py:77-78; services_run.py:172-191)
  {services: [{name, runs (has run_exe), enabled, state, reason (null when not run), doing,
               offers, last_request}]}  -- never a token, path or command line
  offers = the acts its Services menu line offers now (enable | disable, restart)
           + "restart" / "unload" when the row names restart_tool / unload_tool (and that act is not there already)
service_request(name, act in enable|disable|restart|unload) (scope control):       (agent_tools.py:323-329; services_run.py:271-338)
  no such service -> refused "no service <name>"
  runs, nothing doing, and (enable while enabled | disable while disabled) -> {status: unchanged}, no ask
  act not in offers -> refused "<name>: <act> is not offered now (offers: ...)"
  words:
    enable  -> "Enable <name>: Synapse starts it now and again whenever Synapse starts."
    disable / restart offered by its menu line -> the menu's own ask words (Disable ... / Restart ...)
    restart / unload by its owner's tool ->
      "Restart <name>: Synapse calls its own restart tool <tool>. <name> restarts itself, and anything it is doing now stops."
      "Unload <name>: Synapse calls its own unload tool <tool>, which unloads what it has loaded."
  always an ask on the trusted surface, from the agent, Enable included (the owner's own Enable acts at once)
  reply {status: asked, ask_id, expires_in_s}
  on Approve, checked again (_still_offered): act no longer offered -> refused with what it offers now
    enable: if the row still says how to run it and is not enabled: enabled = true, started unless answering
    disable / restart: as the owner's approved Disable / Restart
    owner's tool: the row must still name that tool, else refused "<name> no longer offers <tool>";
      called on its own thread with no inputs; last_request = "<Act> <name>: calling <tool>." then "... done." or
      "<Act> <name> failed: <why>"
an ask not answered in 600 s ends cancelled; Deny or the ask window closing: nothing happens   (approvals.py:52)
```

### Status from the service itself (the stack monitor's Services tab)

```
status source of a row: status_tool (a tool in its manual, called with no inputs), else status_path (a GET on the
  manual URL's own scheme, loopback host and port + the path, with "Authorization: Bearer <its token>" when it has one)
                                                                                   (monitor/sources.py:437-470)
  the reply must fit overlay-status.v2 ({state ok|degraded|down, version, uptime_s, loaded[{gpu, model, vram_mb}],
  detail}); a string reply is parsed as JSON; else "its status does not fit overlay-status.v2 (<first error>)"
  failures are the row's reason, never raised: "its status tool failed: <why>", the GET's why
each refresh: one check thread per service with a source, at most one in flight each, waited for up to the refresh
  interval; still running -> "no answer within <n> s"                              (monitor/monitor.py:480-503)
health of a row:                                                                   (monitor/monitor.py:504-517)
  status read: up = 0 if state is down else 1; health = "<state> · <version> · up <duration> · <detail>"   (519-527)
  else answering on its port: sourced -> "unknown (<why>)" (up unknown); unsourced -> "answers (it reports no status)"
  else -> "down (not answering on its port)"
  plus: run (the runner's state, when Synapse runs it), loaded, restart, unload, log
the token for a status_path GET is the service's own secret, never logged or shown  (monitor/monitor.py:529-534)
Services card: Synapse's own row (no controls), then per service: the chip is health's state word, the line is the
  rest ("Run by Synapse: <state>", up to 3 "<model> on <gpu>"), tone success when up = 1;  (monitor/monitor.py:1122-1150)
  controls: Restart when it names restart_tool, Unload when it names unload_tool (only with the runner), Logs when
  it names log_file
Restart / Unload click -> an ask on the trusted surface from Synapse:              (monitor/monitor.py:1268-1269, 1321-1338)
  "Restart <name>: Synapse calls its own restart tool <tool>. <name> restarts itself, and anything it is doing now stops."
  "Unload <name>: Synapse calls its own unload tool <tool>, which unloads what it has loaded[ (<model> on <gpu>, ...)]."
  notice "Waiting for your approval: <act> <name>."
  on Approve: row must still name that tool, else refused "<name> no longer offers <tool>"   (1340-1347)
    the tool is called on its own thread with no inputs (call_tool); notice "<Act> <name>: done." or
    "<Act> <name> failed: <why>"                                                    (1349-1358; services_run.py:491-516)
  Synapse ends no process from here
```

### Stored

```
"services" setting rows (settings registry), field "enabled" readOnly in Settings (only this menu and approved asks
set it); token per row kept as a secret services/<name>/token
process handles and states: memory only
the row's fields and the Settings group that adds, edits and removes them: settings-services.md
a row may also say status_tool, status_path, log_file, restart_tool, unload_tool, kept   (overlay-services.v1)
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:9`; click `synapse_overlay/cog.py:541-544`, `cog.py:569-580`.
- Menu: `synapse_overlay/control.py:248-268`; row extras `synapse_overlay/cog.py:101-112`, `cog.py:858-872`;
  clicks `control.py:416-418`.
- Row view and acts: `synapse_overlay/services_run.py:193-217`; act `services_run.py:220-235`; ask words
  `services_run.py:237-249`; approved `services_run.py:251-265`; states and words `services_run.py:52-60`,
  `services_run.py:150-157`; module behaviour `services_run.py:2-21`, `services_run.py:23-35`; menu redrawn on change
  `services_run.py:534`, `cog.py:582-586`.
- readOnly enabled: `synapse_overlay/settings.py:1049`; setting `schemas/overlay-settings.v1.schema.json:433`.
- Agents: `synapse_overlay/agent_tools.py:323-329`.
- Settled: archive/PRD/prd.json REQ-0036, REQ-0047 rev 9; changelog 2026-11-10 TASK-0008.
- the owner, 2026-11-12 10:52: "since this repo doesnt "run" services you have just made the services button fucking
  useless by your analogy".
- Where sources differ: REQ-0047 says "Services (start, stop, restart, with state)"; the code offers Enable, Disable and
  Restart, Disable and Restart asked first. The code is the truth.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. Added from it, checked: an agent's service_request asks first for Enable too (`synapse_overlay/services_run.py:288-290`), unlike the owner's Enable, which acts at once; the ask times out after 600 s (`synapse_overlay/approvals.py:52`). It notes the Deny and expiry path was not traced on its side either.

- Agents, status and monitor controls (added on feat/services-full): `synapse_overlay/services_run.py:28-30, 172-191,
  271-338, 491-516`; `synapse_overlay/agent_tools.py:77-78, 189-210, 323-329`; `synapse_overlay/service.py:550-553,
  588-594`; `synapse_overlay/monitor/sources.py:437-470`; `synapse_overlay/monitor/monitor.py:17-19, 480-539,
  1122-1150, 1268-1269, 1321-1358`; `schemas/overlay-status.v2.schema.json`; `schemas/overlay-services.v1.schema.json`.

## 4. What the HUD does not have yet

Built before feat/services-full: the key, the panel, the runner (`synapse_hud/core/services_run.py`). Built on
feat/services-full: the token reader, the Settings Services group, the record's monitor fields, status from the
service, the monitor's Restart and Unload, services_list and service_request. Still not built, as they belong to other
parts: the monitor's Logs tab (log_file is kept on the record for it) and the Kept items group (kept is kept on the
record for it).

## 5. How the HUD does it (port)

```
token: Services(store, secret=Secrets(runtime/secrets).get); read only for a record owned by owner or synapse
status: Runner.statuses(): per service record with status_tool or status_path, one check thread each (one in flight),
  waited up to its service_run.status_wait_s (a setting the service kind declares); status_tool through Services.call
  (its owner's rights), status_path a GET on the manual URL's loopback host and port with its token (timeout
  service_run.status_s); checked against data/schemas/host-status.v2 (overlay-status.v2 unchanged);
  readers.synapse_services words the health as the overlay does, every word and limit a field of the service list
  record (words status_*, mon_*; reason_max, loaded_max)
monitor Restart / Unload: the monitor card's rows name acts (id, label, icon, when: the item field that offers it,
  behaviour); the behaviour runs capability service.tool {service, act}; the stack monitor panel's permission rules
  ask the owner (as the Services panel's do for Disable and Restart); asks() gives the overlay's words
agents: tool records services_list (capability services.list, tool:describe on hud.services.list) and service_request
  (services.request, action:service_request on hud.services.list, which the defaults leave an ask for agents, in the
  overlay's words); with the grant the same Runner calls as the owner's run
```
