#!/usr/bin/env bash
# IMP-0010 VM proof helpers on linux-host. g.sh run STEP [A B C D] - run a guest step (C:/hud/ps/run.ps1)
#                                        g.sh shot LABEL          - paired cua (in-guest) + QEMU (ground truth) screenshots
#                                        g.sh push FILE GUESTPATH | g.sh pull GUESTPATH FILE
set -u
VM=${VM:-synhud-imp10}  # VM=NAME for another proof run's own VM
D=$(pwd)
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
case "$1" in
  run) shift; timeout 600 cua sb exec -i $VM -- powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:/hud/ps/run.ps1 "$@" </dev/null ;;
  shot)
    mkdir -p $D/shots
    timeout 120 cua sb screenshot $VM -o $D/shots/$2-cua.png </dev/null >/dev/null
    python3 $D/qshot.py $VM $D/shots/$2-qemu.png ;;
  push) timeout 300 cua sb cp "$2" "$VM:$3" </dev/null ;;
  pull) timeout 300 cua sb cp "$VM:$2" "$3" </dev/null ;;
esac
