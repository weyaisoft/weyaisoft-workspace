#!/usr/bin/env python3
"""Verification package for paper claims and links (the paper counterpart of build_sample.py).

python research/verify/build_paper_package.py --papers arxiv-1603.09320 ... --name papers-ann
python research/verify/build_paper_package.py --links --name links-1

Each line: record_type (claims|links), record, evidence items (quote, locator, url, summary)
with an excerpt around the quote and source_text_path, the full normalised text in
data/papers-text (run research/extract/paper_texts.py first). Output: data/verify/<name>.jsonl.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "research" / "extract"))
import eprofiles as ep  # noqa: E402
import research_papers as rp  # noqa: E402
from build_records import norm  # noqa: E402

WINDOW = 1500


def text_path(ev):
    """data/papers-text/<pid>/<version>.txt or abstract.txt for a paper evidence URL."""
    pid = ev["paper_id"]
    url = ev["url"].rstrip("/")
    tail = url.rsplit("/", 1)[-1]
    name = "abstract.txt"
    if "v" in tail and tail.split("v")[-1].isdigit():
        name = "v" + tail.split("v")[-1] + ".txt"
    return ROOT / "data" / "papers-text" / pid / name


def excerpt(path, quote):
    if not path.exists():
        return None, f"missing {path}"
    text = norm(path.read_text("utf-8"))
    i = text.find(norm(quote or ""))
    if i < 0:
        return None, "quote not found in normalised text"
    return text[max(0, i - WINDOW // 2): i + len(quote) + WINDOW // 2], None


def paper_ev(ev):
    path = text_path(ev)
    ex, problem = excerpt(path, ev.get("quote"))
    return {k: ev.get(k) for k in ("id", "url", "attribution", "locator", "summary", "quote",
                                   "limitations")} | {
        "source_excerpt": ex, "source_text_path": path.relative_to(ROOT).as_posix(),
        "excerpt_problem": problem}


def engineer_ev(ev_id):
    eid, kind, ev = ep.find_record(ev_id)
    return {k: ev.get(k) for k in ("id", "url", "attribution", "locator", "summary", "quote",
                                   "limitations")} | {"engineer_id": eid,
                                                      "note": "engineer evidence; source text "
                                                              "under data/raw via its envelope"}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--papers", nargs="*", default=[])
    a.add_argument("--links", action="store_true", help="links that touch engineer records")
    a.add_argument("--ids-from", nargs="*", default=[],
                   help="fixes files: re-check only their fixed records (claims and links)")
    a.add_argument("--ids", nargs="*", default=[],
                   help="explicit claim or link ids (replaces --papers/--links selection)")
    a.add_argument("--name", required=True)
    args = a.parse_args()
    data = rp.load()
    rows = []
    wanted = set(args.ids)
    for f in args.ids_from:
        fx = json.loads((ROOT / f).read_text("utf-8"))
        for r in fx["results"]:
            if r.get("action") == "fixed":
                wanted.add(r.get("new_id") or r["record_id"])
                for nid in r.get("new_ids") or []:
                    wanted.add(nid)
    if wanted:
        args.papers = sorted({c["paper_id"] for cid, c in data["claims"].items() if cid in wanted})
        args.links = True
    for cid, c in data["claims"].items():
        if c["paper_id"] in args.papers and (not wanted or cid in wanted):
            rows.append({"record_type": "claims", "record": c,
                         "paper": {k: data["papers"][c["paper_id"]].get(k) for k in (
                             "paper_id", "title", "versions", "source_status", "venue")},
                         "evidence": [paper_ev(data["evidence"][e]) for e in c["evidence_ids"]]})
    if args.links:
        for ln in data["links"]:
            ends = (ln["source"], ln["target"])
            if wanted:
                if ln["id"] not in wanted:
                    continue
            elif all(e in data["papers"] or e in data["claims"] for e in ends):
                continue  # paper-to-paper links are checked with their papers' claims
            evs = [paper_ev(data["evidence"][e]) if e in data["evidence"] else engineer_ev(e)
                   for e in ln["evidence_ids"]]
            ctx = {}
            for end in ends:
                if end in data["claims"]:
                    ctx[end] = data["claims"][end]
                elif end in data["papers"]:
                    ctx[end] = {k: data["papers"][end].get(k) for k in ("title", "versions")}
                elif end.startswith("cmp-"):
                    ctx[end] = "comparison in comparisons/comparisons.jsonl"
                else:
                    try:
                        ctx[end] = ep.find_record(end)[2]
                    except ValueError:
                        ctx[end] = None
            rows.append({"record_type": "links", "record": ln, "endpoints": ctx,
                         "evidence": evs})
    found = {r["record"]["id"] for r in rows}
    unknown = sorted(set(args.ids) - found)
    if unknown:
        sys.exit(f"unknown or non-matching --ids: {unknown}")
    out = ROOT / "data" / "verify" / f"{args.name}.jsonl"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")
    probs = sum(1 for r in rows for e in r["evidence"] if e.get("excerpt_problem"))
    print(json.dumps({"file": out.relative_to(ROOT).as_posix(), "records": len(rows),
                      "excerpt_problems": probs}))


if __name__ == "__main__":
    main()
