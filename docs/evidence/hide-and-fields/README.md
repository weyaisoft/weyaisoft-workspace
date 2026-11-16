# Evidence: Hide everything and text-field keys match Synapse_Overlay (fix/hide-and-fields)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-hide`, a disk fork of `synhud-win150`: 150% scaling,
Windows' text size 110%, 1280x800), removed afterwards. Nothing ran on the owner's PC. Build: this branch at ec0ea750
with the VM-only test docks (`tests/vm_host/seed`: the Note field dock and the click-through dock), fresh database.
Every picture is a QEMU screendump. Every click and key is hardware input through QMP (`tests/vm_host/host/qclick.py`;
keys with its new `--keys`, QEMU's `send-key`). The agent is `tests/vm_host/agent.py` calling the tool server as
`agent:alpha` with its own token. The whole run is `run.sh` (on linux-host, from the pack folder).

Overlay references are Synapse_Overlay at 0c97d44, read only.

## Results

| # | Check | Result | Evidence | Synapse_Overlay |
| --- | --- | --- | --- | --- |
| 1 | Before Hide: Notifications, Control, Programs and the two test docks show; the key's tooltip reads Hide everything | Pass | `01-before-hide.png`, `05-hide-everything-label.png` | `host/host.py:1610-1613` (the bell dock's hide key runs `toggle_all(bell_stays=True)`) |
| 2 | Hide everything (hardware click): only Notifications stays, the docks added by the VM seed hide too; the key shows the open eye and reads Show everything | Pass | `02-after-hide.png`, `03-show-everything-label.png`; log `hud.notifications: pressed hud.notifications.hide: done` | `host/host.py:1520-1533` (`_hide`), `:719-722` (every part but the bell's dock hides), `:557-559` and `host/panel.html:4065-4070` (the key reads Show everything, icon `show`) |
| 3 | Show everything (hardware click): every dock back, the key reads Hide everything with the struck-out eye | Pass | `04-after-show-everything.png`, `05-hide-everything-label.png` | `host/host.py:1522` (pressed again, toggled back) |
| 4 | Restart while hidden: everything shows again, the key reads Hide everything (nothing stored) | Pass | `06-hidden-before-restart.png`, `07-after-restart-while-hidden.png` (`svc stop`, `svc start`) | `host/host.py:170` (`STATE["hidden"]` is live state, False at start), `agent_tools.py:286-287` ("nothing stored") |
| 5 | An agent's hide with an ask up: the agent's press asks (`08`), the owner approves by hardware click, a second ask goes up (`09`), the agent's hide runs (`"result": {"hidden": true}`): only Notifications and the ask surface stay, the ask still answerable (refused by hardware click after) | Pass | `08-agent-hide-asks.png`, `09-second-ask-up.png`, `10-agent-hid-everything-ask-stays.png`, `11-ask-refused-everything-shown.png`; windows listed at `10`: `hud.ask visible rect=(277,174,575,319)`, `hud.notifications rect=(323,16,443,60)`, every other dock at -21333 (put away) | `host/host.py:1514-1517` (`set_hidden`), `:1523-1524` (an agent's hide keeps kept-above parts and the bell's dock), `:721-722`, `agent_tools.py:286-295` |
| 6 | Text field: a click focuses it (foreground `Synapse HUD hud.test`), typed `abc` shows | Pass | `12-field-typed-abc.png` | `host/panel.html:1772-1775` |
| 7 | Tab gives focus back: foreground Notepad, value kept | Pass | `13-after-tab.png`; log `field blurred; foreground given back True` | `host/panel.html:1784` |
| 8 | Escape restores the value it had when focused (`abcxyz` back to `abc`) and gives focus back | Pass | `14-field-typed-xyz.png`, `15-after-escape.png` | `host/panel.html:1775` (value kept on focus), `:1783` |
| 9 | Enter (an `input`, not a multi-line box) gives focus back, value kept (`abc12`) | Pass | `16-field-typed-12.png`, `17-after-enter.png` | `host/panel.html:1784` |
| 10 | With the pointer still on the field after Tab, Escape or Enter, the next click focuses it again and nothing typed reaches Notepad | Pass | rows 8 and 9 clicked without moving the pointer; `fgnow` after each click is `Synapse HUD hud.test`; Notepad's text at the end: `''` | `host/panel.html:1780` with `host/host.py:799-816` (blur: `focus_off`, then field on again while hovered) |

Row 10 failed on the first builds of this branch (see below); it passes on ec0ea750.

## What changed for row 10

The HUD only gave focus back on Enter before, so this path had not been exercised. In the VM, after Tab gave focus
back, a second click on the field with the pointer unmoved did not activate the window and the typing went to Notepad.
Leaving `WS_EX_NOACTIVATE` off across the blur fixed it 1 time in 3; doing it in the overlay's order (on, give focus
back, off again while the field is still under the pointer) fixed it 4 times in 4, then in the full run above. Why the
fresh off-and-on matters to Windows was not established.

## Not checked here

- The hide hotkey (out of scope: the HUD registers no hotkeys). The key's tooltip still shows the record's
  `Ctrl+Alt+H` chip, which does nothing in the HUD.
- A dock with `keep_above` staying through an agent's hide: no shipped dock sets it; covered by
  `tests/test_host.py` (`test_hide_everything_leaves_notifications_reading_show_everything_and_stores_nothing`).
- the owner's own database: a shipped record he has changed takes a shipped change key by key on upgrade
  (`store.load_seed`, fix/seed-upgrade-merge); keys he changed on the Hide button or its behaviour stay his.
