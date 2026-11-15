#!/usr/bin/env bash
# fork.sh NAME: a ready Windows VM named NAME, forked from the stopped base VM synhud-win150 (bake.sh).
# Run on linux-host in the folder pack.sh filled. The fork is a copy-on-write disk fork that boots straight to the
# desktop at 150% with text size 110, WebView2 and the HUD's packages in C:/hud/app/.venv, and no HUD build. This then
# pushes this folder's guest tools (they may be newer than the base's) and starts the click target, Notepad, the
# layout and the foreground logger. Next: VM=NAME bash fresh.sh app.zip LABEL. Delete it with `cua sb rm -f NAME`;
# never start or delete synhud-win150 itself (every fork's disk is built on it).
set -eu
NAME=${1:?fork name}
BASE=${BASE:-synhud-win150}
cd "$(dirname "$0")"
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off VM=$NAME
cua sb info "$BASE" </dev/null 2>/dev/null | grep -q 'Status: *stopped' ||
  { echo "no stopped base VM $BASE: run bake.sh (README)"; exit 1; }
t0=$(date +%s.%N)
cua sb fork "$BASE" "$NAME" </dev/null
t1=$(date +%s.%N)
for f in ps/*.ps1; do ./g.sh push $f C:/hud/$f >/dev/null; done
for f in *.py; do case $f in q*.py) ;; *) ./g.sh push $f C:/hud/$f >/dev/null ;; esac; done
for s in minconsoles target notepad layout fg dpi; do ./g.sh run $s; done
echo "fork $NAME: forked and booted in $(echo "$t1 - $t0" | bc) s, ready in $(echo "$(date +%s.%N) - $t0" | bc) s"
