# Evidence: the Programs dock fills itself with the 10 most used apps (REQ-0025)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-pmu`: Windows Server 2022, 1280x800 at 150% scaling,
Windows' text size 110% as on the owner's PC, WebView2 157.0.4341.60), deleted afterwards. Nothing ran on the owner's PC.
Every picture is a QEMU screendump; clicks marked hardware went through QEMU's USB tablet (`tests/vm_host/host/qclick.py`).

## How the VM got a usage record

Apps were opened the way a person opens them, through Explorer's Run box (Win+R, the name, Enter), each kept in front
for a different time, then closed (`tests/vm_host/ps/programs.ps1 use`): WordPad 45 s, Character Map 38 s, Remote
Desktop Connection 32 s, Steps Recorder 28 s, System Information 24 s, PowerShell ISE 20 s, Notepad 14 s, Windows
Media Player 12 s, On-Screen Keyboard 10 s, Calculator 8 s, ODBC 6 s. The image already held Snipping Tool and Paint
counts. Windows wrote them to UserAssist; the HUD's own code read them back in the guest (`ranking-and-display.txt`,
taken at the end, so it includes the time Notepad, Paint and ODBC later spent in front).

## Results (final build, fresh database)

| Check | Result | Evidence |
| --- | --- | --- |
| First start fills the dock with the 10 most used apps after T3 Code, each with its own icon | Pass | `01-first-start-filled.png`; `host.log`: `at start: hud.programs.fill: done {'added': [...10 apps...]}`. The fill's record is then gone, so it never runs again. |
| Ranking: focus time, then focus count, then runs; console programs, Windows' own counters and parts of Windows on no Start entry left out | Pass | `ranking-and-display.txt` (cmd and PowerShell, both used, are absent: console programs). |
| App button tooltip and right-click menu | Pass | `02-app-button-menu.png`: Start, Bring to front, Close (warning look), Restart, Move left, Move right, Start in the background; then the button menu's Move to dock, Show as and Remove from dock. Tooltip: `05-...` "Starts Paint, or brings it to the front if it is open." |
| A hardware press starts the app | Pass | `03-press-starts-notepad.png`, `04-press-starts-paint.png` (`pressed hud.programs.notepad: running`). |
| A press on an open app brings it to the front, no second copy | Pass | `05-press-brings-notepad-to-front.png`: Notepad over Paint, foreground `Untitled - Notepad`, one notepad process (`pressed hud.programs.notepad: done`). |
| Remove from dock (hardware click) removes the app | Pass | `06-odbc-removed.png`; `host.log`: `chose menu.button.remove for hud.programs.odbc-data-sources-64-bit: done`. |
| After a restart the removed app stays removed and the dock is not refilled | Pass | `07-after-restart-still-removed.png`; the service restarted at 08:05:28 with no second `at start` line, 9 apps plus T3 Code. |

The right-click that opens the menu came from inside the guest (it only opens the menu; choosing an entry needs a real
click). The tooltip in `05` names Paint while the pointer rests on Notepad: the page kept the tooltip of the button the
pointer last crossed when QEMU jumped the pointer straight back. That is the existing tooltip code, not this change.

## Not exercised

- T3 Code itself (its path does not exist in the VM; its button is unchanged apart from the new menu entries).
- Restart and Move left/right on screen (covered by `tests/test_apps.py`).
- the owner's own UserAssist record and monitors.
