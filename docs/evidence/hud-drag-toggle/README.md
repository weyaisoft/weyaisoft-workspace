# Evidence: a dock dragged flush to an edge, and the Start toggle (fix/hud-drag-toggle)

Reproduced and proven in a throwaway Cua Windows VM on linux-host (`synhud-imp10`: Windows Server 2022, 1280x800,
WebView2 157.0.4341.60, pywebview 6.2.1), deleted afterwards. Display at 150% (LogPixels 144, after a reboot) with
Windows' text size at 110% (`./g.sh run textsize 110`), as on the owner's PC; the drag again at 100%. Every picture is a
QEMU screendump (ground truth). Edit, the drags and the menu clicks are hardware input through QEMU's USB tablet
(`qclick.py`); the right-click that opens a menu is in-guest (the page opens it itself). Window rects are device
pixels from a per-monitor DPI aware probe in the guest (`tests/vm_host/rects.py`). Run with
`tests/vm_host/host/fresh.sh` and `edges.sh`.

## 1. A dock let go flush against an edge did not stay there

the owner's PC: Programs (anchor bottom) dragged to the top in edit mode sat at y 48 once edit mode was off.

Cause: in edit mode the dock draws its title bar inside itself, so it is taller (VM at 150%: 114 px against 66). A
drag only moved the offsets; the anchor stayed bottom. Without the title bar the dock kept its bottom edge, so its
top came down by the bar's height. Shown on the old build (326f17c), 150% + 110%: let go flush at the top in edit mode
(`01`), then 48 px down after edit mode off (740 - 66 - round(417 x 1.5)) (`02`); log `moved by -285,-590; offsets now -190,-417`, placement
`{"anchor": "bottom", "offset_y": -417}`. The same holds for any dock let go against the edge opposite its anchor, on
either axis (the title bar makes the dock wider as well).

Fix (`place.dropped`, used by `Host.drag`): on each axis where the dock is let go flush against one edge of the work
area, that edge becomes its anchor and the offset its distance from it (0). Elsewhere the anchor stays his. A dock
placed beside another, or filling its area, keeps its anchor.

Found while proving it: at 150% a dock let go flush right in edit mode showed 1 px short of the edge (window x 1066,
213 wide, on a 1280 screen). The window was placed from the page's box, which had gone through whole page pixels
(1067 / 1.5 = 711.33 -> 711, back as 1066.5 -> 1066). Fix (`place.from_page`): the window is placed from the dock's
own device rect plus how far the page's box reaches beyond it.

After the fix, 150% + 110%, Programs dragged by its title bar past each edge from the opposite side:

| Edge | Let go, edit mode (rect) | Edit mode off (rect) | Anchor written |
|---|---|---|---|
| top (from the bottom) | [533, 0, 213, 114] | [607, 0, 66, 66] | top |
| bottom | [533, 626, 213, 114], bottom 740 | [607, 674, 66, 66], bottom 740 | bottom |
| left | [0, 626, 213, 114] | [0, 674, 66, 66] | bottom_left |
| right | [1067, 626, 213, 114], right 1280 | [1214, 674, 66, 66], right 1280 | bottom_right |
| top (in the right corner) | [1067, 0, 213, 114] | [1214, 0, 66, 66] | top_right |
| left (in the top corner) | [0, 0, 213, 114] | [0, 0, 66, 66] | top_left |

Work area [0, 0, 1280, 740]. Pictures: `03` `04` (top, top-right corner), `05` `06` (bottom), `07` `08` (left, top-left
corner), `09` `10` (right).

At 100% + 110% (work area [0, 0, 1280, 760]): top [568, 0, 144, 77] then [618, 0, 44, 44]; bottom [568, 683, 144, 77]
then [618, 716, 44, 44]; left [0, 683, ...] then [0, 716, ...]; right [1136, 683, 144, 77] then [1236, 716, 44, 44];
top-right [1136, 0, ...] then [1236, 0, 44, 44] (`14`, `15`, `host-100.log`).

## 2. Start in the background crashed

Cause: the host's `choose` set a toggle's setting to `not` its value, ignoring the entry's `values`
({on: background, off: front}, decision menu-entry-values), so program.start became False. The page and the render
tool already draw it from `drawing.menu()`, which maps the value to on or off. Old build in the VM: a hardware click on
the toggle logged `line 770, in choose ... RecordInvalid: settings/program/start: False is not one of ['background',
'front']`, as on the owner's PC.

Fix: a toggle with values sets the off value when the setting holds the on value, else the on value.

After the fix, 150% + 110%: hardware click on the toggle, program.start `front`, menu shows it off (`12`); again,
`background`, on (`13`; before: `11`). No traceback in the host log.

## Tests

`tests/test_host.py`: `test_a_toggle_over_a_named_setting_sets_its_on_and_off_values`,
`test_a_dock_let_go_flush_to_an_edge_stays_there_after_edit_mode` (drives `Host.drag` to all four edges; on the old
code: `48 != 0` for the top, the owner's case), `test_the_window_sits_on_the_dock_to_the_device_pixel`.

Not checked: a second monitor (the QEMU machine takes one display), a dock placed beside another dragged flush to an
edge (it keeps its anchor), a drag while a menu or tooltip makes the window bigger than the dock.
