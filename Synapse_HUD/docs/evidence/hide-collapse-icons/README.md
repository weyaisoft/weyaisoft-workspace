# Evidence: Hide everything leaves only the Hide key; key icons follow Synapse_Overlay's size and colour (fix/hide-collapse-icons)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-hidecol`, a disk fork of `synhud-win150`: 150% scaling,
Windows' text size 110%, 1280x800), removed afterwards. Nothing ran on the owner's PC. Two builds, each from a fresh
database with the VM-only test docks (`tests/vm_host/seed`): before = main at ad831154, after = this branch at
a8226708. Every picture is a QEMU screendump (device pixels). Every click is hardware input through QMP
(`tests/vm_host/host/qclick.py`). The agent is `tests/vm_host/agent.py` calling the tool server as `agent:alpha`.
The theme is the fresh database's default (dark).

Overlay references are Synapse_Overlay at 0c97d44, read only. Its pictures are the owner's capture
`runtime/captures/snapshot-20261115-233750-196275Z` (175%), measured with the same script, not copied here except
inside `09-icons-before-after-overlay.png`.

## Results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Before Hide (after build): Notifications shows Hide, voice and bell; Control, Programs and the test docks show; the key reads Hide everything | Pass | `01-before-hide.png`, `02-hide-everything-label.png` |
| 2 | Hide everything (hardware click on the key): every dock hides, and in Notifications the voice key and the bell hide too. Only the Hide key stays, with the open eye, reading Show everything, and the dock is one key wide (window rect x 399-443, was 323-443) | Pass | `03-after-hide.png`, `04-show-everything-label.png`; log `hud.notifications: pressed hud.notifications.hide: done`; every other dock at -21333 (put away) |
| 3 | Show everything (hardware click on the key where it now sits): every dock back, Notifications back to three keys (323-443), the key reads Hide everything | Pass | `05-after-show.png` |
| 4 | An agent's hide tool (`hide hidden=true`): asks (`06`); the owner approves by hardware click; run with the grant, `"result": {"hidden": true}`. Only the Hide key stays in Notifications (399-443), every other dock put away | Pass | `06-agent-hide-asks.png`, `07-agent-hid-everything.png` |
| 5 | Show everything after the agent's hide (the owner's hardware click): everything back, voice and bell included | Pass | `08-after-show-again.png` |
| 6 | Before build, same clicks: Hide left all three keys (the reported fault) | Fault shown | `b02-before-hide.png`, `b03-before-show.png` |
| 7 | Control glyphs follow the overlay's rule: icon box 0.6 of the key (34 css key, 51 device px at 150%: box 30.6 px, was a fixed 18 css = 27 px) | Pass | measured below; `09-icons-before-after-overlay.png` |
| 8 | Key icons in the theme's accent colour, as the overlay's `.it{color:var(--cat)}` (a dock has no category, so accent) | Pass | before `#ffffff` (ink), after `#4cc2ff` (this theme's accent) on every drawn glyph |
| 9 | Glyph weight matches: same 24-unit glyphs, stroke 1.8 (overlay `.it .ic svg` stroke-width 1.8), so the stroke grows with the box: 2.0 device px before, 2.3 after at 150% (2.7 at 175%; the overlay's works out at about 2.7 there, from its hide glyph's width) | Pass | `09-icons-before-after-overlay.png`; pixel counts below |
| 10 | Program icons: same 0.6 box; filled as the overlay's (see below) | Pass, with a measured residual | measured below |

Rows 1 to 5 and 7 to 10 are on the after build; row 6 on the before build.

## Measurements (device px, `measure.py`, glyph bounding box width x height)

`measure.py SHOT X Y W H [T]`: glyph pixels differ from each column's key fill by more than T (sum of channel
differences; 120 for the HUD's dark docks, 90 for the overlay's light ones). Run on linux-host.

| Key | HUD before, 150% | HUD after, 150% | HUD after scaled to 175% (x 7/6) | Overlay, 175% |
| --- | --- | --- | --- | --- |
| Hide (struck eye) | 25 x 23, 216 px of ink | 28 x 25, 240 px of accent | 33 x 29 | 33 x 31 |
| Voice | 23 x 19 (two parts) | 24 x 21 | 28 x 25 | 30 x 25 (the overlay showed mute) |
| Bell | 23 x 25 | 25 x 28 | 29 x 33 | 29 x 32 |
| Control glyphs (10) | 19-27 wide, 17-27 tall | 21-31 wide, 18-31 tall | 25-36, 21-36 | (not in the capture) |
| Program icons (Paint, Snipping Tool, Notepad) | 23-25 x 23-25 | 27-29 x 27-28 | 31-34 x 31-33 (Paint 34 x 33) | 28-37 x 33-37 (Paint 35 x 36) |
| Glyph colour | `#ffffff` (ink) | `#4cc2ff` (accent) | | `#0067c0` (its accent, the owner's light theme) |

the owner's own figures from his PC (175%): overlay control glyphs about 31-33, HUD 26-31; overlay program icons
34-37, HUD about 31. The after build lands on the overlay's control glyph sizes (33 x 29 and 29 x 33 against 33 x 31
and 29 x 32).

Program icons: the overlay does not trim them. It takes a 32 px icon from Windows (`apps.py` `icon`, ICON_PX 32,
IShellItemImageFactory, no crop) and stretches it to the same 0.6 box (`img.sl`). The HUD takes 64 px (ICON_PX 64,
kept for sharpness) and its stored icons are already nearly full: opaque box 58-60 of 64 (measured in the guest on
the three stored icons: x 2-60 y 2-60, x 0-59 y 5-61, x 2-61 y 3-61). So trimming would gain one or two pixels and
was not added. The residual 1-3 px against the overlay's Paint (35 x 36 against 34 x 33 at 175%) is about the
soft edge that stretching a 32 px picture adds, not margin; that cause is a reading, not tested.

## Not checked here

- the owner's own theme (his pictures show a light theme): the colour comes from that theme's accent, as the overlay's;
  only the VM's default theme was drawn.
- 175% scaling: the fork is 150%; the 175% column is the 150% measurement times 7/6, not a run.
- The overlay side by side in the same VM: compared against the owner's capture instead (read only).
- A label key (`item_style` labels or both): the label text stays ink through `b-label-ink`; no shipped key uses
  labels, covered by `tests/test_drawing.py` only.
- the owner's database: a shipped record he has changed stays his on upgrade (`store.load_seed`).
