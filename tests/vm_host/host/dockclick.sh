#!/usr/bin/env bash
# A dock acts as the owner only on his real click (review B, IMP-0010): run on linux-host in the VM folder after the guest
# set-up steps (README). In-guest clicks and drags (mouse_event: injected) on a dock run nothing; the same through
# QEMU's USB tablet (qclick.py) do. Coordinates are for the seeded layout on a 1280x800 screen (Edit at 938,38;
# at 938,70 in edit mode).
# Usage: bash dockclick.sh VMNAME
VM=${1:?vm name}
G=./g.sh
step() { echo; echo "== $*"; }
log() { $G run applog host.log | grep -E "ignored|pressed|chose|moved by|raw mouse" | tail -"${1:-3}"; }
where() { $G run agent owner describe "node=hud.programs" | grep -o '"placement": {[^}]*}' | head -1; }
step "fresh start"
$G run svc stop
timeout 120 env PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "Remove-Item -Force C:/hud/app/runtime/* -ErrorAction SilentlyContinue; 'runtime emptied'" </dev/null | tail -1
$G run tokens
$G run svc start
sleep 8
$G run huds
$G shot d0-start
step "an in-guest (injected) click on Edit: nothing runs as the owner"
$G run click 938 38
sleep 1
$G shot d1-injected-edit
log 4
step "a hardware click on Edit through QEMU: edit mode on"
python3 qclick.py "$VM" 938 38
sleep 2
$G shot d2-real-edit
log 2
step "an in-guest drag of the Programs bar: not moved"
where
$G run drag 610 677 310 577
where
log 2
step "a hardware drag of the Programs bar: moved and written back"
python3 qclick.py "$VM" 610 677 --to 310 577
sleep 2
where
$G shot d3-moved
log 2
step "a hardware click on Edit: edit mode off"
python3 qclick.py "$VM" 938 70
sleep 2
$G shot d4-edit-off
log 2
