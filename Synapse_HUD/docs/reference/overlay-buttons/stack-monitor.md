# Stack monitor (control dock)

## Read-back: what hud/monitor-parity builds

The HUD's stack monitor panel (`hud.monitor`) gets the overlay monitor's tabs and cards that it lacks, as records in
`store.monitor` (monitor_tab, monitor_card, monitor_source) with their words and limits in those records and in
`hud.monitor.view`'s words:

- **Logs tab**: one Logs card. Its sources are Synapse's own log and each service's `log_file`. It has a Source
  choice, a Lowest level choice (default from a new Settings row, "Lowest log level shown"), Search text, Pause and
  Apply the filter. It shows the newest 40 matching lines, each masked for anything that looks like a token. A
  service row on the Services tab gets a Logs control that opens this tab on that service's log. There is a new
  "Tabs shown: Logs" row.
- **Stray processes card** on the Services tab: "Lists processes; ends none", with a Check control that lists model
  processes no service owns. It reads them and ends nothing.
- **T3**:
  - A T3 tile and a T3 Agents tile on Overview, with a "Waiting on you" list of T3 threads.
  - On the Agents tab, a Threads card (Open T3, View a thread, then a detail view with Back) and a T3 card
    (Projects, Providers, Linked machines).
  - A Connect card on both tabs while T3 answers but its read token is missing or refused. Connect opens Settings at
    the Monitor group, which gets a new sealed "T3 read token" row.
  - The Agents tab's count becomes T3's thread count, as the overlay's is.
  - Health, version and uptime come from T3's own `server-runtime.json`, which needs no token. Threads, projects and
    providers come from T3's loopback API with the read token. Linked machines come from `t3 environment list
    --json`, run through the T3 provider's own command.
- The HUD's own agents (principals) stay: the Summary tile becomes "Synapse agents", and its card and its waiting
  list stay where they are.

- **Alerts** (the lead's ruling, decision monitor-alerts): the Alerts tab with an Alerts card (each open alert, or
  "No alerts open.") and an Active rules card, the Overview's Alerts tile, the Alerts tab's count, a "Tabs shown:
  Alerts" row and an "Alert rules" row (each rule's on, threshold and urgency).
  - The overlay's five rules are monitor_alert records in `store.monitor`: T3 server down, Run stalled, Disk low,
    Provider at its limit and Service down. Each record holds its title, source, figure, comparison, unit, clears
    words and default threshold and urgency.
  - The rules are checked in the background whether or not the panel shows. Only the sources a switched-on rule
    reads are read then; every other source still reads only while the panel shows (decision stack-monitor-panel).
  - A rule that holds for a thing posts one notify item as Synapse through the HUD's attention store, so it reaches
    the bell as any item does. It is withdrawn when the condition clears, the thing goes or the rule is switched
    off. A figure that is unknown changes nothing. Items still open after a restart are taken back by their title.

Not built here, each with its reason in section 5: the strip and host bars, the launcher entry, the `monitor_panel`
and `monitor_get` agent tools, the Cards setting rows and the unused T3 operate token.

## 1. What the owner sees

The sixth key on the control dock, tooltip "Stack monitor". Clicking it opens the stack monitor panel; clicking it
again shuts it. The panel is a framed window (title bar, ×; moved and resized any time) with a line saying when it
last read its sources, a tab bar (each tab with its count where it has one) and the chosen tab's cards. Tabs:
Overview, Agents, Services, Resources, Logs, Alerts, each shown while the owner leaves it on (Settings, Monitor, Tabs
shown).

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
OPEN is memory only: after a service restart the panel is shut

REFRESH (worker thread, every monitor-refresh s, 2..60, default 5)           monitor.py:393-478
  gather() with no lock: every source below; logs only while open and on the Logs tab
  under the lock: keep the snapshot, check the alert rules, draw the strip, host bars and panel again
  a refresh that raises: kept as failed (when, why), said on the strip and the panel until one succeeds

PANEL (monitor.py:844-872)
  placement: panels.json "monitor" -> region monitor-panel on the monitor-panel-monitor display
  tabs = monitor.json tabs that monitor-tabs leaves on; none -> header + "All tabs are off (Settings, Monitor)."
  header: "Stack monitor", sub "Updated HH:MM" | "No data yet"; Back in it while a thread's detail shows
  tab bar: each tab label with its count (_count, 874-884):
    alerts: open alerts; agents: T3's active threads (none while unknown); services: services + 1 (Synapse)
  notice (warning) when set; "Refresh failed at HH:MM (why); showing the previous data." while failed
  a thread's detail shown -> the detail instead of the tab's cards
  else: if any card on this tab needs T3's token -> the Connect card first (once); then each card of this tab
        (monitor.json cards merged with monitor-cards rows: shown, tab, order), by order then id
  at most 60 blocks ("More not shown.")

CLICKS in the panel (monitor.py:1240-1282); values may only carry the log filter's four controls
  tab:<id>      tab chosen; the thread and notice cleared; Logs -> read the logs now
  view:<thread> that thread's detail          back      the list again
  open-t3       start T3's desktop program (T3 brings itself forward when running); notice "Opening T3."
                or "T3 could not be opened: ..."
  connect       Settings opens at the Monitor group (cog.open_at)
  restart:<s>   unload:<s>   an ask on the trusted surface naming the service and what happens; on Approve, checked
                again, then its own tool is called; outcome as the notice
  logs:<s>      Logs tab, source = that service, pause cleared, read now
  stray         notice "Checking for stray processes…"; the list read on its own thread; then drawn
  filter        the four controls applied (checked: a source, a level, search <= 100 chars, pause on or off)
```

