#!/usr/bin/env bash
# fail.sh APP WHAT N: kill one of the app's processes (WHAT renderer: the newest WebView2 renderer; host: the process
# that holds the windows) and watch the whole screen for 25 s (changed frames saved under res/fail-APP-WHAT-i/), then
# take a screenshot, and restart the app for the next repeat.
set -u
APP=$1; WHAT=$2; N=${3:-3}
mkdir -p res shots
for i in $(seq 1 $N); do
  python3 qclick.py synhud-ob 930 150 --move >/dev/null; sleep 3
  list=$(bash app.sh ps x)
  if [ $WHAT = renderer ]; then
    pid=$(echo "$list" | grep -- '--type=renderer' | tail -1 | cut -d' ' -f1)
  elif [ $APP = hud ]; then
    pid=$(echo "$list" | grep 'synapse_hud' | grep -v '\.venv' | head -1 | cut -d' ' -f1)
  else
    pid=$(echo "$list" | grep 'synapse_overlay.host.host' | grep -v '\.venv' | head -1 | cut -d' ' -f1)
  fi
  d=res/fail-$APP-$WHAT-$i; rm -rf $d
  out=$(python3 qwatch.py synhud-ob 0 0 1280 740 none --for 25 --settle 999999 --dump $d --run "bash app.sh kill $pid")
  python3 qshot.py synhud-ob shots/fail-$APP-$WHAT-$i.png >/dev/null
  echo "{\"app\":\"$APP\",\"label\":\"fail_$WHAT\",\"pid\":$pid,\"r\":$out}" >> res/$APP.jsonl
  echo "fail $WHAT pid $pid: changed at $(echo "$out" | python3 -c 'import json,sys; d=json.load(sys.stdin); print([f[0] for f in d["trace"] if f[2] > 3][:12])')"
  bash app.sh stop $APP >/dev/null; sleep 3; bash app.sh start $APP >/dev/null; sleep 10
done
