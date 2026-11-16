#!/usr/bin/env bash
# placement.sh PREFIX EX EY_OFF EY_ON NAME:CX:CY...: for each target, Edit on (hardware click at EX, EY_OFF), drag
# Programs by its title bar so its centre lands near (CX, CY) (guest device px), Edit off (EX, EY_ON), restart the HUD
# on the same database, then Edit on and off again: device rects and a QEMU screendump at each step
# (docs/evidence/dock-placement/). Run on linux-host in the pack folder with VM set.
set -u
export VM=${VM:-synhud-imp10}; P=$1; EX=$2; EY0=$3; EY1=$4; shift 4
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
rects() { timeout 60 cua sb exec -i $VM -- C:/hud/app/.venv/Scripts/python.exe C:/hud/rects.py </dev/null | tail -1; }
prog() { rects | grep -o 'hud.programs: \[[^]]*\]' | grep -o '[-0-9]*' | tr '\n' ' '; }
edit() { python3 qclick.py $VM $EX $1 >/dev/null; sleep 3; }
for t in "$@"; do
  IFS=: read name cx cy <<<"$t"
  echo "== $name (centre to $cx, $cy)"
  edit $EY0
  read x y w h < <(prog); echo "edit on: programs [$x, $y, $w, $h]"
  gx=$((x + 30)); gy=$((y + 12))
  python3 qclick.py $VM $gx $gy --to $((gx + cx - x - w / 2)) $((gy + cy - y - h / 2)); sleep 2
  echo "let go (edit on): $(prog)"
  ./g.sh shot $P-$name-1-dropped >/dev/null
  edit $EY1
  echo "edit off: $(prog)"
  ./g.sh shot $P-$name-2-off >/dev/null
  ./g.sh run applog host.log | grep "hud.programs: moved" | tail -1
  ./g.sh run svc stop >/dev/null; ./g.sh run svc start >/dev/null; sleep 15
  echo "after restart: $(prog)"
  ./g.sh shot $P-$name-3-restart >/dev/null
  edit $EY0
  echo "edit on again: $(prog)"
  ./g.sh shot $P-$name-4-edit >/dev/null
  edit $EY1
done
