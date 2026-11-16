#!/usr/bin/env bash
# hidetime.sh VM LABEL N HX HY SX SY: Hide everything then Show everything, N times, each timed black-box by qwatch.py
# (docs/evidence/overlay-better/tools; copy it beside this) on the control dock's region, as the overlay-better audit
# timed them: hardware click 0.2 s after the pointer arrives, "done" = the first frame matching the screen 1.5 s after
# the press. HX HY is the Hide key, SX SY where the Show key is after hiding. One JSON line per run in res/LABEL.jsonl.
set -u
VM=${1:?vm}; L=${2:?label}; N=${3:?repeats}; HX=$4; HY=$5; SX=$6; SY=$7
cd "$(dirname "$0")" || exit 1
mkdir -p res
REG="680 15 1260 85"
r() {
  local what=$1 x=$2 y=$3 out
  out=$(python3 qwatch.py "$VM" $REG "click:$x:$y" --final 1.5 --pre 0.2)
  echo "{\"label\":\"$L\",\"what\":\"$what\",\"load\":\"$(cut -d' ' -f1 /proc/loadavg)\",\"r\":$out}" >> "res/$L.jsonl"
  echo "$what $(echo "$out" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["first_ms"], d["done_ms"])')"
}
for _ in $(seq 1 "$N"); do
  r hide "$HX" "$HY"; sleep 1.2
  r show "$SX" "$SY"; sleep 1.2
done
