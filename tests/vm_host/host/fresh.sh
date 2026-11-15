#!/usr/bin/env bash
# fresh.sh ZIP LABEL: stop the HUD, put the build ZIP in C:/hud/app (fresh database), start it hidden, screendump.
set -u
export VM=${VM:-synhud-imp10}; G=./g.sh
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
$G run svc stop
timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "Remove-Item -Recurse -Force C:/hud/app/synapse_hud,C:/hud/app/data,C:/hud/app/runtime -ErrorAction SilentlyContinue; 'cleared'" </dev/null | tail -1
$G push "$1" C:/hud/app.zip
$G run unzip
$G run tokens
$G run svc start
sleep 15
$G shot "$2"
$G run applog host.log | grep -E "shown|raw mouse"
