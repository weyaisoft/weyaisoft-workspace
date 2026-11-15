#!/usr/bin/env bash
# bake.sh: build the stopped Windows VM synhud-win150 that every HUD proof forks from (fork.sh).
# Run on linux-host in the folder pack.sh filled, only when `cua sb ls` does not list synhud-win150.
# It holds everything the guest set-up does except a HUD build and the running windows: WebView2 (Microsoft's signed
# bootstrapper), the HUD's Python packages in C:/hud/app/.venv, the guest tools in C:/hud, 150% scaling (checked after
# a reboot) and text size 110. It ends shut down with the guest's cua-spacesd token file removed, so each fork's guest
# takes the token Cua gives that fork. A Cua memory checkpoint would fork faster, but Cua (0.25.2, and 0.27.5's source)
# refuses to fork a Windows guest from memory: its identity renewal step runs Linux commands in the guest.
set -eu
export VM=${BASE:-synhud-win150}
cd "$(dirname "$0")"
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
G=./g.sh
X() { timeout 300 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "$1" </dev/null; }
up() {  # the guest answers and its desktop is signed in
  for _ in $(seq 120); do X "if (Get-Process explorer -ErrorAction SilentlyContinue) { 'up' }" 2>/dev/null | grep -q up && return 0; sleep 5; done
  echo "$VM did not come back"; exit 1
}
down() {  # wait for the guest to power off
  for _ in $(seq 120); do cua sb info $VM </dev/null | grep -q 'Status: *stopped' && return 0; sleep 5; done
  echo "$VM did not stop"; exit 1
}

cua sb create windows --name $VM --kind vm --runtime qemu --cpu 4 --memory 8 </dev/null
X "New-Item -ItemType Directory -Force C:/hud/ps | Out-Null; 'C:/hud/ps made'"
for f in ps/*.ps1; do $G push $f C:/hud/$f; done
for f in *.py; do case $f in q*.py) ;; *) $G push $f C:/hud/$f ;; esac; done  # q*.py run on this host
$G push app.zip C:/hud/app.zip
$G run unzip
$G run wv2install
$G run pip
X "Get-ChildItem -Force C:/hud/app -Exclude .venv | Remove-Item -Recurse -Force; Remove-Item -Force C:/hud/app.zip; 'build removed, .venv kept'"
$G run dpi150
$G run textsize 110
X "shutdown.exe /r /t 5; 'rebooting'"
sleep 60
up
$G run dpi
$G run info
X "shutdown.exe /s /t 5; Remove-Item -Force C:/ProgramData/cua/spacesd/token; 'token file removed, shutting down'"
down
cua sb ls </dev/null
