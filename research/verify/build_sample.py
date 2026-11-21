#!/usr/bin/env python3
"""Stratified, seeded sample of decisions and methods for independent verification.

Instead of a human reading every record, a verifier from a different model family checks a random
sample against the raw collected source text. The sample's error rate estimates the corpus error
rate per engineer. For each sampled record the package holds the record, its evidence (URL,
attribution, quote, summary, limitations) and a window of raw source text around each quote, so
the verifier judges against the source, not against the extractor's summary.

python research/verify/build_sample.py --per-engineer-decisions 2 --per-engineer-methods 1 --seed 7
Writes data/verify/sample-<seed>.jsonl (gitignored: holds raw excerpts).
"""
import argparse
import json
import random
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "research" / "extract"))
import eprofiles as ep  # noqa: E402
from build_records import norm, payload_text  # noqa: E402

WINDOW = 1500  # characters each side of a quote: enough for the surrounding argument


def excerpt(eid, ev):
    for path in (ROOT / "research" / "collection" / eid).glob("*.jsonl"):
        for line in path.read_text("utf-8").splitlines():
            env = json.loads(line)
            if env.get("content_hash") != ev.get("content_hash"):
                continue
            raw = ROOT / env["payload_pointer"]
            if not raw.exists():
                return None, "raw payload missing on this machine"
            text = norm(payload_text(env))
            quote = norm(ev.get("quote") or "")
            i = text.find(quote) if quote else 0
            if i < 0:
                return None, "quote not found in raw payload"
            return text[max(0, i - WINDOW): i + len(quote) + WINDOW], None
    return None, "no collection envelope with this content hash"


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--per-engineer-decisions", type=int, default=2)
    a.add_argument("--per-engineer-methods", type=int, default=1)
    a.add_argument("--seed", type=int, default=7)
    args = a.parse_args()
    rng = random.Random(args.seed)
    out_dir = ROOT / "data" / "verify"
    out_dir.mkdir(parents=True, exist_ok=True)
    rows = []
    for e in ep.index():
        eid = e["id"]
        evidence = {r["id"]: r for r in ep.records(eid, "evidence")}
        for kind, n in (("decisions", args.per_engineer_decisions),
                        ("methods", args.per_engineer_methods)):
            pool = ep.records(eid, kind)
            for rec in rng.sample(pool, min(n, len(pool))):
                evs = []
                for i in rec.get("evidence_ids", []):
                    ev = evidence.get(i, {})
                    text, problem = excerpt(eid, ev)
                    evs.append({k: ev.get(k) for k in ("id", "url", "attribution", "basis",
                                                       "published_at", "quote", "summary",
                                                       "limitations")}
                               | {"source_excerpt": text, "excerpt_problem": problem})
                rows.append({"engineer_id": eid, "record_type": kind, "record": rec,
                             "evidence": evs})
    path = out_dir / f"sample-{args.seed}.jsonl"
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")
    print(json.dumps({"sample": str(path.relative_to(ROOT)), "records": len(rows),
                      "engineers": len({r["engineer_id"] for r in rows}),
                      "excerpt_problems": sum(1 for r in rows for ev in r["evidence"]
                                              if ev["excerpt_problem"])}))


if __name__ == "__main__":
    main()