### Agents

```
monitor_panel(open: bool) (scope control): open or shut the panel as the key does; already so -> "unchanged"
monitor_get (scope scene): the figures and each service's health, and whether the panel is open; never a token or log line
```

## 3. The panel, tab by tab and card by card

Each card is a monitor.json record (`synapse_overlay/monitor/monitor.json:108-122`), drawn by its kind.

### Overview

```
CARD overview "Summary" (kind overview, monitor.py:1004-1057)
  tiles:
    T3      health ok: value "OK", sub "<version> · up <uptime>" (or "uptime unknown (why)"), tone success
            health down: value "down", sub "down (<why>)", tone warning;  unknown: "–", sub why, tone warning
    Agents  threads unknown: "–", sub "not connected" (no token / 401 / 403) or why
            else value "<running> running", sub "<waiting> waiting on you" (tone warning) | "<queued> queued" |
            "none waiting";  running = status in (preparing, starting, running) and not waiting
    Alerts  value open alert count, sub "<first title>: <what>" | "none open", warning while any
    CPU, RAM as figures (_figure: a percentage as a meter, the rest under it)
    Disk <system drive>  free GB, "of N GB", meter of the share used, warning from 90%
    each graphics card (not the integrated one): "<pct>%", "<used> of <total> GB", meter, warning from 90%
  "Waiting on you" rows: each T3 thread waiting on the owner (title, "provider · project", chip "needs you", warning,
    View) - only when no Threads card is on this tab
  "Services" rows: Synapse ("up <uptime>", ok) then each service: its state word, success if up else warning
  source: the snapshot; refresh: every monitor-refresh s; buttons: View (a waiting thread)
```

### Agents

