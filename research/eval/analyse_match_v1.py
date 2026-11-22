#!/usr/bin/env python3
"""E15 analysis: labeller agreement and candidate-filter rules for match's adjacent tier.

Rules are chosen on the dev tasks (alternate tasks in file order, both roles of a task on the
same side) and reported on the other tasks. Lexical grid values come from dev scores only.
`--tag v1` (dense) or `--tag v1-lex` (lexical fallback; pairs whose cited records matched a
labelled dense pair reuse that label). Writes research/eval/match-<tag>-analysis.json."""
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TAG = sys.argv[sys.argv.index("--tag") + 1] if "--tag" in sys.argv else "v1"
pool = json.loads((ROOT / f"data/eval/match-{TAG}-pool.json").read_text("utf-8"))


def read_labels(tag):
    out = {}
    for n in (1, 2, 3):
        d = json.loads((ROOT / f"research/eval/match-{tag}-labels-{n}.json").read_text("utf-8"))
        for x in d["labels"]:
            out.setdefault((x["role_id"], x["engineer_id"]), []).append(x["label"])
    return out


labels = read_labels(TAG)
# Agreement on pairs labelled by all three labellers of this tag (before any reuse).
shared = {k: v for k, v in labels.items() if len(v) == 3}
exact = sum(len(set(v)) == 1 for v in shared.values())
binary = sum(len({x == "relevant" for x in v}) == 1 for v in shared.values())
useful = sum(len({x != "not-relevant" for x in v}) == 1 for v in shared.values())
if TAG != "v1":
    for k, v in read_labels("v1").items():
        labels.setdefault(k, v)  # reused: identical cited records were labelled in v1
ORDER = {"not-relevant": 0, "partial": 1, "relevant": 2}


def consensus(v):
    if len(v) == 1:
        return v[0]
    c = Counter(v).most_common()
    if c[0][1] > len(v) / 2:
        return c[0][0]
    return sorted(v, key=ORDER.get)[len(v) // 2]  # median on the ordinal scale


task_order = []
for r in pool["roles"]:
    if r["task"] not in task_order:
        task_order.append(r["task"])
DEV_TASKS = {tk for i, tk in enumerate(task_order) if i % 2 == 0}
rows = []
for r in pool["roles"]:
    for rank, c in enumerate(r["candidates"], 1):
        lab = consensus(labels[(r["id"], c["engineer_id"])])
        rows.append({"role": r["id"], "kind": r["kind"], "dev": r["task"] in DEV_TASKS,
                     "engineer": c["engineer_id"], "best": c["best"], "n_hits": c["n_hits"],
                     "gap": r["top_score"] - c["best"], "frac": c["best"] / r["top_score"],
                     "rank": rank, "label": lab})


def score(rule, subset):
    kept = [x for x in subset if rule(x)]
    rel_all = sum(x["label"] == "relevant" for x in subset)
    rel = sum(x["label"] == "relevant" for x in kept)
    use = sum(x["label"] != "relevant" and x["label"] != "not-relevant" for x in kept) + rel
    return {"kept": len(kept), "of": len(subset),
            "precision_relevant": round(rel / len(kept), 3) if kept else None,
            "precision_useful": round(use / len(kept), 3) if kept else None,
            "recall_relevant": round(rel / rel_all, 3) if rel_all else None,
            "not_relevant_kept": sum(x["label"] == "not-relevant" for x in kept)}


rules = {"current (all above calibrated threshold)": lambda x: True}
bests = sorted({round(x["best"], 2) for x in rows if x["dev"]})
if TAG == "v1":
    grid = [0.55, 0.56, 0.57, 0.58, 0.59, 0.60, 0.61, 0.62, 0.63, 0.64, 0.65]
    gaps = [0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.10]
else:  # lexical scores are IDF sums: grid over the observed range
    grid = sorted({bests[int(i * (len(bests) - 1) / 30)] for i in range(31)})
    gaps = [1, 2, 3, 4, 5, 6, 8, 10]
for t in grid:
    rules[f"best >= {t}"] = (lambda t: lambda x: x["best"] >= t)(t)
for m in gaps:
    rules[f"gap <= {m}"] = (lambda m: lambda x: x["gap"] <= m)(m)
for f in [0.5, 0.6, 0.7, 0.8, 0.9]:
    rules[f"best >= {f} x role top"] = (lambda f: lambda x: x["frac"] >= f)(f)
for t in grid[::3]:
    for f in [0.6, 0.7, 0.8]:
        rules[f"best >= {t} and >= {f} x role top"] = (
            lambda t, f: lambda x: x["best"] >= t and x["frac"] >= f)(t, f)
for k in [2, 3, 5]:
    rules[f"n_hits >= {k}"] = (lambda k: lambda x: x["n_hits"] >= k)(k)

dev = [x for x in rows if x["dev"]]
test = [x for x in rows if not x["dev"]]
table = {name: {"dev": score(f, dev), "test": score(f, test), "all": score(f, rows)}
         for name, f in rules.items()}


def f_half(s):  # precision-weighted F (beta 0.5): listing a wrong engineer costs more than a miss
    p, r = s["precision_relevant"] or 0, s["recall_relevant"] or 0
    return 0 if not p or not r else 1.25 * p * r / (0.25 * p + r)


best_name = max(table, key=lambda n: f_half(table[n]["dev"]))
out = {"pairs": len(rows), "labels": Counter(x["label"] for x in rows),
       "agreement_on_shared": {"pairs": len(shared), "exact_3way": exact,
                               "relevant_vs_not": binary, "useful_vs_not_relevant": useful},
       "by_kind": {k: Counter(x["label"] for x in rows if x["kind"] == k)
                   for k in ("in-domain", "near-domain", "off-domain")},
       "selection": "max F0.5 (precision-weighted) on relevant, dev tasks",
       "split": {"dev_tasks": len(DEV_TASKS), "test_tasks": len(task_order) - len(DEV_TASKS),
                 "dev_kinds": Counter(r["kind"] for r in pool["roles"] if r["task"] in DEV_TASKS),
                 "test_kinds": Counter(r["kind"] for r in pool["roles"]
                                       if r["task"] not in DEV_TASKS)},
       "chosen_on_dev": best_name, "chosen": table[best_name],
       "below_chosen_cut": Counter(x["label"] for x in rows if not rules[best_name](x)),
       "dev_ranking": sorted(([n, round(f_half(v["dev"]), 3)] for n, v in table.items()),
                             key=lambda x: -x[1])[:10],
       "rules": table}
(ROOT / f"research/eval/match-{TAG}-analysis.json").write_text(json.dumps(out, indent=1) + "\n", "utf-8")
json.dump({k: out[k] for k in ("pairs", "labels", "agreement_on_shared", "by_kind", "chosen_on_dev",
                               "chosen", "dev_ranking")}, sys.stdout, indent=1)
print()
for n in ("current (all above calibrated threshold)", best_name):
    print(n, table[n]["all"])
