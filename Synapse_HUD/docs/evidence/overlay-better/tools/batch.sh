#!/usr/bin/env bash
# batch.sh APP CONF N [STEP...]: the timed interactions for one app, N repeats each, hardware input only.
# CONF is a file of shell variables (coordinates and regions) for that app. Results: res/APP.jsonl, one line per run.
set -u
APP=$1; CONF=$2; N=$3; shift 3
STEPS=${*:-"edit theme rmenu hide settings prog tip drag themepick"}
. "$CONF"
VMN=synhud-ob
mkdir -p res
q() { python3 qclick.py $VMN "$@" >/dev/null; }
r() {
  local label=$1; shift
  local out; out=$(python3 qwatch.py $VMN "$@" --pre ${PRE:-0.2})
  echo "{\"app\":\"$APP\",\"label\":\"$label\",\"load\":\"$(cut -d' ' -f1 /proc/loadavg)\",\"r\":$out}" >> res/$APP.jsonl
  echo "$label $(echo "$out" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["first_ms"], d["done_ms"], d["frame_gap_ms"]["mean"])')"
}
for step in $STEPS; do
  for i in $(seq 1 $N); do
    case $step in
      edit)
        r edit_on $EDIT_REG click:$EDIT_ON --final 1.5; sleep 1.2
        r edit_off $EDIT_REG click:$EDIT_OFF --final 1.5; sleep 1.2 ;;
      theme)
        r theme_open $THEME_REG click:$THEME --final 1.5; sleep 0.6
        q $THEME_CLOSE; sleep 1.5 ;;
      rmenu)
        r rmenu $RMENU_REG rclick:$PROG --final 1.5; sleep 0.6
        q $DESK; sleep 1.2 ;;
      hide)
        r hide $HIDE_REG click:$HIDE --final 1.5; sleep 1.2
        r show $HIDE_REG click:${SHOW:-$HIDE} --final 1.5; sleep 1.2 ;;
      settings)
        r settings_open $SET_REG click:$SET --final 1.5; sleep 0.6
        q $SET_CLOSE; sleep 1.8 ;;
      prog)  # Notepad closed before this step.
        r prog_start $PROG_REG click:$PROG --final 3.5; sleep 2.5
        q $NP_TITLE; sleep 0.5; q $DESK_MOVE --move; sleep 1
        r prog_end $PROG_REG key:alt-f4 --final 3.5; sleep 1.5 ;;
      tip)
        r tip $TIP_REG hover:$TIP_KEY:$DESK_XY --for 4 --settle 999999; sleep 0.3
        q $DESK_MOVE --move; sleep 1 ;;
      drag)
        [ $i = 1 ] && { q $EDIT_ON_XY; sleep 1.5; }
        r drag_right $DRAG_REG drag:$DRAG_R --track $DRAG_ROW --for 1.5; sleep 1.2
        r drag_left $DRAG_REG drag:$DRAG_L --track $DRAG_ROW --for 1.5; sleep 1.2
        [ $i = $N ] && { q $EDIT_OFF_XY; sleep 1.5; } ;;
      themepick)
        # A theme picked from the HUD's menu closes it (PICK_REOPEN=1): opened again before each pick.
        if [ "${PICK_REOPEN:-0}" = 1 ] || [ $i = 1 ]; then q $THEME_XY; sleep 1.5; fi
        r theme_pick $PICK_REG click:$PICK_A --final 1.5; sleep 1.5
        [ "${PICK_REOPEN:-0}" = 1 ] && { q $THEME_XY; sleep 1.5; }
        r theme_back $PICK_REG click:$PICK_B --final 1.5; sleep 1.5
        [ "${PICK_REOPEN:-0}" = 0 ] && [ $i = $N ] && { q $THEME_CLOSE; sleep 1.5; } ;;
    esac
  done
done
