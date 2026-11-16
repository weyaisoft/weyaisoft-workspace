#!/usr/bin/env bash
# pages.sh APP: kill each WebView2 renderer (page process) of the app in turn, watching the whole screen 12 s after
# each (changed frames under res/page-APP-PID/); a screenshot after each. Restarts the app at the end.
set -u
APP=$1
python3 qclick.py synhud-ob 930 150 --move >/dev/null; sleep 2
for pid in $(bash app.sh ps x | grep -- '--type=renderer' | cut -d' ' -f1); do
  d=res/page-$APP-$pid; rm -rf $d
  out=$(python3 qwatch.py synhud-ob 0 0 1280 740 none --for 12 --settle 999999 --dump $d --run "bash app.sh kill $pid")
  python3 qshot.py synhud-ob shots/page-$APP-$pid.png >/dev/null
  echo "{\"app\":\"$APP\",\"label\":\"fail_page\",\"pid\":$pid,\"r\":$out}" >> res/$APP.jsonl
  echo "page $pid: $(echo "$out" | python3 -c 'import json,sys; d=json.load(sys.stdin); print([(f[0], f[2]) for f in d["trace"] if f[2] > 300][:8])')"
done
bash app.sh stop $APP >/dev/null; sleep 3; bash app.sh start $APP >/dev/null; sleep 10
