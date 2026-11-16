#!/usr/bin/env bash
# hidekey.sh VM PREFIX X Y [N]: Hide everything and Show everything, N presses (default 4) by hardware click on one
# spot (X Y, guest screen px), the pointer never moved between presses (hide-key-place evidence). At rest and after
# each press: a QEMU screendump (shots/PREFIX-pN.png) and the HUD's window rects in device px (rects.py, per-monitor
# DPI aware; a put-away window shows at -32000). Push rects.py to C:/hud/rects.py first (fork.sh does).
set -u
VM=${1:?vm}; P=${2:?prefix}; X=${3:?x}; Y=${4:?y}; N=${5:-4}
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
cd "$(dirname "$0")" || exit 1
mkdir -p shots
s() { python3 qshot.py "$VM" "shots/$P-$1.png" >/dev/null; echo "shot $P-$1"; }
rects() { timeout 60 cua sb exec -i "$VM" -- C:/hud/app/.venv/Scripts/python.exe C:/hud/rects.py </dev/null | tail -1; }
python3 qclick.py "$VM" "$X" "$Y" --move >/dev/null
sleep 2
echo "== 0 at rest"; s p0; rects
for i in $(seq 1 "$N"); do
  python3 qclick.py "$VM" "$X" "$Y" >/dev/null
  sleep 2
  echo "== press $i at $X,$Y"; s "p$i"; rects
done
