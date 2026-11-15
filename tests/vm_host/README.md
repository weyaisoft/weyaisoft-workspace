# Window host proof in a Windows VM (IMP-0010, TST-0007, TST-0014 automated)

Runs only in a throwaway Cua Windows VM on linux-host, never on the owner's PC: it opens real windows and sends input.
Evidence from the last run: `docs/evidence/window-host.md`.

1. `bash tests/vm_host/pack.sh` (from the repo, on this PC): packs HEAD with the VM-only test docks in `seed/`
   (a text field dock and a click-through dock over the click target) and copies everything to linux-host.
2. On linux-host: `CUA_TELEMETRY_ENABLED=off cua sb create windows --name synhud-imp10 --kind vm --runtime qemu
   --cpu 4 --memory 8`, then in `~/synhud-imp10`: make `C:/hud/ps` in the guest, `./g.sh push` each `ps/*.ps1` to
   `C:/hud/ps/`, `app.zip` to `C:/hud/app.zip`, `agent.py` to `C:/hud/agent.py`.
3. Guest set-up with `./g.sh run STEP`: `unzip`, `wv2install` (Microsoft's signed bootstrapper; refused unless its
   signature is valid), `pip`, `minconsoles`, `target`, `notepad`, `layout`, `fg`.
4. `bash final.sh > final.out`: every check on one build from a fresh database. `./g.sh shot NAME` pairs an in-guest
   screenshot (capture exclusion applies) with a QEMU screendump (ground truth); input comes from inside the guest
   (`SetCursorPos`, `mouse_event`, `keybd_event`) because cua's own click brings windows forward.
   The ask surface counts only real (not injected) clicks, so `bash realclick.sh VMNAME` (copy `host/realclick.sh`
   and `host/qclick.py` too) answers asks with hardware clicks through QEMU's USB tablet (`qclick.py VM X Y`) and
   checks that the in-guest click is ignored. Docks too act as the owner only on real input: `bash dockclick.sh VMNAME`
   clicks Edit and drags a dock both ways (`qclick.py VM X Y --to X2 Y2` drags), and `final.sh` uses `qclick.py` for
   them. `bash rawclick.sh VMNAME` (push `lagprobe.py` to `C:/hud/lagprobe.py` first) checks that SendInput and
   `mouse_event` clicks are ignored and hardware clicks accepted at 100% and 125% scaling, the click delay with the HUD
   off and on, and typing; for 150%, `./g.sh run dpi150`, reboot the guest, rerun the `target`, `notepad`, `layout`
   and `fg` steps, then `ROUNDS=150 LAG=0 bash rawclick.sh VMNAME`. The owner's PC also has Windows' text size at 110%
   (`HKCU:/Software/Microsoft/Accessibility` `TextScaleFactor` 110, set before the HUD starts), which WebView2 multiplies
   into a page's scale unless the host pins it: test with it set (`docs/evidence/hud-dpi/`). `bash meddle.sh VMNAME` (push `meddle.py` to
   `C:/hud/meddle.py` first) has another program in the guest click right after a hardware click and move the cursor
   during hardware drags on QEMU's tablet and its PS/2 mouse (`qclick.py ... --rel DX DY`); `rawprobe.py` logs each
   raw mouse report's point and data. `bash lostrelease.sh VMNAME` drags with Ctrl+Alt+Del or Alt+Tab pressed while
   the button is down (`qhold.py`) and checks the dock stops where the hand left it. `bash presses.sh VMNAME` checks
   that a real click the page has had never counts for another program's click after it: a press on an empty spot
   let go on Edit, and a click through a click-through dock (`meddle.py post` posts a click straight to that dock's
   page). `movepoints.py` (push to `C:/hud/movepoints.py`, start hidden with `pythonw`) logs each raw report against
   the `GetMouseMovePointsEx` history while it moves the cursor with SetCursorPos and mouse_event.
   `./g.sh run textsize 110` sets Windows' text size. `bash fresh.sh ZIP LABEL` puts a build in the guest with a fresh
   database and starts it. `bash edges.sh PREFIX EX EY_OFF EY_ON bottom left right top` (push `rects.py` to
   `C:/hud/rects.py` first) turns edit mode on with a hardware click on Edit (EX, EY_OFF; EY_ON while on), drags
   Programs by its title bar past each edge, turns edit mode off and prints the HUD's window rects in device pixels
   each time (`docs/evidence/hud-drag-toggle/`).
5. `cua sb rm -f synhud-imp10` and remove `~/synhud-imp10`.

Tokens are issued inside the guest into `C:/hud/tokens/` and never leave it; `agent.py` prints a grant as `<grant>`.
