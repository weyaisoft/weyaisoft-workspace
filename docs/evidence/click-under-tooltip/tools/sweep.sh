#!/usr/bin/env bash
# sweep.sh OUT KEY_XY UNDO_XY LOGPAT REG ROUNDS PRE... : hardware presses on one key at each press time (qwatch --pre),
# ROUNDS rounds interleaved. Before each press the pointer rests on the desktop 1.2 s. Acted = a new host.log line
# matching LOGPAT. If acted and UNDO_XY is not "-", a hardware click there undoes it (kill:NAME: that process is
# closed in the guest instead). One line per press in OUT.
set -u
export VM=${VM:-synhud-clicktip} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
OUT=$1; KEY=$2; UNDO=$3; PAT=$4; REG=$5; ROUNDS=$6; shift 6
cnt() { ./g.sh run applog host.log | grep -c -- "$PAT"; }
n0=$(cnt)
for r in $(seq 1 $ROUNDS); do
  for p in "$@"; do
    python3 qclick.py $VM 30 450 --move >/dev/null; sleep 1.2
    j=$(python3 qwatch.py $VM $REG click:$KEY --pre $p --for 1.5)
    sleep 1.5
    n1=$(cnt); acted=$((n1 - n0)); n0=$n1
    scr=$(echo "$j" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["first_ms"],d.get("release_ms"))')
    echo "pre $p round $r: acted $acted (screen first change, release ms: $scr) load $(cut -d' ' -f1 /proc/loadavg)" | tee -a $OUT
    if [ $acted -gt 0 ] && [ "${UNDO#kill:}" != "$UNDO" ]; then
      timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "Stop-Process -Name ${UNDO#kill:} -Force -ErrorAction SilentlyContinue" </dev/null >/dev/null; sleep 1.5
    elif [ $acted -gt 0 ] && [ "$UNDO" != "-" ]; then
      python3 qclick.py $VM ${UNDO/:/ } >/dev/null; sleep 1.5; u=$(cnt); [ $u -gt $n0 ] || echo "  UNDO NOT SEEN" | tee -a $OUT; n0=$u
    fi
  done
done
./g.sh run applog host.log > $OUT.host.log
