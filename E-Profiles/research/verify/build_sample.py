#!/usr/bin/env python3
"""Verification packages: records plus the raw source text they cite.

Instead of a human reading every record, a separate verifier agent (never the extractor itself;
the same model is fine, owner rule 2026-11-22) checks records against the raw collected source text. Two modes:

  sample:  python research/verify/build_sample.py --seed 7
           seeded stratified sample (2 decisions + 1 method per engineer) to estimate error rates.
  all:     python research/verify/build_sample.py --all --batches 3 [--exclude results-7.json]
           every decision, method and evolution record, split into batches by engineer so
           parallel verifiers never share an engineer.
  ids:     python research/verify/build_sample.py --ids-from fixes-7.json --name recheck-7
           re-verify specific records after fixes.

For every evidence item the package holds the record's citation (URL, attribution, quote,
summary, limitations), an excerpt around the quote and `source_text_path`: the full normalised
source text, so the verifier can read beyond the excerpt (results-7: 4 of 42 verdicts were
"insufficient-excerpt" with a 1500-character window). Output lives in data/verify (gitignored:
raw text).
"""
import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "research" / "extract"))
import eprofiles as ep  # noqa: E402
from build_records import norm, payload_text  # noqa: E402

WINDOW = 1500  # excerpt shown inline; the full text is always available via source_text_path
OUT = ROOT / "data" / "verify"
KINDS = ("decisions", "methods", "evolution")


def source(eid, ev):
    """(excerpt, full-text path, problem) for one evidence item."""
    for path in (ROOT / "research" / "collection" / eid).glob("*.jsonl"):
        for line in path.read_text("utf-8").splitlines():
            env = json.loads(line)
            if env.get("content_hash") != ev.get("content_hash"):
                continue
            if not (ROOT / env["payload_pointer"]).exists():
                return None, None, "raw payload missing on this machine"
            text = norm(payload_text(env))
            key = hashlib.sha256(env["content_hash"].encode()).hexdigest()[:16]
            full = OUT / "texts" / f"{key}.txt"
            full.parent.mkdir(parents=True, exist_ok=True)
            full.write_text(text, "utf-8")
            quote = norm(ev.get("quote") or "")
            i = text.find(quote) if quote else 0
            if i < 0:
                return None, str(full), "quote not found in raw payload"
            return text[max(0, i - WINDOW): i + len(quote) + WINDOW], str(full), None
    return None, None, "no collection envelope with this content hash"


def package(eid, kind, rec, evidence):
    evs = []
    for i in rec.get("evidence_ids", []):
        ev = evidence.get(i, {})
        text, full, problem = source(eid, ev)
        evs.append({k: ev.get(k) for k in ("id", "url", "attribution", "basis", "published_at",
                                           "quote", "summary", "limitations")}
                   | {"source_excerpt": text, "source_text_path": full,
                      "excerpt_problem": problem})
    # Linked records (predecessor, successors, evolution events): without them a verifier cannot
    # see that a `superseded` record cites its successor (agree-11 flagged 4 records for this).
    rid = rec["id"]
    linked = []
    for k in KINDS:
        for other in ep.records(eid, k):
            if other["id"] == rid:
                continue
            if (other.get("supersedes") == rid or rec.get("supersedes") == other["id"]
                    or rid in other.get("before_ids", []) + other.get("after_ids", [])
                    or other["id"] in rec.get("before_ids", []) + rec.get("after_ids", [])):
                linked.append({"id": other["id"], "record_type": k,
                               "summary": other.get("choice") or other.get("change")
                               or other.get("description"),
                               "event_at": other.get("event_at"),
                               "lifecycle": other.get("lifecycle")})
    return {"engineer_id": eid, "record_type": kind, "record": rec, "evidence": evs,
            "linked_records": linked}


def write(name, rows):
    path = OUT / f"{name}.jsonl"
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")
    return {"file": str(path.relative_to(ROOT)), "records": len(rows),
            "engineers": sorted({r["engineer_id"] for r in rows}),
            "excerpt_problems": sum(1 for r in rows for ev in r["evidence"]
                                    if ev["excerpt_problem"])}


def ids_in(path):
    data = json.loads((ROOT / path).read_text("utf-8"))
    items = data.get("results", data) if isinstance(data, dict) else data
    return {r["record_id"] for r in items}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--per-engineer-decisions", type=int, default=2)
    a.add_argument("--per-engineer-methods", type=int, default=1)
    a.add_argument("--seed", type=int, default=7)
    a.add_argument("--all", action="store_true")
    a.add_argument("--batches", type=int, default=1)
    a.add_argument("--exclude", action="append", default=[],
                   help="results file whose record_ids are skipped (already verified)")
    a.add_argument("--ids-from", help="JSON file with record_ids (results or fixes)")
    a.add_argument("--name", help="output name (default sample-<seed> / all-<n>)")
    args = a.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    skip = set().union(*(ids_in(p) for p in args.exclude)) if args.exclude else set()
    only = ids_in(args.ids_from) if args.ids_from else None
    rng = random.Random(args.seed)
    by_engineer = {}
    for e in ep.index():
        eid = e["id"]
        evidence = {r["id"]: r for r in ep.records(eid, "evidence")}
        rows = []
        if args.all or only is not None:
            for kind in KINDS:
                for rec in ep.records(eid, kind):
                    if rec["id"] in skip or (only is not None and rec["id"] not in only):
                        continue
                    rows.append(package(eid, kind, rec, evidence))
        else:
            for kind, n in (("decisions", args.per_engineer_decisions),
                            ("methods", args.per_engineer_methods)):
                pool = ep.records(eid, kind)
                rows += [package(eid, kind, rec, evidence)
                         for rec in rng.sample(pool, min(n, len(pool)))]
        if rows:
            by_engineer[eid] = rows
    if args.all and args.batches > 1:
        # Greedy balance by record count; an engineer is never split across batches.
        bins = [[] for _ in range(args.batches)]
        for eid in sorted(by_engineer, key=lambda k: -len(by_engineer[k])):
            min(bins, key=len).extend(by_engineer[eid])
        name = args.name or "all"
        print(json.dumps([write(f"{name}-{i + 1}", b) for i, b in enumerate(bins)]))
        return
    rows = [r for rs in by_engineer.values() for r in rs]
    name = args.name or (f"sample-{args.seed}" if not (args.all or only) else "all")
    print(json.dumps(write(name, rows)))


if __name__ == "__main__":
    main()
