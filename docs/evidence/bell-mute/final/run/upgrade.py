"""Upgrade a read-only copy of the owner's store with this branch's seed and say what changed.

python docs/evidence/bell-mute/final/run/upgrade.py SRC_DB WORK_DIR
SRC_DB is opened read-only (mode=ro) and copied with the sqlite backup API; nothing is written to it."""
import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[5]))
from synapse_hud.core.store import Store  # noqa: E402

src, work = Path(sys.argv[1]), Path(sys.argv[2])
work.mkdir(parents=True, exist_ok=True)
copy = work / "hud.db"
for p in work.glob("hud.db*"):
    p.unlink()
ro = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)
dst = sqlite3.connect(copy)
ro.backup(dst)
dst.close()
ro.close()

PANELS = ["hud.settings", "hud.services", "hud.monitor", "hud.cameras", "hud.layout", "hud.screens"]


def subtree(store, root):
    out, todo = {}, [root]
    while todo:
        nid = todo.pop()
        try:
            rec = store.get(nid)
        except Exception:
            continue
        out[nid] = rec
        todo.extend(c["id"] for c in store.children(nid))
    return out


def snapshot(store):
    docks = {d["id"]: d for d in store.nodes("dock")}
    layouts = {n["id"]: n for n in store.nodes("layout")}
    panels = {p: subtree(store, p) for p in PANELS}
    return docks, layouts, panels


def strip(rec):
    return {k: v for k, v in rec.items() if k not in ("revision", "seed_hash")}


def diff(a, b, path=""):
    out = []
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a:
                out.append(f"+ {path}{k} = {json.dumps(b[k])}")
            elif k not in b:
                out.append(f"- {path}{k}")
            else:
                out.extend(diff(a[k], b[k], f"{path}{k}."))
    elif a != b:
        out.append(f"~ {path[:-1]}: {json.dumps(a)} -> {json.dumps(b)}")
    return out


store = Store(copy, assets=work / "assets")
before = snapshot(store)
print("before: docks", len(before[0]), "layouts", len(before[1]), "panels present",
      [p for p in PANELS if before[2][p]])
report = store.load_seed()
after = snapshot(store)
print("check():", store.check())
print("kept_whole:", report["kept_whole"])
print("removed:", report["removed"])
for k in ("added", "updated", "merged", "kept", "copies"):
    print(f"{k} ({len(report[k])}):", report[k])
print("unchanged:", len(report["unchanged"]))

print("\n== docks (envelope and settings, revision ignored)")
for d in sorted(set(before[0]) | set(after[0])):
    a, b = before[0].get(d), after[0].get(d)
    if a is None:
        print("added dock", d)
    elif b is None:
        print("REMOVED dock", d)
    else:
        lines = diff(strip(a), strip(b))
        if lines:
            print(d, *lines, sep="\n  ")
print("\n== layouts")
for d in sorted(set(before[1]) | set(after[1])):
    a, b = before[1].get(d), after[1].get(d)
    if a is None or b is None:
        print("added" if a is None else "REMOVED", d)
        continue
    lines = diff(strip(a), strip(b))
    print(d, "unchanged" if not lines else "", *lines, sep="\n  " if lines else " ")
print("\n== opened panels (each panel's whole subtree)")
for p in PANELS:
    a, b = before[2][p], after[2][p]
    lines = []
    for nid in sorted(set(a) | set(b)):
        if nid not in a:
            lines.append(f"added {nid}")
        elif nid not in b:
            lines.append(f"REMOVED {nid}")
        else:
            lines.extend(f"{nid}: {x}" for x in diff(strip(a[nid]), strip(b[nid])))
    print(p, f"({len(a)} records)", "unchanged" if not lines else "", *lines, sep="\n  " if lines else " ")
store.close()
