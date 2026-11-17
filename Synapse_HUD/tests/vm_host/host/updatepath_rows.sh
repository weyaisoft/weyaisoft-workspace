#!/usr/bin/env bash
# No-regression rows for the update path (docs/evidence/update-path/README.md), on the build fresh.sh started, with
# hardware input through QEMU and a QEMU screendump for each row. Coordinates: the seeded layout on the 1280x800 screen
# of a synhud-win150 fork (Edit 604,50, and 604,98 in edit mode; Theme 760,50; Paint on Programs PAINT_X,670; Hide
# everything 292,50, and Show everything on the same pixels while hidden, as the key it keeps stays put; Settings
# 1229,50). Paint must not be running at the start. Programs is filled at the first start with the guest's most used
# apps, so Paint's place follows the guest's use: PAINT_X is its key's x (678 in a fresh fork; read it off a screenshot).
# Usage: [PAINT_X=X] bash updatepath_rows.sh VMNAME PREFIX
set -u
VM=${1:?vm}; P=${2:?prefix}; PX=${PAINT_X:-678}
export VM
G=./g.sh
AWAY="1100 500"
c() { python3 qclick.py "$VM" "$@" >/dev/null; python3 qclick.py "$VM" $AWAY --move >/dev/null; }
s() { python3 qshot.py "$VM" "shots/$P-$1.png" >/dev/null; echo "shot $P-$1"; }
log() { $G run applog host.log | grep -E "$1" | tail -"${2:-3}"; }
step() { echo; echo "== $*"; }

step "1 an injected (in-guest) click on Edit runs nothing"
$G run click 604 50 >/dev/null; sleep 2; s 01-injected-edit; log "ignored" 1
step "2 Edit on and off by hardware"
c 604 50; sleep 2; s 02-edit-on; c 604 98; sleep 2; s 03-edit-off
step "3 Theme opens its menu; a picked theme is put in use"
c 760 50; sleep 2; s 04-theme-menu; c 816 262; sleep 3; s 05-theme-picked; log "chose" 1
step "4 Paint's right-click menu while idle"
c "$PX" 670 --right; sleep 2; s 06-menu-idle; c 1100 500; sleep 1
step "5 Paint started from its key shows open; its menu offers Bring to front, Close, Restart; Close warns"
c "$PX" 670; sleep 4; s 07-paint-open; log "pressed hud.programs" 1
c "$PX" 670 --right; sleep 2; s 08-menu-open
c $((PX + 50)) 405; sleep 2; s 09-close-warning; c 1100 500; sleep 2; s 10-warning-shut
step "6 Hide everything, then Show everything"
c 292 50; sleep 2; s 11-hidden; c 292 50; sleep 2; s 12-shown
step "7 Settings opens; a change saves; scroll kept across a redraw"
c 1229 50; sleep 3; s 13-settings
c 1079 415; sleep 2; s 14-setting-saved; log "saved|refused" 1
c 118 340; sleep 2; python3 qclick.py "$VM" 800 450 --wheel 5 >/dev/null; sleep 1; s 15-scrolled
c 604 50; sleep 2; s 16-scroll-after-redraw; c 604 98; sleep 2
c 1229 50; sleep 2
step "8 a pointer resting on a key: its tooltip shows once and stays"
python3 qclick.py "$VM" 760 50 --move >/dev/null; sleep 2; s 17-tip-a; sleep 1; s 17-tip-b; sleep 1; s 17-tip-c
python3 qclick.py "$VM" $AWAY --move >/dev/null; log "times in 2 s" 2
step "9 edit mode: a hardware drag of Programs by its title bar moves it and writes it back"
c 604 50; sleep 2
python3 qclick.py "$VM" 600 615 --to 400 515 >/dev/null; python3 qclick.py "$VM" $AWAY --move >/dev/null; sleep 2
s 18-dragged; log "moved by" 1; c 604 98; sleep 2; s 19-edit-off-after-drag
step "10 press to drawn lines"
log "drawn [0-9]+ ms" 12
log "waited" 3
