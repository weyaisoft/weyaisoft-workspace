#!/usr/bin/env bash
# Asks VM proof for review/hide-and-fields (01c6b586). Run on linux-host from the pack folder, after fork.sh and fresh.sh.
# It ran as four parts (rows 1, 1-2, 3, 4) with a look at the screendumps between them; this is them in order.
set -u
export VM=synhud-hidecheck PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
Q="python3 qclick.py $VM"; G=./g.sh
away() { $Q 900 150 --move >/dev/null; sleep "${1:-2}"; }
shot() { $G shot "$1" >/dev/null; echo "shot $1"; }
huds() { $G run huds | sed -E 's/ ex=.*rect=/ rect=/'; }
agent() { $G run agent alpha "$@" | cut -c1-400; }
lastask() { $G run applog host.log | grep -o 'ask ask-[0-9a-f]* on the surface' | tail -1 | cut -d' ' -f2; }
log() { $G run applog host.log | grep -E 'pressed|ask|ignored|hid|shown' | tail -${1:-8}; }

echo "== row 1: an ask is up"
agent act node=hud.control.edit,action=press
sleep 3; shot r1-01-ask-up; huds

echo "== row 1: the owner presses Hide with the ask up"
$Q 517 57; away 3; shot r1-02-after-hide; huds
$Q 517 57 --move; sleep 2; shot r1-03-show-everything-label
echo "== row 2: Show everything, then Approve at once"
$Q 517 57; $Q 639 382; t=$(date +%s.%N)
shot r2-01-shown-click-too-soon; log 4
sleep 2; $Q 639 382; away 2; shot r2-02-approved-after-delay; huds; log 4

askid() { grep -o 'ask-[0-9a-f]*' | head -1; }
approve() { sleep 2; $Q 639 382; away 1; agent answer ask_id=$1 | cut -c1-120; }
echo "== row 3a: agent hide true asks; the owner approves"
out=$(agent hide hidden=true); echo "$out" | cut -c1-120; H1=$(echo "$out" | askid)
sleep 2; shot r3-01-agent-hide-asks; approve $H1
echo "== row 3b: another ask goes up, then the agent's granted hide"
out=$(agent act node=hud.control.edit,action=press); echo "$out" | cut -c1-120; A=$(echo "$out" | askid)
sleep 3
agent hide hidden=true grant | grep -oE '^[0-9]+|"state": "[a-z]*"|"result": \{[^}]*\}' | tr '\n' ' '; echo
sleep 3; shot r3-02-agent-hid-ask-stays; huds
echo "== row 3c: hide true again while hidden"
out=$(agent hide hidden=true); echo "$out" | cut -c1-120; H2=$(echo "$out" | askid)
sleep 2; shot r3-03-second-hide-asks-behind; huds | grep ask
echo "   the owner refuses $A"; $Q 639 445; away 2; log 2
shot r3-04-second-hide-ask-shown; approve $H2
agent hide hidden=true grant | grep -oE '^[0-9]+|"state": "[a-z]*"|"result": \{[^}]*\}' | tr '\n' ' '; echo
sleep 3; shot r3-05-still-hidden; huds
$Q 517 57 --move; sleep 2; shot r3-06-key-reads-show-everything; away 1
echo "== row 3d: hide false shows everything"
out=$(agent hide hidden=false); echo "$out" | cut -c1-120; H3=$(echo "$out" | askid)
sleep 2; shot r3-07-show-asks; approve $H3
agent hide hidden=false grant | grep -oE '^[0-9]+|"state": "[a-z]*"|"result": \{[^}]*\}' | tr '\n' ' '; echo
sleep 3; shot r3-08-agent-showed-everything; huds
$Q 517 57 --move; sleep 2; shot r3-09-key-reads-hide-everything; away 1
log 14

fg() { echo "  $($G run fgnow | head -1)"; }
echo "== row 4: text field keys"; away 1; fg
$Q 407 305; sleep 1; fg; $Q --keys a b c; sleep 1; shot r4-01-field-typed-abc
$Q --keys tab; sleep 1.5; fg; shot r4-02-after-tab
$Q 407 305; sleep 1; fg; $Q --keys x y z; sleep 1; shot r4-03-field-typed-xyz
$Q --keys esc; sleep 1.5; fg; shot r4-04-after-escape
$Q 407 305; sleep 1; fg; $Q --keys 1 2; sleep 1; shot r4-05-field-typed-12
$Q --keys ret; sleep 1.5; fg; shot r4-06-after-enter
away 1; echo "  notepad text: $($G run ntext)"
$G run applog host.log | grep -E 'field' | tail -8
