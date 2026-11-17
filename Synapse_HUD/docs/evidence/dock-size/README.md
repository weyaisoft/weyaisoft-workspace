# Docks smaller than the overlay's: side-by-side pictures (issue 171)

The docks, keys and icons are the same size in both programs. Menu and Settings text is about 1.38 times larger in
the overlay. Two things add up to that. The overlay's body text is 16 px and the HUD's is 12.5 px, which is 1.28
times. The overlay also scales its pages by Windows' text size (110%), while the HUD pins each page to the display
scale. 1.28 × 1.10 = 1.41. Tooltip text is the same size in both. The dock height does not differ under each
program's default theme.

## How it was taken

- One Windows VM, `synhud-docksize`, forked from `synhud-win150` with `tests/vm_host/host/fork.sh`: 1280x800 at
  150% (DPI 144), with Windows' text size at 110%. `tools/wins.py` read both values in the guest
  (`TextScaleFactor 110; system DPI 144`).
- HUD: main at `ff2f2950`, packed with `git archive` and without the VM-only test docks, so it has its default
  layout and theme. Fresh database, started with `scripts/hud_service.py start`. The base VM had no `num2words`, so
  the README's `g.sh run pip` step ran first.
- Overlay: `D:\Projects\Synapse_Overlay` at `885a329`, packed with `git archive` with no change to any file, its own
  `.venv` from its `requirements.txt`, started with its own `scripts/overlay_service.py start`. Default layout and
  theme (Fluent Mica). Its default layout has no programs dock, so one was made through its Docks key → "Dock of most
  used apps" (`raw/ov-docks-panel.png`), as the earlier comparison did (`docs/evidence/overlay-better/`).
- One program ran at a time; the other was stopped.
- Pictures are QEMU screendumps (`qshot.py`), in device pixels. Both programs keep their windows out of in-guest
  capture, so in-guest screenshots would not show them. Input was hardware input through QEMU's tablet
  (`qclick.py`): a pointer rest for tooltips, a right-click for the menu, a click on the cog for Settings.
- Window sizes come from `tools/wins.py` (GetWindowRect, per-monitor DPI aware) while each item was open. Text and
  icon sizes come from `tools/measure.py`, which takes the ink box of each word by colour within a fixed crop. Key
  boxes are the hovered or open key's outline, scanned out from the key's centre.

## Side by side

All sizes are in device pixels at 150% with text size 110%. "Text" is the ink box of the same word in both programs.

