#!/usr/bin/env bash
# keyprobe.sh VM: what Raw Input shows for Ctrl+Alt+F9 pressed on QEMU's keyboard, then faked with SendInput in the
# guest (keyprobe.py, fakekeys.py; push both to C:/hud/ first). Prints the probe's log.
set -u
VM=${1:?vm}
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
cd "$(dirname "$0")" || exit 1
PY=C:/hud/app/.venv/Scripts/python.exe
timeout 60 cua sb exec -i "$VM" -- $PY C:/hud/keyprobe.py 14 C:/hud/keyprobe.log </dev/null >/dev/null &
sleep 5
echo "== ctrl-alt-f9 on QEMU's keyboard"; python3 qclick.py "$VM" --keys ctrl-alt-f9 >/dev/null
sleep 3
echo "== 11 12 78 with SendInput"; timeout 30 cua sb exec -i "$VM" -- $PY C:/hud/fakekeys.py 11 12 78 </dev/null | tail -1
wait
timeout 30 cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "Get-Content C:/hud/keyprobe.log" </dev/null
