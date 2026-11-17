#!/usr/bin/env bash
# menurects.sh OUT NAME:HOW:X:Y... : with rectwatch.py (click-under-tooltip/tools) logging every HUD window's rect in
# the guest, open each menu with hardware input through QEMU (HOW: click = left press on the key that opens it, rclick =
# a right-click on a key), take a QEMU screendump while it shows (shots/menu-NAME.png), then shut it with a hardware
# click on the desktop. The watcher's log comes back as OUT. Runs on linux-host beside fork.sh's tools.
set -u
export VM=${VM:-synhud-menuwin} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
OUT=$1; shift
ps() { timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "$1" </dev/null; }
./g.sh push rectwatch.py C:/hud/rectwatch.py >/dev/null
mkdir -p shots
secs=$(( $# * 9 + 8 )); t0=$(date +%s)
ps "Start-Process -WindowStyle Hidden C:/hud/app/.venv/Scripts/pythonw.exe -ArgumentList 'C:/hud/rectwatch.py','$secs','C:/hud/rects.log'; 'watching'"
python3 qclick.py $VM 30 450 --move >/dev/null; sleep 2
for k in "$@"; do
  IFS=: read -r name how x y <<<"$k"
  echo "$(( $(date +%s) - t0 )) s: $name ($how $x $y)"
  if [ "$how" = rclick ]; then python3 qclick.py $VM $x $y --right >/dev/null; else python3 qclick.py $VM $x $y >/dev/null; fi
  sleep 2.5
  python3 qshot.py $VM shots/menu-$name.png >/dev/null
  python3 qclick.py $VM 30 450 >/dev/null; sleep 2.5
done
sleep $(( t0 + secs + 2 - $(date +%s) ))
./g.sh pull C:/hud/rects.log "$OUT" >/dev/null
cat "$OUT"
