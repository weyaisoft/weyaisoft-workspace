# Evidence: the Layout key and its panel, ported from Synapse_Overlay (feat/layout)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-layout`, a disk fork of `synhud-win150`: 150% scaling,
1280x800), removed afterwards. Nothing ran on the owner's PC. Build: this branch at a1d389c0 plus the fixes in the
commit after it (panel height, the program menu's Layout line as a picker), packed with `tests/vm_host/pack.sh` and
put in with a fresh database by `fresh.sh`. Every picture is a QEMU screendump; every click, drag and key is hardware
input through QMP (`tests/vm_host/host/qclick.py`), run by `run/cs.sh` (input, then a screendump and the HUD log's
newest lines). Programs used: Notepad (a button on the Programs dock) and the VM's ClickTarget window.

The overlay is Synapse_Overlay, read only. Its behaviour is written out in `docs/reference/overlay-buttons/layout.md`;
the second table checks each of its steps against the HUD.

## Results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | The Layout key opens its own panel beside the control dock | Pass | `01-opened.png` |
| 2 | A second press shuts it | Pass | `02-second-press-shuts.png` |
| 3 | Its × shuts it | Pass | `03-open-again.png`, `04-x-shuts.png` |
| 4 | Other menus stay open: Layout and Settings open together | Pass | `05-layout-and-settings-open.png` |
| 5 | Move Programs in Desk, Use Gaming: Programs goes to Gaming's place; Use Desk: Programs is back where it was moved | Pass | `06-edit-on.png`, `07-programs-moved-in-desk.png`, `08-use-gaming.png`, `09-use-desk-again.png` |
| 6 | Use Quiet, Use Wide | Pass | `10-use-quiet.png`, `11-use-wide.png` |
| 7 | Move a dock in Wide, Save as new layout: "Layout 1" is in use and the Layout themes box appears | Pass | `12-moved-in-wide-then-saved.png` |
| 8 | A panel taller than the room below the control dock scrolls instead of covering it | Pass | `13-tall-panel-scrolls-under-control.png` |
| 9 | Use Desk, then Use Layout 1: each brings back its own places, the panel's own moved place included | Pass | `14-use-desk.png`, `15-use-layout1-again.png`, `16-panel-moved-up.png`, `17-panel-left.png` |
| 10 | Theme: choose Ember, the line offers "Use Ember"; clicked, it reads "Theme: Ember" | Pass | `18-theme-picker.png`, `19-ember-in-use.png`, `20-layout1-theme-ember.png` |
| 11 | Lights switch on: the line adds " · lights follow it" | Pass (stored only: see Not built) | `21-lights-on.png` |
| 12 | Fluent Mica, then Desk, then Layout 1: Ember comes back | Pass | `22-fluent-then-desk.png`, `23-layout1-brings-ember.png` |
| 13 | Keep current theme: the line reads "Keeps the current theme" | Pass | `24-keep-current-theme.png` |
| 14 | Auto-switch layouts off, then on | Pass | `25-auto-switch-off.png` |
| 15 | Notepad's menu (edit mode) has a "Layout  Off ›" line; its options Off, When it starts, When it's in front | Pass | `26-notepad-menu.png`, `27-notepad-menu-scrolled.png`, `28-layout-option-line.png`, `29-layout-options.png` |
| 16 | "When it's in front" with Layout 1, Desk used, ClickTarget then Notepad brought to the front: Layout 1 in use | Pass | `30-front-set-then-desk.png`, `31-notepad-in-front-uses-layout1.png`; log `layout.layout-1 in use for a program` |
| 17 | Settings, Look: "Programs with no layout" set to Quiet; ClickTarget (no layout) in front: Quiet in use | Pass | `32-fallback-quiet-set.png`, `33-no-layout-program-uses-fallback.png`; log `layout.quiet in use for a program` |
| 18 | "When it starts": Notepad closed, Desk in use, Notepad started from its key: Layout 1; Notepad closed (the close warning answered): Desk back | Pass | `34-start-option.png`, `35-run-menu.png`, `36-close-warning.png`, `37-desk-notepad-closed.png`, `38-notepad-starts-uses-layout1.png`, `39-notepad-ends-desk-back.png`; log `layout.layout-1 in use for a program`, `layout.desk in use for a program` |
| 19 | Docks open: Notifications closed in Layout 1; Desk leaves it closed; reopened in Desk; Use Layout 1 closes it again | Pass | `40-docks-list.png`, `41-notifications-closed-in-layout1-then-desk.png`, `42-notifications-open-in-desk.png`, `43-layout1-closes-notifications.png`, `44-layout1-notifications-closed.png` |
| 20 | After a restart (`svc stop`, `svc start`) Layout 1 holds: Programs at its moved place, Notifications closed, Ember, the panel at Layout 1's place saying "Layout 1 In use" | Pass | `45-after-restart.png`, `46-after-restart-panel.png`; log `hud.layout: shown at [0, 13, 630, 710]` |

### What failed and was fixed on the way

- The panel's lines filled only half its width: the `[data-kind=layout_list]` rule set `display: flex` on the
  panel's root. Removed (`draw.css`).
- A tall panel (with the Layout themes box) was pushed up over the control dock. The host now gives the page the
  room below its anchor (`place.room`, `frame.room`, measured before the window is kept inside the work area) and the
  panel scrolls inside it (`draw.js` layoutList). Row 8.
- The Layout line in a program's menu, drawn as a row of three choices, was wider than the menu and gave it a
  sideways scrollbar. It is now a picker line, "Layout  Off ›", as the start setting's line is. Row 15.

## Each pseudocode step against the HUD

Steps from `docs/reference/overlay-buttons/layout.md`.

| Step (overlay) | HUD | Built? |
| --- | --- | --- |
| Key "Layout", left click opens or shuts the menu in its own panel | `hud.control.layout.press`: capability `open`, mode toggle, target `hud.layout` (a `show.when: opened` dock) | Built (rows 1-3) |
| Panel placed at the settings-panel region, stepped; second press or × shuts it; other menus stay | `hud.layout` placed beside `hud.control` (column, gap 8); × and the key shut it; Settings stays open | Built (rows 1-4). Placement follows the HUD's dock placement, not the overlay's region grid |
| "Not done: …" notice; lines named by index and label | `host.py` `layout_act`: the click's control, line and label are checked against what was drawn and what is now; a mismatch says "Not done: the list changed; try again" | Built (the stale-line lookup is unit tested, `layouts.find`; the notice itself was not provoked) |
| No layout setting: hint "No saved layouts." | `layouts.page`: the hint when `store.layouts` is missing | Built; not tested (a shipped store always has `store.layouts`) |
| Saved layouts: shipped then his own; the one in use "In use", others Use | `layouts.page`, `records()` | Built (rows 5-7, 9) |
| Save as new layout, one line, no sentence under it | `layouts.page` | Built (row 7) |
| Auto-switch layouts switch, no help line | `layouts.page` | Built (row 14) |
| Layout themes box: only with his own layouts; "Theme: X" / "Keeps the current theme" + " · lights follow it"; "Use <skin>" / "Keep current theme"; a lights switch per own layout | `layouts.page`: "Use <the theme in use>" when it differs, "Keep current theme" when it names one | Built (rows 10-13); see D2 |
| Use: sets the layout setting through the settings checks | `layouts.use` writes `layout` on `store.layouts`, checked by `kind.layout`'s declared schema | Built |
| Use: an unusable layout leaves Desk and says why | `layouts.in_use`: a layout that is gone leaves Desk and the panel says "no layout <id>; Desk in use"; Use of an id that is not an option is refused "Layout: <id> is not one of its options now" | Built (unit tested). There is no layout file to be broken: layouts are records checked when written |
| Use: the frames switch to that layout's own moves, sizes, opacity, lock, click-through | Leaving a layout keeps each dock's place that differs from its plan in that layout's `frames`; the new layout's `frames`, else its plan, is written to each dock | Built (rows 5, 9) |
| Use: docks_open applied when the layout keeps it | Only for his own layouts, as the overlay (shipped ones have none) | Built (row 19) |
| Use: names a theme that exists and differs: use it | `layouts.use` | Built (row 12) |
| Use: lights follow the skin when the lights flag is on | Stored; nothing follows it | Not built: the HUD has no lights (its Lights key is `feature.not_built`) |
| Every part drawn again | Every store write redraws each window from the records | Built |
| Save: new id `layout-<n>`, name "Layout <n>", copy of the layout in use, docks_open now, frames now; it is in use | `layouts.save_new`: id `layout.layout-<n>`, the plan copied, every dock's place now as its frames, docks_open now | Built (row 7) |
| "Use <skin>" / "Keep current theme" on a theme line | `layouts.set_theme` | Built (rows 10, 13) |
| Lights switch: only true/false, else "that switch is only on or off" | `layouts.set_lights` | Built (row 11; the refusal unit tested) |
| Auto-switch switch sets layout-auto; off stops every program switch | `layouts.Switch._paused` | Built (row 14; unit tested) |
| A shipped layout's theme change refused | "<id> is not one of your saved layouts" | Built (unit tested) |
| Slot Layout "When it starts": its layout on start; the one before back on end unless the owner chose another | `Switch.program`, called by the host on a program's open and idle | Built (row 18) |
| Slot Layout "When it's in front": after 0.5 s in front; the overlay's own windows, taskbars, Alt+Tab, desktop, notifications and Start ignored | `host/foreground.py` (`SetWinEventHook`, the same ignored classes and shell hosts), `Switch.front` and `poll`, 0.5 s | Built (row 16) |
| A program in front with no Layout: stay, or the fallback after 0.5 s | `layout_fallback` setting (Settings, Look: "Programs with no layout", first option "Stay on the last layout") | Built (row 17) |
| No agent tool sets the layout, saves one or changes layout-auto | Deny rules on `store.layouts` and `hud.layout` for agents and providers (`capability:layout.*`, create, move, delete, setting change) | Built (unit tested) |
| Settings: layout (only the panel sets it), layout-auto, layout-fallback (in Settings) | Declared by `kind.layout`; only `layout_fallback` has a Settings row | Built |
| Saved layouts in runtime/layouts, frames in runtime/frames | `layout` records in `store.layouts`: shipped ones in `data/seed/layouts`, his own saved in his store with `frames`, `docks_open`, `theme`, `lights` | Built as records (the HUD keeps everything in its store) |

### Differences from the overlay (each is the owner's to confirm)

- D1 (ruled: match the overlay, review A): each shipped layout places every dock the HUD has as the overlay's
  layouts/*.json place the matching part: Control (settings-cog), Notifications (attention-bell), Programs (the program
  docks, alike in all four), Settings (settings-window), the Stack monitor (monitor-panel) and the Layout and Services
  menu panels (settings-panel, stepped). Gaming and Quiet add a 10 s auto-hide on Settings, the Stack monitor and the
  two menu panels, which the HUD does not act on yet (Not built); Wide differs from Desk only in parts the HUD lacks.
- D2 (ruled: match the overlay, review A): as the overlay, a saved layout's Theme line offers "Use <the theme in
  use>" and "Keep current theme"; the theme is chosen first with the Control dock's Theme key (row 10's picker is that
  key's), as the overlay's skin is.
- D3: A layout keeps a dock's place only where it differs from what the layout plans; a dock the layout does not plan
  is left where it is unless the layout has a place kept for it.
- D4 (ruled: match the overlay, review A): a moved dock's place is kept per layout and per screen (frames keyed by
  the monitor its placement names, else primary, then dock), as the overlay's frames by screen and part. A dock's
  monitor is its own: a layout never moves it to another screen.
- D5: The HUD's program-button menu shows the Layout line only in edit mode on an unlocked dock, with the start
  setting.

## Not built, and why

- Lights following a layout's theme: the flag is stored and shown, but the HUD has no lights to follow it.
- `frame.auto_hide_s` (Gaming and Quiet hide the two panels after 10 s): recorded on those layouts, but the window
  host does not act on `auto_hide_s` for any dock yet.
- Wide's monitor bars and launcher: the HUD has no such docks.

## Not checked in the VM, and why

- The "Not done: the list changed" notice: it needs the panel's list to change between drawing and click. The
  lookup that refuses a stale line is unit tested; the notice text is not.
- A layout record that is gone (Desk in use with the reason): it needs a record deleted under the running HUD; unit
  tested.
- More than one monitor: the VM has one screen.
