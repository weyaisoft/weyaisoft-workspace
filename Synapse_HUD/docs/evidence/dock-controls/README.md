# Evidence: the dock controls as Synapse_Overlay's (fix/dock-controls, b395977b)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-dockctl`: Windows Server 2022, 1280x800, WebView2
157.0.4341.60, pywebview 6.2.1), deleted afterwards. Nothing ran on the owner's PC. Display at 150% (LogPixels 144, after
a reboot; `monitor dpi 144 (150%)`) with Windows' text size at 110%. Fresh database, built from b395977b without the
VM test docks (`TESTDOCKS=0 DEST=synhud-dockctl bash tests/vm_host/pack.sh`).

Every picture is a QEMU screendump (QEMU's own framebuffer). Every click and drag is hardware input through QEMU's USB
tablet (`tests/vm_host/host/qclick.py`; `--right` for a right-click, `--to` for a drag). Window rects and flags are
from the `huds` guest step (`tests/vm_host/ps/run.ps1`; DPI-unaware, so device px divided by 1.5). Stored settings were
read from the guest's `runtime/hud.db`. `host.log` is the guest's `runtime/host.log` for the whole run (the restart
included); it has no tracebacks or errors.

Synapse_Overlay was not run anywhere: its behaviour is cited from its code (`D:\Projects\Synapse_Overlay`, read only).

## Results

| # | What the overlay does (its code) | What the HUD did, on hardware clicks | Evidence |
| --- | --- | --- | --- |
| 1 | ⋯ opens the part's menu, and shuts it (`host/host.py` 1309-1312, `popup`) | ⋯ on Programs' title bar opened Programs' menu; ⋯ again shut it (window back to the dock alone, `rect=(327,393,527,469)`) | `05-more-opens-menu.png`; step 19 rect |
| 2 | Opacity slider 20-100 % by 5, applied on release, menu stays open (`menus.json` opacity; `panel.html` 3386-3404) | Drag to 45 %: log `set frame.opacity on hud.programs to 0.45`, backing faded, menu open; drag past the left end: `0.2` (20 %); past the right end: `1` | `06-opacity-dragged.png`, `07-opacity-min.png` |
| 3 | Clicks pass through toggle in the window section (`menus.json` 118-123) | Toggled on; edit mode off: Programs' window `layered=True transparent=True`; a hardware click on its Paint key went to the desktop (foreground `Progman`), no press logged, Paint not started. Back in edit mode the menu shows it on; toggled off: `transparent=False` | `11-click-on-paint-passes.png`, `13-menu-shows-click-through-on.png` |
| 4 | × keeps a dock closed across restarts until Docks opens it (`docks.py` 501-525); the control dock is never closed (`panel.html` 4009-4011); Docks lists docks with Open or Close (`control.py` 181, 411) | Control's title bar has no ×. × on Programs: `closed by its x`; after `svc stop`/`start` Programs is not shown. Docks lists Notifications (Close) and Programs (Open), not Control; choosing Programs showed it again (`show.held_hidden` false). Notifications' × and reopen the same way | `04-edit-on.png`, `30-after-restart.png`, `31-docks-list.png`, `32-programs-opened.png`, `35-docks-list-edit.png` |
| 5 | A locked dock is not moved, resized, reset, added to, reordered or emptied; its slots offer only Start and the open program's lines (`docks.py` 43-44, 356, 366); Reset not offered (`panel.html` 3247; `hub.py` 1395) | Padlock on Programs: grip gone; T3 Code's menu offers Start, Bring to front, Close, Restart (Show as left as it was); the dock menu has no Reset; a bar drag left the rect unchanged | `16-locked-t3code-menu.png`, `18-locked-dock-menu.png` |
| 6 | Menu sections: dock section, then Window; the window section's entries (`menus.json` sections, `menus` dock: omit locked, move); Reset forgets place, size, opacity, lock and click-through (`style.py` 618-630, `hub.py` 1394-1401) | Menu: Dock (Show as), Window (Opacity, Clicks pass through, Reset). Programs moved, resized, at 45 % and click-through: stored `{'frame': {'click_through': True, 'locked': False, 'opacity': 0.45}, 'placement': {'anchor': 'bottom', 'offset_x': -107, 'offset_y': -133}, 'sizing': {...293x102}}`; Reset: `{'placement': {'anchor': 'bottom', 'offset_x': 0, 'offset_y': -24}}` (the shipped record) and the rect back to `(327,393,527,469)` | `22-moved.png`, `27-menu-before-reset.png`, `28-after-reset.png` |
| 7 | (HUD rule) a button whose feature is not built says so | `pressed hud.control.cameras: failed Cameras is not built yet.`; Layout the same | `02-cameras-not-built.png`, `host.log` |

`01-start.png` is the HUD as started; `37-edit-off-final.png` the end of the run, every dock back.

## Not exercised

- the owner's own database: the retired Lock entry and Reset size behaviour are removed from a database loaded before by
  the store's new rule (tested in `tests/test_store.py`), not seen on his PC.
- The Notifications dock staying shown while an item needs the owner (Synapse_Overlay `attention.py` 537-556): the HUD
  has no attention items yet.
- An agent's tools on a locked dock (tested in `tests/test_host.py`, not driven in the VM).
