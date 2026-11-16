"""Summarise res/hud.jsonl and res/ov.jsonl into the side-by-side table (summary.json and a markdown table).
Per label: n, median, quartiles of done_ms (first frame matching the settled result); drags: lag of the dock behind
the pointer and stalls; tooltips: delay and changes while resting; idle: CPU s and memory; redraws: changed frames.
The behind rule from the README: HUD median more than 17 ms above the overlay's and at least 8 of 10 HUD runs above
the overlay's median, and the gap larger than either app's interquartile range."""
import json
import statistics as st
import sys
from pathlib import Path

res = Path(sys.argv[1] if len(sys.argv) > 1 else "res")


def load(app):
    """One record per line; a guest command's output wrapped over two lines (PowerShell's console width) is joined."""
    out, buf = [], ""
    for line in (res / f"{app}.jsonl").read_text().replace("\r", "").splitlines():
        if not line.strip():
            continue
        buf += line
        try:
            out.append(json.loads(buf))
            buf = ""
        except json.JSONDecodeError:
            continue
    return out


def q(vals):
    v = sorted(vals)
    if not v:
        return None
    n = len(v)
    return {"n": n, "median": round(st.median(v), 1), "q1": round(v[n // 4], 1), "q3": round(v[(3 * n) // 4 if n > 1 else 0], 1),
            "min": round(v[0], 1), "max": round(v[-1], 1)}


def drag(r):
    """Lag (ms) of the dock behind the pointer while it moves, and stalls (frames during the pointer's motion where the
    dock had not moved since the frame before while the pointer had moved at least 2 steps since the dock last moved)."""
    sx, sy, ex, ey, n, ms = map(int, r["action"].split(":")[1:])
    steps = r["steps_ms"]
    edges = [(t, x) for t, x in r["edges"] if x is not None]
    if not edges:
        return None
    x0 = edges[0][1]
    total = ex - sx
    lags, stalls, last_x, last_move_t = [], 0, x0, 0.0
    for t, x in edges:
        d = x - x0
        moving = steps and steps[0] <= t <= steps[-1] + 20
        frac = d / total if total else 0
        if 0.03 < frac < 0.97:
            k = frac * n  # the pointer reached this displacement at step k (1-based steps)
            i = min(max(int(k), 1), n - 1)
            t_ptr = steps[i - 1] + (k - i) * (steps[i] - steps[i - 1]) if i < len(steps) else steps[-1]
            lags.append(t - t_ptr)
        if moving:
            if x == last_x:
                ptr_since = sum(1 for s in steps if last_move_t < s <= t)
                if ptr_since >= 2:
                    stalls += 1
            else:
                last_move_t = t
        last_x = x
    final = edges[-1][1] - x0
    reach = next((t for t, x in edges if abs((x - x0) - final) <= 1), None)
    return {"lag_ms": round(st.median(lags), 1) if lags else None, "stalls": stalls, "moved_px": final,
            "end_ms_after_last_step": round(reach - steps[-1], 1) if reach is not None else None}


def tip(r):
    tr = r["trace"]
    appear = next((f[0] for f in tr if f[1] > 500), None)
    later = [f for f in tr if appear is not None and f[0] > appear and f[2] > 300]
    return {"appear_ms": appear, "changes_after": len(later)}


summary = {}
for app in ("hud", "ov"):
    rows = load(app)
    by = {}
    for j in rows:
        by.setdefault(j["label"], []).append(j)
    s = {}
    for label, js in by.items():
        if label.startswith("drag"):
            ds = [drag(j["r"]) for j in js]
            ds = [d for d in ds if d]
            s[label] = {"lag": q([d["lag_ms"] for d in ds if d["lag_ms"] is not None]),
                        "stalls": q([d["stalls"] for d in ds]),
                        "end_after_last_step": q([d["end_ms_after_last_step"] for d in ds if d["end_ms_after_last_step"] is not None]),
                        "moved_px": [d["moved_px"] for d in ds]}
        elif label == "tip":
            ts = [tip(j["r"]) for j in js]
            s[label] = {"appear": q([t["appear_ms"] for t in ts if t["appear_ms"] is not None]),
                        "shown_runs": sum(1 for t in ts if t["appear_ms"] is not None),
                        "changes_after": [t["changes_after"] for t in ts]}
        elif label == "idle":
            s[label] = {"cpu_s": [j["r"]["cpu_s"] for j in js], "private_mb": [j["r"]["private_mb"] for j in js],
                        "processes": [j["r"]["processes"] for j in js]}
        elif label.startswith("redraws_"):
            s[label] = {"changed_frames": sum(1 for f in js[-1]["r"]["trace"] if f[2] > 0), "frames": len(js[-1]["r"]["trace"])}
        elif label.startswith("fail"):
            s[label] = {"runs": len(js)}
        else:
            s[label] = {"done": q([j["r"]["done_ms"] for j in js if j["r"]["done_ms"] is not None]),
                        "first": q([j["r"]["first_ms"] for j in js if j["r"]["first_ms"] is not None]),
                        "missed": sum(1 for j in js if j["r"]["done_ms"] is None),
                        "done_all": [j["r"]["done_ms"] for j in js]}
    summary[app] = s

verdict = {}
for label, h in summary["hud"].items():
    o = summary["ov"].get(label)
    if not o or "done" not in h or not h["done"] or not o.get("done"):
        continue
    hm, om = h["done"]["median"], o["done"]["median"]
    above = sum(1 for v in h["done_all"] if v is not None and v > om)
    iqr = max(h["done"]["q3"] - h["done"]["q1"], o["done"]["q3"] - o["done"]["q1"])
    verdict[label] = {"hud": hm, "ov": om, "gap": round(hm - om, 1), "hud_runs_above_ov_median": above,
                      "behind": hm - om > 17 and above >= 8 and hm - om > iqr}
summary["verdict"] = verdict
(res / "summary.json").write_text(json.dumps(summary, indent=1))
for k, v in verdict.items():
    print(f"{k:16} HUD {v['hud']:7} ov {v['ov']:7} gap {v['gap']:7} above {v['hud_runs_above_ov_median']:2} behind {v['behind']}")
for app in ("hud", "ov"):
    for k, v in summary[app].items():
        if k.startswith(("drag", "tip", "idle", "redraws", "startup", "prog")):
            print(app, k, json.dumps(v)[:300])
