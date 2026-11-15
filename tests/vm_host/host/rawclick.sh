#!/usr/bin/env bash
# Raw Input decides what is the owner's click (review A loop 2, IMP-0010): run on linux-host in the VM folder after the
# guest set-up steps (README) and `./g.sh push lagprobe.py C:/hud/lagprobe.py`. At 100%, 125% and 150% display
# scaling: an in-guest mouse_event click and an in-guest SendInput click on the Edit button and on the ask's Approve
# are ignored; a hardware click through QEMU's USB tablet (qclick.py) turns edit mode on and approves. Then the click
# delay with the HUD off and on (lagprobe.py), and typing into Notepad with the HUD on.
# Usage: bash rawclick.sh VMNAME
VM=${1:?vm name}
G=./g.sh
step() { echo; echo "== $*"; }
rect() { $G run huds | grep "'Synapse HUD $1'" | grep -o 'rect=([-0-9,]*)' | tr -d 'rect=()' | head -1; }
ask() { $G run agent alpha move "node=hud.control.theme,parent_id=hud.programs" | grep -o 'ask-[0-9a-f]\{16\}' | head -1; }
fresh() {
  $G run svc stop >/dev/null
  timeout 120 env PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "Remove-Item -Force C:/hud/app/runtime/* -ErrorAction SilentlyContinue" </dev/null >/dev/null
  $G run tokens >/dev/null
  $G run svc start
  sleep 9
}
# At(rect, ox, oy, scale): the point ox, oy page px from the window's top left, in device px.
at() { python3 -c "import sys; l,t,r,b=map(int,'$1'.split(',')); print(round(l+$2*$4), round(t+$3*$4))"; }
EDIT_OX=0; EDIT_OY=0; ASK_OX=54; ASK_OY=81
for PCT in 100 125 150; do
  S=$(python3 -c "print($PCT/100)")
  step "display scaling $PCT%"
  $G run svc stop >/dev/null
  $G run scale $PCT
  $G run dpi
  fresh
  CTRL=$(rect hud.control)
  echo "hud.control rect $CTRL"
  if [ "$PCT" = 100 ]; then
    read -r EDIT_OX EDIT_OY < <(python3 -c "l,t,_,_=map(int,'$CTRL'.split(',')); print(938-l, 38-t)")
    echo "Edit is at ($EDIT_OX,$EDIT_OY) page px in hud.control"
  fi
  read -r EX EY < <(at "$CTRL" "$EDIT_OX" "$EDIT_OY" "$S")
  step "$PCT%: Edit at ($EX,$EY): mouse_event, SendInput, then hardware"
  $G run click "$EX" "$EY" | tail -1
  $G run sclick "$EX" "$EY" | tail -1
  python3 qclick.py "$VM" "$EX" "$EY"
  sleep 2
  $G shot "a2-$PCT-edit"
  $G run applog host.log | grep -E "raw mouse|hud.control: (press|pressed)" | tail -4
  step "$PCT%: the ask's Approve: mouse_event, SendInput, then hardware"
  ASK=$(ask)
  sleep 4
  AR=$(rect hud.ask)
  read -r AX AY < <(at "$AR" "$ASK_OX" "$ASK_OY" "$S")
  echo "ask $ASK rect $AR; Approve at ($AX,$AY)"
  $G run click "$AX" "$AY" | tail -1
  $G run agent alpha answer "ask_id=$ASK"
  $G run sclick "$AX" "$AY" | tail -1
  $G run agent alpha answer "ask_id=$ASK"
  python3 qclick.py "$VM" "$AX" "$AY"
  sleep 1.5
  $G shot "a2-$PCT-ask"
  $G run agent alpha answer "ask_id=$ASK"
  $G run applog host.log | grep -E "^.*ask" | tail -4
done
step "back to 100%"
$G run svc stop >/dev/null
$G run scale 100
$G run dpi
step "click delay: 30 hardware clicks on the probe with the HUD off, then on"
$G run lagprobe
for i in $(seq 30); do python3 qclick.py "$VM" 160 630 >/dev/null; sleep 0.2; done
echo "-- HUD off"
$G run log lag.log
echo "-- HUD on"
fresh >/dev/null
$G run applog host.log | grep "raw mouse"
for i in $(seq 30); do python3 qclick.py "$VM" 160 630 >/dev/null; sleep 0.2; done
echo "-- the same log after the clicks with the HUD on"
$G run log lag.log
step "typing lands in Notepad with the HUD on"
$G run focusnotepad
$G run type "raw input on"
$G run ntext
$G shot a2-typing
$G run svc stop
