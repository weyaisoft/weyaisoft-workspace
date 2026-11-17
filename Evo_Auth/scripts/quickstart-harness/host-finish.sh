#!/usr/bin/env bash
# Ends one timed quickstart run (scripts/quickstart-harness, IMP-0132, TST-0255): run it from Evo_Auth/ after the agent has
# finished. It writes the record, copies the run's log folder and screenshot out of the VM into <out folder>, and removes the VM.
#   bash scripts/quickstart-harness/host-finish.sh <stack> <vm name> <out folder>
# <out folder>/record.json is the run's record; <out folder>/log/ holds commands.tsv, one .out file per terminal (every
# prompt and all output), verdaccio.log, report.json and signed-in.png. It exits 1 if the Verdaccio check failed; the VM is
# removed either way.
set -u
stack=$1
vm=$2
out=$(mkdir -p "$3" && cd "$3" && pwd)
FLEET=${FLEET_VM:-$HOME/.claude/skills/fleet-vm}
# The PC's shared interpreter (AGENTS.md: never bare python); FLEET_PY overrides it.
PY=${FLEET_PY:-$HOME/.fleet/python/Scripts/python.exe}
fleet() { (cd "$FLEET" && "$PY" scripts/fleet_vm.py "$@"); }
fleet exec "$vm" --timeout 300 -- "bash ~/qs/bin/finish.sh $stack" | tee "$out/finish.txt"
status=${PIPESTATUS[0]}
fleet exec "$vm" --timeout 300 -- "cd ~/qs && tar -czf /tmp/log.tgz log && ls log"
fleet cp "$vm:/tmp/log.tgz" "$out/log.tgz" && tar -xzf "$out/log.tgz" -C "$out" && cp "$out/log/record.json" "$out/record.json"
fleet rm "$vm"
(cd "$FLEET" && "$PY" scripts/fleet_vm.py leftovers) || echo "leftovers remain: remove them before handing back"
exit "$status"
