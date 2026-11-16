#!/usr/bin/env bash
# crash.sh N LABEL: kill the HUD's window process (pid from runtime/service.json) N times, each watched 30 s in QEMU's
# framebuffer with qwatch.py (the audit's method, fail.sh); screenshot before, and 30 s after, each kill.
set -u
export VM=${VM:-synhud-crash} PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
N=${1:-3}; L=${2:-kill}
mkdir -p res shots
for i in $(seq 1 $N); do
  pid=$(./g.sh run applog service.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["pid"])')
  python3 qshot.py $VM shots/$L$i-before.png >/dev/null
  d=res/$L-$i; rm -rf $d
  out=$(python3 qwatch.py $VM 0 0 1280 740 none --for 30 --settle 999999 --dump $d --run "bash k.sh $pid")
  python3 qshot.py $VM shots/$L$i-after.png >/dev/null
  echo "{\"label\":\"$L\",\"i\":$i,\"pid\":$pid,\"r\":$out}" >> res/$L.jsonl
  echo "$L $i: killed pid $pid; now $(./g.sh run svc status | tr -d '\r')"
  python3 - "$out" shots/$L$i-before.png shots/$L$i-after.png <<'PY'
import json, sys
from PIL import Image, ImageChops
d = json.loads(sys.argv[1]); tr = d["trace"]
gone = next((t[0] for t in tr if t[1] > 2000), None)
back = None
if gone is not None:
    after = [t for t in tr if t[0] > gone]
    for k, t in enumerate(after):
        if all(u[1] <= 50 for u in after[k:]):
            back = t[0]; break
a, b = Image.open(sys.argv[2]).convert("RGB"), Image.open(sys.argv[3]).convert("RGB")
diff = ImageChops.difference(a, b).convert("L").point(lambda v: 255 if v > 24 else 0)
print(f"  docks gone at {gone} ms, all back (diff from before <= 50 px to the end) at {back} ms; "
      f"before vs after screenshot: {sum(1 for v in diff.getdata() if v)} px differ, box {diff.getbbox()}")
PY
done
