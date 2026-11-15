#!/usr/bin/env bash
# edges.sh PREFIX EDITX EDITY_OFF EDITY_ON EDGE...: for each edge (bottom left right top), Edit on (hardware click),
# drag Programs by its title bar past that edge (hardware), Edit off; device rects and a QEMU screendump each time.
set -u
export VM=${VM:-synhud-imp10}; P=$1; EX=$2; EY0=$3; EY1=$4; shift 4
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
rects() { timeout 60 cua sb exec -i $VM -- C:/hud/app/.venv/Scripts/python.exe C:/hud/rects.py </dev/null | tail -1; }
prog() { rects | grep -o 'hud.programs: \[[^]]*\]' | grep -o '[-0-9]*' | tr '\n' ' '; }
for edge in "$@"; do
  echo "== $edge"
  python3 qclick.py $VM $EX $EY0 >/dev/null; sleep 2
  read x y w h < <(prog); echo "edit on: programs [$x, $y, $w, $h]"
  gx=$((x + 40)); gy=$((y + 22))
  case $edge in
    bottom) tx=$gx; ty=799 ;; top) tx=$gx; ty=1 ;; left) tx=1; ty=$gy ;; right) tx=1278; ty=$gy ;;
  esac
  python3 qclick.py $VM $gx $gy --to $tx $ty; sleep 2
  echo "dropped (edit mode): $(prog)"
  ./g.sh shot $P-$edge-edit >/dev/null
  python3 qclick.py $VM $EX $EY1 >/dev/null; sleep 3
  echo "edit off: $(rects)"
  ./g.sh shot $P-$edge-off >/dev/null
  ./g.sh run applog host.log | grep "hud.programs: moved" | tail -1
done
