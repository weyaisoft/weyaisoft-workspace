#!/usr/bin/env bash
# The ask surface answers only a real click (review A, IMP-0010): run on linux-host in the VM folder after the guest
# set-up steps (README). An in-guest click (mouse_event: injected) on Approve is ignored; a hardware click through QEMU
# approves; a hardware click as the next ask pops up is ignored; a later one on Refuse refuses.
# Usage: bash realclick.sh VMNAME
VM=${1:?vm name}
G=./g.sh
step() { echo; echo "== $*"; }
ask() { $G run agent alpha move "node=$1,parent_id=hud.programs" | tee /dev/stderr | grep -o 'ask-[0-9a-f]\{16\}' | head -1; }
step "start the HUD hidden"
$G run svc start
sleep 8
step "an agent asks; the ask window appears"
ASK=$(ask hud.control.lights)
sleep 4
$G run huds | grep ask
$G shot r1-ask
step "an in-guest click on Approve (injected input): ignored, the ask still waits"
$G run click 545 388
$G run agent alpha answer "ask_id=$ASK"
step "a hardware click on Approve through QEMU: approved"
python3 qclick.py "$VM" 545 388
sleep 1.5
$G run fgnow
$G run agent alpha answer "ask_id=$ASK"
$G run agent alpha move "node=hud.control.lights,parent_id=hud.programs" grant
step "the next ask, clicked through QEMU at once as it pops up: ignored"
ASK2=$(ask hud.control.theme)
python3 qclick.py "$VM" 545 388
sleep 0.5
$G run agent alpha answer "ask_id=$ASK2"
step "a hardware click on Refuse once it has been there: refused"
sleep 3
$G shot r2-ask
python3 qclick.py "$VM" 545 430
sleep 1.5
$G run agent alpha answer "ask_id=$ASK2"
step "host log"
$G run applog host.log | grep -i "ask"
