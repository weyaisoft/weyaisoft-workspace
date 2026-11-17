#!/usr/bin/env bash
# uacprobe.sh VM ZIP PREFIX: does a UAC prompt's switch to the secure desktop reach the HUD's desktop switch hook (PR 249
# review A's fix, 3ae0d153)? Throwaway fork only: the base has UAC off (EnableLUA 0), so this turns it on and reboots
# (the fork signs back in by itself; its Docker account must have a blank password, see
# docs/evidence/hotkeys/desktop-switch/README.md), puts the build ZIP in (one with the probe log line in switched()),
# then has a not-elevated task in the signed-in session ask to run Notepad as administrator, which shows the consent
# prompt on the secure desktop (PromptOnSecureDesktop 1). Esc cancels it. QEMU screendumps shots/PREFIX-*.png and the
# HUD log's probe and hotkey lines. Runs on linux-host in the pack folder.
set -u
VM=${1:?vm}; ZIP=${2:?zip}; P=${3:?prefix}; export VM
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
cd "$(dirname "$0")" || exit 1
X() { timeout 120 cua sb exec -i "$VM" -- powershell.exe -NoProfile -Command "$1" </dev/null; }
X "Set-ItemProperty HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/Policies/System -Name EnableLUA -Value 1; shutdown.exe /r /t 5; 'UAC on, rebooting'"
sleep 60
for _ in $(seq 30); do X "'up'" 2>/dev/null | grep -q up && break; sleep 10; done
X "(Get-ItemProperty HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/Policies/System | Select EnableLUA,ConsentPromptBehaviorAdmin,PromptOnSecureDesktop | Format-List | Out-String).Trim()"
bash fresh.sh "$ZIP" "$P-start" 2>&1 | grep -E "started|did not"
sleep 3
X "schtasks /create /tn uacprobe /tr 'powershell.exe -NoProfile -WindowStyle Hidden -Command Start-Process notepad.exe -Verb RunAs' /sc once /st 23:59 /it /rl LIMITED /f | Out-Null; schtasks /run /tn uacprobe | Out-Null; 'consent asked'"
sleep 8
python3 qshot.py "$VM" "shots/$P-prompt.png" >/dev/null; echo "shot $P-prompt"
python3 qclick.py "$VM" --keys esc
sleep 5
python3 qshot.py "$VM" "shots/$P-back.png" >/dev/null; echo "shot $P-back"
X "schtasks /delete /tn uacprobe /f | Out-Null; 'task removed'"
./g.sh run applog host.log | grep -E "probe|hotkey"
