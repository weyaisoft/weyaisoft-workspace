# Synapse_Overlay feature inventory against Synapse_HUD's plan

> **Out of date for HUD status.** The "Synapse_HUD coverage" column below is as of 14 November 2026, before most of
> the HUD was built. For what the HUD has today, read section 4 of each page in [overlay-buttons/](overlay-buttons/README.md),
> which covers every feature here. This file stays as the first inventory.

This is the feature inventory of Synapse_Overlay (`D:\Projects\Synapse_Overlay`), checked against Synapse_HUD's plan
(`PRD/brainstorm.json` BRN items and `PRD/prd.json` REQ items), so nothing is lost at cutover.

Read on 2026-11-14 at Synapse_Overlay master `0c97d44`, which has 66 agent tools at manual 1.13.0. The earlier reference read
(`docs/reference/synapse-overlay.md`) was at `b84ae6e`, which already had the same 66 tools; the old README's "56 tools,
manual 1.11.0" was out of date. Commits since that read (`054e3f1`, `3b3c53c`): a closed
Notifications dock still comes up while something needs the owner, and after a restart with it closed, the first such
item still chimes.

Evidence paths are relative to `D:\Projects\Synapse_Overlay`. Module evidence is the file's top docstring.
"archive REQ-nnnn" means `archive/PRD/prd.json`; "io REQ/BRN" means the newer `PRD/prd.json` and `PRD/brainstorm.json`.

Status key (Old status column):

- **Works**: proven live in the old README on 2026-11-13
- **Built**: merged code, not proven live here
- **Partial**: built, with a recorded gap
- **Planned**: issue or record only

Synapse_HUD coverage: **COVERED** (the BRN/REQ IDs that cover it), **PARTIAL** (what is missing) or **GAP**.

## (1) Inventory

