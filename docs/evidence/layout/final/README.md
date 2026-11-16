# Evidence: Layout on final/layout (review/layout with main's Cameras merged in)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-layoutfinal`, a disk fork of `synhud-win150`: 150% scaling,
text size 110, 1280x800), removed afterwards with its folder. Nothing ran on the owner's PC. Build: final/layout at
`676d3307` (the merge of main `abbe0899` into review/layout `a41adf96`, the layouts placing the Cameras panel and
camera windows, and the drawing fix below), packed with `tests/vm_host/pack.sh` and put in with a fresh database by
`fresh.sh`; the fork's venv got the camera packages (`g.sh run pip`) and the VM test cameras (`cameras/cam.sh install`).
The commit after it changes only a test. Every picture is a QEMU screendump; every click, drag, wheel turn and key is
hardware input through QMP (`tests/vm_host/host/qclick.py`) via `../run/cs.sh`, wrapped by `run/s.sh`.
`run/places.py` read the guest store read-only for the `*-places.txt` files.

## Rows of the earlier run (`../README.md`), on the merged build

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | The Layout key opens its own panel beside the control dock | Pass | `01-opened.png` |
| 2 | A second press shuts it | Pass | `02-second-press-shuts.png` |
| 3 | Its × shuts it | Pass | `03-open-again.png`, `04-x-shuts.png` |
| 4 | Other menus stay open: Layout and Settings open together | Pass | `05-layout-and-settings-open.png` |
| 5 | Move Programs in Desk, Use Gaming: Programs goes to Gaming's place; Use Desk: Programs is back where it was moved | Pass | `06-edit-on.png`, `07-programs-moved-in-desk.png`, `08-use-gaming.png`, `09-use-desk-again.png` |
| 6 | Use Quiet, Use Wide | Pass | `10-use-quiet.png`, `11-use-wide.png` |
| 7 | Move a dock in Wide, Save as new layout: "Layout 1" is in use and the Layout themes box appears | Pass | `12-moved-in-wide-then-saved.png`, `13-tall-panel-scrolls-under-control.png` |
| 8 | A panel taller than the room below the control dock scrolls instead of covering it | Pass | `12-moved-in-wide-then-saved.png` (scrollbar), `13-tall-panel-scrolls-under-control.png` |
| 9 | Use Desk, then Use Layout 1: each brings back its own places, the panel's own moved place included | Pass | `14-use-desk.png`, `15-use-layout1-again.png`, `16-panel-moved-up.png`, `17-panel-left.png`, then `22-fluent-then-desk.png` and `23-layout1-brings-ember.png` (panel at Desk's place, then back at Layout 1's) |
| 10 | Theme: choose Ember, the line offers "Use Ember"; clicked, it reads "Theme: Ember" | Pass | `18-theme-picker.png`, `19-ember-in-use.png`, `20-layout1-theme-ember.png` |
| 11 | Lights switch on: the line adds " · lights follow it" | Pass (stored only, as before: the HUD has no lights) | `21-lights-on.png` |
| 12 | Fluent Mica, then Desk, then Layout 1: Ember comes back | Pass | `22-fluent-then-desk.png`, `23-layout1-brings-ember.png` |
| 13 | Keep current theme: the line reads "Keeps the current theme" | Pass | `24-keep-current-theme.png` |
| 14 | Auto-switch layouts off, then on | Pass | `25-auto-switch-off.png`, `25b-auto-switch-on.png` |
| 15 | Notepad's menu (edit mode) has a "Layout  Off ›" line; its options Off, When it starts, When it's in front | Pass | `26-notepad-menu.png`, `27-notepad-menu-scrolled.png`, `28-layout-option-line.png`, `29-layout-options.png` |
| 16 | "When it's in front" with Layout 1, Desk used, ClickTarget then Notepad in front: Layout 1 in use | Pass | `30-front-set-then-desk.png`, `31-notepad-in-front-uses-layout1.png`; log `00:20:33 layout: layout.layout-1 in use for a program`, the guest's foreground log has ClickTarget at 00:20:32.732 then Notepad at 00:20:32.794 |
| 17 | Settings, Look: "Programs with no layout" set to Quiet; ClickTarget (no layout) in front: Quiet in use | Pass | `32-fallback-quiet-set.png`, `33-no-layout-program-uses-fallback.png`; log `00:22:36 layout: layout.quiet in use for a program` |
| 18 | "When it starts": Notepad closed, Desk in use, Notepad started from its key: Layout 1; Notepad closed (the close warning answered): Desk back | Pass | `34-start-option.png`, `35-run-menu.png`, `36-close-warning.png`, `37-desk-notepad-closed.png`, `38-notepad-starts-uses-layout1.png`, `39-notepad-ends-desk-back.png`; log `00:25:26 layout: layout.layout-1 in use for a program`, `00:25:58 layout: layout.desk in use for a program` |
| 19 | Docks open: Notifications closed in Layout 1; Desk leaves it closed; reopened in Desk; Use Layout 1 closes it again | Pass | `40-docks-list.png`, `41-notifications-closed-in-layout1-then-desk.png`, `42-notifications-open-in-desk.png`, `43-layout1-closes-notifications.png`, `44-layout1-notifications-closed.png` |
| 20 | After a restart (`svc stop`, `svc start`) Layout 1 holds: Programs at its moved place, Notifications closed, Ember, the panel at Layout 1's place saying "Layout 1 In use" | Pass | `45-after-restart.png`, `46-after-restart-panel.png`; log `hud.layout: shown at [117, 11, 630, 711]` |

