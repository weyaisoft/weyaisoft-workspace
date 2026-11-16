#!/usr/bin/env bash
# life.sh startup|idle|redraws APP [N]: start-up timing, idle CPU and memory, and visible redraws while idle.
set -u
step=$1; APP=$2; N=${3:-10}
mkdir -p res
case $step in
  rtt)  # How long a guest command takes to come back: the start-up figures carry half of this as their uncertainty.
    for i in $(seq 1 $N); do s=$(date +%s%N); bash app.sh rtt x >/dev/null; e=$(date +%s%N); echo "{\"rtt_ms\": $(( (e - s) / 1000000 ))}"; done >> res/rtt.jsonl ;;
  startup)
    for i in $(seq 1 $N); do
      bash app.sh stop $APP >/dev/null; sleep 5
      python3 qclick.py synhud-ob 930 150 --move >/dev/null; sleep 1
      out=$(python3 qwatch.py synhud-ob 255 15 1265 85 none --final 25 --run "bash app.sh start $APP")
      echo "{\"app\":\"$APP\",\"label\":\"startup\",\"load\":\"$(cut -d' ' -f1 /proc/loadavg)\",\"r\":$out}" >> res/$APP.jsonl
      echo "startup $(echo "$out" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["first_ms"], d["done_ms"])')"
      sleep 8
    done ;;
  idle)
    python3 qclick.py synhud-ob 930 150 --move >/dev/null; sleep 20
    for i in $(seq 1 $N); do
      out=$(bash app.sh idle $APP 60 | tail -1)
      echo "{\"app\":\"$APP\",\"label\":\"idle\",\"load\":\"$(cut -d' ' -f1 /proc/loadavg)\",\"r\":$out}" >> res/$APP.jsonl
      echo "idle $out"
    done ;;
  redraws)  # Each region named in REGIONS (label:x0:y0:x1:y1 ...), 60 s each, no input.
    python3 qclick.py synhud-ob 930 150 --move >/dev/null; sleep 5
    for reg in $REGIONS; do
      IFS=: read -r label a b c d <<< "$reg"
      out=$(python3 qwatch.py synhud-ob $a $b $c $d none --for 60 --settle 999999 --thresh 0)
      n=$(echo "$out" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sum(1 for f in d["trace"] if f[2] > 0), len(d["trace"]))')
      echo "{\"app\":\"$APP\",\"label\":\"redraws_$label\",\"load\":\"$(cut -d' ' -f1 /proc/loadavg)\",\"r\":$out}" >> res/$APP.jsonl
      echo "redraws $label: changed frames, frames = $n"
    done ;;
esac
