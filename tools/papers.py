#!/usr/bin/env python3
"""Research papers as first-class subjects, reusing the collector (tools/collect.py) envelopes.

  python tools/papers.py add --arxiv 1603.09320 [--all-versions]
      Creates papers/arxiv-<id>/sources.json if needed, collects arXiv metadata (all versions,
      licence) and version text, the OpenAlex work (venue, type, retraction flag) and, when the
      paper has a publisher DOI, its Crossref record (corrections, retractions). Rerunning only
      adds revisions when something changed (new version, correction, retraction).
  python tools/papers.py build <paper_id>|--all
      Writes papers/<id>/paper.json from the newest envelopes (no hand-written metadata).
  python tools/papers.py links
      Rebuilds links/links.jsonl from the paper specs and research/extract/links.spec.json.

Status vocabulary (docs/PAPER-INTELLIGENCE.md, question 1 of 4): preprint, peer-reviewed,
corrected, retracted, withdrawn, unknown. Peer review is NOT effectiveness; see docs/EVIDENCE.md.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collect  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
PAPERS = ROOT / "papers"
PEER_REVIEWED_TYPES = {"journal-article", "proceedings-article", "book-chapter"}


def paper_dir(pid):
    return PAPERS / pid


def load_sources(pid):
    path = paper_dir(pid) / "sources.json"
    return json.loads(path.read_text("utf-8")) if path.exists() else {"paper_id": pid,
                                                                       "sources": []}


def save_sources(pid, data):
    path = paper_dir(pid) / "sources.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", "utf-8")


def ensure_source(pid, sid, kind, url, note):
    data = load_sources(pid)
    if sid not in {s["id"] for s in data["sources"]}:
        data["sources"].append({"id": sid, "kind": kind, "url": url, "status": "verified",
                                "note": note})
        save_sources(pid, data)
    return sid


def update_index(pid):
    path = PAPERS / "index.json"
    data = json.loads(path.read_text("utf-8")) if path.exists() else {"papers": []}
    if pid not in data["papers"]:
        data["papers"] = sorted(data["papers"] + [pid])
        path.write_text(json.dumps(data, indent=2) + "\n", "utf-8")


def run(fn, http, store, **kw):
    return fn(argparse.Namespace(**kw), http, store)


def add(arxiv_id, all_versions=False, http=None):
    m = collect.ARXIV_ID_RE.match(arxiv_id.strip())
    if not m:
        raise ValueError(f"not an arXiv id: {arxiv_id}")
    aid = m.group(1)
    pid = f"arxiv-{aid}"
    http = http or collect.Http()
    out = {"paper_id": pid}
    used_before = http.used
    sid = ensure_source(pid, f"{pid}-arxiv", "arxiv", f"https://arxiv.org/abs/{aid}",
                        "arXiv OAI-PMH metadata + version text")
    update_index(pid)
    out["arxiv"] = run(collect.arxiv, http, collect.Store(pid, sid, subject="papers"),
                       arxiv_id=aid, version=None, all_versions=all_versions)
    sid = ensure_source(pid, f"{pid}-openalex", "openalex", f"doi:10.48550/arXiv.{aid}",
                        "OpenAlex work (merges preprint and published versions)")
    try:
        out["openalex"] = run(collect.openalex, http, collect.Store(pid, sid, subject="papers"),
                              work=f"10.48550/arXiv.{aid}")
    except RuntimeError as exc:
        out["openalex"] = {"error": str(exc)}
    doi = None
    oa_doi = (out["openalex"].get("openalex_id") and _latest(pid, "paper_index_record"))
    if oa_doi:
        doi = (json.loads((ROOT / oa_doi["payload_pointer"]).read_text("utf-8")).get("doi") or "")
        doi = doi.replace("https://doi.org/", "") or None
    if doi and not doi.lower().startswith("10.48550/"):
        sid = ensure_source(pid, f"{pid}-crossref", "crossref", f"https://doi.org/{doi}",
                            "Crossref record of the published version (corrections, retractions)")
        out["crossref"] = run(collect.crossref, http, collect.Store(pid, sid, subject="papers"),
                              doi=doi)
    out["requests"] = http.used - used_before
    out["paper"] = build(pid)
    return out


def envelopes(pid):
    rows = []
    for path in (collect.COLLECTION / "papers" / pid).glob("*.jsonl"):
        rows += [json.loads(ln) for ln in path.read_text("utf-8").splitlines() if ln.strip()]
    return rows


def _latest(pid, kind):
    rows = [e for e in envelopes(pid) if e["kind"] == kind]
    return max(rows, key=lambda e: e["collected_at"]) if rows else None


def build(pid):
    meta_env = _latest(pid, "paper_metadata")
    if not meta_env:
        raise RuntimeError(f"{pid}: no arXiv metadata collected")
    meta = json.loads((ROOT / meta_env["payload_pointer"]).read_text("utf-8"))
    oa_env, cr_env = _latest(pid, "paper_index_record"), _latest(pid, "paper_registry_record")
    oa = json.loads((ROOT / oa_env["payload_pointer"]).read_text("utf-8")) if oa_env else {}
    cr = json.loads((ROOT / cr_env["payload_pointer"]).read_text("utf-8")) if cr_env else {}
    updates = (cr_env or {}).get("updates") or []
    status, basis = "preprint", ["arXiv preprint"]
    src = (oa.get("primary_location") or {}).get("source") or {}
    if cr.get("type") in PEER_REVIEWED_TYPES:
        venue = (cr.get("container-title") or [None])[0]
        status, basis = "peer-reviewed", [f"Crossref type {cr['type']} in {venue}"]
    elif src.get("type") in ("journal", "conference", "book series"):
        # No Crossref DOI for the published version (e.g. ICLR via OpenReview). pap-0002 found
        # agents repeating our 'preprint' label for an ICLR 2026 paper as fact.
        status, basis = "peer-reviewed", [f"OpenAlex primary location: {src.get('type')} "
                                          f"'{src.get('display_name')}' (no Crossref record)"]
    if meta.get("withdrawn_signal"):
        status, basis = "withdrawn", basis + ["arXiv comments mention withdrawal"]
    if any((u.get("type") or "").lower() in ("correction", "erratum", "corrigendum")
           for u in updates):
        status, basis = "corrected", basis + ["Crossref correction notice"]
    if oa.get("is_retracted") or any((u.get("type") or "").lower() == "retraction"
                                     for u in updates):
        status, basis = "retracted", basis + ["retraction flagged (OpenAlex or Crossref)"]
    texts = sorted((e for e in envelopes(pid) if e["kind"] == "paper_text"),
                   key=lambda e: e["collected_at"])
    paper = {
        "paper_id": pid,
        "title": meta.get("title"),
        "authors": meta.get("authors"),
        "ids": {"arxiv": meta.get("id"), "doi": (oa.get("doi") or "").replace(
            "https://doi.org/", "") or None, "openalex": (oa.get("id") or "").rsplit("/", 1)[-1]
            or None},
        "versions": meta.get("versions"),
        "license": meta.get("license"),
        "venue": ((oa.get("primary_location") or {}).get("source") or {}).get("display_name"),
        "published_version_date": cr.get("published") and "-".join(
            f"{p:02d}" for p in cr["published"]["date-parts"][0]),
        "source_status": status,
        "source_status_basis": basis,
        "updates": updates,
        "texts": [{"version": e.get("arxiv_version"), "from": e.get("text_from"),
                   "content_hash": e["content_hash"], "collected_at": e["collected_at"]}
                  for e in texts],
        "built_from": sorted({e["content_hash"] for e in (meta_env, oa_env, cr_env) if e}),
        "built_at": collect.now(),
        "note": "Derived from collected envelopes by tools/papers.py build; do not hand-edit. "
                "source_status says nothing about whether the paper's claims hold.",
    }
    (paper_dir(pid) / "paper.json").write_text(json.dumps(paper, indent=2, ensure_ascii=False)
                                               + "\n", "utf-8")
    return {k: paper[k] for k in ("paper_id", "title", "source_status", "venue")}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    ad = sub.add_parser("add")
    ad.add_argument("--arxiv", action="append", required=True,
                    help="arXiv id; repeatable (one client, so Crawl-delay holds across papers)")
    ad.add_argument("--all-versions", action="store_true")
    bd = sub.add_parser("build")
    bd.add_argument("paper_id", nargs="?")
    bd.add_argument("--all", action="store_true")
    sub.add_parser("links")
    a = p.parse_args()
    try:
        if a.cmd == "links":
            import research_papers
            rows = research_papers.build_links()
            out = {"links": len(rows)}
        elif a.cmd == "add":
            http = collect.Http()
            out = [add(x, a.all_versions, http) for x in a.arxiv]
        else:
            ids = json.loads((PAPERS / "index.json").read_text("utf-8"))["papers"] if a.all \
                else [a.paper_id]
            out = [build(pid) for pid in ids]
        print(json.dumps({"ok": True, "data": out}, indent=2, ensure_ascii=False))
        return 0
    except (ValueError, RuntimeError, PermissionError, OSError) as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
