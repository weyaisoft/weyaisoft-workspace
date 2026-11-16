#!/usr/bin/env bash
# item9.sh N: Notifications place (device rect) before, after N sideways drags and back in edit mode, after edit mode
# off, and after a restart of the HUD; QEMU screendumps of each. Hardware input only (qclick/qwatch), as the audit.
set -u
cd "$(dirname "$0")"; . hud.conf; N=${1:-3}; V=synhud-af1
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
R() { timeout 90 cua sb exec -i $V -- C:/hud/app/.venv/Scripts/python.exe C:/hud/rects.py </dev/null | tail -1 | grep -o "hud.notifications: \[[^]]*\]"; }
echo "before: $(R)"; python3 qshot.py $V shots/i9-1-before.png
python3 qclick.py $V $EDIT_ON_XY >/dev/null; sleep 1.5
echo "edit on: $(R)"
for i in $(seq 1 $N); do
  python3 qwatch.py $V $DRAG_REG drag:$DRAG_R --track $DRAG_ROW --for 1.5 --pre 0.2 >/dev/null; sleep 1.2
  echo "drag $i right: $(R)"
  python3 qwatch.py $V $DRAG_REG drag:$DRAG_L --track $DRAG_ROW --for 1.5 --pre 0.2 >/dev/null; sleep 1.2
  echo "drag $i back: $(R)"
done
python3 qclick.py $V $EDIT_OFF_XY >/dev/null; sleep 1.5
echo "edit off: $(R)"; python3 qshot.py $V shots/i9-2-after-drags.png
bash app.sh stop hud >/dev/null; sleep 5; bash app.sh start hud >/dev/null; sleep 20
echo "after restart: $(R)"; python3 qshot.py $V shots/i9-3-after-restart.png
VM=synhud-af1 ./g.sh run applog host.log | grep -E "hud.notifications: moved by"
