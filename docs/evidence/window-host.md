# Evidence: the window host (IMP-0010)

Proven in Cua Windows VM `synhud-imp10` on linux-host (Windows Server 2022, 1280x800), never on the owner's PC. WebView2
runtime 157.0.4341.60 from Microsoft's Evergreen bootstrapper (signature `Valid`); CPython 3.12.8 with the repo's
pinned `requirements.txt`. The HUD was started hidden by `scripts/hud_service.py start` (the window host and the tool
server in one hidden process). The VM was deleted afterwards (`cua sb ls`: no sandboxes).

The final run (`docs/evidence/window-host/final-run.txt`) covers every check on one build (commit 06d4343) from a fresh
database. The harness is in `tests/vm_host/` (README there). Besides the shipped Control, Notifications and Programs
docks, the VM loaded two test docks over a click target: one holding a text field and one with
`frame.click_through: true`. Input came from inside the guest (`SetCursorPos`, `mouse_event`, `keybd_event`). A logger
recorded the foreground window and Notepad's text every 50 ms. Every screenshot is a pair: `*-cua.png` is taken inside
the guest (capture exclusion applies) and `*-qemu.png` is QEMU's own framebuffer (ground truth).

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| TST-0007: typing in another window continues while docks appear | Pass | The service started while `FINAL-b-typing-while-the-docks-appear.` was typed into Notepad. Notepad stayed the foreground throughout (`foreground.log`) and its text holds every marker (`notepad-final.txt`). |
| TST-0007: typing continues while docks update | Pass | the owner's token moved the Theme button from Control to Programs through the tool server while `FINAL-d-...` was typed. Both windows redrew at their new sizes (Control 386 to 348 wide, Programs 44 to 82) and the typing landed in Notepad. `21-updated-qemu.png`. |
| TST-0007: a screen capture shows no dock | Pass | `20-started-cua.png` (in-guest) shows no dock, while `20-started-qemu.png` shows all five drawn see-through. A GDI `CopyFromScreen` capture read the desktop's and ClickTarget's colours where the docks are. Every window reads affinity `0x11`. |
| TST-0007: clicks pass through click-through parts | Pass | A click at (200,410) on the click-through dock reached ClickTarget (`clicks.log` click 2) and made it the foreground. That window's ex style is `0x80900a8` (LAYERED and TRANSPARENT); the others are `0x8010088`. |
| TST-0007: no dock in Alt+Tab | Pass | With Alt+Tab held, `22-alttab-qemu.png` shows tiles for ClickTarget, Notepad and three consoles only. Every HUD window has WS_EX_TOOLWINDOW and no WS_EX_APPWINDOW (`final-run.txt`, step d). |
| Flags in the proven order | Pass | `host.log`: each window is excluded from capture while not layered (`capture-excluded True affinity 0x11`), then made NOACTIVATE, TOOLWINDOW and topmost. Only the click-through dock is layered (ex `0x80900a0` before topmost). Each window is shown with the foreground still Notepad (`foreground 0x301a6`). |
| Right-click menu opens without taking focus | Pass | A right-click on T3 Code opened its menu above the bottom dock: the window grew to (599,395)-(868,736) while the dock stayed at y 692-736. The foreground stayed Notepad, and `FINAL-e-typing-with-the-menu-open.` landed there. A click outside the menu closed it and the window went back to 82x44. `23-menu-qemu.png`. |
| Text-field focus only on hover and click; foreground given back | Pass | Hovering the field cleared WS_EX_NOACTIVATE (`0x10088`) and leaving set it again (`0x8010088`). A click took the foreground (`hud.test`), `hello` went into the field (`24-field-qemu.png`), and Enter gave the foreground back to Notepad (`field blurred; foreground given back True`), where `FINAL-f-back-in-notepad.` landed. |
| Edit mode; a move written back to the record | Pass | A click on Edit showed every dock's title bar (`25-edit-qemu.png`) with the foreground unchanged. Dragging the Programs bar from (610,677) to (310,577) moved the window and wrote placement offsets (0,-24) to (-300,-124) on `hud.programs` (`describe` before and after, `host.log: moved by -300,-100`). With edit mode off the dock stays at the new place, its bottom edge held by its anchor. `26-moved-qemu.png`, `27-edit-off-qemu.png`. |
| TST-0014 (automated): the ask appears above everything, naming agent and action | Pass | `agent:alpha` asked to move Lights to Programs (202, ask id). The ask window appeared over Notepad and ClickTarget reading `agent:alpha asks to tool:move` / `on Lights (hud.control.lights)` (`28-ask-qemu.png`). It is missing from the in-guest capture (`28-ask-cua.png`), and the foreground stayed Notepad. |
| TST-0014: Approve makes the action happen once; the same grant again is refused | Pass | Another caller asking for that answer got `unknown`. An in-guest click on Approve (foreground still Notepad) approved it (`approved by the owner's click`). `answer` gave alpha `approved` with the grant once; a second call got `unknown`. The move with the grant: 200, and Lights now sits under `hud.programs`. The same grant again: 202, a new ask, nothing moved. A click on Refuse ended that ask. |
| Review A: only a real click answers the ask (commit e6c11ea, VM `synhud-rev10a`, deleted after) | Pass | `window-host/realclick-run.txt`. The in-guest click used above (`mouse_event`, injected input) no longer answers: `ignored`, the ask still `waiting`. A hardware click through QEMU's USB tablet (`tests/vm_host/host/qclick.py`) approved it, with the foreground still Notepad; the move with the grant: 200. A hardware click landing as the next ask popped up (inside `answer_after_s`) was ignored; a later one on Refuse refused it. `r1-ask-qemu.png` shows the ask, `r1-ask-cua.png` (in-guest) does not. |
| A window shown again stays out of captures | Pass after a fix | The second ask, and the Notifications dock hidden and shown again by `act hide/show`, are missing from the in-guest captures (`29-ask-again-cua.png`, `30-dock-again-cua.png`; GDI read ClickTarget's colour inside the ask window). |

## Found and fixed in the VM

- **A window hidden with SW_HIDE and shown again appeared as a black box in captures**
  (`before-fix-ask-shown-again-cua.png`, with the QEMU pair beside it). Affinity read 0 while the window was hidden and
  `0x11` once shown again. Setting the exclusion again after the show did not mend it, which ruled out "the affinity
  was lost". The fix: a window that has been shown is never hidden again. It is put away, cloaked (DWMWA_CLOAK) and
  moved off the screen, and brought back by placing and uncloaking it (`win32.put_away` and `bring_back`).
- **A menu on the bottom dock pushed the whole window up.** The page now lays the dock out where it sits on its
  monitor (the host's `view.frame`). SynapseDraw then opens the menu above the dock when there is no room below. The
  window is cut to the box the page reports, and a drawn message for an older frame places nothing.
- **The first click on a field gave the foreground straight back.** While its window activates, WebView2 blurs the
  field and focuses it again within about 50 ms (two focus messages in `host.log`). A blur now counts only once no
  focus follows within 0.3 s.
- **Windows made after pywebview's loop started missed their flags**, because pywebview prepares a window inside
  `create_window`, before its uid is known. Windows are now found by their title, which is registered before creation.

## Found and fixed in review A

- **Any program's made-up click answered the ask.** The press was accepted when the page said `pointer` and the
  cursor was inside the window, which SendInput or `mouse_event` from any process satisfies (the run above approved
  with one). The host now watches mouse buttons with a low-level hook while an ask is on the surface and counts only a
  press and release Windows did not mark injected, both inside the ask window.
- **A click could answer an ask it was not meant for.** The host answered whatever ask was current when the press
  arrived; the page now names the ask it drew, and a click counts only from `answer_after_s` (permission defaults,
  1 s) after that ask was drawn on the surface.
- **Another program's click on a dock ran as the owner (review B).** Dock buttons, menu entries, title-bar controls and
  edit-mode drags now act as the owner only on a press and release the hook saw as real, inside that dock, where the page
  got the click; the hook is on while any HUD window shows. The page's click names where it was, so an injected press
  read after a real click elsewhere in the window no longer counts, and the ask's `answer_after_s` wait starts again
  when the ask is drawn differently or moves.

## Review B loop 1: real input on docks (fresh Windows VM)

Run with `tests/vm_host/host/dockclick.sh` steps and `realclick.sh` on build da8551a; log and outputs in
`window-host/b1-dock-realclick-run.txt`, screenshots are QEMU screendumps (ground truth).

- In-guest (injected) click on Edit: `press ignored`, edit mode stays off. Hardware click through QEMU: `pressed
  hud.control.edit: done`, edit mode on (`b1-edit-real-click-qemu.png`).
- In edit mode, an in-guest drag of the Programs title bar: `drag ignored`, placement unchanged. Hardware drag: moved
  by -300,-100 and written to the record (`b1-moved-real-drag-qemu.png`).
- A menu entry: in-guest click `choose ignored`; hardware click passes the check.
- The ask (A's checks, re-run on the new code): injected click ignored, hardware click approves, a click as the next
  ask pops up ignored, a later hardware click on Refuse refuses.
- With the hook on, typing (in-guest keys) lands in Notepad and an in-guest click reaches the ClickTarget window: the
  hook only watches (`b1-hook-on-input-passes-qemu.png`).
- Not exercised in the VM: Windows removing a slow hook (the log line and new hook are unit-tested), an injected press
  racing a real click (unit-tested), a redrawn or moved ask (unit-tested), monitors above 100% scaling or more than one
  monitor (the VM has one 1280x800 screen at 100%).

## Review A loop 2: Raw Input instead of a mouse hook (fresh Windows VM)

The always-on low-level mouse hook is gone: `win32.Clicks` reads mouse buttons from Raw Input on a hidden
message-only window, which Windows never waits for. A report with no device handle counts as injected. Microsoft's
documentation does not say that injected input has no device handle; the RAWINPUTHEADER page says only that `hDevice`
is the device generating the input and can be zero for a precision touchpad
(https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-rawinputheader), and the SendInput and Raw
Input overview pages say nothing on it. So it rests on this VM run: SendInput and `mouse_event` clicks were never taken
as real, device clicks always were. A precision touchpad's clicks would not count either (fails closed).

Run with `tests/vm_host/host/rawclick.sh` on build 6a264e0; output in `window-host/a2-raw-input-run.txt`, screenshots
are QEMU screendumps.

- At 100%, 125% and 150% display scaling, a `mouse_event` click and a SendInput click on Edit and on the ask's
  Approve are ignored (`press ignored`, the ask stays `waiting`); a hardware click turns edit mode on and approves the
  ask (`a2-125-after-hardware-approve-qemu.png`, `a2-150-edit-hardware-qemu.png`). 150% is the system DPI set
  before a reboot, since the guest's 1280x800 screen offers at most 125% in Settings.
- No click delay: the gap from a click's raw input to the window's WM_LBUTTONDOWN (`lagprobe.py`, 30 hardware clicks
  each) was 0.075 ms median with the HUD off and 0.085 ms median (0.155 ms max) with it on.
- Typing lands in Notepad with the HUD on (`a2-raw-input-typing-qemu.png`).
- Found and fixed on the way: pointing at Approve opens its tooltip, which grows the ask window, and review B's
  "moved" check restarted the wait, refusing a hover-then-click; and a pointer resting on a button redrew the page
  about every half second (62 draws logged), losing real clicks that straddled a draw.
- Not exercised: two monitors (cua's QEMU machine has one display and no PCIe port to add one), a precision touchpad.

## Review B loop 2: each real click once, drags by real movement only (fresh Windows VM)

Run with `tests/vm_host/host/meddle.sh` (another program, `meddle.py`, clicking or moving the cursor inside the guest)
and `rawclick.sh` on build e66a65f, WebView2 157.0.4341.60 from Microsoft's signed bootstrapper; output in
`window-host/b2-run.txt`, screenshots are QEMU screendumps.

- Windows posts a raw mouse report with the cursor where it was before that report moved it (`rawprobe.py`: the
  made-up move to (500,500) arrives with the point (100,100)). A drag that counted each report's move up to its own
  point credited a made-up move to the next real report: on the PS/2 mouse the dock moved 782 px for about 440 by
  hand. Now a mouse report's move runs to the next report's point and a tablet's comes from its own position.
- A hardware click on Edit with another program clicking at the same spot the moment it was let go: Edit ran once,
  the made-up click was ignored.
- Hardware drags with another program moving the cursor during them: on QEMU's tablet (positions) the dock moved
  -300,-100, the hand's drag, although the cursor was pushed 287 px; on its PS/2 mouse (moves), a control drag moved
  444 px and the same drag back with a 381 px made-up move moved -442 px (`b2-t3-mouse-qemu.png`).
- Not stopped: SetCursorPos makes no raw input at all, so a jump made with it during a mouse drag is counted (a drag
  of 444 px moved 593 px after a 150 px SetCursorPos jump). Triage.
- Edit's tooltip follows its state: "Stop editing / Turns edit mode off: docks stay where they were moved." in edit
  mode, "Edit: move and resize parts / Turns edit mode on, ..." out of it (`b2-t4-tooltip-on-qemu.png`,
  `b2-t4-tooltip-off-qemu.png`).
- Review A's checks again on the new click matching, at 100% and 125%: `mouse_event` and SendInput clicks on Edit and
  on Approve ignored, hardware clicks accepted. 150% (a reboot) was not rerun: the matching's scale arithmetic did
  not change.

## Review A loop 3: a drag whose release the HUD never sees (fresh Windows VM)

Run with `tests/vm_host/host/lostrelease.sh` (hardware input through QEMU, `qhold.py`) on build 26ad00b, WebView2
157.0.4341.60 from Microsoft's signed bootstrapper; output in `window-host/a3-run.txt`.

- A hardware drag of the Programs bar by -200,-100, then Ctrl+Alt+Del with the button still down (the secure
  desktop, as the lock screen: `a3-cad-up-qemu.png`), let go there, Esc, then the pointer moved 300 px right with no
  button: the dock moved -200,-100 and stayed (`a3-lost-ctrl-alt-delete-qemu.png`). The same with Alt+Tab: -200,-100.
- Fixed: raw input stopping mid-drag (the dragged dock hidden while no other HUD window shows) reset the total of real
  moves, so the dock jumped back by every move seen before the drag and that was written back. Unit test only: under
  the default permissions an agent's hide needs an ask, and the ask surface keeps raw input on.
- Review B loop 2's `meddle.sh` checks rerun on this build: the same results (Edit once; the tablet drag -300,-100
  despite a 233 px made-up move; the PS/2 drag back -442 after a 444 control despite a 381 px made-up move;
  SetCursorPos still counted, triage).

## Review B loop 3: a real click counts only for the click Windows sent it to (fresh Windows VM)

Run with `tests/vm_host/host/presses.sh`, `dockclick.sh`, `realclick.sh` and `meddle.sh` on build f0e73b8, and
`presses.sh`'s steps on the build before the fix (3610e79); WebView2 157.0.4341.60 from Microsoft's signed
bootstrapper; output in `window-host/b3-run.txt`, screenshots are QEMU screendumps.

- **Fixed (A's T7, security): a real click no page message used stayed matchable for 2 s.** Before the fix, two
  ways to cash one in, both shown in the VM on 3610e79:
  - A hardware press on Control's empty left edge let go on Edit (the page gets no click on Edit), then another
    program's `mouse_event` click there: `pressed hud.control.edit: done` (`old-s2-qemu.png`).
  - With Edit moved into the click-through test dock, a hardware click on it went through to ClickTarget (`click 4`),
    then another program posted a click straight to that dock's page (no raw input): `pressed hud.control.edit:
    done`, edit mode on (`old-s3-qemu.png`).
  Now each raw press records the window Windows sent it to (`WindowFromPoint`, its top-level window), and the page's
  own mouse-down for it binds it at once and uses it up; a click message counts only the press bound to its own
  mouse-down and the release right after it. The page's messages are numbered on the window's UI thread as they
  come and matched in that order, because pywebview runs each on a thread of its own. Both attacks on f0e73b8:
  `press ignored` (`b3-s2-qemu.png`, `b3-s3-qemu.png`; ClickTarget still got the real click, `click 5`).
- Real input still counts on f0e73b8: hardware clicks run Edit and answer the ask, a hardware drag moves Programs and
  is written back, and injected clicks and drags are ignored (dockclick.sh, realclick.sh, meddle.sh: the same results
  as loop 2).
- **A's widened T6 (SetCursorPos onto a button or Approve just before a press): no reliable check found; triage.**
  `movepoints.py` showed that SetCursorPos makes no raw input but does write its point into the
  `GetMouseMovePointsEx` history, with an input tick like any move (`(400,300)@171156`), and those ticks are 15.6 ms
  apart, so a jump made in the same tick as a real report carries that report's time. A device that gives positions
  (QEMU's tablet) is kept in that history in 0-65535 units, not screen points. A jump made while the hand is moving
  is followed by real reports that move on from the new point, so neither the history nor Raw Input's own points
  (each report's point is wherever the cursor was, jumps included) can tell it from a real move without predicting
  Windows' pointer ballistics from raw counts. Only a press from a device that gives positions cannot be moved this
  way: its report carries where the hand is. A low-level hook is ruled out (input lag; memory).

## What was not checked here

- TST-0014 and TST-0011 are the owner's checks on his PC (IMP-0014). Only their automated equivalents ran here.
- Resize by the corner grip, written as `sizing {mode: resizable, size}`, has a unit test of the size maths but was not
  driven in the VM.
- Pinning to another app's window, and the show rules other than `held_hidden` and the view (hover, hotkey,
  needs_owner, hide_under_pointer, auto-hide), are not built by this ticket.
- No global hotkeys are registered at all, so none are taken from Synapse_Overlay.
- The GPU rendering path (the VM renders in software).
