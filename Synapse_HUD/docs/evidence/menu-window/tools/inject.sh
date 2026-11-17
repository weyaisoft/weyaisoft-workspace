#!/usr/bin/env bash
# inject.sh: a menu entry acts only on the owner's real click in the menu's window. Opens the menu of Programs' third key
# (678, 670: Paint or Snipping Tool, as the fresh database's start-up fill ordered them) with a hardware right-click
# through QEMU; another program in the guest clicks the menu's first entry (Start or Run: mouse_event, then SendInput,
# at 100% px, since the guest's click steps are not DPI aware); then a hardware click on that entry. After each, the
# HUD's log lines since: an injected click must log "choose ignored" and run nothing; the hardware click must run the
# entry ("chose ... running"). Runs on linux-host beside fork.sh's tools (g.sh, qclick.py).
set -u
export VM=${VM:-synhud-menuwin} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
KEY_X=678; KEY_Y=670      # Programs' third key (screen px).
ENTRY_X=725; ENTRY_Y=450  # Its menu's first entry (screen px), 483, 300 at 100%.
ps() { timeout 120 cua sb exec -i $VM -- powershell.exe -NoProfile -Command "$1" </dev/null; }
n=$(./g.sh run applog host.log | wc -l)
since() { ./g.sh run applog host.log | tail -n +$((n + 1)); n=$(./g.sh run applog host.log | wc -l); }
open_menu() { python3 qclick.py $VM 30 450 >/dev/null; sleep 1; python3 qclick.py $VM $KEY_X $KEY_Y --right >/dev/null; sleep 1.5; }
for how in click sclick; do
  echo "== the third key's menu open; another program's $how on its first entry"
  open_menu
  ./g.sh run $how 483 300 | tail -1
  sleep 1.5; since
done
echo "== the third key's menu open; the owner's hardware click on its first entry"
open_menu
python3 qclick.py $VM $ENTRY_X $ENTRY_Y >/dev/null
sleep 2; since
ps "Stop-Process -Name mspaint,SnippingTool -Force -ErrorAction SilentlyContinue; 'programs closed'"
