#!/usr/bin/env bash
# Review B loop 2 (IMP-0010): run on linux-host in the VM folder at 100% after the guest set-up steps (README) and
# `./g.sh push meddle.py C:/hud/meddle.py`. Another program in the guest (meddle.py) clicks right after the owner's
# hardware click on Edit (it must not run Edit a second time), moves the cursor during his hardware drags of the
# Programs bar on QEMU's tablet (positions) and on its PS/2 mouse (moves) (the dock must move by his hand alone), and
# the Edit tooltip's line follows its state. Coordinates: the seeded layout on the 1280x800 screen (as dockclick.sh).
# Usage: bash meddle.sh VMNAME
VM=${1:?vm name}
G=./g.sh
step() { echo; echo "== $*"; }
log() { $G run applog host.log | grep -E "ignored|pressed|moved by|raw mouse" | tail -"${1:-3}"; }
meddled() { $G run log meddle.log | tail -"${1:-3}"; }
bar() { $G run huds | grep "'Synapse HUD hud.programs'" | grep -o 'rect=([-0-9]*,[-0-9]*' | tr -d 'rect=(' | awk -F, '{print $1+20, $2+16}'; }
step "fresh start"
$G run svc stop >/dev/null
timeout 120 env PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "Remove-Item -Force C:/hud/app/runtime/*, C:/hud/meddle.log -ErrorAction SilentlyContinue" </dev/null >/dev/null
$G run tokens >/dev/null
$G run svc start
sleep 9
$G run huds | grep -E "hud.control|hud.programs"
step "T2: a hardware click on Edit, and another program clicks there the moment it is let go: Edit runs once"
$G run meddle click
python3 qclick.py "$VM" 938 38
sleep 2
meddled 2
log 3
$G shot b2-t2-edit-on
step "T4: the Edit tooltip in edit mode"
$G run hover 938 70
sleep 1
$G shot b2-t4-tooltip-on
step "T3: a hardware drag on the tablet by -300,-100; another program moves the cursor 150 px right near the end"
$G run meddle move 1.15 150
read -r X Y < <(bar); python3 qclick.py "$VM" "$X" "$Y" --to $((X-300)) $((Y-100))
sleep 2
meddled 3
log 1
$G shot b2-t3-tablet
step "control: a hardware drag on the PS/2 mouse by 300,100 mickeys with nobody meddling (Windows' ballistics)"
read -r X Y < <(bar); python3 qclick.py "$VM" "$X" "$Y" --rel 300 100
sleep 2
log 1
step "T3: the same drag back by -300,-100 mickeys; another program moves the cursor 150 px right half way"
$G run meddle move 0.7 150
read -r X Y < <(bar); python3 qclick.py "$VM" "$X" "$Y" --rel -300 -100
sleep 2
meddled 3
log 1
$G shot b2-t3-mouse
step "SetCursorPos (no raw input at all) half way through the PS/2 drag by 300,100: what the dock does"
$G run meddle setpos 0.7 150
read -r X Y < <(bar); python3 qclick.py "$VM" "$X" "$Y" --rel 300 100
sleep 2
meddled 3
log 1
step "a hardware click on Edit: edit mode off; the tooltip says what a press does now"
python3 qclick.py "$VM" 938 70
sleep 2
log 1
$G run hover 938 38
sleep 1
$G shot b2-t4-tooltip-off
$G run svc stop
