#!/usr/bin/env bash
# cmp.sh VM ROUNDS N: Edit and the program key (Paint at its default place, and Paint kept clear of every key) for
# each app in APPS (default "main merged overlay"): a HUD build APP.zip, or overlay = Synapse_Overlay (C:/ov), one app at
# a time, in ROUNDS rounds of N repeats per row, so a change in linux-host's load falls on all of them. ROWS picks rows
# (default "edit program program-clear"; "hide" adds Hide everything, the rows-hud-now.tsv and rows-ov.tsv row);
# TAG names the run (default cmp). The HUD starts fresh each round (fresh.sh); its
# Paint key's place is read from the Programs fill line in host.log. Lines go to runs/TAG-APP-rR-ROW.jsonl, linux-host's
# load average before each row to runs/TAG.load.
set -u
VM=$1; ROUNDS=${2:-2}; N=${3:-5}; APPS=${APPS:-main merged overlay}; ROWS=${ROWS:-edit program program-clear}
TAG=${TAG:-cmp}
export VM PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
: > runs/$TAG.load
row() {  # app round name row-line
  printf '%s\n' "$4" > rows-one.tsv
  case " $ROWS " in *" $3 "*) ;; *) return ;; esac
  echo "$1 r$2 $3: $(cut -d' ' -f1-3 /proc/loadavg)" >> runs/$TAG.load
  bash updatepath.sh "$VM" "$TAG-$1-r$2-$3" rows-one.tsv "$N"
}
for r in $(seq 1 "$ROUNDS"); do
  for app in $APPS; do
    bash trace.sh "$VM" 1 1 1 1 2 2 1 >/dev/null 2>&1  # Paint ended (a no-op click, then taskkill)
    if [ "$app" = overlay ]; then
      ./g.sh run svc stop >/dev/null 2>&1; bash ov.sh start "$VM" >/dev/null 2>&1; sleep 20
      E=$'edit\t604 50\t560 622 880 655\t-\tclick 604 98'
      P=$'program\t33 32\t13 12 53 52\t-\tkill mspaint.exe'
    else
      bash ov.sh stop "$VM" >/dev/null 2>&1
      timeout 400 bash fresh.sh "$app.zip" "$TAG-$app-r$r" >/dev/null 2>&1
      sleep 3
      idx=$(./g.sh run applog host.log | grep -o "fill: done {'added': \[.*\]" | tail -1 | python3 -c "
import ast, sys; s = sys.stdin.read(); print(ast.literal_eval(s[s.index('['):s.rindex(']') + 1]).index('Paint'))")
      x=$(( 523 + (idx + 1) * 155 / 2 ))
      echo "$app r$r: Paint key at $x,670" >> runs/$TAG.load
      E=$'edit\t604 50\t500 597 780 632\t-\tclick 604 98'
      P="program"$'\t'"$x 670"$'\t'"$((x - 18)) 652 $((x + 19)) 690"$'\t-\tkill mspaint.exe'
    fi
    python3 qclick.py "$VM" 1100 500 --move >/dev/null; sleep 1
    row "$app" "$r" edit "$E"
    case " $ROWS " in *" program"*) bash paintpos.sh "$VM" default >/dev/null ;; esac
    row "$app" "$r" program "$P"
    case " $ROWS " in *" program-clear "*) bash paintpos.sh "$VM" clear >/dev/null ;; esac
    row "$app" "$r" program-clear "$P"
    row "$app" "$r" hide $'hide	292 50	500 22 1255 80	-	click 292 50'  # Both apps' Hide key; ROWS=hide.
  done
done
./g.sh run svc stop >/dev/null 2>&1; bash ov.sh stop "$VM" >/dev/null 2>&1
