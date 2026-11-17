# Window host proof in a Windows VM (IMP-0010, TST-0007, TST-0014 automated)

Runs only in a throwaway Cua Windows VM on linux-host, never on the owner's PC: it opens real windows and sends input.
Evidence from the last run: `docs/evidence/window-host.md`.

Every VM is a disk fork of the stopped base VM `synhud-win150` on linux-host, which skips the whole guest set-up. Pick
your own VM name (say `synhud-<task>`) and folder; the host scripts read the VM name from `VM` (default
`synhud-imp10`). Never start, change or delete `synhud-win150`: every fork's disk is built on it.

1. `DIR=synhud-<task> bash tests/vm_host/pack.sh` (from the repo, on this PC): packs HEAD with the VM-only test docks
   in `seed/` (a text field dock and a click-through dock over the click target) and copies it, the guest tools and
   the host scripts to `~/synhud-<task>` on linux-host.
2. On linux-host in `~/synhud-<task>`: `bash fork.sh synhud-<task>` forks the base (measured: booted in 16 s,
   ready in 27 s), pushes this folder's guest tools (`ps/*.ps1` and the `*.py` the steps use) to `C:/hud/` and runs
   `minconsoles`, `target`, `notepad`, `layout`, `fg` and `dpi`. The fork is at 150% scaling with Windows' text size 110 and has WebView2 and Python 3.12
   with the HUD's packages in `C:/hud/app/.venv`. It has no HUD build: `export VM=synhud-<task>`, then
   `bash fresh.sh app.zip LABEL` puts one in with a fresh database, starts it and takes a screenshot pair in
   `shots/`. If `requirements.txt` changed since the base was built, run `./g.sh run pip` after `fresh.sh`'s unzip.
3. Only when `cua sb ls` does not list `synhud-win150` (or the set-up it holds changes, after `cua sb rm -f
   synhud-win150` once no fork of it is left): `bash bake.sh` in a pack folder rebuilds it from scratch: it creates
   the VM, pushes the tools and build, runs `unzip`, `wv2install` (Microsoft's signed bootstrapper; refused unless its
   signature is valid) and `pip`, removes the build but keeps `.venv`, runs `dpi150` and `textsize 110`, reboots and
   checks 150%, then removes the guest's cua-spacesd token file (so each fork's guest takes its own token) and shuts
   down. Cua's one-second memory forks (`cua sb checkpoint`/`fork`) do not work for Windows guests: Cua 0.25.2 (and
   0.27.5's source) restores the memory, then runs a Linux-only identity renewal in the guest, which fails, and
   deletes the fork. A check at 100% or 125% needs a VM made the long way: `cua sb create windows --kind vm --runtime
   qemu --cpu 4 --memory 8`, the steps `bake.sh` runs up to `pip`, then `minconsoles`, `target`, `notepad`, `layout`,
   `fg`.
4. `bash final.sh > final.out`: every check on one build from a fresh database. `./g.sh shot NAME` pairs an in-guest
   screenshot (capture exclusion applies) with a QEMU screendump (ground truth); input comes from inside the guest
   (`SetCursorPos`, `mouse_event`, `keybd_event`) because cua's own click brings windows forward.
   The ask surface counts only real (not injected) clicks, so `bash realclick.sh VMNAME` (copy `host/realclick.sh`
   and `host/qclick.py` too) answers asks with hardware clicks through QEMU's USB tablet (`qclick.py VM X Y`) and
   checks that the in-guest click is ignored. Docks too act as the owner only on real input: `bash dockclick.sh VMNAME`
   clicks Edit and drags a dock both ways (`qclick.py VM X Y --to X2 Y2` drags), and `final.sh` uses `qclick.py` for
   them. `bash rawclick.sh VMNAME` (push `lagprobe.py` to `C:/hud/lagprobe.py` first) checks that SendInput and
   `mouse_event` clicks are ignored and hardware clicks accepted at 100% and 125% scaling, the click delay with the HUD
   off and on, and typing (a VM made the long way); at 150% (a fork) `ROUNDS=150 LAG=0 bash rawclick.sh VMNAME`.
   the owner's PC also has Windows' text size at 110% (`HKCU:/Software/Microsoft/Accessibility` `TextScaleFactor` 110,
   set before the HUD starts; a fork has it), which WebView2 multiplies into a page's scale unless the host pins it:
   test with it set (`docs/evidence/hud-dpi/`). `bash meddle.sh VMNAME` (push `meddle.py` to
   `C:/hud/meddle.py` first) has another program in the guest click right after a hardware click and move the cursor
   during hardware drags on QEMU's tablet and its PS/2 mouse (`qclick.py ... --rel DX DY`); `rawprobe.py` logs each
   raw mouse report's point and data. `bash lostrelease.sh VMNAME` drags with Ctrl+Alt+Del or Alt+Tab pressed while
   the button is down (`qhold.py`) and checks the dock stops where the hand left it. `bash presses.sh VMNAME` checks
   that a real click the page has had never counts for another program's click after it: a press on an empty spot
   let go on Edit, and a click through a click-through dock (`meddle.py post` posts a click straight to that dock's
   page). `movepoints.py` (push to `C:/hud/movepoints.py`, start hidden with `pythonw`) logs each raw report against
   the `GetMouseMovePointsEx` history while it moves the cursor with SetCursorPos and mouse_event.
   `bash deskswitch.sh VMNAME PREFIX cad winl held real` fakes a hotkey after Ctrl+Alt+Del, Win+L (`unlock.sh`) and
   Ctrl and Alt held into Ctrl+Alt+Del (`qkeyseq.py`), holding back the faked Ctrl and Alt key-ups (`fakekeys.py
   --hold`), and `bash uacprobe.sh VMNAME ZIP PREFIX` turns UAC on and shows a consent prompt
   (`docs/evidence/hotkeys/desktop-switch/`). `./g.sh run textsize 110` sets Windows' text size. `bash fresh.sh ZIP LABEL` puts a build in the guest with a fresh
   database and starts it. `bash edges.sh PREFIX EX EY_OFF EY_ON bottom left right top` (push `rects.py` to
   `C:/hud/rects.py` first) turns edit mode on with a hardware click on Edit (EX, EY_OFF; EY_ON while on), drags
   Programs by its title bar past each edge, turns edit mode off and prints the HUD's window rects in device pixels
   each time (`docs/evidence/hud-drag-toggle/`). `bash placement.sh PREFIX EX EY_OFF EY_ON NAME:CX:CY...` drags
   Programs by its title bar so its centre lands near each point, turns edit mode off, restarts the HUD on the same
   database and turns edit mode on and off again, with rects and screendumps each time
   (`docs/evidence/dock-placement/`).
5. `cua sb rm -f synhud-<task>` and remove `~/synhud-<task>`. Leave the `synhud-win150` checkpoint.

Tokens are issued inside the guest into `C:/hud/tokens/` and never leave it; `agent.py` prints a grant as `<grant>`.
