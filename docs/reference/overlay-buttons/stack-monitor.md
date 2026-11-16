# Stack monitor (control dock)

## 1. What the owner sees and does

The sixth key on the control dock, tooltip "Stack monitor". Clicking it opens the stack monitor panel (T3's threads,
agents, services and logs, on the tabs he leaves on); clicking it again shuts it. Unlike the other menu keys it does
not open a menu panel: it toggles the monitor's own panel. The launcher's "Stack monitor" entry presses this same key.

## 2. Behaviour

```
KEY monitor ON control dock:
  id "monitor", label "Stack monitor", icon "monitor", no hotkey; tooltip = label
  left click -> service (settings-cog, "monitor", values {}):
    values not {} -> refused "no button monitor"
    no stack monitor in this service -> refused "the stack monitor is not available in this service"
    monitor.toggle():
      open = not open; the panel's selected thread and notice cleared
      open:  draw the panel (key monitor-panel); if its tab is Logs, wake the log reader
      shut:  close the panel
      reply "open" | "closed"
  hover: tooltip. right-click: nothing.

launcher entry "Stack monitor":
  host finds the control dock's window; if up: sends a click on it, control "monitor" (same as the key)
  if the control dock is not shown: error "the control dock is not shown"

the panel's ×: open = false; shut until the key opens it again; a panel the host lost: same

panel placement: panels.json "monitor" -> layout region monitor-panel
  (Desk: cog group corner, column 12, row 1, width = panel-width (default 420), height 640), on the monitor named by
  the monitor-panel-monitor setting; a framed window (title bar, padlock, ⋯, ×; drag and resize at any time)
panel content (drawn by the monitor module, refreshed every monitor-refresh seconds): tabs the owner leaves on
  (monitor-tabs), cards from monitor.json merged with his monitor-cards rows; actions Connect, Open T3, View a thread,
  Back, Restart and Unload a service (both asked first), Logs, Check for stray processes, Apply the filter

OPEN is memory only: after a service restart the panel is shut
```

### Agents

```
monitor_panel(open: bool) (scope control): open or shut the panel as the key does; already so -> "unchanged"
monitor_get (scope scene): the figures and each service's health, and whether the panel is open
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:10`; tooltip `synapse_overlay/dock_keys.py:73-77`.
- Click: `synapse_overlay/cog.py:537-540`; toggle `synapse_overlay/monitor/monitor.py:1284-1294`; × and lost
  `monitor.py:679-687`.
- Launcher press: `synapse_overlay/host/host.py:1247-1249`, `host.py:1322-1331`.
- Panel: `synapse_overlay/panels.json` "monitor" (region monitor-panel, its actions); Desk region
  `synapse_overlay/layouts/desk.json` part monitor-panel; module overview `monitor.py:2-14`.
- Agents: `synapse_overlay/agent_tools.py:228-235`; `synapse_overlay/service.py:685`.
- Settled: control.py's docstring `synapse_overlay/control.py:6-7` ("Stack monitor opens or
  shuts the stack monitor's panel, as its handle does (monitor.Monitor.toggle; owner, 2026-11-12)").
- the owner, 2026-11-12 13:07: "i dont understand why the stack monitor icon isnt in the control dock?"
- the owner, 2026-11-12 13:31: "why do we now have a stack monitor dock on its own on top of the one in the control dock
  get rid of the one on its own"; 14:15: "why is there still a sep[erate fucking stack monitor button outside the
  cotrol dock". (The monitor's own handle was removed: `host.py:1247-1248`.)
- Where sources differ: REQ-0047's button list does not include Stack monitor; dock_keys.json and cog.py do. The code
  is the truth.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. It notes the monitor_panel tool's text "as its handle does" (`synapse_overlay/service.py:685`) is stale: the handle is gone, the key is the way in. Checked.

## 4. What the HUD does not have yet

Built on feat/stack-monitor (step by step in `docs/evidence/stack-monitor/README.md`): the key opens and shuts the
panel (`hud.control.monitor.press`: open, mode toggle on `hud.monitor`), its × shuts it, it is shut after a restart,
placed at the grid's column 12, row 1, 420 × 640, on the display Settings › Monitor names; tabs Overview, Agents,
Services and Resources from records in `store.monitor`, the last tab kept while open and Overview after a restart;
sources CPU, RAM, uptime, drives, GPU memory (read-only counters), Synapse's own agents and services, each read every
Refresh every seconds while the panel is open.

Still not built:

- The launcher's "Stack monitor" entry: the HUD has no launcher yet.
- Agent tools `monitor_panel` and `monitor_get`: agent paths, outside the key and panel.
- T3's figures (server health, version, uptime, threads, projects, providers, linked machines), the Connect card and
  Open T3, View a thread and Back: they need the T3 read token (secret `t3-read-token`) and T3's API.
- The Logs tab (sources, level, search, pause, Apply the filter) and the `monitor-log-level` setting: a log reader and
  typed filter controls, not among the sources this panel needs.
- The Alerts tab and the alert rules (REQ-0034), with `monitor-alerts`.
- Service Restart and Unload (both asked first) and per-service status (status tool or path): HUD service records have
  no restart, unload or status fields yet; the Services panel work (feat/services) owns them.
- Stray processes card and its Check action.
- The status strip and host bars (REQ-0033), and `monitor-strip`. (The Linked hosts card is built with linked hosts,
  [linked-hosts.md](linked-hosts.md).)
- The `monitor-cards` setting rows (shown, tab, order per card): cards are records under their tab, each with its own
  `card_shown` setting, but no Settings row edits them yet.
