# Evidence: dock keys spaced as Synapse_Overlay's (final/dock-placement)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-place2`, a disk fork of `synhud-win150`: Windows Server
2022, 1280x800, 150% with Windows' text size 110%), deleted afterwards. Nothing ran on the owner's PC and Synapse_Overlay
was only read. Pictures are QEMU screendumps; window rects are device px from `tests/vm_host/rects.py`; key pitch is
measured from the icons' centres on the screendumps. The full run is in
`../dock-placement/place2-run.log`.

## The difference

O is `D:\Projects\Synapse_Overlay` at eccb6d3.

| What | Overlay | HUD before | HUD now |
|---|---|---|---|
| Control dock width | its layout region: span 10 cells of cog-size + frame, gap 8 apart = 512 page px (`layouts/desk.json`, `layout.py:363-386`) | as wide as its keys: 386 page px | `sizing.span` 10 on hud.control: span x (cell + frame) + (span - 1) x gap from the dock kind's `grid` setting (`draw.js` dock) |
| Control's keys | square at the dock's height, spread over its width (`host/panel.html:117-118` `.bare .dock{justify-content:space-between}`, `.it{width:100cqh}`) | 4 page px apart (style.dock `d-gap`) | spread over the width (`draw.css` `.dock.spread > .row`) |
| Every other dock's keys | the control dock's key size and gap, read from a hidden copy of it (`panel.html:1575-1590` `keysAsCog`, `--key`, `--kgap`; `.udock .dock` `:193-194`) | 4 page px apart | the grid's pitch (cell + frame + gap, `--g-pitch` from the grid setting) less the key (style.dock `d-key`) apart: the gap Control's spread gives (`draw.css` `.dock[data-orientation=row] > .row`) |
| Key and icon size | the dock height less its edge and padding; icon 0.6 of the key | 34 page px; icon 0.6 | unchanged (34; 0.6, PR 130) |

All values are data: the grid setting (cell 32, frame 12, gap 8) and `sizing.span` on the dock kind and hud.control,
`d-key` in style.dock. Column docks (the ask window) keep `d-gap`.

## Measured against the overlay

The overlay's figures are the owner's PC at 175% (Control 896 device px wide, about 33 px between keys), scaled to 150%
(x 150/175), and the overlay's own layout maths (pitch = cell + frame + gap = 52 page px).

| | Overlay at 175% (the owner's PC) | Overlay scaled to 150% | HUD at 150% (VM) | Evidence |
|---|---|---|---|---|
| Control width | 896 | 768 | 768 ([494, 18, 768, 66]) | `01`, rects |
| Key pitch | 91 (52 page px) | 78 | 78 (icon centres 525.5 ... 1229.0, nine pitches 77.5-79.0) | `01`, `place2-run.log` |
| Key | about 58 (896 spread over 10 keys, 33 apart) | about 50 | 51 (the hovered Layout key's edges at columns 657 and 707) | `02` |
| Gap between keys | about 33 | about 28 | 27 (pitch 78 - key 51) | `01`, `02` |
| Notifications | 148 x 44 page px (span 3) | 222 wide | 222 wide, the same 78 pitch, 12 left of Control | `01` |
| Programs | Control's key and gap | 78 pitch | 78 pitch (centres 521.5, 600.0, 677.5) | `01` |

The HUD's gap is about 1 page px under the overlay's because its key stays 34 page px (the brief keeps key and icon
size); the overlay's key is the dock height less its skin's edge and padding. The pitch, Control's width and the
docks' widths are the overlay's.

After a live scaling change the spacing follows the scale: 125% Control 640 wide, pitch 65 (Control and
Notifications); 100% Control 512 wide, pitch 52 (Control, Notifications, Programs), bell 148 wide at 532 from the
right, the overlay's dx (`03`, `04`).

## Tests

- `tests/test_drawing.py` `test_keys_are_spaced_as_the_overlays_from_the_grid_setting`: Control's span gives the
  overlay's 512, the pitch less the key is 18, every dock has the same key size and grid, the page rules exist.
- `tests/test_store.py` `test_moved_control_gets_a_setting_the_seed_adds_and_keeps_his_offsets`: the owner's moved
  Control (no placement.grid) gets `sizing.span` 10 from the seed and keeps his placement.
- `tests/test_host.py`: Control's placement.grid is {at, row}; its span is `sizing.span`.
