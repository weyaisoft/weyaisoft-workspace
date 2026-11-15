# Evidence: rehearsal of the final proof (IMP-0014) in a Windows VM

The user checks TST-0011 to TST-0016 were walked in a fresh Cua Windows VM (`synhud-reh`, Windows Server 2022,
1280x800, 100% scaling) on linux-host, never on the owner's PC, the way he will run them: `scripts/hud_service.py start`,
then each step. WebView2 157.0.4341.60 came from Microsoft's signed bootstrapper (signature `Valid`); Python 3.12.8
with the repo's `requirements.txt`; the bridge from `npm ci --prefix bridge` (`@utcp/mcp-bridge` 1.1.0). The VM issued
its own agent token (`principal.claude`), set as the guest user's `SYNAPSE_HUD_TOKEN`; tokens never left the guest.

the owner's clicks were hardware clicks through QEMU's USB tablet (`tests/vm_host/host/qclick.py`), his keys QEMU
`send-key` (Win+Shift+S). Typing into Notepad was in-guest `keybd_event`. Screenshots named `*-qemu.png` are QEMU
screendumps (ground truth); `*-cua.png` is taken inside the guest, where capture exclusion applies. The agent's tool
calls came from a copy of the IMP-0014 proof driver and, for TST-0015, a small MCP client that starts `bridge/start.mjs`
exactly as `.mcp.json` says and speaks MCP over stdio (Claude Code is not signed in there).

The first pass ran merged main (c306491) and found six bugs, fixed on `fix/imp-0014-rehearsal`. Every check was then
run again from a fresh database on the fixed build; the files here are from that second pass unless they sit in
`before-fixes/`.

## Results (fixed build)

| Check | Result | Evidence |
| --- | --- | --- |
| TST-0011: Control, Notifications and Programs docks appear from records, in the approved look | Pass | `11-started-qemu.png`. Same keys, order and icons as `PRD/mockups/REQ-0014.html`; the default theme (Fluent Mica) draws see-through keys where the mockup's Midnight glass draws tiles, as the drawing-engine evidence records. In Midnight glass the keys match the mockup (`themes/13-13-midnight-qemu.png`). |
| TST-0011: typing is never interrupted while the docks appear | Pass | `F-b-typing-while-the-docks-appear.` was typed while the service started; every marker is in Notepad (`notepad-final.txt`) and Notepad stayed the foreground (`foreground-summary.txt`: it lost the foreground only to the desktop clicks, the snipping tool and the T3 Code stand-in, each made on purpose). Every dock: `noactivate=True`, affinity `0x11`. |
| TST-0011: right-click a button, see its menu | Pass | `11-menu-qemu.png` (Docks: Button section). Typing went on into Notepad with it open; a hardware click on the desktop closed it (`11-menu-closed-qemu.png`). |
| TST-0011: Win+Shift+S shows no dock | Pass | `11-snip-qemu.png` (the snipping overlay's frozen screen has no dock) and the snip itself, `11-winshifts-snip.png`. `11-started-cua.png` (in-guest capture) has none either. |
| TST-0012: agent moves T3 Code into the Control dock by tool call | Pass | `12-ask-qemu.png` (agent token: an ask), hardware Approve, `move` 200 (`12-proof-move.txt`); `12-moved-qemu.png`: T3 Code second in Control, Notifications moved left beside it, the emptied Programs dock put away. |
| TST-0012: click it, T3 Code starts or comes to the front | Pass (stand-in) | A windowed stand-in exe at the path the record names (T3 Code is not in the VM). First hardware click started it (`12-t3started-qemu.png`), the second brought it to the front over Notepad (`host.log`: `pressed hud.programs.t3code: running`, then `done`). |
| TST-0012: it shows and hides with the Control dock | Pass | `act hide`/`show` on `hud.control`: the button went and came back with it; Notifications stayed where it was meanwhile (`12-control-hidden2-qemu.png`, `12-control-shown-qemu.png`). |
| TST-0012: the loop move is refused, nothing changes on screen | Pass | `hud.control` into `hud.programs.t3code`: 400 `hud.control cannot go inside hud.programs.t3code, which is inside hud.control; nothing was changed`, no ask. `12-before-loop-qemu.png` and `12-after-loop-qemu.png` are pixel-identical. |
| TST-0013: all 21 themes from Theme on the control dock | Pass | A hardware click on Theme opens the picker (`13-picker-fixed-qemu.png`); each of the 21 entries picked with a hardware click put that theme in use (`13-run.txt`: `store.themes` theme after each pick, foreground Notepad throughout). Every dock redrew in each, nothing cut off or unreadable: `themes-docks-0.png`, `themes-docks-1.png` (both docks in all 21), three full screens in `themes/`. |
| TST-0014: an ask approved with a real click; the same grant refused | Pass | `14-ask-qemu.png`: the ask above Notepad naming `agent:claude` and `tool:move` on Voice. An in-guest (injected) click on Approve was ignored (`host.log`), a hardware click approved it, the move ran once (200); the same grant again got a new ask (202), refused with a hardware click on Refuse (`14-proof-reuse.txt`, `host.log`). |
| TST-0015: the bridge describes, finds, acts, creates, moves, deletes; the matrix | Pass | `15-bridge-run.txt`: 12 `hud.*` tools; describe of Notifications with where, holds, inputs/outputs and `for_you`; find; act on Voice (approved by hardware click); create, move and delete of a button, each approved by hardware click and seen on screen (`15-create-done-qemu.png`, `15-move-done-qemu.png`, `15-delete-done-qemu.png`); matrix of 32 kinds by 12 tools with this agent's own answers (`15-matrix.json`). |
| TST-0016: control dock asset sheet, 3 states x 21 themes, ids and bounds, saved with a label and a pinned comment | Pass | `16-run.txt`; `16-saved-view.png` is the saved render as the tool shows it: label `final proof`, the 63 tiles, comment 1 pinned to the Theme key. |

## Found on merged main and fixed (each with a regression test or a before/after capture)

| Bug | Seen | Fix |
| --- | --- | --- |
| Theme on the control dock only said "not built yet", so TST-0013 could not be done; the `open` capability recorded a menu but the window host never drew it | `before-fixes/13-theme-not-built-qemu.png` | ef9d0b6 |
| An agent's loop move raised an ask on the trusted surface, and was refused only after the owner approved it | `before-fixes/12-loop-asks-first-qemu.png` | 977338e |
| The Control dock grew left over the Notifications dock's bell when a button moved into it | `before-fixes/12-overlap-and-dot-qemu.png` | 61d65b7, a6bb1d6 |
| The emptied Programs dock stayed on screen as a dark dot | `before-fixes/12-overlap-and-dot-qemu.png` | b6be7b4 |
| A right-click menu stayed open, topmost, after a click on the desktop or another program | `before-fixes/11-menu-stays-open-qemu.png` | b27dff4 |
| The theme picker was taller than the 760 px work area: cut off, and the Control dock pushed up out of line | `before-fixes/13-picker-pushes-dock-up-qemu.png` | 56c7778 |

## Not exercised in the VM

- T3 Code itself (a stand-in exe at its path) and Synapse_Overlay running beside the HUD.
- the owner's monitors, scaling above 100% and his GPU path (the VM renders WebView2 in software on one 1280x800 screen).
- A real Claude Code session on the bridge (the MCP client stands in for it over the same stdio).
