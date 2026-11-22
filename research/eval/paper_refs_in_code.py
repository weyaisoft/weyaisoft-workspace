#!/usr/bin/env python3
"""Experiment E12b: can engineer -> paper links be discovered automatically from engineers' own
code? Uses GitHub code search (authenticated; 10 requests/minute) for paper references in repos
owned by each engineer's verified GitHub account. Output: research/eval/paper-refs-in-code.json.

Candidates only: a reference in a repo is not evidence that the engineer wrote it (check commit
authorship before linking), and not an endorsement of the paper.
"""
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import collect  # noqa: E402
import eprofiles as ep  # noqa: E402

QUERIES = ['"arxiv.org/abs"', '"doi.org/10."', '"based on the paper"']
REF = re.compile(r"arxiv\.org/(?:abs|pdf)/(\d{4}\.\d{4,5})|doi\.org/(10\.\d{4,9}/\S+)", re.I)


def github_login(eid):
    for s in ep.json_file(ep.known(eid) / "sources.json")["sources"]:
        m = re.match(r"https://github\.com/([A-Za-z0-9-]+)/?$", s.get("url", ""))
        if m and s.get("status") == "verified":
            return m.group(1)
    return None


def main():
    http = collect.Http(token=collect.github_token())
    out, started = {}, time.monotonic()
    for e in ep.index():
        login = github_login(e["id"])
        if not login:
            out[e["id"]] = {"login": None, "note": "no verified GitHub account source"}
            continue
        rows = []
        for q in QUERIES:
            url = "https://api.github.com/search/code?" + urllib.parse.urlencode(
                {"q": f"{q} user:{login}", "per_page": 100})
            status, body, headers = http.get(url, "application/vnd.github.text-match+json")
            if status != 200:
                rows.append({"query": q, "status": status})
                continue
            data = json.loads(body)
            refs = set()
            for item in data.get("items", []):
                for tm in item.get("text_matches", []):
                    for m in REF.finditer(tm.get("fragment", "")):
                        refs.add(m.group(1) or m.group(2))
            rows.append({"query": q, "total": data.get("total_count"),
                         "files": [f"{i['repository']['full_name']}/{i['path']}"
                                   for i in data.get("items", [])][:20],
                         "paper_ids_in_fragments": sorted(refs)})
            time.sleep(6.5)  # code search: 10 requests per minute (GitHub docs)
        out[e["id"]] = {"login": login, "results": rows}
    summary = {eid: sum(r.get("total") or 0 for r in v.get("results", []))
               for eid, v in out.items()}
    res = {"run_at": collect.now(), "requests": http.used,
           "elapsed_s": round(time.monotonic() - started, 1), "hits_per_engineer": summary,
           "detail": out}
    (ROOT / "research" / "eval" / "paper-refs-in-code.json").write_text(
        json.dumps(res, indent=1, ensure_ascii=False) + "\n", "utf-8")
    print(json.dumps({k: res[k] for k in ("requests", "elapsed_s", "hits_per_engineer")},
                     indent=1))


if __name__ == "__main__":
    main()
