#!/usr/bin/env python3
"""E16 analysis: lexical vs dense vs hybrid ranking for paper-claim search.

Ground truth: consensus labels (relevant=2, partial=1, not-relevant=0) over the pooled
candidates. Per query a system returns a ranked list (possibly empty). Utility per query:
answerable queries (>=1 relevant claim in the pool) -> nDCG@3; unanswerable -> 1 if the system
returns nothing, else 0. Systems: lexical (current), lexical with a minimum score, dense with a threshold, reciprocal-rank
hybrid gated by dense, and lexical ranking gated by dense. Thresholds are chosen on odd-numbered queries (dev) and reported on even
ones (test). Writes research/eval/claims-v1-analysis.json."""
import json
import math
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
pool = json.loads((ROOT / "data/eval/claims-v1-pool.json").read_text("utf-8"))["queries"]
labels = {}
for n in (1, 2, 3):
    d = json.loads((ROOT / f"research/eval/claims-v1-labels-{n}.json").read_text("utf-8"))
    for x in d["labels"]:
        labels.setdefault((x["query_id"], x["claim_id"]), []).append(x["label"])
shared = {k: v for k, v in labels.items() if len(v) == 3}
GAIN = {"not-relevant": 0, "partial": 1, "relevant": 2}


def consensus(v):
    c = Counter(v).most_common()
    if c[0][1] > len(v) / 2:
        return c[0][0]
    return sorted(v, key=GAIN.get)[len(v) // 2]


gold = {k: GAIN[consensus(v)] for k, v in labels.items()}


def ndcg3(qid, ranked):
    gains = [gold.get((qid, c), 0) for c in ranked[:3]]
    ideal = sorted((g for (q, _), g in gold.items() if q == qid), reverse=True)[:3]
    dcg = sum(g / math.log2(i + 2) for i, g in enumerate(gains))
    idcg = sum(g / math.log2(i + 2) for i, g in enumerate(ideal))
    return dcg / idcg if idcg else 0.0


def evaluate(system, queries):
    util, p3, s3, r5, emp_ok, emp_n, ans_n, returned = [], [], [], [], 0, 0, 0, []
    for q in queries:
        ranked = system(q)
        returned.append(len(ranked))
        rel = {c for (qq, c), g in gold.items() if qq == q["id"] and g == 2}
        if rel:
            ans_n += 1
            util.append(ndcg3(q["id"], ranked))
            top = ranked[:3]
            p3.append(sum(gold.get((q["id"], c), 0) == 2 for c in top) / len(top) if top else 0)
            s3.append(any(c in rel for c in top))
            r5.append(len(rel & set(ranked[:5])) / len(rel))
        else:
            emp_n += 1
            emp_ok += not ranked
            util.append(1.0 if not ranked else 0.0)
    avg = lambda xs: round(sum(xs) / len(xs), 3) if xs else None  # noqa: E731
    return {"utility": avg(util), "answerable": ans_n, "ndcg3_or_empty": avg(util),
            "precision_at_3": avg(p3), "success_at_3": avg(s3), "recall_at_5": avg(r5),
            "unanswerable": emp_n, "unanswerable_empty": f"{emp_ok}/{emp_n}",
            "mean_returned": avg(returned)}


def lexical(min_score=0):
    return lambda q: [c for c, s in q["lexical"] if s >= min_score]


def dense(t):
    return lambda q: [c for c, s in q["dense"] if s >= t]


def hybrid(t, k=60):
    """Reciprocal-rank fusion of lexical and dense; dense threshold t gates the whole list
    (nothing above t -> empty), so off-scope rejection stays with the calibrated dense score."""
    def run(q):
        if not q["dense"] or q["dense"][0][1] < t:
            return []
        score = {}
        for i, (c, s) in enumerate(q["dense"]):
            if s >= t:
                score[c] = score.get(c, 0) + 1 / (k + i + 1)
        for i, (c, s) in enumerate(q["lexical"]):
            score[c] = score.get(c, 0) + 1 / (k + i + 1)
        return sorted(score, key=lambda c: -score[c])
    return run


def gated_lexical(t):
    """Lexical ranking (unchanged) answered only when the best dense score clears t: dense
    decides whether the corpus covers the question, lexical orders the claims."""
    def run(q):
        if not q["dense"] or q["dense"][0][1] < t:
            return []
        return [c for c, _ in q["lexical"]]
    return run


systems = {"lexical (current)": lexical()}
lex_scores = sorted({s for q in pool for _, s in q["lexical"]})
for m in [5, 10, 15, 20, 25, 30]:
    systems[f"lexical score >= {m}"] = lexical(m)
for t in [0.40, 0.42, 0.44, 0.46, 0.48, 0.50, 0.52, 0.54, 0.56, 0.58, 0.60, 0.62]:
    systems[f"dense >= {t}"] = dense(t)
    systems[f"hybrid (dense gate {t})"] = hybrid(t)
    systems[f"lexical, dense gate {t}"] = gated_lexical(t)

dev = [q for q in pool if int(q["id"][1:]) % 2 == 1]
test = [q for q in pool if int(q["id"][1:]) % 2 == 0]
table = {n: {"dev": evaluate(s, dev), "test": evaluate(s, test), "all": evaluate(s, pool)}
         for n, s in systems.items()}
best = max(table, key=lambda n: table[n]["dev"]["utility"])
out = {"pairs": len(labels), "labels": Counter(consensus(v) for v in labels.values()),
       "agreement_on_shared": {"pairs": len(shared),
                               "exact_3way": sum(len(set(v)) == 1 for v in shared.values()),
                               "relevant_vs_not": sum(len({x == "relevant" for x in v}) == 1
                                                      for v in shared.values())},
       "selection": "max mean utility (nDCG@3 on answerable, empty on unanswerable), dev queries",
       "chosen_on_dev": best, "chosen": table[best], "baseline": table["lexical (current)"],
       "dev_ranking": sorted(([n, v["dev"]["utility"]] for n, v in table.items()),
                             key=lambda x: -x[1])[:10],
       "by_kind_answerable": Counter(q["kind"] for q in pool
                                     if any(g == 2 for (qq, _), g in gold.items() if qq == q["id"])),
       "systems": table}


# Two-stage design (adopted): a hard dense gate wrongly returned nothing for answerable queries
# (q11, q14, q24 under the single-utility choice), so ranking and coverage are chosen separately.
def answerable(qs):
    return [q for q in qs if any(g == 2 for (qq, _), g in gold.items() if qq == q["id"])]


def hybrid_floor(f, k=60):
    def run(q):
        score = {}
        for i, (c, s) in enumerate(q["dense"]):
            if s >= f:
                score[c] = score.get(c, 0) + 1 / (k + i + 1)
        for i, (c, s) in enumerate(q["lexical"]):
            score[c] = score.get(c, 0) + 1 / (k + i + 1)
        return sorted(score, key=lambda c: -score[c])
    return run


def ndcg_ans(system, qs):
    a = answerable(qs)
    return round(sum(ndcg3(q["id"], system(q)) for q in a) / len(a), 3)


rankers = {"lexical": lexical(), "dense": dense(0)}
for f in [0.0, 0.40, 0.45, 0.48, 0.50, 0.52, 0.53, 0.55]:
    rankers[f"hybrid rrf k=60, dense >= {f}"] = hybrid_floor(f)
rank_table = {n: {"dev": ndcg_ans(s, dev), "test": ndcg_ans(s, test)} for n, s in rankers.items()}
rank_best = max(rank_table, key=lambda n: (rank_table[n]["dev"], -len(n)))


def flags(t, qs):
    a = answerable(qs)
    u = [q for q in qs if q not in a]
    return {"unanswerable_flagged": f"{sum(q['dense'][0][1] < t for q in u)}/{len(u)}",
            "answerable_flagged": f"{sum(q['dense'][0][1] < t for q in a)}/{len(a)}",
            "_j": sum(q["dense"][0][1] < t for q in u) / len(u)
            - sum(q["dense"][0][1] < t for q in a) / len(a)}


gate_table = {t: {"dev": flags(t, dev), "test": flags(t, test)}
              for t in [0.48, 0.50, 0.52, 0.53, 0.54, 0.55, 0.56, 0.58, 0.60]}
gate_best = max(gate_table, key=lambda t: (gate_table[t]["dev"]["_j"], -t))
for v in gate_table.values():
    for s in v.values():
        s.pop("_j")
out["adopted"] = {
    "ranking": rank_best, "ranking_ndcg3_answerable": rank_table[rank_best],
    "lexical_ndcg3_answerable": rank_table["lexical"],
    "coverage_flag": f"best dense similarity < {gate_best} -> result 'low-coverage' (claims still "
                     "returned)", "coverage_gate": gate_best, "coverage_flag_rates": gate_table[gate_best],
    "rankers": rank_table, "gates": {str(k): v for k, v in gate_table.items()}}
print(json.dumps(out["adopted"], indent=1)[:1500])

(ROOT / "research/eval/claims-v1-analysis.json").write_text(json.dumps(out, indent=1) + "\n", "utf-8")
print(json.dumps({k: out[k] for k in ("pairs", "labels", "agreement_on_shared", "chosen_on_dev",
                                      "by_kind_answerable", "dev_ranking")}, indent=1))
for n in ("lexical (current)", best):
    print(n, "\n test", table[n]["test"], "\n all ", table[n]["all"])
