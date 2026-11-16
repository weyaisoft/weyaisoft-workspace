#!/usr/bin/env bash
# cam.sh install | on N | off N | log  (on linux-host, in the pack folder, with this folder's vmcamera.py/.pth beside
# it): the VM-only test cameras of vmcamera.py in the fork's venv. install puts vmcamera.py and vmcamera.pth in the
# venv's site-packages (the HUD reads them at its next start); on/off plugs test camera N (1 or 2) in or out; log
# prints the HUD's cameras.log and any stand-in error. Never on the owner's PC.
set -eu
cd "$(dirname "$0")"
VM=${VM:-synhud-cameras}
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
X() { timeout 120 cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "$1" </dev/null; }
SP=C:/hud/app/.venv/Lib/site-packages
case "$1" in
  install)
    timeout 120 cua sb cp vmcamera.py "$VM:$SP/vmcamera.py" </dev/null
    timeout 120 cua sb cp vmcamera.pth "$VM:$SP/vmcamera.pth" </dev/null
    X "New-Item -ItemType Directory -Force C:/hud/vmcam | Out-Null; 'installed'" ;;
  on) X "New-Item -ItemType File -Force C:/hud/vmcam/$2.on | Out-Null; 'camera $2 plugged in'" ;;
  off) X "Remove-Item -Force C:/hud/vmcam/$2.on -ErrorAction SilentlyContinue; 'camera $2 unplugged'" ;;
  log) X "Get-Content C:/hud/app/runtime/cameras.log -ErrorAction SilentlyContinue; Get-Content C:/hud/vmcam/vmcamera.err -ErrorAction SilentlyContinue; 'end'" ;;
esac
