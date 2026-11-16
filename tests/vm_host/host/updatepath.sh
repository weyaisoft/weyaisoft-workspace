#!/usr/bin/env bash
# Press to screen change for the update-path rows (docs/evidence/update-path/README.md): each row N times with
# qtime.py, the screen put back between repeats. Run on linux-host in the VM folder with the program under test running
# in the VM and nothing else of it open (no menu, Settings shut, everything shown, Paint not running).
# Usage: bash updatepath.sh VMNAME LABEL ROWS.tsv [N]
#   ROWS.tsv: one row per line, tab separated: name, click "X Y", region "X0 Y0 X1 Y1", options for qtime.py (or -),
#   and how to put it back: "click X Y", "esc-click X Y" (a click on the desktop), or "kill EXE" (ended in the guest).
# Lines go to runs/LABEL.jsonl.
set -u
VM=${1:?vm}; LABEL=${2:?label}; ROWS=${3:?rows file}; N=${4:-10}
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
mkdir -p runs
OUT=runs/$LABEL.jsonl
: > "$OUT"
AWAY="1100 500"
while IFS=$'\t' read -r name click region opts back; do
  [ -z "$name" ] && continue
  case "$name" in \#*) continue ;; esac
  [ "$opts" = "-" ] && opts=""
  for i in $(seq 1 "$N"); do
    # shellcheck disable=SC2086
    python3 qtime.py "$VM" $click --region $region --away $AWAY --wait "${WAIT:-4}" --label "$name" $opts >> "$OUT"
    sleep 0.5
    case "$back" in
      click*) python3 qclick.py "$VM" ${back#click } >/dev/null; python3 qclick.py "$VM" $AWAY --move >/dev/null ;;
      kill*) timeout 120 cua sb exec -i "$VM" -- cmd.exe /c "taskkill /im ${back#kill } /f" </dev/null >/dev/null 2>&1 ;;
    esac
    sleep "${SETTLE:-1.5}"
  done
  tail -n "$N" "$OUT" | python3 -c "
import json, statistics, sys
rows = [json.loads(l) for l in sys.stdin]
f = [r['first_ms'] for r in rows if r['first_ms'] is not None]
g = [r['final_ms'] for r in rows if r['final_ms'] is not None]
print('$name', 'first median', statistics.median(f) if f else None, 'final median', statistics.median(g) if g else None,
      'misses', len(rows) - len(f), 'spacing', round(statistics.mean(r['spacing_ms'] for r in rows), 1))"
done < "$ROWS"
