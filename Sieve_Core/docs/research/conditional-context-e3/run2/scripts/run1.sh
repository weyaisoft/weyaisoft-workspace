#!/bin/bash
# run1.sh <arm> <task> <rep>: one fresh container runs one task's session; evidence in out/<task>-<arm>-<rep>.
set -u
D=/tmp/claude-1000/sieve-e3b
arm="$1"; task="$2"; rep="$3"
label="$task-$arm-$rep"
out="$D/out/$label"
rm -rf "$out"; mkdir -p "$out"; chmod 777 "$out"
start=$(date +%s)
docker run --rm --network host --hostname sieve-test --name "e3b-$label" \
  --env-file "$D/proxy.env" -v "$D/proxy.env:/run/secrets/proxy.env:ro" \
  -v "$out:/out" "sieve-e3b:$arm" node /e3/run.mjs "$task" > "$out/docker.log" 2>&1
echo "$(( $(date +%s) - start ))" > "$out/seconds"
echo "$label done in $(cat "$out/seconds")s"
