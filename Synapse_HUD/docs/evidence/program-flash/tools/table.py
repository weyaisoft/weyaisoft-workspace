#!/usr/bin/env python3
"""The comparison table from cmp.sh's lines (runs/TAG-APP-rR-ROW.jsonl): per app and row, the median ms over every
repeat of every round, with the range and the misses. Edit and Hide everything: the first change (first_ms); the
program rows: the settled figure (final_ms), as the speed-gaps README measured them.

Usage: table.py TAG APP [APP...]"""
import glob
import json
import statistics as st
import sys

tag, apps = sys.argv[1], sys.argv[2:]
ROWS = [("edit", "first_ms"), ("program", "final_ms"), ("program-clear", "final_ms"), ("hide", "first_ms")]
print("row".ljust(15) + "".join(a.ljust(24) for a in apps))
for row, key in ROWS:
    cells = []
    for app in apps:
        vals, miss = [], 0
        for path in sorted(glob.glob(f"runs/{tag}-{app}-r*-{row}.jsonl")):
            for line in open(path):
                j = json.loads(line)
                v = j.get(key)
                if v is None:
                    miss += 1
                else:
                    vals.append(v)
        cells.append(f"{st.median(vals):.1f} [{min(vals):.0f}-{max(vals):.0f}] n{len(vals)}" + (f" m{miss}" if miss else "")
                     if vals else "-")
    print(row.ljust(15) + "".join(c.ljust(24) for c in cells))