| Item | Synapse HUD (main) | Synapse Overlay | What differs |
|---|---|---|---|
| Control dock window | 768x66 | 768x66 | none |
| Control dock drawn body | 768x65 | 766x64 | none (1 px edge) |
| Control key (hovered outline) | 51x51, 78 px apart | 50x50, 78 px apart | none |
| Control icon (cog / palette) | 30x29 / 27x27 | 28x28 / 26x26 | none (different icon art) |
| Control key boxes at rest | not drawn (only on hover or open) | drawn on every key | look only, not size |
| Notifications dock window | 222x66 | 222x66 | none |
| Programs dock window | 300x66 (4 keys) | 222x66 (3 keys) | width follows the key count; per key the same, 78 px apart |
| Programs open key (outline) | 49x49 outer, 45x45 inner | 50x50 outer, 46x46 inner | none |
| Key menu window (Notepad key) | 404x384 | 248x220 | the HUD's menu has more entries (a Button section) |
| Menu text "Bring to front" | 110x18 | 153x25 | overlay 1.39× |
| Menu text "Close" / "Restart" | 44x14 / 55x13 | 60x19 / 77x18 | overlay 1.36× / 1.40× |
| Menu row pitch | 45 to 46 | 56 | overlay 1.23× |
| Settings window | 1244x626 | 1280x740 (fills the work area) | layout choice |
| Settings nav "Look" / "Hotkeys" / "Motion" | 39x14 / 65x18 / 59x14 | 54x19 / 91x25 / 81x19 | overlay 1.37× to 1.40× |
| Settings nav row pitch | 40 to 41 | 50 to 51 | overlay 1.25× |
| Tooltip window (Lights key) | 422x104 (title and a hint line) | 80x42 (WebView2's own title tooltip) | different kinds of tooltip |
| Tooltip text "Lights" | 47x18 (bold) | 48x20 | none |

Pictures, HUD on the left and the overlay on the right, each cut at 1:1 from the screendumps in `raw/`:

- Control dock: `control-dock-hud-left-overlay-right.png`
- Notifications dock: `notifications-dock-hud-left-overlay-right.png`
- Programs dock: `programs-dock-hud-left-overlay-right.png`
- A dock key's menu (Notepad): `menu-hud-left-overlay-right.png`
- Settings: `settings-hud-left-overlay-right.png`
- Tooltip (Lights key): `tooltip-hud-left-overlay-right.png`

`raw/` has the full screens: `hud-docks`, `hud-tooltip` (the cog), `hud-tooltip-lights`, `hud-menu`, `hud-settings`,
`ov-docks`, `ov-docks-programs`, `ov-docks-panel`, `ov-tooltip`, `ov-menu` and `ov-settings`.

## Which difference shows

- **Text size (yes).** The same words are 1.36 to 1.40 times wider in the overlay's menu and Settings (six words
  measured). The code accounts for this:
  - HUD: menu and Settings body text is 12.5 px (`data/seed/styles/style.menu.json` `m-text`,
    `style.settings.json` `s-body`), scaled by the HUD's own Text size setting (`setting.text_size`; 100% when unset, as on this fresh database,
    `synapse_hud/core/drawing.py:624`). Each page
    is pinned to the display scale, 1.5 (`synapse_hud/host/host.py` `pin_scale`), so it ignores Windows' text size:
    12.5 × 1.5 = 18.75 device px.
  - Overlay: body text is its "normal" size, 16 px (`synapse_overlay/look.js` `SIZE`), and pywebview leaves WebView2
    to scale by the display scale times Windows' text size. This was worked out from its code and the measurements;
    the page's devicePixelRatio was not read: 16 × 1.5 × 1.1 = 26.4 device px.
  - 26.4 / 18.75 = 1.41, against the 1.38 measured. Of that, 1.28 comes from 16 px against 12.5 px and would show at
    any Windows text size; 1.10 comes from Windows' text size.
- **Dock height (no, under default themes).** Both draw 66 px docks under their own default theme. The 63 px under
  Catppuccin in the issue was not retaken here (only default themes were in scope).
- **Dock and key size (no).** Windows, drawn bodies, key boxes, key spacing and icons match within 2 px. What can make
  the overlay's docks look fuller is that it draws a box round every key at rest; the HUD draws one only on hover or
  when a program is open.

## What would fix it (not done here; no code changed)

- The 1.28 part is data: the HUD's text sizes (`m-text`, `s-body` and the other `{text}` values) or the Text size
  setting's default, so the HUD's 100% matches the overlay's 16 px body. This touches no recorded decision.
- The 1.10 part means the HUD's text following Windows' text size. That could be done by multiplying the HUD's
  `{text}` values by `TextScaleFactor`, which changes text only and keeps each page pinned to the display scale. It
  touches decision `window-host-page-scale`, which pins the page scale because WebView2's own text-size scaling made
  docks overflow their windows and real clicks miss. Unpinning the page instead would bring that fault back.

## Not exercised

- the owner's own PC and monitor (175% before, 150% now); this is the VM at 150%, with one monitor.
- Themes other than each program's default, so not the Catppuccin dock height.
- The overlay's Settings tooltip on the cog: it did not show after a 2 s rest, so the Lights key was used in both.
- Hide everything (the other half of issue 171).
- The overlay page's devicePixelRatio was inferred, not read.
