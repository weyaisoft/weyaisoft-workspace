#!/usr/bin/env bash
# hover.sh NAME:X:Y... : with rectwatch.py logging every HUD window's rect in the guest, rest the pointer on the
# desktop, then on each key for 2 s (a QEMU screendump while its tooltip shows), then on the desktop again. The
# watcher's log comes back as rects.log; the screendumps are shots/tip-NAME.png.
set -u
export VM=${VM:-synhud-tipwin} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
ps() { timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "$1" </dev/null; }
./g.sh push rectwatch.py C:/hud/rectwatch.py >/dev/null
secs=$(( $# * 8 + 8 )); t0=$(date +%s)
ps "Start-Process -WindowStyle Hidden C:/hud/app/.venv/Scripts/pythonw.exe -ArgumentList 'C:/hud/rectwatch.py','$secs','C:/hud/rects.log'; 'watching'"
python3 qclick.py $VM 30 450 --move >/dev/null; sleep 2
for k in "$@"; do
  IFS=: read -r name x y <<<"$k"
  python3 qclick.py $VM $x $y --move >/dev/null; sleep 2
  python3 qshot.py $VM shots/tip-$name.png >/dev/null
  python3 qclick.py $VM 30 450 --move >/dev/null; sleep 2
done
sleep $(( t0 + secs + 2 - $(date +%s) ))
./g.sh pull C:/hud/rects.log rects.log >/dev/null
cat rects.log
