#!/usr/bin/env python3
"""Candidate pools for the match-v1 evaluation (E15).

For every role in research/eval/match-roles-v1.json, runs the same retrieval `match` uses (dense
when live) over all engineers and keeps every engineer the current adjacent tier would list, with
the top records it would cite. Writes:
- data/eval/match-v1-pool.json: scores and ranks (for the analysis, never shown to labellers);
- data/eval/match-v1-label-<n>.jsonl: blind labelling packages (no scores, no ranks, shuffled);
  OVERLAP pairs are in every package to measure labeller agreement.
"""
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import eprofiles as ep  # noqa: E402

KINDS = ("decisions", "methods", "evolution")
SHOW = 3  # records match cites per candidate
OVERLAP = 24


def text(kind, rec):
    keys = {"decisions": ("choice", "context", "reason", "alternatives", "tradeoffs"),
            "methods": ("name", "description", "steps", "when_to_use"),
            "evolution": ("change", "before", "after", "reason")}[kind]
    parts = []
    for k in keys:
        v = rec.get(k)
        if not v:
            continue
        if isinstance(v, list):
            v = "; ".join(x if isinstance(x, str) else json.dumps(x, ensure_ascii=False) for x in v)
        elif not isinstance(v, str):
            v = json.dumps(v, ensure_ascii=False)
        parts.append(f"{k}: {v}")
    return " | ".join(parts)[:900]


def main(n_packages=3, tag="v1", reuse=None):
    """tag "v1": live backend (dense). tag "v1-lex": run with EPROFILES_RETRIEVAL=lexical; pairs
    whose cited records equal an already-labelled pair (reuse = earlier pool tag) are not
    labelled again."""
    roles = json.loads((ROOT / "research/eval/match-roles-v1.json").read_text("utf-8"))["roles"]
    done = set()
    if reuse:
        old = json.loads((ROOT / "data/eval" / f"match-{reuse}-pool.json").read_text("utf-8"))
        done = {(r["id"], c["engineer_id"], tuple(c["records"])) for r in old["roles"]
                for c in r["candidates"]}
    eids = [e["id"] for e in ep.index()]
    pool, items = [], []
    for r in roles:
        hits = ep.ranked(r["role"], eids, KINDS, None, None)
        by = {}
        for h in hits:
            by.setdefault(h["engineer_id"], []).append(h)
        top_score = hits[0]["score"] if hits else None
        cands = []
        for eid, hs in by.items():
            cands.append({"engineer_id": eid, "best": hs[0]["score"], "n_hits": len(hs),
                          "scores": [h["score"] for h in hs[:SHOW]],
                          "records": [h["record"]["id"] for h in hs[:SHOW]]})
            if (r["id"], eid, tuple(h["record"]["id"] for h in hs[:SHOW])) in done:
                continue
            items.append({"role_id": r["id"], "task": r["task"], "role": r["role"],
                          "engineer_id": eid,
                          "records": [{"id": h["record"]["id"], "type": h["record_type"],
                                       "text": text(h["record_type"], h["record"])}
                                      for h in hs[:SHOW]]})
        cands.sort(key=lambda c: -c["best"])
        pool.append({**r, "top_score": top_score, "candidates": cands})
    out = ROOT / "data" / "eval"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"match-{tag}-pool.json").write_text(json.dumps({"retrieval": dict(ep.LAST_BACKEND),
                                                        "roles": pool}, indent=1), "utf-8")
    random.Random(15).shuffle(items)
    # The first OVERLAP items go to every labeller (agreement); the rest are split.
    shared, rest = items[:OVERLAP], items[OVERLAP:]
    for i in range(n_packages):
        part = shared + rest[i::n_packages]
        random.Random(i).shuffle(part)
        (out / f"match-{tag}-label-{i + 1}.jsonl").write_text(
            "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in part), "utf-8")
    print(json.dumps({"retrieval": ep.LAST_BACKEND, "roles": len(roles), "to_label": len(items),
                      "by_kind": {k: sum(len(p["candidates"]) for p in pool if p["kind"] == k)
                                  for k in ("in-domain", "near-domain", "off-domain")}}))


if __name__ == "__main__":
    import argparse
    a = argparse.ArgumentParser()
    a.add_argument("--tag", default="v1")
    a.add_argument("--reuse")
    args = a.parse_args()
    main(tag=args.tag, reuse=args.reuse)