```
CONNECT (monitor.py:952-964), at the top of a tab whose cards need T3's token, once
  only while T3's health is ok and its threads are unknown for want of a token:
    no token:   section "T3 not connected" [Connect], hint "Agent data needs T3's read token."
    401 / 403:  section "T3 refused the token" [Connect], hint "Set a T3 token with orchestration:read to see your agents."
  Connect -> Settings at the Monitor group

CARD threads "Threads" (kind threads, monitor.py:1083-1100), header action Open T3
  no data / unknown for want of a token: "Not connected." (hint); other reason: "Threads: unknown (<why>)" (warning)
  none: "No active threads."
  rows (first 15, then "<n> more not shown."): title, sub "provider · project", chip "waiting on you" | status,
    warning while waiting or with an error; View -> detail
DETAIL (monitor.py:1102-1120): section <title> [Open T3]; tiles State, Provider, Project, Last progress
  ("<n> min ago", only while it runs); "Provider limit reached until HH:MM"; "Last error: <error>";
  gone -> "That thread is no longer active."
CARD t3-server "T3" (kind metrics, monitor.py:911-935): Projects, Providers, Linked machines
  each a tile when short, a row when long; unknown for want of a token -> row with chip "not connected";
  other unknown -> row with the reason, chip "unknown", warning
  Projects: active (not archived) projects; Providers: providers in use, "<p> limit reached until HH:MM" for one at
  its limit, "none in use"; Linked machines: "this PC only" | "this PC + <n>: <names, first 6>" (read every 60 s)
```

### Services

```
CARD services "Services" (monitor.py:1122-1150)
  Synapse first ("up <uptime>", chip ok); then each services row: chip = its state ("unknown (why)" -> chip
  unknown and why in the line), line = why, version, uptime, detail, "Run by Synapse: <state>", "<model> on <gpu>"
  (3 at most); controls only as its owner offers: Restart (restart_tool), Unload (unload_tool), Logs (log_file)
CARD stray "Stray processes" (monitor.py:1152-1166, 1360-1380), sub "Lists processes; ends none", action Check
  before a check: "Not checked yet."; none: "None found at HH:MM."
  rows (first 10, then "<n> more not shown."): "<name> (pid <pid>)", chip "stray", warning,
    "started HH:MM · parent <name> (<pid>) | parent exited · <command line, masked>"
  which: monitor.json stray names (llama-server.exe, pythonw.exe, node.exe) and the .exe of each service Synapse can
  run, leaving out Synapse's own process tree and the services it runs; newest first, 40 at most; nothing is ended
```

### Resources

```
CARD this-pc "This PC" (metrics): CPU, RAM, Up for ("<span> (since HH:MM)")
CARD drives "Drives" (monitor.py:1059-1070): a tile per fixed drive; drives not read named in a hint
CARD gpus "GPUs" (monitor.py:1072-1081): a tile per GPU, the integrated one "<n> MB", "integrated", no meter
CARD remote-hosts "Linked hosts" (monitor.py:1168-1186): each linked host's state and resources, or unknown + why;
  none: "No linked hosts. Add one in Settings, Linked hosts."
```

### Logs

```
CARD logs "Logs" (monitor.py:1188-1221, 1296-1307), action Apply the filter
  controls: Source (All sources, synapse, each service with a log_file; 12 offered, the rest from each service's Logs
  control), Lowest level (Debug, Info, Warning, Error; default monitor-log-level), Search (100 chars), Pause
  lines: newest 40 across the chosen sources at or above the level holding the search text (case ignored),
    "[<source>] <line>"; a source not read: "[<source>] unknown (<why>)"; none: "No lines match."; before the first
    read: "Loading logs…"; paused: the lines on screen when Pause was applied stay
  each source: the last 200 lines from its last 64 KB, read-only, each on one line (400 chars), tokens masked
  (bearer/basic, key=value secrets, key-shaped strings, JWTs, 32+ hex, long mixed runs: sources.py:498-516);
  level: a JSON line's level field, else its words (error/failed/exception..., warn/refused/denied..., debug/trace)
  monitor-log-level changed in Settings: the chosen level goes back to it
```

### Alerts

