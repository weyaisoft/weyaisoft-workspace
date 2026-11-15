#!/usr/bin/env bash
# Raw Input decides what is the owner's click (review A loop 2, IMP-0010): run on linux-host in the VM folder after the
# guest set-up steps (README) and `./g.sh push lagprobe.py C:/hud/lagprobe.py`. At 100%, 125% and 150% display
# scaling: an in-guest mouse_event click and an in-guest SendInput click on the Edit button and on the ask's Approve
# are ignored; a hardware click through QEMU's USB tablet (qclick.py) turns edit mode on and approves. Then the click
# delay with the HUD off and on (lagprobe.py), and typing into Notepad with the HUD on.
# Usage: [ROUNDS='100 125'] [LAG=0] bash rawclick.sh VMNAME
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
# The guest's helpers are not DPI aware, so the rects huds prints and the points click and sclick take are at 100%
# (Windows scales them); qclick.py takes screen pixels. Page px equal those 100% px at any scaling.
logical() { python3 -c "l,t,r,b=map(int,'$1'.split(',')); print(l+$2, t+$3)"; }
screen() { python3 -c "print(round($1*$3), round($2*$3))"; }
EDIT_OX=60; EDIT_OY=22; ASK_OX=54; ASK_OY=81  # Edit in hud.control and Approve in hud.ask, page px (seed layout).
# ROUNDS: the scalings to check (default 100 125). The guest's 1280x800 screen offers at most 125%, so 150% is set
# as the system DPI (LogPixels 144) and a reboot (README), then checked with ROUNDS=150 LAG=0.
for PCT in ${ROUNDS:-100 125}; do
  S=$(python3 -c "print($PCT/100)")
  step "display scaling $PCT%"
  $G run svc stop >/dev/null
  $G run dpi | grep -q "($PCT%)" || $G run scale $PCT
  $G run dpi
  fresh
  CTRL=$(rect hud.control)
  read -r LX LY < <(logical "$CTRL" $EDIT_OX $EDIT_OY)
  read -r EX EY < <(screen "$LX" "$LY" "$S")
  step "$PCT%: Edit (hud.control at $CTRL at 100%): mouse_event and SendInput at ($LX,$LY) at 100%, hardware at ($EX,$EY)"
  $G run click "$LX" "$LY" | tail -1
  $G run sclick "$LX" "$LY" | tail -1
  python3 qclick.py "$VM" "$EX" "$EY"
  sleep 2
  $G shot "a2-$PCT-edit"
  $G run applog host.log | grep -E "raw mouse|hud.control: (shown|press|pressed)" | tail -5
  step "$PCT%: the ask's Approve: mouse_event, SendInput, then hardware"
  ASK=$(ask)
  sleep 4
  AR=$(rect hud.ask)
  read -r LX LY < <(logical "$AR" $ASK_OX $ASK_OY)
  read -r AX AY < <(screen "$LX" "$LY" "$S")
  echo "ask $ASK at $AR at 100%; Approve at ($LX,$LY) at 100%, ($AX,$AY) on the screen"
  $G run click "$LX" "$LY" | tail -1
  $G run agent alpha answer "ask_id=$ASK"
  $G run sclick "$LX" "$LY" | tail -1
  $G run agent alpha answer "ask_id=$ASK"
  python3 qclick.py "$VM" "$AX" "$AY"
  sleep 1.5
  $G shot "a2-$PCT-ask"
  $G run agent alpha answer "ask_id=$ASK"
  $G run applog host.log | grep -E "ask" | tail -5
done
[ "${LAG:-1}" = 0 ] && { $G run svc stop; exit 0; }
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
