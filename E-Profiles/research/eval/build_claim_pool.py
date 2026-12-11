#!/usr/bin/env python3
"""Candidate pools for the paper-claim retrieval evaluation (E16).

For every query in research/eval/paper-queries-v1.json: every claim the lexical ranker returns,
plus the dense (bge-m3, embedding service) top DENSE_TOP claims. Writes
- data/eval/claims-v1-pool.json: per query, lexical and dense scores and ranks for every claim;
- data/eval/claims-v1-label-<n>.jsonl: blind labelling packages (query + claim text only,
  shuffled, no scores); OVERLAP pairs are in every package.
"""
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import eprofiles as ep  # noqa: E402
import research_papers as rp  # noqa: E402

DENSE_TOP = 8
OVERLAP = 24


def claim_text(cid):
    data = rp.load()
    c = data["claims"][cid]
    p = data["papers"][c["paper_id"]]
    cond = c.get("conditions") or {}
    return {"claim_id": cid, "paper": p.get("title"), "claim": c.get("claim"),
            "conditions": cond, "limitations": c.get("limitations") or [],
            "effectiveness": c.get("effectiveness"), "basis": c.get("basis")}


def main(n_packages=3):
    queries = json.loads((ROOT / "research/eval/paper-queries-v1.json").read_text("utf-8"))["queries"]
    cfg, why = ep._dense_config()
    assert cfg, why
    docs = rp.dense_docs()
    cid = ep.corpus_id(docs)
    pool, items = [], []
    for q in queries:
        lex = rp.rank_claims(q["query"])
        dense = ep.dense_search(cfg, docs, cid, q["query"])
        dense_rank = sorted(dense, key=lambda k: -dense[k])
        lex_rank = [c for _, c in lex]
        cands = sorted(set(lex_rank) | set(dense_rank[:DENSE_TOP]))
        pool.append({**q, "lexical": [[c, s] for s, c in lex],
                     "dense": [[c, round(dense[c], 4)] for c in dense_rank],
                     "candidates": cands})
        for c in cands:
            items.append({"query_id": q["id"], "query": q["query"], **claim_text(c)})
    out = ROOT / "data" / "eval"
    out.mkdir(parents=True, exist_ok=True)
    (out / "claims-v1-pool.json").write_text(json.dumps({"dense_model": cfg["model"],
                                                         "queries": pool}, indent=1), "utf-8")
    random.Random(16).shuffle(items)
    shared, rest = items[:OVERLAP], items[OVERLAP:]
    for i in range(n_packages):
        part = shared + rest[i::n_packages]
        random.Random(i).shuffle(part)
        (out / f"claims-v1-label-{i + 1}.jsonl").write_text(
            "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in part), "utf-8")
    print(json.dumps({"queries": len(queries), "pairs": len(items),
                      "per_package": [OVERLAP + len(rest[i::n_packages]) for i in range(n_packages)]}))


if __name__ == "__main__":
    main()
