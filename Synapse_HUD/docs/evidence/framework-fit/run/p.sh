#!/usr/bin/env bash
# p.sh ARGS...: tests/vm_host/fitprobe.py in synhud-fit with the HUD's Python, through fleet-vm's exec (a data change
# through the HUD's Store, or show). P=lightsprobe.py bash p.sh colours runs that probe instead. Framework-fit proof only.
P=${P:-fitprobe.py}
printf -v Q '%q ' "$@"
MSYS_NO_PATHCONV=1 C:/Users/owner/.fleet/python/Scripts/python.exe C:/Users/owner/.claude/skills/fleet-vm/scripts/fleet_vm.py \
  exec synhud-fit -- "/c/hud/app/.venv/Scripts/python.exe C:/hud/$P $Q"
