#!/usr/bin/env python3
"""Choose match thresholds from data, not by guess (owner rule: no limits without evidence).

1. min_terms = the smallest number of distinct query words that a labelled relevant record matched
   across in-domain queries (research/eval/retrieval-v0.json).
2. Among hits with at least min_terms matched words, min_score = midpoint between the highest
   off-domain score (research/eval/offdomain-v0.json) and the lowest best-relevant in-domain
   score, if those sets separate. Otherwise no score threshold is applied, and that is reported.

Writes research/eval/calibration.json, which tools/eprofiles.py reads. Re-run whenever the corpus,
the labels or the scoring change."""
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import eprofiles as ep  # noqa: E402

KINDS = ("decisions", "methods", "evolution", "evidence")


def hits_with_terms(query, ids):
    qindex = ep.questions_index()
    q = ep.tokens(query)
    out = []
    for h in ep.lexical_ranked(query, ids, KINDS):
        rec = h["record"]
        text = json.dumps(rec, ensure_ascii=False) + " " + ep.question_text(rec, qindex)
        out.append((h, len(q & ep.tokens(text))))
    return out


def main():
    ids = [e["id"] for e in ep.index()]
    saved = ep.MIN_SCORE, ep.MIN_TERMS
    ep.MIN_SCORE, ep.MIN_TERMS = 0.0, 1
    off, inn = [], []
    for name in ("offdomain-v0", "offdomain-v1"):  # v1 written blind by another agent
        f = ROOT / "research/eval" / f"{name}.json"
        if f.exists():
            off += json.loads(f.read_text("utf-8"))["queries"]
    for name in ("retrieval-v0", "retrieval-v1"):
        f = ROOT / "research/eval" / f"{name}.json"
        if f.exists():
            inn += json.loads(f.read_text("utf-8"))["queries"]
    relevant = []
    for item in inn:
        rel = [(h["score"], n) for h, n in hits_with_terms(item["q"], ids)
               if h["record"]["id"] in set(item["relevant"])]
        best = max(rel) if rel else (0.0, 0)
        relevant.append({"q": item["q"], "best_relevant_score": best[0], "terms": best[1]})
    min_terms = min(r["terms"] for r in relevant)
    off_best = {}
    for q in off:
        scores = [h["score"] for h, n in hits_with_terms(q, ids) if n >= min_terms]
        off_best[q] = max(scores or [0.0])
    ceiling = max(off_best.values())
    floor = min(r["best_relevant_score"] for r in relevant)
    separable = floor > ceiling
    out = {"computed_on": date.today().isoformat(), "scoring": "idf+stem",
           "min_terms": min_terms,
           "min_score": round((ceiling + floor) / 2, 3) if separable else None,
           "separable": separable, "offdomain_ceiling": ceiling, "indomain_floor": floor,
           "offdomain_best_scores_at_min_terms": off_best, "indomain_best_relevant": relevant}
    try:  # keep the dense calibration (written from research/eval/semantic-results-v1.json)
        out["dense"] = json.loads((ROOT / "research/eval/calibration.json").read_text("utf-8"))["dense"]
    except (OSError, ValueError, KeyError):
        pass
    (ROOT / "research/eval/calibration.json").write_text(json.dumps(out, indent=1) + "\n",
                                                         "utf-8")
    ep.MIN_SCORE, ep.MIN_TERMS = saved
    print(json.dumps({k: out[k] for k in ("min_terms", "min_score", "separable",
                                          "offdomain_ceiling", "indomain_floor")}))


if __name__ == "__main__":
    main()
