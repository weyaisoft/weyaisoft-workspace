#!/usr/bin/env bash
# fix/hide-and-fields VM proof: hardware clicks and keys (qclick.py), QEMU screendumps (g.sh shot).
set -u
export VM=synhud-hide PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
Q="python3 qclick.py $VM"; G=./g.sh
away() { $Q 900 150 --move >/dev/null; sleep "${1:-2}"; }
shot() { $G shot "$1" >/dev/null; echo "shot $1"; }
fg() { echo "  $($G run fgnow | head -1)"; }
echo "== clear Notepad (hardware keys)"; $Q 1100 500; $Q --keys ctrl-a delete; away 1; fg
echo "== 1 before Hide"; shot 01-before-hide
echo "== 2 Hide everything"; $Q 517 57; away 3; shot 02-after-hide
$Q 517 57 --move; sleep 2; shot 03-show-everything-label
echo "== 3 Show everything"; $Q 517 57; away 3; shot 04-after-show-everything
$Q 517 57 --move; sleep 2; shot 05-hide-everything-label; away 1
echo "== restart while hidden"; $Q 517 57; away 3; shot 06-hidden-before-restart
$G run svc stop; $G run svc start; sleep 15; shot 07-after-restart-while-hidden
echo "== 4 agent hide with an ask up"
$G run agent alpha act node=hud.notifications.hide,action=press | cut -c1-60
sleep 3; shot 08-agent-hide-asks
$Q 495 397; away 2
$G run agent alpha answer ask_id=$($G run applog host.log | grep -o 'ask ask-[0-9a-f]* on the surface' | tail -1 | cut -d' ' -f2) | cut -c1-80
$G run agent alpha act node=hud.control.edit,action=press | cut -c1-60; sleep 3; shot 09-second-ask-up
$G run agent alpha act node=hud.notifications.hide,action=press grant | grep -o '"result": {[^}]*}'
sleep 3; shot 10-agent-hid-everything-ask-stays
$G run huds | sed -E 's/ ex=.*rect=/ rect=/'
$Q 505 445; away 1; $Q 517 57; away 3; shot 11-ask-refused-everything-shown
echo "== 5 text field keys"; fg
$Q 407 305; sleep 1; fg; $Q --keys a b c; sleep 1; shot 12-field-typed-abc
$Q --keys tab; sleep 1.5; fg; shot 13-after-tab
$Q 407 305; sleep 1; fg; $Q --keys x y z; sleep 1; shot 14-field-typed-xyz
$Q --keys esc; sleep 1.5; fg; shot 15-after-escape
$Q 407 305; sleep 1; fg; $Q --keys 1 2; sleep 1; shot 16-field-typed-12
$Q --keys ret; sleep 1.5; fg; shot 17-after-enter
away 1; $G run ntext
$G run applog host.log | grep -E 'pressed|ask|field|ignored'
