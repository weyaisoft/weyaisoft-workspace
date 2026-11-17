#!/usr/bin/env bash
# deskswitch.sh VM PREFIX STEP...: PR 249 review A's desktop switch fix (3ae0d153). After a switch to the secure desktop
# a program fakes Hide everything's key (Ctrl+Alt+Backspace) with SendInput, holding back the Ctrl and Alt key-ups
# (fakekeys.py --hold), so the press counts only if the HUD still thinks Ctrl and Alt are held on the keyboard.
# STEPs, run in the order given:
#   cad   Ctrl+Alt+Del on QEMU's keyboard (one quick press), Esc, then the faked press        (brief step 2)
#   winl  Win+L on QEMU's keyboard, unlock (unlock.sh), then the faked press                  (brief step 3)
#   held  Ctrl and Alt held on QEMU's keyboard into Ctrl+Alt+Del, let go on the secure desktop,
#         Esc, then the faked press                                                           (brief step 4)
#   real  Ctrl+Alt+Backspace on QEMU's keyboard twice (hide, then show)                       (brief step 5)
# After each: a QEMU screendump (shots/PREFIX-*.png) and the HUD's window rects in device px; after a faked press the
# held-back Ctrl and Alt are let go (fakekeys.py --up) and, if the docks went, shown again with a real press. At the end
# the HUD log's hotkey and probe lines. Push fakekeys.py and rects.py to C:/hud/ first (fork.sh does); start the HUD
# (fresh.sh); each step restarts it first. Runs on linux-host in the pack folder.
set -u
VM=${1:?vm}; P=${2:?prefix}; shift 2; export VM
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
cd "$(dirname "$0")" || exit 1
mkdir -p shots
PY=C:/hud/app/.venv/Scripts/python.exe
s() { python3 qshot.py "$VM" "shots/$P-$1.png" >/dev/null; echo "shot $P-$1"; }
rects() { timeout 60 cua sb exec -i "$VM" -- $PY C:/hud/rects.py </dev/null | tail -1; }
hidden() { rects | grep -q -- '-32000, -32000'; }
fake() {
  echo "-- faked Ctrl down, Alt down, Backspace down and up with SendInput; Ctrl and Alt key-ups held back"
  timeout 60 cua sb exec -i "$VM" -- $PY C:/hud/fakekeys.py 11 12 08 --hold 11 12 </dev/null | tail -1
  sleep 2; s "$1-fake"; rects
  if hidden; then echo "-- docks HIDDEN by the faked press"; else echo "-- docks unchanged"; fi
  timeout 60 cua sb exec -i "$VM" -- $PY C:/hud/fakekeys.py --up 11 12 </dev/null | tail -1
  if hidden; then python3 qclick.py "$VM" --keys ctrl-alt-backspace >/dev/null; sleep 2; echo "-- shown again with a real press"; fi
}
echo "== at rest"; s rest; rects
for step in "$@"; do
  # A fresh HUD for each step: it logs a refused press once per key until that key is pressed for real again.
  ./g.sh run svc stop >/dev/null; ./g.sh run svc start >/dev/null; sleep 14
  echo; echo "== $step $(date +%T) (linux-host clock), HUD restarted"
  case $step in
    cad) python3 qclick.py "$VM" --keys ctrl-alt-delete; sleep 4; s cad-secure
         python3 qclick.py "$VM" --keys esc; sleep 3; fake cad ;;
    winl) python3 qclick.py "$VM" --keys meta_l-l; sleep 5; s winl-locked
          bash unlock.sh "$VM" >/dev/null; s winl-back; fake winl ;;
    held) python3 qkeyseq.py "$VM" d:ctrl d:alt w:0.5 d:delete w:0.2 u:delete w:3 u:ctrl u:alt w:1 d:esc u:esc
          sleep 3; fake held ;;
    real) python3 qclick.py "$VM" --keys ctrl-alt-backspace; sleep 2; s real-hide; rects
          python3 qclick.py "$VM" --keys ctrl-alt-backspace; sleep 2; s real-show; rects ;;
  esac
done
echo; echo "== host.log"
./g.sh run applog host.log | grep -E "hotkey|probe"