### Attention and bell
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Attention item model: notify / ask / review; urgency fyi / needs_you / urgent; id set by the service; poster recorded; title up to 120 and body up to 4,000 characters, plain text; expiry; status open / answered / withdrawn / expired | archive REQ-0020, ARC-0014; `schemas/attention-item.v1` | Works | PARTIAL: only named as live state (BRN-0015) and `reply_to` parity (REQ-0010). No kind, urgency, ask/review or expiry model |
| Ask with choices plus optional free text; review with up to 8 images or one HTML mock, Approve/Reject, comment required on Reject | archive REQ-0020; `service.py` `attention_post` | Built | GAP |
| `grant_for` on an item: Approve makes a grant, handed over only in the poster's first `attention_get` | `attention.py` | Built | PARTIAL: REQ-0008 grants, but not this binding |
| Media arrives inside the post: PNG/JPEG/WebP signature check, 10 MB, stored by id, no caller paths read; deleted 7 days after close (`media-kept-days`, 0–90) | `attention.py`; settings schema | Built | GAP |
| Answer line `[Synapse] item ID: CHOICE - COMMENT` (+ "grant waiting"); expiry sends `…: expired`; notify and withdrawn send nothing; delivered when the agent's turn ends | archive REQ-0022; `attention.py` | Partial (proven once, 2026-11-10) | PARTIAL: REQ-0010 delivers the answer; format, expiry line and "nothing else sent" missing |
| Delivery retries at 30 s, 2 min, 10 min, then every 30 min; checks whether the line already arrived before resending; 30 s limit kills the whole `t3.cmd` process tree; `reply_to` checked at post time (this PC's T3, a known thread) | `delivery.py`, `attention.py` | Built | GAP |
| Bell: count of open items; animates for needs_you/urgent, still for fyi; chimes once on a new needs_you/urgent (`bell-sound`, default off); can't be closed (redrawn) | archive REQ-0021; `attention.py` | Works | PARTIAL: REQ-0014 draws the bell with a count; behaviour missing |
| Quiet hours (`HH:MM-HH:MM`, UK local): no sound, animation or escalation; urgent still animates | archive REQ-0021; `quiet-hours` | Built | GAP |
| fyi items close themselves after 60 s (0–600; fyi asks and reviews expire); default expiry 24 h (1–720) | settings schema | Built | GAP |
| Escalation: needs_you/urgent open past `escalate-after` (0–240 min) sends title, poster and urgency only (never body or media) to `escalation-route` (default `ta`) | `attention.py`, archive REQ-0020 | Built: the target is Training_Assistant, which no longer hosts the overlay but stays a consumer of it (the owner, 2026-11-14) | GAP |
| Attention panel: the owner-only, on a chosen display, grouped by thread title or poster; detail view; HTML mock sandboxed (no scripts, network, forms or navigation); comment box takes focus only on click; only clicks here answer | archive REQ-0021; `attention.py` | Works | GAP (REQ-0008's "only his click" covers asks, not this panel) |
| `attention_show`: an agent moves the bell to one of the layout's `bell_places` or opens the panel on its item, behind the `agents-call` switch; the bell goes home on answer; a place the owner gave the bell wins | archive REQ-0045, ARC-0032 | Built | PARTIAL: REQ-0004 has a "when something needs the owner" show rule; the rest missing |
| Notifications dock (Hide everything, Mute, bell): closable (`bell-dock`), but still comes up while something needs the owner; chimes after a restart | `dock_keys.json`; commits `054e3f1`, `3b3c53c` | Built | PARTIAL: look in REQ-0014; the comes-back rule missing |
| Bell timers `bell-hide-after` and `bell-back-every` (0–240 min); they wait while the panel is open | `autohide.py`; `a00e237` | Built | GAP |
| Renderer-neutral data; remote answers off until the owner pairs a device | archive REQ-0023; issue #7 | Planned (no code reads `allow-remote-answers`) | GAP |

### Approvals and grants
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Trusted ask window: the owner-only, current skin, kept above everything, service name and the tool's own words; Deny, close, lost window or timeout (600 s) all cancel | `approvals.py`; archive REQ-0012 | Built | COVERED REQ-0008 (600 s default and cancel causes not stated) |
| Grant: random token with only its SHA-256 stored; bound to service, tool and the canonical-JSON SHA-256 of the inputs; 5 min; spent once; a mismatch doesn't spend it; never echoed or logged | `approvals.py` | Built | COVERED REQ-0008 (canonical digest and never-echo rule not stated) |
| A button's tool replies `needs_approval` → ask → call again with a grant bound to the tool's own digest | `hub.py`; archive REQ-0012 | Built | PARTIAL: the round trip isn't described |
| Restart cancels pending asks and lapses every unused grant | `store.py` | Built | GAP |
| Approval mode ask/bypass; bypass only from the owner, with a standing warning; closing it sets back to ask and tells the service | `settings.py` | Built | COVERED REQ-0008 |
| Agents ask before changing the owner's setup; the change is made with the same checks as his clicks; asking for what's already so returns "unchanged" without asking | `agent_tools.py`; DEC-0012 | Built | COVERED REQ-0008; the "unchanged" rule is a GAP |
| Some agent actions apply at once: `lights_set` (DEC-0009), `voice_set`, `screen_layout_set`, `settings_open`, `overlay_hide`, `monitor_panel`, camera stop/close, `dock_slot_start` | `service.py` TOOLS | Built | PARTIAL / conflict: REQ-0008 says setup changes "always need his Approve", which would lose these |
| Screens show pending approvals read-only ("Answer on the PC") | `screens.py` | Works | GAP |

### Docks and programs
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| One dock kind: control, bell, program and scripts docks; a new dock copies the empty one | archive REQ-0047/48/53 | Works | COVERED REQ-0004, REQ-0014 |
| "Most used" dock: Windows' UserAssist record (no admin), top 10 by focus time, one entry per app, only installed apps | `apps.py`; archive REQ-0048 | Built | GAP |
| App picker: Start-menu apps with search, plus Browse for .exe/.lnk; leaves out web links, documents, .bat/.msc and console programs (PE subsystem check) | `apps.py` | Built | GAP |
| App icons taken from the shell, first letter as fallback | `apps.py` | Built | PARTIAL: fallback in REQ-0005; taking icons from apps missing |
| Slot start: no shell, hidden console, started / failed / exit code; adding never starts | archive REQ-0035 | Works | COVERED REQ-0007 |
| Open state (has a window the owner sees, packaged apps included, however started); clicking an open program brings it to the front | `docks.py`; `ed618e9`, `181a371` | Built | PARTIAL / conflict: REQ-0007 says "a second click offers to close it", which is the older wording |
| Slot menu: Start, Bring to front, Close, Restart (once all its processes end), Move left/right, Remove, Behaviour, Layout | `menus.json` `slot` | Built | PARTIAL: menus are generic (REQ-0006); Restart and this set missing |
| Close warning "Close {name}? Unsaved work will still ask before it closes."; programs get WM_CLOSE and are never killed | `menus.json` `warnings.close`; `foreground.py` | Built | COVERED REQ-0006, REQ-0007 |
| Scripts docks: .ps1 (PowerShell `-NoProfile -ExecutionPolicy Bypass`), .bat/.cmd (`cmd /d /c`), .py (the venv's Python), hidden; close asks the tree to end, then forces | `docks.py` | Built | PARTIAL: REQ-0003/0007 cover scripts, but "never killing it" conflicts with the force fallback |
| Start in background or bring to front (input-attach workaround) | `foreground.py` | Built | COVERED REQ-0005, REQ-0007 |
| Docks menu lists every dock with its app count and Open/Close; a closed dock stays closed across restarts | `control.py`, archive REQ-0048 | Built | PARTIAL |
| Dock ⋯ menu: Add an app, Rename (40 chars), Fill with most used, Remove (two presses), Close, Opacity, Clicks pass through, Reset | `menus.json` | Built | COVERED REQ-0006; Fill is a GAP |
| A locked dock can't be moved, resized, added to, reordered or emptied; its slots offer only Start | `docks.py` | Built | PARTIAL: lock exists, its effects don't |
| Agents' own panels: owner, version conflict on a stale edit, shared docks others add to, group close, closed events, 60-block cap | archive REQ-0006; `hub.py` | Built (verified) | PARTIAL: REQ-0002 mentions these only in its parity note |
| Button actions command/program/event/close; `{"$control"}` input binding; results over 4,000 characters paged at 40,000; last 1,000 events kept | archive REQ-0002/0009; `hub.py` | Built | COVERED REQ-0007, REQ-0012; event wait, paging and bounds missing |
| Field focus: only on click; given back on Enter, Esc (restores the value), Tab or click away; steppers work without focus | archive REQ-0002 | Built | PARTIAL: fields in REQ-0012, focus rules missing |
| Pinned to another app's window; marks; toasts with a lifetime | `host/pin.py`, `marks.py` | Built | COVERED REQ-0004, REQ-0013 |
| Click-through HUD piece with one clickable handle | archive REQ-0003/0024 | Built | PARTIAL: the handle is missing |

### Layouts
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Shipped layouts Desk, Gaming (panels hide 10 s after the pointer leaves), Wide, Quiet (monitor only when needed); per-part show rules; cog and bell always stay | `layouts/*.json`; archive REQ-0043 | Built | PARTIAL: show rules in REQ-0004; these four layouts aren't named |
| Bell places per layout | `layouts/gaming.json` `bell_places` | Built | GAP |
| Missing or refused layout falls back to Desk and says why | `layout.py` | Built | GAP |
| Save as new layout: each part's place, size, opacity, lock and click-through per monitor, plus which docks are open; edit-mode changes save into the layout in use | `program_layouts.py`; archive REQ-0054 | Built | PARTIAL |
| A layout can carry a theme and "Use theme colours" for the lights | `program_layouts.py` | Built | GAP |
| Per program: Off / When it starts (previous layout back when it closes) / When it's in front; ignores the overlay's own windows, taskbar, switcher, desktop and notifications; 0.5 s settle; lights change after the settle; fallback layout; Auto-switch toggle | archive REQ-0054; `program_layouts.py` | Built | PARTIAL: REQ-0005 and BRN-0015 say "per program"; everything else missing |
| the owner's frame changes stored from the nearest edge in logical px (survive resolution changes); they beat the plan until Reset | `style.py` FrameStore | Built | PARTIAL: REQ-0004 "kept until Reset" |
| Agents save and show their own container layouts | `layout_save` / `layout_show` | Built | PARTIAL: REQ-0009 tool group only |

### Themes and skins
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| 21 themes, every v2 token group | `skins/themes/` | Works | COVERED REQ-0016 |
| Type roles (title … mono), spacing scale, component styles; every part's text matches the phone screen page | archive REQ-0040 | Built | PARTIAL: BRN-0015 names spacing and component styles; REQ-0016 has no role scale or match-the-screen rule |
| Theme lighting block (a colour per zone, static or breathe) | archive REQ-0038; `lighting/plan.py` | Works | GAP |
| Theme speech colours (`components.speech`) | `decisions.json` 2026-11-14 | Built | GAP |
| A theme never sets text size (one blew up the font) | archive REQ-0037 r5 | Built | GAP |
| Skins are a theme plus per-part changes and per-part opacity | `style.py` | Built | PARTIAL: "Skins point at a theme" |
| Values only, no CSS, HTML, script or address; uninstalled fonts fall back; agents save themes and skins; the owner's own files and same-id overrides | archive REQ-0037; `theme_save` | Built | PARTIAL: "a new theme is a new record"; safety rule missing |
| Theme menu: exactly one on, turning the current one off does nothing; launcher Themes group; Ctrl+Alt+T; screens restyle too | archive REQ-0047, REQ-0030 | Works | PARTIAL: Theme button in REQ-0014 |

### Settings and the cog
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Settings registry: key, label, group, kind (toggle/slider/value/choice/list/secret), range, help; a version; `settings_get` can wait for a change | archive REQ-0019; `settings.py` | Built | PARTIAL: settings are cascading node data (BRN-0007); no registry, version or wait |
| Settings window drawn from the schema: group cards with status, Find, tabs, generic widgets (chips, segmented, thumbnail, readout, summary, cards, weights, preview, table), Duplicate | `cog.py`; `decisions.json` 2026-11-13 | Built | GAP |
| Values change only by the owner's clicks; a stored value that no longer fits falls back to default and is listed; a change that would leave the panel undrawable is refused | `settings.py` | Built | GAP |
| Secrets sealed with Windows DPAPI, shown only as set / not set | `settings.py` | Built | COVERED REQ-0011 |
| Overlay on/off switch (off keeps the control dock, survives restart) | `overlay-on` | Built | GAP |
| Motion: menu and panel transitions (glide/fade/slide/scale/none, direction, 0–600 ms, feel); reduce motion follows Windows; closing takes 70% of the time | archive REQ-0003; `motion-*` | Built | GAP |
| Placement, spacing and size values (cog corner/offset, gaps, paddings, widths, cog size) | settings schema | Built | PARTIAL: "size" cascades (BRN-0007) |
| Text size for all overlay text (75–150%) | `text-size` | Partial (#14: not yet seen live) | GAP |
| Dock shows icons/labels/both; agents' docks at 90% opacity | `dock-shows`, `dock-opacity` | Built | COVERED REQ-0004 / PARTIAL |
| `settings_open` (open Settings at a group) | `service.py` | Built | GAP |

### Hotkeys
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Defaults: Hide Ctrl+Alt+Backspace, Edit Ctrl+Alt+Enter, Launcher Ctrl+Alt+L (works while hidden), Settings/Themes Ctrl+Alt+T | `hotkeys` default; archive REQ-0003 | Built | PARTIAL: a hotkey per button (REQ-0005); defaults not recorded |
| Recorder in the cog: Ctrl/Alt/Win plus one key; refuses clashes, layout keys, Windows-reserved keys, Ctrl+C/V and AltGr-character keys; takes effect live; if another app holds the key, keeps the old one and says so; reset all | `hotkeys.py`; archive REQ-0046 | Built | GAP |
| Per-part show-on-hotkey | archive REQ-0043 | Built | COVERED REQ-0004 |

### Auto-hide
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Per-part auto-hide after 5–3,600 s; show on hover; hide while the pointer is over it | archive REQ-0003/0043 | Built | COVERED REQ-0004 |
| Full-screen window plus Windows media playing hides every part on that monitor; full screen with nothing playing keeps the overlay | `autohide.py` | Works | GAP |
| Over video, only the bell comes back for a new notification; its panel opens from it; it hides again once cleared | `autohide.py`; README | Works (one stray-dock report, #13) | GAP |
| A maximised window isn't full screen; video gone for a moment, or the overlay's own window in front, still counts as the same video | pitfalls 2026-11-13; `01317c3` | Built | GAP |

### Stack monitor
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Strip: T3, agents, CPU, RAM, VRAM per GPU and the bell, each switchable; a handle opens the panel | archive REQ-0024 | Works | PARTIAL: REQ-0014 button only |
| A bar per linked host (readouts are records in `monitor.json`; named Windows / Ubuntu); shared look; resize corner; per-bar Reset | `monitor.json` `bars` / `host_bar`; `bf615d6` … `73cc390` | Built | GAP |
| Panel tabs Overview / Agents / Services / Resources / Logs / Alerts; cards as data, merged with the owner's rows | `monitor.json` | Built | GAP |
| Agents tab: T3 version, uptime, providers, linked machines, thread run state, Open; Stop not built (needs operate token and WebSocket) | archive REQ-0024; DEC-0007; #15 | Partial | PARTIAL: REQ-0010 reads status |
| Resources: CPU, RAM, uptime, disks, GPUs via DXGI and performance counters (integrated GPU labelled), remote hosts | `monitor/sources.py` | Built | GAP |
| Stray-process list (llama-server, pythonw, node), never ended | `monitor.json` `stray` | Built | GAP |
| Log tail across declared sources: filters, search, pause, never stored, token-like strings masked | archive REQ-0024 | Built | GAP |
| Unknown never shown as healthy; no T3 token shows "not connected" once with Connect | archive REQ-0024 | Built | GAP |
| Alert rules (T3 down → urgent; run stalled 30 min, disk under 10 GB, provider at 90%, service down → needs_you): posted once, withdrawn on clear | `monitor.json` `alerts` | Built | GAP |
| Refresh every 5 s (2–60); a failed refresh is shown | `monitor-refresh` | Built | GAP |

### Services
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Service rows: manual URL, sealed token, run exe/args/folder, enabled, stop/status/restart/unload tools, log file, keeps items | `$defs/service` | Built | PARTIAL: services store (BRN-0015) |
| Enable (no ask) starts it, and again at every Synapse start; Disable/Restart ask first; stop via the owner's tool, else end its process tree (forced after a wait); never ends a process it didn't start; "running elsewhere" state | `services_run.py`; archive REQ-0036 | Built | PARTIAL |
| Button tool calls: manual read with the UTCP client and cached by version; only loopback manual and tool URLs; only `token_variable` filled in; token cut out of error text | `actions.py` | Built | PARTIAL: REQ-0007 "run a tool"; safety rules missing |

### Screens and the Android app
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Found by themselves over USB, wireless debugging and adb on port 5555 (this PC's private /24 only); unallowed devices re-asked every 60 s; phone/tablet/TV kind; device's own name; a device claiming another's serial refused | `screens/discovery.py`; archive REQ-0029 | Works | GAP |
| Only adb reverse tunnels, only for a screen that shows something; nothing listens on the network | `discovery.py` | Built | GAP |
| Page token per screen (keyed hash of the serial, DPAPI key); Host, Origin and content-security checks | `screens/pages.py`, `screens.py` | Built | GAP |
| Tabs chosen per screen: Deck, Capture, Theme, Approvals, Feed, Camera; deck grid of at least 3×4 | `$defs/screen`; `83ff10e` | Works | GAP |
| Text size per screen with A−/A+, kept (tablet starts at 150%; issue #63: schema says 100) | archive REQ-0030 | Built | GAP |
| Tilt correction (Upright, 5–40° in steps of 5): lettering only, keys stay flat | archive REQ-0030 | Built | GAP |
| Full screen switch per phone/tablet (via Synapse Screen, bars hidden); a TV is always full screen | archive REQ-0030/31 | Partial (#14) | GAP |
| Opening rule: open the page only when the screen holds a control, isn't polling and is awake; never wake it; never another tab | `screens.py` | Built | GAP |
| Synapse Screen app: adb install on screens with no browser, overlay permission granted and re-checked, redraw when the app restarts, corner panels over playing video without taking the remote's focus, × only on touch non-TV screens, pinned APK | `screens/app.py`; `android/screen/` | Works | GAP |
| Battery while serving (level, charging, temperature) on the camera panel, page header and monitor; low (20%, not charging) and hot (42 °C) alerts with clear margins; checked every 60 s; never wakes the phone | `screens/battery.py`; archive REQ-0034 | Built | GAP |

### Cameras
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Found by themselves: webcams (twins told apart by device path), PS3 Eye over its own user-space driver (GPLv2 licence), phone front/back cameras via scrcpy, Linux hosts; TVs give none; a camera that goes away is marked gone, not dropped; at most 8 | `camera/finders.py`, `cameras.py` | Works (7 cameras) | GAP |
| Automatic pick (phone back camera on the cable first, then front, then any not on a TV); the owner's own pick kept while its device is away | `cameras.py` | Built | GAP |
| Finding a camera never turns it on | archive REQ-0032 | Built | GAP |
| Camera windows: any camera, several at once; opening starts it whatever the mode ("I LAUNCHED IT"); Stop keeps the window; place kept per camera | archive REQ-0033 r4 | Built | PARTIAL: windows are docks; camera behaviour missing |
| Screen tab / TV panel only while the mode allows the camera; each viewer gets the newest frame at its own rate up to 30 fps; stops with no viewers | `camera/feeds.py`, `stream.py` | Built | GAP |

### Lighting
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Lights follow the theme (or its accent) through iCUE for Corsair and OpenRGB 1.1 (hash-checked) for GPU, board and mouse; per-device on/off; a missing device is skipped and named | `lighting/drivers.py`, `lights.py` | Works (6 devices) | PARTIAL: iCUE capability (BRN-0005), lighting store, "set lights" (REQ-0007) |
| Keeper process holds the iCUE session across overlay restarts; OpenRGB in a Windows job so it dies with the overlay | `lighting/keeper.py` | Built | GAP |
| Brightness 5–100; one Lights-off switch (alerts too); follow off hands devices back | lighting settings | Works | PARTIAL |
| Alerts per type (fyi, needs_you, urgent, ask, review): off / breathe / blink, all off by default, run until seen, the more urgent wins, reduce motion turns blink into breathe | archive REQ-0039 | Built | PARTIAL: BRN-0015 "alert colours per urgency" |
| `runtime/lighting/state.json`: each device's colour and who controls it | ARC-0028 | Built | GAP |
| Agents set lights at once, without asking (DEC-0009) | `decisions.json` | Works | PARTIAL / conflict with REQ-0008 |

### Voice and the Feed (input/output hub)
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Input and output streams: memory only, running numbers, kept 240 min, partial entries updated live, read with wait, "own only" | `io_hub.py`; io REQ-0006 | Built | PARTIAL: tool group name only (REQ-0009) |
| Per-repo grants (4 switches, kinds, own only); a request only ever widens; checked again while a read waits | io REQ-0005 | Built | COVERED REQ-0008 (widen-only missing) |
| Routes (up to 40): match → show on (PC / tablet / phone / TV / a named screen) + pane → read aloud → speaker → when → stop here; falls back to a pane that takes the stream | `io_router.py`; io REQ-0004 | Built | GAP |
| Feed tab on screens; PC feed panel opens on a new entry, × hides it until the next | `feed.py` | Built | GAP |
| Screen layouts (split, answers only, TV captions, stacked phone) and view styles (log, chat, captions, latest, cards) as templates; built-ins plus Duplicate; the owner's own in the cog | `io_layouts/shipped.json`, `views/styles.json` | Built | GAP |
| Long output: summary, Full text (safe Markdown, http/https links only), Read aloud / from here; question–answer pairing | io REQ-0002 | Built | GAP |
| Kokoro engine: pinned v1.1 model with word timing, CPU, 8 threads, fp32/fp16, blend of up to 4 voices, speed 0.5–2.0, smooth mode, pronunciation overrides | `voice/engine.py`, `models.py` | Built | PARTIAL: voices store (BRN-0015), "speak" (REQ-0007) |
| Speech rules: UK spoken forms for dates, money and numbers; never read code, links, paths, tables, ids or emoji ("There's code on screen."); sentence splitting | `voice/rules.py` | Built | PARTIAL: "pronunciation rules" (BRN-0015) |
| One speech queue, next sentence made ahead; Stop everywhere, heard within 50 ms (PC speaking panel and each screen) | `voice/speech.py`, `panel.py` | Built | GAP |
| Speakers: Windows default, a device by name, a screen's own speaker; per-speaker silence, volume and highlight timing; test sentence; a switched-off headset isn't a crash | `voice/audio.py` | Built | GAP |
| Karaoke from real word timing (word / sentence / off; styles) | io REQ-0002; `karaoke.js` | Built | GAP |
| Interruptions: his input pauses speech and it resumes after 1.5 s unless he addressed the assistant (wake words claude, holly); stop words; urgent cuts in; a newer answer replaces; stale after 120 s | `voice/interrupt.py` | Built | GAP |
| Voice quiet times (urgent only) and over video (wait); the owner's own tries always speak | `interrupt.py` | Built | GAP |
| TV remote on the Feed: OK holds/resumes, Back stops, left/right move a sentence | `speech.py`; `ScreenActivity.java` | Built | GAP |
| Voice page: Try it, catalogue picker, diagnostics, timings | `voice/cogpage.py` | Built | GAP |
| Mute key; `voice_set` (on, volume 10–150) | `dock_keys.json` | Built | PARTIAL: REQ-0014 Mute |
| Picture-in-picture output overlays | io BRN-0014 | Planned (banked) | GAP |

### Capture modes and kept items
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Modes: allowed captures and keep rules; Off and Note-taker shipped and locked; custom vs locked; a copy is a full copy; names unique ignoring case | archive REQ-0014; `modes/` | Built (verified) | PARTIAL: modes store (BRN-0015) |
| Turning on a capture the mode lacks asks, then copies the mode ("Note-taker + Screen") or reuses an equal one; lock/unlock/delete ask; hide shipped modes; deleting the active mode goes to Off; deletes checked | archive REQ-0015 | Built | GAP |
| `mode_active` versioned contract; capturing services enforce it and stop when they can't confirm | archive REQ-0016 | Built | GAP |
| Override (testing only): the owner only, after an ask; standing warning; kept items tagged mode / session / time | archive REQ-0017 | Built | GAP |
| Kept-item delete per item / session / all through the owning service, with its after-check shown | `settings_panel.py` | Built | GAP |

### Linked hosts
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| synapse-host agent (standard library, loopback only, owner-only token file of at least 32 characters): status (CPU, RAM, disks, AMD/NVIDIA GPUs, its own T3), V4L2 camera list, MJPEG stream only while watched | `host_agent/agent.py` | Built | PARTIAL: "linked hosts" tool group only |
| SSH local forward per host (Windows ssh, hidden, never asks for a password), restarted when it drops; replies schema-checked | `host_agent/link.py` | Built | GAP |
| Set up over SSH: agent file, systemd user unit, sealed token; changes nothing else; `linked_host_set` ask | `link.py`; `service.py` | Built | GAP |

### Scene and snapshots
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| `scene_get` / `part_get`: what each part is, where, what it shows, its rule, why it's hidden, theme values | `scene.py`; archive REQ-0044 | Works | COVERED REQ-0002, BRN-0011 |
| Scene never reveals a secret, a button's tool, inputs or program, or a camera stream address | `scene.py` | Built | GAP; possible conflict with REQ-0005's plain line naming the tool and inputs |
| `scene_snapshot`: each window drawn by its own browser, nothing on screen changes, newest 10 kept | archive REQ-0049 | Built | COVERED REQ-0015 |
| `scene_capture`: real screen region, overlay let into captures for under 1 s (3 s at most), newest 20 kept | `service.py` | Built | PARTIAL: REQ-0015 renders, doesn't capture the real screen |

### Launcher
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Ctrl+Alt+L, opens even while hidden; takes focus for search; groups (docks, cameras, themes, attention, monitor); Enter runs the first match; Esc gives focus back; closed by the owner stays closed until restart | `programs.py`; archive REQ-0003 | Works | PARTIAL: launcher is a dock (REQ-0004) |

### Menus and the window frame
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| One `menus.json`: entry kinds, sections, a menu per part kind ending with the window section (Opacity 20–100, Locked, Clicks pass through, Move, Reset), omit list | `menus.json` | Built | COVERED REQ-0006 |
| Control dock menus: Docks, Layout (Save as new, Auto-switch, per-layout theme), Theme, Services, Cameras, Screens, Lights; each opens its own panel and a second press closes only that one | `control.py` | Built | PARTIAL: buttons only (REQ-0014) |
| Window frame: title bar, padlock, ⋯, ×; resize corner; size kept; ⋯ opens as a card that never moves the window; no window off screen | archive REQ-0050 | Works | COVERED REQ-0004 (off-screen rule missing) |

### Agent tools (66 at manual 1.13.0)
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Containers and items (8), events (2), styles and frames (8), approvals (3), modes and settings (7), attention (5), scene (4), feature reads (6), `lights_set`, control (15), streams (6) | `service.py` TOOLS | Works (README) | COVERED REQ-0009 generically; REQ-0009 now says 66 (corrected) |

### Start-up and the service
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Hidden service, one per Windows session (named mutex), stop event; start / stop / status; run at logon via Task Scheduler (no elevation, on battery) | `main.py`; `scripts/overlay_service.py` | Works | GAP |
| On restart: containers redrawn except toasts and expired ones | `store.py` | Built | GAP |
| Clean-stop order: tunnels removed, lights handed back, cameras stopped, services it started stopped | `main.py` | Built | GAP |
| `runtime/config.json`: port 8840 and allowed origins; any unknown key refused | `main.py` | Built | GAP |
| Pinned downloads (adb, scrcpy, Kokoro) checked by size and SHA-256; Android app built without Gradle | `scripts/get_*.py`, `build_screen_app.py` | Built | GAP |
| SQLite in WAL mode, forward-only migrations, a newer database refused | `store.py` | Built | PARTIAL: "records are in the database" (REQ-0011) |
| One-off import of the previous product's data (precedent: from Training_Assistant) | `scripts/import_ta_overlay.py` | Built | GAP: no plan to import Overlay's docks, settings, tokens, the owner's themes and modes at cutover |

### Security
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Listens on 127.0.0.1 only | `service.py` | Built | GAP |
| A token per agent, SHA-256 only, constant-time compare, revoke takes effect at once, issue/list/revoke command | `service.py`, `scripts/overlay_tokens.py` | Built | COVERED REQ-0011 (the command is missing) |
| A scope per tool, plus `programs` for anything that starts a program | archive REQ-0008 | Built | COVERED REQ-0008 |
| Requests from web pages (Origin header) refused unless listed | archive REQ-0007 | Built | GAP |
| Errors and logs never carry tokens, inputs or stack traces | `service.py` | Built | GAP |
| the owner-only id prefixes (`approvals-`, `settings-`, `attention-`, `monitor-`, `programs-`, `camera-`); no client can answer, dismiss or expire | `hub.py` | Built | PARTIAL REQ-0008 |
| No HTML or script from clients; caller-named file paths never read | `protocol.py`, `attention.py` | Built | GAP |
| Hidden processes, no shell; windows never take focus and stay out of captures | archive REQ-0013 | Built | COVERED REQ-0004, REQ-0007 |

### Logging
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| `runtime/logs/service.log`: JSON lines in local time, 1 MB × 3 rotation, every tool call (principal, tool, status, error code) | `main.py` | Built | GAP |

### Planned in the old repo (open issues)
| Feature | Evidence | Old status | Synapse_HUD coverage |
|---|---|---|---|
| Agent interaction framework | #4 | Planned | PARTIAL BRN-0011 |
| Agents told when to post and to pass `reply_to` | #5 | Planned | PARTIAL BRN-0011 |
| Sessions | #6 | Planned | GAP |
| Screens show items and agents' panels; touch and TV-remote answers | #7 | Planned | GAP |
| Routing by the owner's settings | #8; `decisions.json` 2026-11-13 | Planned | GAP |
| Chat with a T3 thread | #9 | Planned | GAP |
| Settings request by agents | #10 | Planned | PARTIAL REQ-0008 |
| Repo plug-ins | #11 | Planned | PARTIAL BRN-0010/0011 |
| T3 thread Stop | #15 | Planned | GAP |

### Lessons a rewrite must keep (not features)
| Lesson | Evidence | Synapse_HUD coverage |
|---|---|---|
| OpenRGB only on an explicit detector list; Corsair through iCUE only | PAT-0002; `pitfalls.json` | PARTIAL: in the reference doc (linked from BRN-0003), not in a requirement |
| Android dims click-through overlays (use not-focusable / not-touch-modal, alpha 1) | PAT-0003 | Reference doc only |
| Never reopen the page on a browser screen | PAT-0004 | Reference doc only |
| A script run from a branch can migrate the live database | PAT-0005 | Reference doc only |
| Safety gates run first and fail closed | PAT-0006 | Reference doc only |
| scrcpy: adb 37 answers on stderr; the jar deletes itself; one owner per camera | PAT-0008 | Reference doc only |
| A maximised window isn't full screen | `pitfalls.json` | Reference doc only |
| Windows refuses focus to background processes; clear no-activate over a field | `host/host.py` (cites PAT-0012, not found in archive records) | Reference doc only |
| Single-alpha layered windows show white; use per-pixel blending on a black backing | `host.py` | Reference doc only |
| Overlay pages must never become Alt+Tab tiles | `02bee0b` | GAP |
| Redraws must not reorder windows; only first show, a mouse-down or an agent raise brings one to the front | `host.py` | GAP |
| Stock pywebview steals focus and needs patching; marks can't be see-through WebView2 pages | `patch.py`, `marks.py` | GAP |
| Paint lights only when they change (flicker with ASUS's service); OpenRGB answers before detection finishes | `lights.py` | GAP |
| `t3.cmd` spawns cmd.exe, so kill the whole tree; a timed-out send may already have arrived | `delivery.py` | GAP |
| Windows doesn't reuse a pid while a handle is open, so only kill your own child | `services_run.py` | GAP |
| DirectShow reads block forever; twin webcams need device paths; a Fire TV Stick reports a camera it doesn't have | `readers.py`, `finders.py`, `decisions.json` | GAP |
| SoundCard needs COM set up on its own thread; misaki would pip-install at run time; only the Kokoro v1.1 model has word timing; int8 is 8× slower | `decisions.json` 2026-11-14; BRN-0009/0013 | GAP |
| A refused data file keeps the last good copy and is moved aside, never deleted | `layout.py`, `menus.py`, `docks.py`, `style.py`, `settings.py` | GAP |
| Settings patterns must run without backtracking, inside a work budget | `settings.py` | GAP |
| Unknown is never shown as healthy; battery alerts need clear margins; never wake a screen | archive REQ-0024/0034/0030 | GAP |
| Scope is agents' own asks, not T3's per-tool prompts; agents get no presence tool | `decisions.json` 2026-11-13 | GAP |
| PS3 Eye driver is GPLv2: fine only while the repo stays private | DEC-0008 | GAP |

## (2) Gaps and partial coverage, ranked by what the owner would miss at cutover

1. **The attention loop itself**: ask/review items, the attention panel, bell behaviour, the exact answer line with retries and expiry, media. This is the overlay's core purpose and has no requirement.
2. **Quiet hours, bell timers and full-screen-video auto-hide** (bell alone over video). Proven live and used daily.
3. **Second screens and Synapse Screen**: discovery, tabs, deck, per-screen text size, tilt, full screen, TV panels, battery alerts.
4. **Cameras**: discovery, camera windows, the "I launched it" rule, mode gating.
5. **The Feed and voice**: streams, routes, Kokoro, speakers, karaoke, interruptions, Stop, TV remote, the Voice page.
6. **Stack monitor content**: strip, host bars, tabs, alert rules, log masking, stray processes.
7. **Settings surface**: the registry-drawn cog with Find, the hotkey recorder and its refusal rules, motion, text size, the Overlay-on switch.
8. **Lighting**: follows the theme, keeper process, alerts per type, detector limits.
9. **Rule conflicts**: REQ-0008's "always ask" versus the instant agent actions (lights and others); REQ-0007's "second click closes" versus click-to-front; "never kill" versus the scripts fallback.
10. **Layouts per program**: settle, ignore list, restore previous, fallback, layout theme and light colours.
11. **Services, capture modes, override and kept items, linked hosts.**
12. **Start-up, logon task, logging, loopback/Origin rules, restart behaviour, and an import of Overlay's data at cutover.**
13. **Planned work never done in the old repo**: routing (#8), screens answering (#7), chat (#9), sessions (#6).

## (3) What I couldn't check

- **Whether anything works today.** Nothing was run. "Works" is the old README's live check of 2026-11-13; "Built" means merged code only. Issue #14 lists items not yet seen live, and about 10 open issues are tests failing on master.
- **Archive records read in part.** `architecture.json` and `implementation.json` were read only as titles and the first 220 characters of each item. `archive/memory.json`, `changelog.json` and `traceability.json` weren't read.
- **Big files read via docstrings or greps only.** `host/panel.html` (4,276 lines) was only grepped. `host.py`, `settings.py`, `screen.js` and the Java sources were read through their docstrings and targeted greps. The two Training_Assistant/Kokoro research docs and the old mockups weren't opened.
- **Issues.** Only #4–#11, #13–#15 and #63 were opened in full. The triage issues (edge cases) weren't read.
- **PAT-0012** is cited in `host.py`, but I couldn't find it in the archive records; treat it as unverified.
