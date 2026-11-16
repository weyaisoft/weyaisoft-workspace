"""prog_start open look held: ms to the first frame from which more than 1,400 px of the key differ from before the
press for at least 150 ms (a one-frame flash of the dock does not count). Median [q1-q3]."""
import gzip, json, statistics as st, sys
p = sys.argv[1]
rows = [json.loads(l) for l in (gzip.open(p, "rt") if p.endswith(".gz") else open(p)) if l.strip()]
vals = []
for j in rows:
    if j["label"] != "prog_start":
        continue
    tr = j["r"]["trace"]
    hit = None
    for i, f in enumerate(tr):
        if f[1] > 1400 and all(g[1] > 1400 for g in tr[i:] if g[0] <= f[0] + 150) and tr[-1][0] >= f[0] + 150:
            hit = f[0]; break
    vals.append(hit)
v = sorted(x for x in vals if x is not None); n = len(v)
print("open look held: n", n, "median", round(st.median(v), 1), f"[{v[n//4]:.0f}-{v[(3*n)//4]:.0f}]", [round(x) for x in vals if x is not None])
