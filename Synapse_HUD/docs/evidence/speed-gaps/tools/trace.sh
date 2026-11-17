#!/usr/bin/env bash
# trace.sh VM X Y X0 Y0 X1 Y1 N: qtrace each press, then end Paint in the guest (as updatepath.sh's kill step).
set -u
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
VM=$1; for i in $(seq 1 ${8:-2}); do
  python3 qtrace.py "$VM" $2 $3 --region $4 $5 $6 $7 --away 1100 500 --wait 1.5 --label trace
  sleep 0.5
  timeout 120 cua sb exec -i "$VM" -- cmd.exe /c "taskkill /im mspaint.exe /f" </dev/null >/dev/null 2>&1
  sleep 2
done
