#!/usr/bin/env bash
# app.sh start|stop|idle|rtt|ps APP: one guest command in synhud-ob through cua exec, as the project's g.sh runs its
# steps. APP is hud (C:/hud/app) or ov (C:/ov, Synapse_Overlay run as it is with its own start script).
set -u
VM=synhud-ob
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
x() { timeout 300 cua sb exec -i $VM -- powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$1" </dev/null; }
HUD='& C:/hud/app/.venv/Scripts/python.exe C:/hud/app/scripts/hud_service.py'
OV='Set-Location C:/ov; & C:/ov/.venv/Scripts/python.exe scripts/overlay_service.py'
case "$1 ${2:-}" in
  "start hud") x "$HUD start" ;;
  "stop hud") x "$HUD stop" ;;
  "start ov") x "$OV start" ;;
  "stop ov") x "$OV stop" ;;
  "idle hud"|"idle ov") x "& C:/hud/idle.ps1 -App $2 -Secs ${3:-60}" ;;
  "rtt "*) x "exit 0" ;;
  "kill "*) x "Stop-Process -Id $3 -Force; 'killed $3'" ;;
  "ps "*) x "Get-CimInstance Win32_Process | Where-Object { \$_.Name -like 'python*' -or \$_.Name -like 'msedgewebview2*' } | ForEach-Object { '{0} {1} {2}' -f \$_.ProcessId, \$_.ParentProcessId, (\$_.CommandLine -replace '\\s+--(?!type)[^ ]+','').Substring(0, [math]::Min(160, (\$_.CommandLine -replace '\\s+--(?!type)[^ ]+','').Length)) }" ;;
esac
