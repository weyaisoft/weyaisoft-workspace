#!/usr/bin/env bash
# Ends one quickstart run (scripts/quickstart-harness, IMP-0132, TST-0255). Run it INSIDE the VM, after the agent is done:
#   bash ~/qs/bin/finish.sh <stack> [page file, default ~/qs/page.md]
# It stops the terminals, writes ~/qs/log/record.json, checks Verdaccio's log for an uplink request for an @evo-auth name,
# and stops Verdaccio. It exits 1 if that check fails, and prints the record either way.
set -u
QS_HOME=${QS_HOME:-$HOME/qs}
stack=$1
page=${2:-$QS_HOME/page.md}
"$QS_HOME/bin/qs" stop >/dev/null 2>&1
node "$QS_HOME/bin/summarize.mjs" record --log "$QS_HOME/log" --page "$page" --stack "$stack" --out "$QS_HOME/log/record.json" || exit 1
cp "$QS_HOME/verdaccio/verdaccio.log" "$QS_HOME/log/verdaccio.log"
status=0
echo "--- lines of Verdaccio's log that name the public registry and an @evo-auth name:"
if grep -i "registry.npmjs.org" "$QS_HOME/log/verdaccio.log" | grep -i "evo-auth"; then
  echo "FAIL: a request for an @evo-auth name went to the uplink"; status=1
else
  echo "(none)"
fi
grep -qi "registry.npmjs.org" "$QS_HOME/log/verdaccio.log" || { echo "FAIL: the log shows no uplink request at all, so it could not have shown one for @evo-auth (the check is void)"; status=1; }
kill "$(cat "$QS_HOME/verdaccio/verdaccio.pid")" 2>/dev/null || true
exit $status
