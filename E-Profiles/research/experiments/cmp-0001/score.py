#!/usr/bin/env python3
"""cmp-0001 harness: anonymise reviewer findings for blind grading, then score setups.

  python score.py anonymise REVIEWS_DIR OUT_DIR
      REVIEWS_DIR holds <run_id>.json files (REVIEW-BRIEF output). Writes OUT_DIR/findings.json
      (shuffled, reviewer identity removed: what graders see) and OUT_DIR/key.json (finding id ->
      run id; keep away from graders).
  python score.py score OUT_DIR TRUTH_A TRUTH_B GRADES_1 [GRADES_2]
      GRADES_n: grader output {"grades": [{"finding_id", "label": "planted|real-unplanted|
      false-positive", "defect_id": "<planted id or null>", "issue_id": "<shared id for the same
      real unplanted issue, e.g. U07-1, else null>"}]}. With two graders, a finding counts as
      matching a planted defect or as a false positive only when both agree; disagreements are
      reported.

Run ids are `<replicate>-<seat>`, e.g. `r1-opus`, `r2-sol`, `r3-adv-correctness`. Setups are
unions of seats within a replicate (paired design, see README.md)."""
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

SETUPS = {
    "a_three_provider_council": ["opus", "sol", "abliteration"],
    "b_mixed_panel_two_same_vendor": ["fable", "opus", "sol"],
    "c_same_vendor_adversarial_pair": ["adv-correctness", "adv-security-scope"],
    "d_single_cross_vendor": ["sol"],
}
SEATS = sorted({s for seats in SETUPS.values() for s in seats})


def anonymise(reviews_dir, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    rows, runs = [], []
    for f in sorted(Path(reviews_dir).glob("*.json")):
        data = json.loads(f.read_text("utf-8"))
        runs.append(data["run_id"])
        for fd in data.get("findings", []):
            rows.append((data["run_id"], fd))
    random.Random(2026).shuffle(rows)
    findings, key = [], {}
    for n, (run_id, fd) in enumerate(rows, 1):
        fid = f"F{n:04d}"
        key[fid] = run_id
        findings.append({"finding_id": fid, **{k: fd.get(k) for k in (
            "pr", "file", "line_hint", "class", "severity", "description", "evidence")}})
    findings.sort(key=lambda x: (str(x["pr"]).zfill(2), x["finding_id"]))
    (out_dir / "findings.json").write_text(json.dumps({"findings": findings}, indent=1,
                                                      ensure_ascii=False), "utf-8")
    (out_dir / "key.json").write_text(json.dumps(key, indent=1), "utf-8")
    (out_dir / "runs.json").write_text(json.dumps(runs), "utf-8")  # incl. runs with 0 findings
    print(json.dumps({"findings": len(findings), "runs": len(set(key.values()))}))


def load_grades(path):
    return {g["finding_id"]: g for g in json.loads(Path(path).read_text("utf-8"))["grades"]}


def score(out_dir, truth_a, truth_b, *grade_files):
    out_dir = Path(out_dir)
    key = json.loads((out_dir / "key.json").read_text("utf-8"))
    all_runs = set(json.loads((out_dir / "runs.json").read_text("utf-8")))
    truth = {d["id"]: d for t in (truth_a, truth_b)
             for d in json.loads(Path(t).read_text("utf-8"))["defects"]}
    graders = [load_grades(g) for g in grade_files]
    agreement = None
    if len(graders) == 2:
        both = [f for f in key if f in graders[0] and f in graders[1]]
        same = sum(1 for f in both if (graders[0][f]["label"], graders[0][f].get("defect_id")) ==
                   (graders[1][f]["label"], graders[1][f].get("defect_id")))
        agreement = {"findings": len(both), "identical_label_and_defect": same,
                     "rate": round(same / len(both), 3) if both else None}

    def consensus(fid):
        gs = [g[fid] for g in graders if fid in g]
        labels = {(g["label"], g.get("defect_id")) for g in gs}
        if len(labels) == 1:
            return gs[0]["label"], gs[0].get("defect_id"), gs[0].get("issue_id")
        return "disputed", None, None

    by_run = defaultdict(list)
    for fid, run_id in key.items():
        by_run[run_id].append((fid, *consensus(fid)))
    replicates = sorted({r.split("-", 1)[0] for r in all_runs})
    results = {}
    for setup, seats in SETUPS.items():
        per_rep = []
        for rep in replicates:
            runs = [f"{rep}-{s}" for s in seats]
            missing = [r for r in runs if r not in all_runs]
            found, fps, real, disputed, n = set(), 0, set(), 0, 0
            for r in runs:
                for fid, label, defect, issue in by_run.get(r, []):
                    n += 1
                    if label == "planted" and defect in truth:
                        found.add(defect)
                    elif label == "false-positive":
                        fps += 1
                    elif label == "real-unplanted":
                        real.add(issue or fid)
                    elif label == "disputed":
                        disputed += 1
            by_class = defaultdict(lambda: [0, 0])
            for d in truth.values():
                by_class[d["class"]][1] += 1
                if d["id"] in found:
                    by_class[d["class"]][0] += 1
            per_rep.append({"replicate": rep, "missing_runs": missing, "findings": n,
                            "planted_recall": round(len(found) / len(truth), 3),
                            "recall_by_class": {k: f"{v[0]}/{v[1]}" for k, v in by_class.items()},
                            "recall_by_author_set": {
                                s: f"{sum(1 for d in found if d.startswith(s))}/"
                                   f"{sum(1 for d in truth if d.startswith(s))}" for s in "AB"},
                            "false_positives": fps, "real_unplanted_distinct": len(real),
                            "disputed": disputed})
        rec = [p["planted_recall"] for p in per_rep]
        results[setup] = {"seats": seats, "mean_planted_recall": round(sum(rec) / len(rec), 3),
                          "min_max_recall": [min(rec), max(rec)], "replicates": per_rep}
    seat_recall = {}
    for seat in SEATS:
        vals = []
        for rep in replicates:
            found = {d for fid, label, d, _ in by_run.get(f"{rep}-{seat}", [])
                     if label == "planted" and d in truth}
            vals.append(len(found) / len(truth))
        seat_recall[seat] = round(sum(vals) / len(vals), 3)
    never_found = sorted(d for d in truth if not any(
        label == "planted" and defect == d for rows in by_run.values()
        for _, label, defect, _ in rows))
    out = {"planted_defects": len(truth), "replicates": replicates, "grader_agreement": agreement,
           "setups": results, "seat_mean_recall": seat_recall, "never_found": never_found}
    (out_dir / "scores.json").write_text(json.dumps(out, indent=1), "utf-8")
    print(json.dumps({k: (v["mean_planted_recall"], v["min_max_recall"])
                      for k, v in results.items()}, indent=1))


if __name__ == "__main__":
    cmd, *rest = sys.argv[1:]
    {"anonymise": anonymise, "score": score}[cmd](*rest)
