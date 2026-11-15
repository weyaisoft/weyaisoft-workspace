# IMP-0014 final proof on the owner's PC

The HUD runs main on his PC (150% scaling, text size 110%). Agent calls go through the tool server on loopback with
the `agents` token from his user environment (scratch `proof.py`, never printed).

## TST-0016: passed (15 November 2026)

The render tool drew the Control dock in three states across all 21 themes with ids and bounds; it was saved with
the label "final proof" and a comment pinned to the Theme button. `16-sheet.png` is the sheet.

## TST-0012: in progress (15 November 2026)

| Step | Result | Evidence |
|---|---|---|
| 1. The agent moves T3 Code into the Control dock through the move tool | Asked; the owner clicked Approve at 17:50:35; moved | `12-proof-move.txt`, `12-host-log.txt` |
| 2. The owner sees it in the Control dock | It shows second in the dock; the window grew by one button (579 to 636 px) | `12-control-holds-t3code-photo.png` (phone photo) |
| 3. A click starts it or brings it to the front | the owner confirmed it brings T3 Code to the front | His message |
| 4. It shows and hides with the Control dock | Not yet confirmed | |
| 5. A dock inside its own button is refused, nothing changes | Refused with a plain message, no ask | `12-proof-loop.txt` |

Afterwards T3 Code was moved back to Programs the same way (his Approve).

Found on the way, to fix before the proof ends:
- The T3 Code button shows a drawn chat icon; the overlay shows each app's own icon from Windows.
- "Move to dock" and "Reset size" do nothing (fix in progress); Move to dock must offer an emptied, hidden dock.
