#!/usr/bin/env bash
# lights.sh install | probe ARGS... (on linux-host, in the pack folder, with lightsprobe.py and openrgb-debug.json
# beside it): a lighting route the Lights VM proof can list and paint. Never on the owner's PC.
#   install: downloads OpenRGB 1.1's Windows 64-bit portable zip from its official release (codeberg.org, the link on
#            openrgb.org/releases.html) into ./openrgb-dl, checks OpenRGB.exe against the SHA-256 the HUD pins
#            (synapse_hud/core/lighting/openrgb-detectors.json), puts it in the fork as the bundled copy
#            (C:/hud/app/runtime/tools/OpenRGB_1.1) and gives OpenRGB's config two debug devices (OpenRGB's own
#            "Debug Controllers" detector: a GPU and a keyboard that keep the colours they are sent, no hardware).
#            Run after fresh.sh with the HUD stopped; then `lightsprobe.py detectors "Debug Controllers"`.
#   vcredist: Microsoft's Visual C++ x64 runtime (vcredist.ps1: signature checked), which OpenRGB.exe and cuesdk's DLL
#            need and the Cua Windows image lacks.
#   probe ARGS: runs lightsprobe.py in the guest with the HUD's Python.
set -eu
cd "$(dirname "$0")"
VM=${VM:-synhud-lights}
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
URL=https://codeberg.org/OpenRGB/OpenRGB/releases/download/release_1.1/OpenRGB_1.1_Windows_64_8e16de2.zip
PIN=E26AE71162795A8ABCFB90C05C1572A00BA06CA63B886ACA57392A0138963B1E
X() { timeout 300 cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "$1" </dev/null; }
case "$1" in
  install)
    mkdir -p openrgb-dl
    [ -f openrgb-dl/openrgb.zip ] || curl -fsSL -o openrgb-dl/openrgb.zip "$URL"
    rm -rf openrgb-dl/x && mkdir -p openrgb-dl/x && (cd openrgb-dl/x && unzip -q ../openrgb.zip)
    EXE=$(find openrgb-dl/x -name OpenRGB.exe | head -1)
    SUM=$(sha256sum "$EXE" | cut -d' ' -f1 | tr a-f A-F)
    [ "$SUM" = "$PIN" ] || { echo "OpenRGB.exe $SUM is not the pinned OpenRGB 1.1 $PIN"; exit 1; }
    echo "OpenRGB.exe matches the pin $PIN"
    timeout 300 cua sb cp openrgb-dl/openrgb.zip "$VM:C:/hud/openrgb.zip" </dev/null
    timeout 120 cua sb cp openrgb-debug.json "$VM:C:/hud/openrgb-debug.json" </dev/null
    timeout 120 cua sb cp lightsprobe.py "$VM:C:/hud/lightsprobe.py" </dev/null
    X "\$t='C:/hud/app/runtime/tools'; Remove-Item -Recurse -Force \$t/x,\$t/OpenRGB_1.1 -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force \$t | Out-Null; Expand-Archive -Force C:/hud/openrgb.zip -DestinationPath \$t/x; \$e=Get-ChildItem -Recurse \$t/x -Filter OpenRGB.exe | Select-Object -First 1; Move-Item \$e.Directory.FullName \$t/OpenRGB_1.1; Remove-Item -Recurse -Force \$t/x -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force C:/hud/app/runtime/lighting/openrgb | Out-Null; Copy-Item C:/hud/openrgb-debug.json C:/hud/app/runtime/lighting/openrgb/OpenRGB.json; (Get-FileHash \$t/OpenRGB_1.1/OpenRGB.exe).Hash" ;;
  vcredist)
    timeout 120 cua sb cp vcredist.ps1 "$VM:C:/hud/ps/vcredist.ps1" </dev/null
    timeout 600 cua sb exec -i "$VM" -- powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:/hud/ps/vcredist.ps1 </dev/null ;;
  probe) shift; X "& C:/hud/app/.venv/Scripts/python.exe C:/hud/lightsprobe.py $* 2>&1" ;;
esac
