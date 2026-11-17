#!/usr/bin/env bash
# unlock.sh VM: unlock a fork's locked session after Win+L (PR 249 review A's desktop switch proof). Throwaway VM only:
# its Docker account must have a blank password first (docs/evidence/hotkeys/desktop-switch/README.md). The fork's
# credential screen after Ctrl+Alt+Del stays blank, so this restarts LogonUI in the guest, sends Ctrl+Alt+Del on
# QEMU's keyboard and clicks Switch user on QEMU's tablet, which signs the blank-password account straight back in.
# Runs on linux-host in the pack folder.
set -u
VM=${1:?vm}
cd "$(dirname "$0")" || exit 1
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
timeout 120 cua sb exec -i "$VM" -- taskkill.exe /f /im LogonUI.exe </dev/null
sleep 3
python3 qclick.py "$VM" --keys ctrl-alt-delete
sleep 8
python3 qclick.py "$VM" 125 733  # Switch user, bottom left of the sign-in screen.
sleep 6
