#!/usr/bin/env bash
# flash.sh VM LABEL N X Y: N presses of the program key at X,Y, each recorded frame by frame (qframes.py) into
# fr/LABEL-i, with the program (PROC, default mspaint) ended in the guest between presses, as trace.sh does. Runs on linux-host in the
# pack folder. Region: the Programs dock (490,638 300x66 at 150%) with a margin; dock box: its background between keys.
set -u
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
VM=$1 LABEL=$2 N=${3:-5} X=${4:-678} Y=${5:-670}
timeout 120 cua sb exec -i "$VM" -- cmd.exe /c "taskkill /im ${PROC:-mspaint}.exe /f" </dev/null >/dev/null 2>&1; sleep 2
for i in $(seq 1 "$N"); do
  python3 qframes.py "$VM" "$X" "$Y" --region ${REGION:-480 630 800 712} --dock 545 690 575 700 --out "fr/$LABEL-$i" \
    --label "$LABEL-$i" --wait "${WAIT:-1.2}"
  sleep 0.5
  timeout 120 cua sb exec -i "$VM" -- cmd.exe /c "taskkill /im ${PROC:-mspaint}.exe /f" </dev/null >/dev/null 2>&1
  sleep 2
done
