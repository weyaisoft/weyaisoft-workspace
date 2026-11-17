#!/usr/bin/env python3
"""Stage medians from the probe's host.log lines (probe.py): for each cause (a press), the first time each stage was
logged for each dock, in ms from the raw press. Only the presses named by --take (default: every other one from the
first, the Edit row's "on" presses; the row puts each back with a second press) are counted.

Usage: stages.py HOST.LOG [--dock hud.programs] [--take odd|all] [--skip N]"""
import argparse
import re
import statistics as st

ap = argparse.ArgumentParser()
ap.add_argument("log")
ap.add_argument("--dock", default="hud.programs")
ap.add_argument("--take", default="odd")
ap.add_argument("--skip", type=int, default=0, help="presses to leave out from the start (after --take)")
a = ap.parse_args()

presses, cur = [], None
for line in open(a.log, encoding="utf-8", errors="replace"):
    m = re.search(r"PROBE ([\d.]+) (.*)$", line)
    if not m:
        continue
    ms, what = float(m.group(1)), m.group(2)
    if what.startswith("cause the owner's press"):
        cur = {}
        presses.append(cur)
        continue
    if cur is None:
        continue
    pg = re.search(rf"^{re.escape(a.dock)} drawn .* in ([\d.-]+) out ([\d.-]+)", what)
    if pg and "page in" not in cur:
        cur["page in"], cur["page out"] = float(pg.group(1)), float(pg.group(2))
    for key, pat in [("sync began", r"^sync began"), ("view built", r"^sync view built"),
                     ("presented", rf"^{re.escape(a.dock)} presented"),
                     ("last presented", r"presented$"),
                     ("script start", rf"^{re.escape(a.dock)} script start"),
                     ("drawn", rf"^{re.escape(a.dock)} drawn"),
                     ("new frame", rf"^{re.escape(a.dock)} fit: new frame"),
                     ("placed", rf"^{re.escape(a.dock)} placed"),
                     ("last placed", r" placed$")]:
        if re.search(pat, what):
            if key.startswith("last"):
                cur[key] = ms
            else:
                cur.setdefault(key, ms)
if a.take == "odd":
    presses = presses[0::2]
presses = presses[a.skip:]
print(f"{len(presses)} presses; dock {a.dock}; ms from the raw press, median [min-max]")
for key in ["sync began", "view built", "presented", "last presented", "script start", "page in", "page out", "drawn", "new frame", "placed",
            "last placed"]:
    v = [p[key] for p in presses if key in p]
    if v:
        print(f"  {key:15s} {st.median(v):7.1f} [{min(v):.1f}-{max(v):.1f}] n={len(v)}")
