#!/usr/bin/env bash
# hotkeyreal.sh VM PREFIX: a hotkey counts only while its modifiers are held on a keyboard (PR 249 review A). Hide everything's
# key (Ctrl+Alt+Backspace) and Edit's (Ctrl+Alt+Enter), each pressed twice on QEMU's keyboard (a device in the guest),
# then once faked with SendInput by a program in the guest (fakekeys.py). After each: a QEMU screendump
# (shots/PREFIX-*.png) and the HUD's window rects in device px; at the end the HUD log's hotkey lines.
# Push fakekeys.py and rects.py to C:/hud/ first (fork.sh does), and start the HUD (fresh.sh).
set -u
VM=${1:?vm}; P=${2:?prefix}; export VM  # g.sh (the host.log read) takes the VM from VM.
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
cd "$(dirname "$0")" || exit 1
mkdir -p shots
PY=C:/hud/app/.venv/Scripts/python.exe
s() { python3 qshot.py "$VM" "shots/$P-$1.png" >/dev/null; echo "shot $P-$1"; }
rects() { timeout 60 cua sb exec -i "$VM" -- $PY C:/hud/rects.py </dev/null | tail -1; }
real() { python3 qclick.py "$VM" --keys "$1" >/dev/null && sleep 2 && echo "== $2: $1 on QEMU's keyboard" && s "$2" && rects; }
fake() { echo "== $2: $1 with SendInput in the guest"
         timeout 60 cua sb exec -i "$VM" -- $PY C:/hud/fakekeys.py $1 </dev/null | tail -1; sleep 2; s "$2"; rects; }
echo "== at rest"; s rest; rects
real ctrl-alt-backspace hide1
real ctrl-alt-backspace hide2
fake "11 12 08" hidefake
real ctrl-alt-ret edit1
real ctrl-alt-ret edit2
fake "11 12 0D" editfake
echo "== host.log"
./g.sh run applog host.log | grep -E "hotkey|hotkeys"
