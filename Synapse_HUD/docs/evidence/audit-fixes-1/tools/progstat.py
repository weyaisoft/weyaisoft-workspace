"""prog_start: ms to the first frame where more than 1,400 px of the key differ from before the press (open look);
prog_end and startup: done_ms. Median [q1-q3] per label. Usage: progstat.py FILE.jsonl[.gz] [app]"""
import gzip, json, statistics as st, sys
p = sys.argv[1]; app = sys.argv[2] if len(sys.argv) > 2 else None
rows = [json.loads(l) for l in (gzip.open(p, "rt") if p.endswith(".gz") else open(p)) if l.strip()]
out = {}
for j in rows:
    if app and j["app"] != app:
        continue
    r = j["r"]
    if j["label"] == "prog_start":
        v = next((f[0] for f in r["trace"] if f[1] > 1400), None)
    elif j["label"] in ("prog_end", "startup"):
        v = r["done_ms"]
    else:
        continue
    out.setdefault(j["label"], []).append(v)
for k, vs in out.items():
    v = sorted(x for x in vs if x is not None); n = len(v)
    print(k, "n", n, "missed", len(vs) - n, "median", round(st.median(v), 1), f"[{v[n//4]:.0f}-{v[(3*n)//4]:.0f}]", "all", [round(x) for x in vs if x is not None])
