#!/usr/bin/env bash
# ov.sh setup|start|stop VM: Synapse_Overlay (git archive of 4323ca0, ov.zip) in the guest at C:/ov with its own .venv
# from its requirements.txt, started and stopped with its own scripts/overlay_service.py, as the overlay-better run did.
set -u
VM=$2
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
x() { timeout 900 cua sb exec -i "$VM" -- powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$1" </dev/null; }
case $1 in
  setup)
    timeout 300 cua sb cp ov.zip "$VM:C:/hud/ov.zip" </dev/null
    x 'Remove-Item -Recurse -Force C:/ov -ErrorAction SilentlyContinue; Expand-Archive -Force C:/hud/ov.zip -DestinationPath C:/ov; & python -m venv C:/ov/.venv 2>&1 | Select-Object -Last 3; & C:/ov/.venv/Scripts/python.exe -m pip install --disable-pip-version-check -q -r C:/ov/requirements.txt 2>&1 | Select-Object -Last 5; & C:/ov/.venv/Scripts/python.exe -m pip freeze 2>&1 | Select-String -Pattern "pywebview|pythonnet"' ;;
  start) x 'Set-Location C:/ov; & C:/ov/.venv/Scripts/python.exe scripts/overlay_service.py start 2>&1' ;;
  stop) x 'Set-Location C:/ov; & C:/ov/.venv/Scripts/python.exe scripts/overlay_service.py stop 2>&1' ;;
esac
