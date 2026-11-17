# Text size matches the overlay's (issue 171)

With this branch the HUD's menu, Settings, panel and tooltip text is the overlay's size, within 2 device pixels, at
Windows' text size 110% and 100%. The dock windows are unchanged, no text is cut off, and real clicks on menu entries
land. The earlier side-by-side (`docs/evidence/dock-size/`) had the overlay's text about 1.38 times larger.

## What changed

- **Text values (data).** The `{text}` values in the style records are the overlay's type roles
  (`synapse_overlay/look.js` roles over `panel.html`'s `--fs`, 16 px for a normal part): body text, headings and
  choices 16 px; labels, captions, values and code 13.6 px (0.85). That covers menus (`style.menu`), Settings
  (`style.settings`), the dock frame's own text and title (`style.dock`), shared controls (`style.content`) and the
  panels (`style.attention_list`, `style.layout_list`, `style.monitor`, `style.camera_list`, `style.camera_view`,
  `style.screen_list`, `style.service_list`). The camera, screen and service lists had plain `{px}` text, so they did
  not follow the Text size setting either; they are `{text}` now. The tooltip stays 12 px (Windows' own tooltip
  font, which the overlay's key tooltip uses), and dock key labels, badges and mark tags keep their values.
- **Windows' text size.** `win32.text_scale()` reads it as Windows keeps it: `UISettings.TextScaleFactor`, stored in
  `HKCU\Software\Microsoft\Accessibility` `TextScaleFactor` (a percentage, 100 to 225; absent means 100). The host
  reads it at start and every tick in `Host.watch_display`, beside the display check; a change draws every dock again.
  `drawing`'s `{text}` values are the Text size setting times it. Each page is still pinned to its window's DPI scale
  (`Window.pin_scale`, decision `window-host-page-scale`), so only text grows.
- **Menus fit their text.** A menu is `max-content` wide with its style's width (`m-width`) and `menu_min_width` as
  its least width, as the overlay's menu has a min-width only. Without this, "Show as" was cut to "Sho..." at 110%.

## How it was taken

- One Windows VM, `synhud-textsize`, forked from `synhud-win150` with `tests/vm_host/host/fork.sh`: 1280x800 at 150%
  (DPI 144), Windows' text size 110%. `tools/wins.py` from `docs/evidence/dock-size/` read both in the guest.
- HUD: this branch (`ad5e4c0b`), packed with `git archive` without the VM-only test docks, fresh database, started
  with `scripts/hud_service.py start`. The docks capture (`raw/hud-docks.png`) is from the first build, `f1eaef24`;
  the only change after it is the menu's width.
- Overlay: `D:\Projects\Synapse_Overlay` at `885a329`, packed with `git archive`, unchanged, its own `.venv` from its
  `requirements.txt`, started with its own `scripts/overlay_service.py start`. Its programs dock was made through its
  Docks key, "Dock of most used apps".
- One program ran at a time. Pictures are QEMU screendumps in device pixels; input was hardware input through QEMU's
  tablet (`qclick.py`). Sizes are ink boxes of the same word, found by colour in a fixed crop (`tools/measure.py`).
- Text size 100% was set in the guest (`./g.sh run textsize 100`) while the HUD ran. The HUD logged
  `Windows' text size changed: 110% -> 100%; every dock's text drawn again` and redrew with no restart. The overlay
  reads it only when WebView2 starts, so it was restarted for its 100% pictures.

## Side by side

Device pixels at 150%. Main is the HUD before this branch (`docs/evidence/dock-size/`).

| Item | HUD main | HUD this branch | Overlay |
|---|---|---|---|
| Control dock window | 768x66 | 768x66 | 768x66 |
| Notifications dock window | 222x66 | 222x66 | 222x66 |
| Programs dock window | 300x66 (4 keys) | 300x66 (4 keys) | 222x66 (3 keys) |
| Menu text "Bring to front" | 110x18 | 154x25 | 153x25 |
| Menu text "Close" / "Restart" | 44x14 / 55x13 | 62x19 / 77x18 | 60x19 / 77x18 |
| Menu row pitch | 45 to 46 | 50 | 55 to 56 |
| Key menu window (Notepad) | 404x384 | 424x436 | not read |
| Settings nav "Look" / "Hotkeys" / "Motion" | 39x14 / 65x18 / 59x14 | 54x19 / 91x25 / 81x19 | 54x19 / 91x25 / 81x19 |
| Settings nav row pitch | 40 to 41 | 52 | 50 to 51 |
| Tooltip text "Lights" | 47x18 (bold) | 52x20 (bold) | 48x20 |
| Services panel title "Services" | not taken | 95x19 | 95x19 |
| Services panel "No services yet. Add one in Settings, Services." | not taken | 526x25 | 526x25 |
| At text size 100%: "Bring to front" / "Close" / "Restart" | not taken | 141x24 / 56x18 / 71x17 | 139x24 / 54x18 / 69x17 |

- Every word's height matches. Widths match or are 1 to 2 px wider in the HUD, except the tooltip title: the HUD's
  is bold by design and the overlay's is Windows' plain tooltip, so it is 4 px wider at the same height.
- Row pitch is not text: the HUD's menu and Settings rows keep their own padding, which does not grow with Windows'
  text size, while the overlay's grows with its whole page.
- Real clicks: a hardware click on "Bring to front" brought Notepad to the front (host log
  `chose hud.programs.notepad.menu.front for hud.programs.notepad: done`, then `fgnow` gave Notepad). A second
  hardware click, meant to close the Docks menu, landed on its "Remove from dock" entry and removed that key
  (`chose menu.button.remove for hud.control.docks: done`), so later captures have no Docks key.
- Nothing is cut off in the captures: Settings rows wrap ("Programs with no layout", "Changes save as you click")
  rather than clip, and the Settings side menu scrolls to its last groups.

Pictures, HUD on the left and the overlay on the right, cut at 1:1 (`tools/pairs.py raw .`):

- Menu at 110%: `menu-hud-left-overlay-right.png`; at 100%: `menu-text-size-100-hud-left-overlay-right.png`
- Settings: `settings-hud-left-overlay-right.png`
- Tooltip (Lights key): `tooltip-hud-left-overlay-right.png`
- Services panel: `services-panel-hud-left-overlay-right.png`
- Docks: `control-dock-…`, `notifications-dock-…`, `programs-dock-hud-left-overlay-right.png`

`raw/` has the full screendumps.

## Not exercised

- the owner's own PC and monitor; this is the VM at 150% with one monitor.
- Changing Windows' text size through the Settings app: the guest's value was set in the registry value the app
  writes (`TextScaleFactor`); the app itself was not driven.
- Themes other than each program's default.
- Dock key labels, the attention, layout, monitor, camera, screen and lights panels on screen (their values changed
  with the rest; only the Services panel was compared).
- Text size above 110%, and a monitor at another scale.
