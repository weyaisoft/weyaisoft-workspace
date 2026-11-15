#!/usr/bin/env bash
# Review B loop 3 (IMP-0010, A's T7): a real click the page has already had never counts for a later made-up one.
# Run on linux-host in the VM folder at 100% after the guest set-up steps (README) and `./g.sh push meddle.py
# C:/hud/meddle.py`. Coordinates: the seeded layout on the 1280x800 screen (Control 878-1264 x 16-60, Edit at 938,38;
# Edit moved into the click-through test dock shows at 445,402).
#  S2: a hardware press on Control's empty left edge, let go on Edit (the page gets no click on Edit), and another
#      program clicks there with mouse_event the moment it is let go: Edit must not run.
#  S3: Edit moved into the click-through dock; a hardware click on it goes through to ClickTarget, and another program
#      posts a click straight to that dock's page there (no raw input): Edit must not run.
# Usage: bash presses.sh VMNAME
VM=${1:?vm name}
G=./g.sh
step() { echo; echo "== $*"; }
log() { $G run applog host.log | grep -E "ignored|pressed|chose" | tail -"${1:-2}"; }
fresh() {
  $G run svc stop >/dev/null
  timeout 120 env PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "Remove-Item -Force C:/hud/app/runtime/*, C:/hud/meddle.log -ErrorAction SilentlyContinue" </dev/null >/dev/null
  $G run tokens >/dev/null
  $G run svc start
  sleep 10
}
step "S2: press on Control's empty edge, let go on Edit; another program clicks there at once"
fresh
$G run meddle click
python3 qclick.py "$VM" 881 38 --to 938 38
sleep 3
$G run log meddle.log | tail -1
log 1
$G shot b3-s2
step "S3: a hardware click through the click-through dock's Edit; another program posts a click to that dock's page"
fresh
$G run agent owner move "node=hud.control.edit,parent_id=hud.test.ct" | cut -c1-90
sleep 3
$G run meddle post hud.test.ct
python3 qclick.py "$VM" 445 402
sleep 3
$G run log meddle.log | tail -1
$G run log clicks.log | tail -1
log 1
$G shot b3-s3
$G run svc stop