## New rows for the merged build

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 21 | Desk places the Services, Stack monitor and Cameras panels: Services and Cameras beside Control stepped 4 and 5 × 32 px (the overlay's settings-panel region, stepped), the Stack monitor at its grid place | Pass | `47-desk-panels.png`; log `hud.services: shown at [425, 288, 645, 168]`, `hud.monitor: shown at [0, 96, 630, 626]`, `hud.cameras: shown at [377, 336, 645, 108]` |
| 22 | Gaming places them, each with the 10 s auto-hide the overlay's Gaming gives its panels | Pass | `48-gaming-panels.png`, `48-gaming-places.txt` (`auto_hide_s 10` on Services, Stack monitor, Cameras, Layout, Settings) |
| 23 | Quiet places them, with the same 10 s auto-hide | Pass | `49-quiet-panels.png`, `49-quiet-places.txt` |
| 24 | Wide places them, with no auto-hide | Pass | `50-wide-panels.png`, `50-wide-places.txt` |
| 25 | The Cameras panel moved in Wide; Use Desk: at Desk's place; Use Wide: back where it was moved | Pass | `51-cameras-moved-in-wide.png`, `52-desk-cameras-at-desk-place.png`, `53-wide-cameras-moved-back.png` |
| 26 | Settings, Services, Stack monitor and Cameras still open from their keys after a layout is used (Layout 1, after the restart) | Pass | `54-keys-open-panels-in-layout1.png`, `55-settings-opens-in-layout1.png`, `56-services-alone.png` (in 54 the Stack monitor covers the Services panel's lines) |
| 27 | Camera windows (two VM test cameras): each opens at the layout's camera-window place, bottom right; camera 1 moved in Layout 1; Use Gaming: both at the camera-window place; Use Layout 1: camera 1 back where it was moved, camera 2 still at the corner | Pass | `57-camera-windows-layout1.png`, `58-gaming-camera-windows-at-camera-window-place.png` (camera 1 sits under camera 2 at the same corner), `58-gaming-places.txt` (both `bottom_right` 0/0; Layout 1's frames hold only camera 1), `59-layout1-camera1-back.png` |
| 28 | A dock on a second screen keeps its own place per layout | Not run: the VM cannot have a second display | The fork's QEMU runs one `-vga std` head and Windows lists 1 screen on the Microsoft Basic Display Adapter; cua 0.25.2's `sb create`/`fork` take no display option. Unit tested: `tests/test_layouts.py` `test_places_are_kept_per_layout_and_per_screen` |

### What failed and was fixed on the way

- Opening the Layout panel stopped the window host: `drawing.model` read an icon from each entry of every node's
  `acts` field, taking it for the Services list's list of act records; the Layout list's `acts` is a map of act ids to
  behaviours, so the loop raised `AttributeError: 'str' object has no attribute 'get'` and the panel never drew.
  review/layout at `a41adf96` raises the same (checked on a clean checkout of it); the earlier VM run predates the
  Services change that added the line. Fixed in `676d3307`: icons are read only from list-shaped `acts`;
  `test_every_shipped_dock_and_a_camera_window_get_a_model` draws every shipped dock and a camera window (it fails
  without the fix).

## How the merged layouts place the new docks (matching the overlay)

- The Cameras panel (`hud.cameras`): the overlay places its Cameras menu at the settings-panel region stepped 5 × 32 px
  (`docs/reference/overlay-buttons/cameras.md`), as Layout (2 ×) and Services (4 ×); each layout gives it Cameras'
  shipped place (beside Control, column, offset -160/160), and Gaming and Quiet add the 10 s auto-hide their
  settings-panel carries (`hide_after_s: 10` in the overlay's gaming.json and quiet.json).
- Camera windows: the overlay draws every camera window (key `camera-<id>`) at its layout's `camera-window` part
  (`camera/cameras.py` `panels.placement("camera")`, region `camera-window`: bottom right in all four layouts) and keeps
  each one's moves in that layout's frames under its own key. Each layout's `hud.camera.*` entry gives every camera
  window dock the template's bottom-right place; a camera window's own moves are kept per layout and per screen under
  its own id, as other docks' are.

## Not built, and why (unchanged from the earlier run)

- Lights following a layout's theme: no lights in the HUD.
- `frame.auto_hide_s`: recorded on Gaming's and Quiet's panels (now the Cameras panel too), not acted on by the window
  host for any dock yet.
- Wide's monitor bars and launcher: no such docks.
- The overlay's camera-window size (0.3 of the screen): the HUD's camera window keeps the size Cameras shipped
  (fit to its picture, resizable); the layouts carry the place only.
