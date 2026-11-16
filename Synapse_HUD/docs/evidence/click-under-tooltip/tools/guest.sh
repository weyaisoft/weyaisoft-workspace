#!/usr/bin/env bash
# guest.sh probe|unprobe|ps1 CMD: VM-only page probe in or out of the guest's hud.js (HUD restarted), or one PowerShell line.
set -u
export VM=synhud-clicktip PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
ps() { timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "$1" </dev/null; }
case $1 in
  probe)
    ./g.sh run svc stop | tail -1
    ./g.sh push probe.js C:/hud/probe.js
    ps "if (!(Test-Path C:/hud/hud.js.orig)) { Copy-Item C:/hud/app/synapse_hud/pages/hud.js C:/hud/hud.js.orig }; Copy-Item C:/hud/hud.js.orig C:/hud/app/synapse_hud/pages/hud.js; Get-Content C:/hud/probe.js | Add-Content C:/hud/app/synapse_hud/pages/hud.js; 'probe in'"
    ./g.sh run svc start | tail -1; sleep 12 ;;
  unprobe)
    ./g.sh run svc stop | tail -1
    ps "Copy-Item C:/hud/hud.js.orig C:/hud/app/synapse_hud/pages/hud.js; 'probe out'"
    ./g.sh run svc start | tail -1; sleep 12 ;;
  ps1) ps "$2" ;;
esac
