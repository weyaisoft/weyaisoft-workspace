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
services_list (scope scene): each service's state, reason, enabled, and what can be asked of it now
service_request(name, act enable|disable|restart, or the row's restart/unload tool): always an ask, Enable included
  (the owner's own Enable acts at once); on Approve the same calls as the owner's controls. Already so -> "unchanged"
an ask not answered in 600 s ends cancelled; Deny or the ask window closing: nothing happens
```

### Stored

```
"services" setting rows (settings registry), field "enabled" readOnly in Settings (only this menu and approved asks
set it); token per row kept as a secret services/<name>/token
process handles and states: memory only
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

## 4. What the HUD does not have yet

- The Services key's behaviour (`hud.control.services.press` is `feature.not_built`).
- A service runner that starts, watches and stops services by a row's run_exe (no run_exe code in `synapse_hud/`).
