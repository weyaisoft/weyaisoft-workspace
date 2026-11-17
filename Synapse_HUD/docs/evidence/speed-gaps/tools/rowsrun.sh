#!/usr/bin/env bash
# rowsrun.sh VM LABEL ROWS N: updatepath.sh one row at a time (runs/LABEL-ROW.jsonl), linux-host's load average before
# and after each row in runs/LABEL.load.
set -u
VM=$1; LABEL=$2; ROWS=$3; N=${4:-10}
: > "runs/$LABEL.load"
while IFS= read -r line; do
  [ -z "$line" ] && continue
  name=${line%%$'\t'*}
  printf '%s\n' "$line" > "rows-one.tsv"
  echo "$name before: $(cut -d' ' -f1-3 /proc/loadavg)" >> "runs/$LABEL.load"
  bash updatepath.sh "$VM" "$LABEL-$name" rows-one.tsv "$N"
  echo "$name after: $(cut -d' ' -f1-3 /proc/loadavg)" >> "runs/$LABEL.load"
done < "$ROWS"
