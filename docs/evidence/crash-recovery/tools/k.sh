#!/usr/bin/env bash
# k.sh PID: kill one guest process (Stop-Process -Force, as the audit's fail.sh did).
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
timeout 120 cua sb exec -i ${VM:-synhud-crash} -- powershell.exe -NoProfile -Command "Stop-Process -Id $1 -Force; 'killed $1'" </dev/null
