#!/usr/bin/env bash
# cs.sh LABEL [WAIT] -- ACTION...: hardware input through QEMU (qclick.py), then a QEMU screendump shots/LABEL.png
# and the HUD log's newest lines. ACTION is "X Y" (click), "keys K..." or "none". Stack monitor proof only; run on
# linux-host in the pack folder (tests/vm_host/pack.sh), VM defaults to synhud-monitor.
set -u
cd "$(dirname "$0")"
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
export VM=${VM:-synhud-monitor}
LABEL=$1; WAIT=${2:-1.2}; shift 2; [ "${1:-}" = "--" ] && shift
case "${1:-none}" in
  none) ;;
  keys) shift; python3 qclick.py $VM --keys "$@" ;;
  *) python3 qclick.py $VM "$@" ;;
esac
sleep "$WAIT"
python3 qshot.py $VM shots/$LABEL.png >/dev/null
./g.sh run applog host.log 2>/dev/null | tail -${LOGN:-4}
