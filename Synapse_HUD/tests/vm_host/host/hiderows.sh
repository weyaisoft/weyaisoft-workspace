#!/usr/bin/env bash
# Dock sizes and Hide everything, press by press, on whichever of the HUD or Synapse_Overlay is running in the fork
# (update-path evidence). For each step: a QEMU screendump and every visible python window's rect in device pixels
# (C:/hud/winrects.py, per-monitor DPI aware). After each press the pointer rests on the key for its tooltip.
# Usage: bash hiderows.sh VMNAME PREFIX HIDEX HIDEY SHOWX SHOWY   (the key's place before and after the first press)
set -u
VM=${1:?vm}; P=${2:?prefix}; HX=$3; HY=$4; SX=$5; SY=$6
export VM PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
AWAY="1100 500"
s() { python3 qshot.py "$VM" "shots/$P-$1.png" >/dev/null; echo "shot $P-$1"; }
rects() { timeout 60 cua sb exec -i "$VM" -- C:/hud/app/.venv/Scripts/python.exe C:/hud/winrects.py </dev/null; }
press() { python3 qclick.py "$VM" "$1" "$2" >/dev/null; python3 qclick.py "$VM" $AWAY --move >/dev/null; }
rest() { python3 qclick.py "$VM" "$1" "$2" --move >/dev/null; sleep 2.5; s "$3"; python3 qclick.py "$VM" $AWAY --move >/dev/null; sleep 1; }
echo "== 0 at rest"; s h0; rects
rest "$HX" "$HY" h0-tip
for n in 1 2; do
  echo "== press $((2*n-1)): Hide everything"; press "$HX" "$HY"; sleep 2; s h$((2*n-1)); rects
  rest "$SX" "$SY" h$((2*n-1))-tip
  echo "== press $((2*n)): Show everything"; press "$SX" "$SY"; sleep 2; s h$((2*n)); rects
  rest "$HX" "$HY" h$((2*n))-tip
done
