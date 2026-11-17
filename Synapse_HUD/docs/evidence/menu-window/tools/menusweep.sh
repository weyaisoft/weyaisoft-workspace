#!/usr/bin/env bash
# menusweep.sh OUT FIRST SECOND LOGPAT UNDO ROUNDS GAP... : a menu opened by a hardware click (FIRST, B:X:Y, B left or
# right), then a second hardware click (SECOND, B:X:Y) GAP seconds after the first press (qpair.py), ROUNDS rounds with
# the gaps interleaved. Before each pair the pointer rests on the desktop 1.2 s. Acted = the HUD's host.log gained a
# line matching LOGPAT (a right-click logs no press).
# UNDO: kill:NAME closes that process in the guest after a press that acted; then a hardware click on the desktop
# shuts the menu. One line per pair in OUT. Runs on linux-host beside fork.sh's tools (g.sh, qclick.py).
set -u
export VM=${VM:-synhud-menuwin} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
OUT=$1; FIRST=$2; SECOND=$3; PAT=$4; UNDO=$5; ROUNDS=$6; shift 6
cnt() { ./g.sh run applog host.log | grep -c -- "$1"; }
IFS=: read -r b1 x1 y1 <<<"$FIRST"; IFS=: read -r b2 x2 y2 <<<"$SECOND"
n0=$(cnt "$PAT"); i0=$(cnt " ignored")
for r in $(seq 1 $ROUNDS); do
  for g in "$@"; do
    python3 qclick.py $VM 30 450 --move >/dev/null; sleep 1.2
    j=$(python3 qpair.py $VM $x1 $y1 $b1 $x2 $y2 $b2 $g)
    sleep 1.5
    n1=$(cnt "$PAT"); i1=$(cnt " ignored"); acted=$((n1 - n0)); ign=$((i1 - i0)); n0=$n1; i0=$i1
    echo "gap $g round $r: acted $acted ignored $ign ($j) load $(cut -d' ' -f1 /proc/loadavg)" | tee -a $OUT
    if [ $acted -gt 0 ] && [ "${UNDO#kill:}" != "$UNDO" ]; then
      timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "Stop-Process -Name ${UNDO#kill:} -Force -ErrorAction SilentlyContinue" </dev/null >/dev/null
    fi
    python3 qclick.py $VM 30 450 >/dev/null; sleep 1.2
  done
done
./g.sh run applog host.log > $OUT.host.log