```
CARD alerts "Alerts" (monitor.py:1223-1237): each open alert (title, what it is about, warning) or "No alerts open."
  then "Active rules" (sub "Settings, Monitor"): each rule on, chip FYI | Needs you | Urgent, "<sign> <threshold> <unit>"
RULES (monitor.json:123-135, monitor-alerts rows: on, threshold, urgency), checked every refresh (583-628):
  t3-down (t3.up < 1, urgent), run-stalled (a running thread idle > 30 min), disk-low (a drive < 10 GB free),
  provider-limit (a provider at its limit, counted as 100 >= 90), service-down (service.up < 1)
  a rule that holds for an entity posts one notify attention item as Synapse ("<rule>: <entity>", body with value,
  threshold and when it clears); withdrawn when it clears, the entity goes or the rule is switched off; unknown
  changes nothing; items open at start are taken back by title
```

## 4. Where the values come from (`synapse_overlay/monitor/sources.py`)

| Value | Source | Refresh |
|---|---|---|
| T3 health, version, uptime | T3's `userdata/server-runtime.json` (T3CODE_HOME, else `%USERPROFILE%\.t3`), then a loopback connect to its port (126-165) | every refresh |
| Threads, projects, providers, running/queued/waiting | GET `/api/orchestration/shell` on T3's loopback origin, `Authorization: Bearer <t3-read-token>`, `x-t3-orchestration-protocol: 2`, no proxy, no redirects, 4 MB at most (168-206) | every refresh |
| Linked machines | `t3 environment list --json` through delivery's hidden call (209-225) | every 60 s |
| CPU, RAM, uptime, drives | psutil (233-280) | every refresh |
| GPUs | DXGI names and memory, PDH GPU Adapter Memory counters, UMA = integrated (283-433) | every refresh |
| Services | status tool or status_path (overlay-status.v2), else answers on its port (437-466; monitor.py 480-527) | every refresh, each waited for up to the interval |
| Stray processes | psutil process list (470-492) | on Check only |
| Logs | tail of service.log and each `log_file` (495-553) | every refresh while on the Logs tab |
| Linked hosts | host_agent/link.py's worker | every refresh |

## 5. What the HUD has and lacks

