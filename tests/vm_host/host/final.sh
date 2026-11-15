#!/usr/bin/env bash
# IMP-0010 final VM run on one build, from a fresh database: TST-0007, TST-0014 (automated), menu without focus,
# field focus, edit-mode move written back, capture exclusion after a window is shown again.
cd ~/synhud-imp10 || exit 1
G=./g.sh
step() { echo; echo "=== $*"; }
step "fresh start: database removed, tokens issued again"
$G run svc stop
timeout 120 env PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off cua sb exec -i synhud-imp10 -- powershell.exe -NoProfile -Command "Remove-Item -Force C:/hud/app/runtime/* -ErrorAction SilentlyContinue; Remove-Item -Force C:/hud/grant.txt -ErrorAction SilentlyContinue; 'runtime emptied'" </dev/null | tail -1
$G run tokens
step "TST-0007 a: the HUD starts hidden while typing goes into Notepad"
$G run focusnotepad
$G run type "FINAL-a-before."
$G run startwhiletyping "FINAL-b-typing-while-the-docks-appear."
sleep 6
$G run type "FINAL-c-after."
$G run fgnow
$G run huds
$G shot 20-started
$G run cap cap20-started 0 0
step "TST-0007 b: docks update (a button moved through the tool server) while typing"
$G run agentwhiletyping "FINAL-d-typing-while-docks-update." owner move "node=hud.control.theme,parent_id=hud.programs"
sleep 2
$G run fgnow
$G run huds | grep -E "control|programs"
$G shot 21-updated
step "TST-0007 c: a click on the click-through dock reaches the window below"
$G run click 200 410
$G run log clicks.log
step "TST-0007 d: Alt+Tab"
$G run windows
($G run alttab 6 &)
sleep 3
$G shot 22-alttab
sleep 6
step "right-click menu opens without taking focus, above the bottom dock"
$G run focusnotepad
$G run rclick 620 714
$G run fgnow
$G run huds | grep programs
$G shot 23-menu
$G run type "FINAL-e-typing-with-the-menu-open."
$G run click 600 700
$G run huds | grep programs
step "text field: hover makes the window able to take focus; click, type, Enter gives the foreground back"
$G run focusnotepad
$G run hover 270 204
$G run huds | grep "hud.test'"
$G run hover 900 650
$G run huds | grep "hud.test'"
$G run hover 270 204
$G run click 270 204
$G run fgnow
$G run type "hello"
$G shot 24-field
$G run enter
$G run fgnow
$G run type "FINAL-f-back-in-notepad."
$G run hover 900 650
step "edit mode: the owner's click on Edit, a drag of the Programs bar, written to its record"
$G run agent owner describe "node=hud.programs" | cut -c1-170
$G run focusnotepad
python3 qclick.py synhud-imp10 938 38  # Real input: an in-guest click on a dock acts as nobody.
sleep 2
$G shot 25-edit
python3 qclick.py synhud-imp10 610 677 --to 310 577
$G run fgnow
$G run agent owner describe "node=hud.programs" | cut -c1-170
$G shot 26-moved
python3 qclick.py synhud-imp10 938 70
sleep 2
$G run huds | grep programs
$G shot 27-edit-off
step "TST-0014: an agent asks; the ask window is above everything"
$G run focusnotepad
OUT=$($G run agent alpha move "node=hud.control.lights,parent_id=hud.programs")
echo "$OUT"
ASK=$(echo "$OUT" | grep -o 'ask-[0-9a-f]\{16\}' | head -1)
sleep 3
$G run huds | grep ask
$G shot 28-ask
$G run cap cap28-ask 491 307
$G run agent owner answer "ask_id=$ASK"
step "TST-0014: a hardware click on Approve (through QEMU; in-guest clicks are injected and never answer); the grant works once; again it is refused"
python3 qclick.py synhud-imp10 545 388; sleep 1.5
$G run fgnow
$G run agent alpha answer "ask_id=$ASK"
$G run agent alpha answer "ask_id=$ASK"
$G run agent alpha move "node=hud.control.lights,parent_id=hud.programs" grant
$G run agent owner describe "node=hud.control.lights" | cut -c1-110
$G run agent alpha move "node=hud.control.lights,parent_id=hud.programs" grant
sleep 3
step "the ask window shown again stays out of captures"
$G run huds | grep ask
$G shot 29-ask-again
$G run cap cap29-ask-again 491 307
python3 qclick.py synhud-imp10 545 430
sleep 1
step "a dock put away and shown again by an agent (its raise) stays out of captures"
$G run agent owner act "node=hud.notifications,action=hide"
sleep 2
$G run huds | grep notifications
$G run agent owner act "node=hud.notifications,action=show"
sleep 3
$G run huds | grep notifications
$G shot 30-dock-again
step "the end: foreground, Notepad's text, logs"
$G run focusnotepad
$G run type "FINAL-g-end."
$G run fgnow
$G run applog host.log
