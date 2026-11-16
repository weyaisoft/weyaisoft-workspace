#!/usr/bin/env bash
# runs.sh [SEQ...]: the crash recovery edge-case sequences on the build in the guest (VM=<fork>), each step followed by
# hud_service.py status and the process list (edge.py ps). Sequences: launcher (item 1), watcher (the watcher killed),
# startwait (item 2), children (item 3). Run on linux-host in the pack folder, after fork.sh and fresh.sh; edge.py at
# C:/hud/edge.py. Each sequence ends with edge.py reset, so the next starts from no HUD.
set -u
export VM=${VM:?VM=<fork name>} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
E() { timeout 200 cua sb exec -i $VM -- C:/hud/app/.venv/Scripts/python.exe C:/hud/edge.py "$@" </dev/null | tr -d '\r'; }
S() {  # hud_service.py run straight from the guest's venv, so its exit code comes back
  echo "\$ hud_service.py $1"
  timeout 200 cua sb exec -i $VM -- C:/hud/app/.venv/Scripts/python.exe C:/hud/app/scripts/hud_service.py "$1" \
    </dev/null | tr -d '\r'
  echo "  (exit ${PIPESTATUS[0]})"
}
H() { echo; echo "== $(date +%H:%M:%S) $* (host load $(cut -d' ' -f1-3 /proc/loadavg))"; }
LOG() { echo "service.log, last $1 lines:"; ./g.sh run applog service.log | tr -d '\r' | tail -n "$1" | sed 's/^/  /'; }

prep() {  # edge.py into the guest, then no HUD running (fresh.sh started one)
  ./g.sh push edge.py C:/hud/edge.py >/dev/null; E reset
}

launcher() {
  H "item 1: kill the HUD's venv launcher, not the HUD"
  S start; E ps
  E kill hud-launcher; sleep 12
  S status; E ps; LOG 3
  H "item 1: then kill the HUD itself"
  E kill hud; sleep 25
  S status; E ps; LOG 3
  E reset
}

watcher() {
  H "the watcher killed"
  S start; E ps
  E kill watcher; sleep 12
  S status; E ps
  H "the watcher killed: then kill the HUD"
  E kill hud; sleep 25
  S status; E ps; LOG 3
  E reset
}

startwait() {
  H "item 2: restart_wait_s 40, kill the HUD, start while the watcher waits"
  E cfg restart_wait_s 40
  S start; E kill hud
  t0=$(date +%s); S start; echo "  start took $(( $(date +%s) - t0 )) s"
  S status; E ps; LOG 2
  E cfg restart_wait_s 1
  S stop; E reset
}

children() {
  H "item 3: services the HUD started (edgedemo answers at once, edgeslow only after 120 s), then kill the HUD"
  S start; sleep 3; E ps
  E kill hud; sleep 40
  S status; E ps; LOG 3
  H "item 3: a clean stop"
  S stop; sleep 5; E ps
  E reset
}

vmtests() {  # VMTESTS (named tests that start a real HUD and watcher) from tests.zip, run here, not on the owner's PC
  H "named tests in the guest: $VMTESTS"
  ./g.sh push tests.zip C:/hud/tests.zip >/dev/null
  timeout 900 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "Expand-Archive -Force C:/hud/tests.zip \
    -DestinationPath C:/hud/app; Set-Location C:/hud/app; & C:/hud/app/.venv/Scripts/python.exe -m unittest -f -v \
    $VMTESTS 2>&1; exit \$LASTEXITCODE" </dev/null | tr -d '\r'
  echo "  (exit ${PIPESTATUS[0]})"
}

for s in "${@:-prep launcher watcher startwait children}"; do for t in $s; do $t; done; done