| Tab / card | Overlay | HUD before this branch | HUD on hud/monitor-parity |
|---|---|---|---|
| Panel: key, ×, shut at restart, placement, Updated line, tabs shown, tab counts | yes | yes (Agents count = Synapse's agents) | yes; Agents count = T3 threads |
| Overview / Summary: T3 tile | yes | no | yes |
| Overview / Summary: Agents (T3 threads) | yes | Synapse's own agents instead | T3 Agents tile; Synapse's agents kept as "Synapse agents" |
| Overview / Summary: Alerts tile | yes | no | yes (decision monitor-alerts) |
| Overview / Summary: CPU, RAM, system drive, GPUs | yes | yes | yes |
| Overview / Waiting on you (T3 threads, View) | yes | Synapse's agents waiting | T3 threads waiting with View; Synapse's list kept |
| Overview / Services rows | yes | yes | yes |
| Agents / Connect | yes | no | yes (Overview and Agents) |
| Agents / Threads (Open T3, View, detail, Back) | yes | no | yes |
| Agents / T3 (Projects, Providers, Linked machines) | yes | no | yes |
| Services / Services (Restart, Unload asked first) | yes | yes | yes |
| Services / Services: Logs control | yes | no | yes |
| Services / Stray processes (Check) | yes | no | yes |
| Resources / This PC, Drives, GPUs, Linked hosts | yes | yes | yes |
| Logs / Logs card and "Lowest log level shown" | yes | no | yes |
| Alerts / Alerts card, Active rules, rules checked in the background, bell items | yes | no | yes (decision monitor-alerts) |
| Settings: T3 read token (sealed) | yes | no | yes |
| Settings: Tabs shown: Logs | yes | no | yes |
| Settings: Tabs shown: Alerts, Alert rules | yes | no | yes |
| Settings: Cards rows (shown, tab, order) | yes | card_shown on each record, no row | not built |
| Settings: T3 operate token | yes (unused: "Not used yet") | no | not built |
| Strip and linked-host bars | yes | no | not built |
| Launcher's Stack monitor entry | yes | no | not built |
| Agent tools monitor_panel, monitor_get | yes | no | not built |

Not built, and why:

- **The strip and the linked-host bars** (monitor.json bars, host_bar; the `monitor-strip` setting). They are their
  own parts (the HUD's hud kind) with readouts that run all the time, and they are outside the panel this branch
  builds. Decision monitor-alerts lets only alert rules' sources read in the background.
- **The launcher's entry.** The HUD has no launcher yet.
- **The `monitor_panel` and `monitor_get` agent tools.** They are agent paths, not the panel.
- **The Cards rows** (shown, tab, order per card). Each card has its own card_shown setting, but no Settings row
  edits them yet.
- **The T3 operate token.** The overlay stores it but uses it for nothing ("For stopping T3 threads. Not used yet.").

### Built on hud/monitor-strip (issue 331)

- **Status bars** (`hud.bars`, kind monitor_bars; `core/bars.py`): this PC's strip (`monitor.bar.strip`) and a bar per
  linked hosts row (`monitor.bar.host`), every readout a monitor_readout record (monitor.json items and bar_readouts),
  placed per layout as monitor-bars (Desk, Gaming, Quiet: bottom right, 8 in; Wide: bottom left, 16 in), clicks
  passing through. Settings, Monitor, "Strip shows" (monitor_strip: one row per readout) switches each readout.
- **Reading** (decision monitor-alerts): the bars' sources (T3, T3 threads, CPU, RAM, GPUs, Attention, the linked
  hosts' answers) are read only while the bars' dock is on screen (`Sampler.set_shown`, from the window host's sync);
  with the dock hidden (every readout off and no host, Hide everything, video, Overlay off) only the alert rules'
  sources read in the background, as before.
- **Cards** rows (Settings, Monitor, live setting monitor_cards): each card's tab, shown and order, kept on the card
  as card_tab, card_shown and card_order.
- **monitor_get, monitor_panel** (`data/seed/tools/`): what the monitor last read, as each source's agents_read
  allows, and each linked host; the panel opened or shut as its key does.
- Still not built: the launcher's entry (no launcher), the T3 operate token (unused in the overlay), the strip's
  Gaming hide-under-pointer and Quiet show-when-needed (the per-part auto-hide lane, auto-hide.md), and a handle on
  the strip (the overlay removed it, the owner 2026-11-12: one way in, from the control dock).

## 6. Sources

- Panel and cards: `synapse_overlay/monitor/monitor.py` (line numbers above), `synapse_overlay/monitor/monitor.json`,
  `synapse_overlay/monitor/sources.py`, `synapse_overlay/panels.json:31-46` (action icons and tips).
- Settings: `schemas/overlay-settings.v1.schema.json:435-454` (monitor-refresh, -strip, -tabs, -panel-monitor,
  -log-level, -cards, -alerts, t3-read-token, t3-operate-token); `synapse_overlay/settings.py:866` (the two secrets).
- Key: `synapse_overlay/dock_keys.json:10`; tooltip `synapse_overlay/dock_keys.py:73-77`; click
  `synapse_overlay/cog.py:537-540`; Connect `cog.py:689-698`; toggle `monitor.py:1284-1294`; × and lost `monitor.py:679-687`.
- Launcher press: `synapse_overlay/host/host.py:1247-1249`, `host.py:1322-1331`.
- Agents: `synapse_overlay/agent_tools.py:228-235`; `synapse_overlay/service.py:685`.
- Read at overlay master `885a329`; nothing under `synapse_overlay/monitor`, `panels.json` or the settings schema
  changed since `eccb6d3`, the commit the other files here were read at.
- the owner, 2026-11-12 13:07: "i dont understand why the stack monitor icon isnt in the control dock?"; 13:31 and 14:15
  on the separate monitor button (removed: `host.py:1247-1248`).
- HUD: `synapse_hud/core/monitor.py`, `synapse_hud/core/readers.py`, `data/seed/monitor/`, `data/seed/kinds/monitor_*.json`;
  evidence `docs/evidence/stack-monitor/README.md` and `docs/evidence/monitor-parity/README.md`.
