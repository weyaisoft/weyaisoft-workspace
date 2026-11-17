#!/usr/bin/env bash
# final.sh VM ROUNDS N: Edit and the program key (Paint at its default place, and Paint kept clear of every key) for
# HUD main (main.zip), HUD branch (branch-final.zip) and Synapse_Overlay (C:/ov), one app at a time, in ROUNDS rounds of
# N repeats per row, so a change in linux-host's load falls on all three. The HUD starts fresh each round (fresh.sh); its
# Paint key's place is read from the Programs fill line in host.log. Lines go to runs/final-APP-rR-ROW.jsonl, linux-host's
# load average before each row to runs/final.load.
set -u
VM=$1; ROUNDS=${2:-2}; N=${3:-5}
export VM PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
: > runs/final.load
row() {  # app round name row-line
  printf '%s\n' "$4" > rows-one.tsv
  echo "$1 r$2 $3: $(cut -d' ' -f1-3 /proc/loadavg)" >> runs/final.load
  bash updatepath.sh "$VM" "final-$1-r$2-$3" rows-one.tsv "$N"
}
for r in $(seq 1 "$ROUNDS"); do
  for app in main branch overlay; do
    bash trace.sh "$VM" 1 1 1 1 2 2 1 >/dev/null 2>&1  # Paint ended (a no-op click, then taskkill)
    if [ "$app" = overlay ]; then
      ./g.sh run svc stop >/dev/null 2>&1; bash ov.sh start "$VM" >/dev/null 2>&1; sleep 20
      E=$'edit\t604 50\t560 622 880 655\t-\tclick 604 98'
      P=$'program\t33 32\t13 12 53 52\t-\tkill mspaint.exe'
    else
      bash ov.sh stop "$VM" >/dev/null 2>&1
      zip=main.zip; [ "$app" = branch ] && zip=branch-final.zip
      timeout 400 bash fresh.sh "$zip" "final-$app-r$r" >/dev/null 2>&1
      sleep 3
      idx=$(./g.sh run applog host.log | grep -o "fill: done {'added': \[.*\]" | tail -1 | python3 -c "
import ast, sys; s = sys.stdin.read(); print(ast.literal_eval(s[s.index('['):s.rindex(']') + 1]).index('Paint'))")
      x=$(( 523 + (idx + 1) * 155 / 2 ))
      echo "$app r$r: Paint key at $x,670" >> runs/final.load
      E=$'edit\t604 50\t500 597 780 632\t-\tclick 604 98'
      P="program"$'\t'"$x 670"$'\t'"$((x - 18)) 652 $((x + 19)) 690"$'\t-\tkill mspaint.exe'
    fi
    python3 qclick.py "$VM" 1100 500 --move >/dev/null; sleep 1
    row "$app" "$r" edit "$E"
    bash paintpos.sh "$VM" default >/dev/null
    row "$app" "$r" program "$P"
    bash paintpos.sh "$VM" clear >/dev/null
    row "$app" "$r" program-clear "$P"
  done
done
./g.sh run svc stop >/dev/null 2>&1; bash ov.sh stop "$VM" >/dev/null 2>&1
