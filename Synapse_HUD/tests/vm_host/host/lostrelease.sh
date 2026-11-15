#!/usr/bin/env bash
# Review A loop 3 (IMP-0010): run on linux-host in the VM folder after the guest set-up steps (README). A hardware drag
# of the Programs bar in edit mode whose release the HUD never sees: Ctrl+Alt+Del (the secure desktop, as the lock
# screen) or Alt+Tab with the button down, let go there, then the pointer moves with no button held. The dock must
# stop where the hand left it and not follow afterwards. Usage: bash lostrelease.sh VMNAME
VM=${1:?vm name}
G=./g.sh
step() { echo; echo "== $*"; }
log() { $G run applog host.log | grep -E "ignored|pressed|moved by|raw mouse" | tail -"${1:-3}"; }
bar() { $G run huds | grep "'Synapse HUD hud.programs'" | grep -o 'rect=([-0-9]*,[-0-9]*' | tr -d 'rect=(' | awk -F, '{print $1+20, $2+16}'; }
step "fresh start; a hardware click on Edit"
$G run svc stop >/dev/null
timeout 120 env PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "Remove-Item -Force C:/hud/app/runtime/* -ErrorAction SilentlyContinue" </dev/null >/dev/null
$G run tokens >/dev/null
$G run svc start
sleep 9
python3 qclick.py "$VM" 938 38
sleep 2
log 2
for keys in ctrl-alt-delete alt-tab; do
  step "drag by -200,-100 with $keys while held; let go there; then the pointer moves 300 right with no button"
  read -r X Y < <(bar); echo "bar grip at $X,$Y"
  python3 qhold.py "$VM" "$X" "$Y" $((X-200)) $((Y-100)) "$keys" $((X+100)) $((Y-100))
  sleep 2
  log 1
  read -r X2 Y2 < <(bar); echo "bar grip now at $X2,$Y2 (moved $((X2-X)),$((Y2-Y)))"
  $G shot a3-lost-$keys
done
$G run svc stop
