#!/usr/bin/env bash
# scr.sh install | tools | start | connect | adb ARGS... | log | screenslog  (on linux-host, in the pack folder, with
# this folder's fakeadbd.py, screenview.py and devices.json beside it): the VM-only stand-in screens for the screens
# service. install pushes them to C:/hud/screens; tools fetches the pinned platform-tools and scrcpy-server into the
# HUD's runtime/tools (scripts/get_screen_tools.py); start runs the stand-in devices hidden; connect runs the real
# `adb connect` to each (as the owner turning on wireless debugging); log prints what each device was told. Never on
# the owner's PC.
set -eu
cd "$(dirname "$0")"
VM=${VM:-synhud-screens}
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
X() { timeout 300 cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "$1" </dev/null; }
PY=C:/hud/app/.venv/Scripts/python.exe
ADB=C:/hud/app/runtime/tools/platform-tools/adb.exe
case "$1" in
  install)
    X "New-Item -ItemType Directory -Force C:/hud/screens | Out-Null; 'folder'"
    for f in fakeadbd.py screenview.py devices.json; do timeout 120 cua sb cp $f "$VM:C:/hud/screens/$f" </dev/null; done
    X "Get-ChildItem C:/hud/screens | Select-Object -ExpandProperty Name" ;;
  tools) X "& $PY C:/hud/app/scripts/get_screen_tools.py --runtime C:/hud/app/runtime 2>&1" ;;
  start) X "Start-Process -WindowStyle Hidden -FilePath ($PY -replace 'python.exe$','pythonw.exe') -ArgumentList 'C:/hud/screens/fakeadbd.py','C:/hud/screens/devices.json'; Start-Sleep 2; Get-Content C:/hud/screens/adbd.log" ;;
  connect) for p in ${2:-5555 5556 5557}; do X "& $ADB connect 127.0.0.1:$p 2>&1"; done; X "& $ADB devices -l 2>&1" ;;
  adb) shift; X "& $ADB $* 2>&1" ;;
  log) X "Get-Content C:/hud/screens/adbd.log -Tail ${2:-40}" ;;
  screenslog) X "Get-Content C:/hud/app/runtime/screens.log -ErrorAction SilentlyContinue; 'end'" ;;
esac
