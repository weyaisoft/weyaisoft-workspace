#!/usr/bin/env bash
# pl.sh LABEL: read-only guest store placements into the evidence folder as LABEL.txt
E=/c/Users/owner/.t3/worktrees/Synapse_HUD/t3-f9748c76/docs/evidence/screens/final
C:/Users/owner/.fleet/python/Scripts/python.exe C:/Users/owner/.claude/skills/fleet-vm/scripts/fleet_vm.py exec synhud-scrfinal -- 'C:/hud/app/.venv/Scripts/python.exe C:/hud/places.py' 2>&1 | tr -d '\r' > "$E/$1.txt"
grep -E "layout in use|hud.screens|hud.layout |layout.(desk|gaming|quiet|wide) frames" "$E/$1.txt" | cut -c1-300
