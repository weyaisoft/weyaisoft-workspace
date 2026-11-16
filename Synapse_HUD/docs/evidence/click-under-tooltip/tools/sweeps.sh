#!/usr/bin/env bash
# sweeps.sh: the stop rule's hardware presses on the tooltip-window build (sweep.sh each), one file per key in data/.
# Edit at 0.30 to 0.46 s, 10 each; then 0.38 and 0.42 s, 10 each, on Programs' Paint key (undone by closing Paint), the
# Notifications eye key (pressed again to show everything), and Control's leftmost (Docks) and rightmost (Settings)
# keys (each pressed again to shut what it opened).
set -u
cd "$(dirname "$0")"
export VM=${VM:-synhud-tipwin} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
mkdir -p data
bash sweep.sh data/edit.txt 604:50 604:98 "pressed hud.control.edit" "270 25 470 75" 10 0.30 0.34 0.38 0.42 0.46
timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "Stop-Process -Name mspaint -Force -ErrorAction SilentlyContinue" </dev/null >/dev/null; sleep 1
bash sweep.sh data/prog.txt 678:670 kill:mspaint "pressed hud.programs.paint" "100 250 900 600" 10 0.38 0.42
bash sweep.sh data/eye.txt 292:50 292:50 "pressed hud.notifications.hide" "500 25 700 75" 10 0.38 0.42
bash sweep.sh data/docks.txt 526:50 526:50 "pressed hud.control.docks" "520 110 880 300" 10 0.38 0.42
bash sweep.sh data/settings.txt 1229:50 1229:50 "pressed hud.control.settings" "400 300 800 500" 10 0.38 0.42
echo sweeps done
