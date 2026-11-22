"""Research papers, claims and links for E-Profiles agents (docs/PAPER-INTELLIGENCE.md).

Data (built, not hand-edited):
  papers/index.json                       paper ids
  papers/<id>/paper.json                  metadata from collector envelopes (tools/papers.py build)
  papers/<id>/evidence.jsonl, claims.jsonl  from research/extract/papers/<id>.spec.json
                                          (research/extract/build_records.py --paper <id>)
  links/links.jsonl                       typed relations between papers, claims, engineer
                                          records and code artifacts (build_links below)

Four independent axes per claim (never collapsed into one score): source_status (paper.json),
basis, effectiveness (docs/EVIDENCE.md vocabulary), replication.
"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAPERS = ROOT / "papers"
LINKS = ROOT / "links" / "links.jsonl"
LINK_SPECS = [ROOT / "research" / "extract" / "links.spec.json"]

CLAIM_BASIS = {"demonstrated-experiment", "author-assertion", "formal-proof", "inferred",
               "disputed"}
EFFECTIVENESS = {"theoretical", "observed", "validated", "failed", "mixed", "unknown"}
REPLICATION = {"unknown", "code-available", "independently-replicated",
               "independently-contradicted", "production-reported"}
SOURCE_STATUS = {"preprint", "peer-reviewed", "corrected", "retracted", "withdrawn", "unknown"}
RELATIONS = {
    "proposes", "implements", "extends", "refines", "replicates", "challenges", "contradicts",
    "supersedes", "uses", "uses-in-production", "evaluates", "informs",
}
# Relations that weaken or dispute the target; surfaced prominently to agents.
ADVERSE = {"challenges", "contradicts", "supersedes"}


def _jsonl(path):
    if not path.exists():
        return []
    return [json.loads(ln) for ln in path.read_text("utf-8").splitlines() if ln.strip()]


def paper_ids():
    path = PAPERS / "index.json"
    return json.loads(path.read_text("utf-8"))["papers"] if path.exists() else []


_CACHE = {}


def load():
    """{papers: {id: paper}, claims: {id: claim}, evidence: {id: ev}, links: [..]} (cached)."""
    if _CACHE:
        return _CACHE
    papers, claims, evidence = {}, {}, {}
    for pid in paper_ids():
        pj = PAPERS / pid / "paper.json"
        papers[pid] = json.loads(pj.read_text("utf-8")) if pj.exists() else {"paper_id": pid}
        for ev in _jsonl(PAPERS / pid / "evidence.jsonl"):
            evidence[ev["id"]] = ev
        for c in _jsonl(PAPERS / pid / "claims.jsonl"):
            claims[c["id"]] = c
    _CACHE.update(papers=papers, claims=claims, evidence=evidence, links=_jsonl(LINKS))
    return _CACHE


def reset_cache():
    _CACHE.clear()


PAPER_ROUNDS = ROOT / "research" / "verify" / "paper-rounds.json"


def verification_of(record_id):
    """Latest verification status of a claim or link (research/verify/paper-rounds.json)."""
    import eprofiles as ep
    return ep.verification(PAPER_ROUNDS).get(record_id, {"verdict": "unverified"})


def link_id(relation, source, target):
    return "link-" + hashlib.sha1(f"{relation}|{source}|{target}".encode("utf-8")).hexdigest()[:10]


def build_links():
    """Collect `links` from every paper spec plus research/extract/links.spec.json into
    links/links.jsonl with stable ids. Returns the rows written."""
    rows, seen = [], set()
    specs = sorted((ROOT / "research" / "extract" / "papers").glob("*.spec.json")) + \
        [p for p in LINK_SPECS if p.exists()]
    for spec_path in specs:
        spec = json.loads(spec_path.read_text("utf-8"))
        for ln in spec.get("links", []):
            row = {"id": ln.get("id") or link_id(ln["relation"], ln["source"], ln["target"]),
                   **{k: v for k, v in ln.items() if k != "id"},
                   "defined_in": spec_path.relative_to(ROOT).as_posix()}
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            rows.append(row)
    LINKS.parent.mkdir(parents=True, exist_ok=True)
    LINKS.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")
    reset_cache()
    return rows


def validate(engineer_lookup):
    """Problems (list of strings) for papers, claims and links. engineer_lookup(id) returns
    (engineer_id, kind, record) or raises ValueError, as tools/eprofiles.py find_record does."""
    data, problems = load(), []
    for pid, paper in data["papers"].items():
        if not (PAPERS / pid / "paper.json").exists():
            problems.append(f"{pid}: no paper.json (run tools/papers.py build {pid})")
            continue
        if paper.get("source_status") not in SOURCE_STATUS:
            problems.append(f"{pid}: source_status {paper.get('source_status')!r} not in "
                            f"{sorted(SOURCE_STATUS)}")
    versions = {pid: {v["version"] for v in (p.get("versions") or [])}
                for pid, p in data["papers"].items()}
    for cid, c in data["claims"].items():
        pid = c.get("paper_id")
        if pid not in data["papers"]:
            problems.append(f"{cid}: unknown paper {pid}")
            continue
        if not cid.startswith(pid + "-claim-"):
            problems.append(f"{cid}: id must start with {pid}-claim-")
        for field, allowed in (("basis", CLAIM_BASIS), ("effectiveness", EFFECTIVENESS),
                               ("replication", REPLICATION)):
            if c.get(field) not in allowed:
                problems.append(f"{cid}: {field} {c.get(field)!r} not in {sorted(allowed)}")
        if not c.get("evidence_ids"):
            problems.append(f"{cid}: no evidence_ids")
        for ev in c.get("evidence_ids", []):
            if ev not in data["evidence"]:
                problems.append(f"{cid}: unknown evidence {ev}")
        bad = set(c.get("versions") or []) - versions.get(pid, set())
        if bad:
            problems.append(f"{cid}: versions {sorted(bad)} not in paper.json")
        if c.get("effectiveness") == "validated" and c.get("replication") != \
                "independently-replicated":
            problems.append(f"{cid}: 'validated' needs replication 'independently-replicated' "
                            "(docs/EVIDENCE.md: peer review or deployment is not validation)")
    for ln in data["links"]:
        lid = ln.get("id")
        if ln.get("relation") not in RELATIONS:
            problems.append(f"{lid}: relation {ln.get('relation')!r} not in {sorted(RELATIONS)}")
        if ln.get("basis") not in ("explicit", "observed", "inferred"):
            problems.append(f"{lid}: basis must be explicit, observed or inferred")
        for end in ("source", "target"):
            ref = ln.get(end)
            if not resolves(ref, engineer_lookup, ln):
                problems.append(f"{lid}: {end} {ref!r} does not resolve")
        if not ln.get("evidence_ids"):
            problems.append(f"{lid}: no evidence_ids")
        for ev in ln.get("evidence_ids", []):
            if ev not in data["evidence"]:
                try:
                    _, kind, _ = engineer_lookup(ev)
                    if kind != "evidence":
                        problems.append(f"{lid}: {ev} is a {kind} record, not evidence")
                except ValueError:
                    problems.append(f"{lid}: unknown evidence {ev}")
    return problems


def resolves(ref, engineer_lookup, link=None):
    data = load()
    if not isinstance(ref, str):
        return False
    if ref in data["papers"] or ref in data["claims"] or ref in data["evidence"]:
        return True
    if ref.startswith("artifact:"):  # code artifact: needs repo + pinned commit on the link
        art = (link or {}).get("artifact") or {}
        return bool(art.get("repo") and art.get("commit"))
    if ref.startswith("experiment:"):  # an E-Profiles experiment (research/EXPERIMENTS.md)
        return f"## {ref.split(':', 1)[1]} " in (ROOT / "research" / "EXPERIMENTS.md").read_text(
            "utf-8")
    if ref.startswith("cmp-"):
        return any(json.loads(ln).get("id") == ref for ln in (
            ROOT / "comparisons" / "comparisons.jsonl").read_text("utf-8").splitlines()
            if ln.strip())
    try:
        engineer_lookup(ref)
        return True
    except ValueError:
        return False


# --- Agent access ---------------------------------------------------------------------------

CLAIM_FIELDS = ("id", "claim", "claim_type", "conditions", "basis", "effectiveness",
                "effectiveness_note", "replication", "versions", "version_changes", "limitations",
                "open_questions")
WARNING = ("Paper claims are the authors' claims under the stated conditions, not facts about your "
           "workload. source_status (peer review) is not effectiveness; 'observed' is the authors' "
           "own measurement; only 'validated' has independent replication. Adverse links "
           "(challenges/contradicts/supersedes) are shown first. Engineer links show attributable "
           "work, never endorsement of your task. Use trace <id> (CLI `trace` or `papers --id`, MCP eprofiles_trace or eprofiles_papers id) for provenance.")


def _ev_date(ev_id):
    import eprofiles as ep
    data = load()
    if ev_id in data["evidence"]:
        return (data["evidence"][ev_id].get("published_at") or "")[:10]
    try:
        _, _, rec = ep.find_record(ev_id)
        return (rec.get("published_at") or "")[:10]
    except ValueError:
        return ""


def knowable(item, as_of):
    """Strict, as in tools/eprofiles.py: every cited evidence item published by as_of."""
    if not as_of:
        return True
    refs = [_ev_date(e) for e in item.get("evidence_ids", [])]
    return bool(refs) and all(d and d <= as_of for d in refs)


def paper_status_as_of(paper, as_of):
    """Versions and status knowable at as_of (a later retraction is not shown before it)."""
    versions = [v for v in paper.get("versions") or []
                if not as_of or (v.get("date") or "")[:10] <= as_of]
    status = paper.get("source_status")
    pub = paper.get("published_version_date")
    if as_of and status == "peer-reviewed" and pub and pub[:10] > as_of:
        status = "preprint"
    return {"source_status": status, "versions_known": [v["version"] for v in versions],
            "venue": paper.get("venue") if status != "preprint" else None}


def links_of(node_id, as_of=None):
    out = []
    for ln in load()["links"]:
        if node_id in (ln.get("source"), ln.get("target")) and knowable(ln, as_of):
            out.append(ln)
    return out


def _link_view(ln, node_id):
    other = ln["target"] if ln["source"] == node_id else ln["source"]
    direction = "out" if ln["source"] == node_id else "in"
    return {k: v for k, v in {"link": ln["id"], "relation": ln["relation"],
                              "direction": direction, "other": other, "basis": ln.get("basis"),
                              "note": ln.get("note"), "artifact": ln.get("artifact")}.items()
            if v not in (None, "", [])}


def _claim_text(c, paper):
    return " ".join([paper.get("title") or "", c.get("claim") or "",
                     json.dumps(c.get("conditions") or {}, ensure_ascii=False),
                     " ".join(c.get("assumptions") or []), " ".join(c.get("limitations") or []),
                     c.get("claim_type") or ""])


def dense_docs():
    """Claim documents for the embedding service: the same text the lexical ranker indexes."""
    data = load()
    return [{"id": cid, "text": _claim_text(c, data["papers"].get(c["paper_id"], {}))}
            for cid, c in sorted(data["claims"].items())]


def rank_claims(query, as_of=None):
    """IDF-weighted lexical ranking over claims (same tokeniser as tools/eprofiles.py)."""
    import math
    import eprofiles as ep
    data = load()
    docs = {cid: ep.tokens(_claim_text(c, data["papers"].get(c["paper_id"], {})))
            for cid, c in data["claims"].items()}
    n = len(docs)
    df = {}
    for toks in docs.values():
        for t in toks:
            df[t] = df.get(t, 0) + 1
    q = ep.tokens(query)
    hits = []
    for cid, toks in docs.items():
        c = data["claims"][cid]
        if not knowable(c, as_of):
            continue
        matched = q & toks
        score = sum(math.log((n + 1) / (df[t] + 0.5)) for t in matched)
        if matched and len(matched) >= min(2, len(q)):
            hits.append((round(score, 3), cid))
    hits.sort(key=lambda h: (-h[0], h[1]))
    return hits


def claim_view(cid, as_of=None):
    data = load()
    c = data["claims"][cid]
    paper = data["papers"].get(c["paper_id"], {})
    item = {k: c.get(k) for k in CLAIM_FIELDS if c.get(k) not in (None, [], "", {})}
    item["paper"] = {"id": c["paper_id"], "title": paper.get("title"),
                     **paper_status_as_of(paper, as_of)}
    item["evidence"] = [{"id": e, "url": data["evidence"].get(e, {}).get("url"),
                         "locator": data["evidence"].get(e, {}).get("locator")}
                        for e in c.get("evidence_ids", [])]
    rel = [_link_view(ln, cid) for ln in links_of(cid, as_of) + links_of(c["paper_id"], as_of)]
    item["adverse"] = [r for r in rel if r["relation"] in ADVERSE and r["direction"] == "in"]
    item["links"] = [r for r in rel if r not in item["adverse"]]
    return item


PACK_FIELDS = ("id", "claim", "conditions", "basis", "effectiveness", "replication",
               "version_changes")


def compact(view, score):
    """Pack form of a claim: the four axes, conditions, version changes, the challenges against
    it (with their notes, since conditions decide whether they apply) and the ids of other
    relations. Evidence, notes of non-adverse links, limitations and open questions stay behind
    trace (E12: the full view averaged ~3.5k chars, so a 6k pack held one claim)."""
    item = {"score": score, **{k: view[k] for k in PACK_FIELDS if k in view}}
    item["paper"] = {k: view["paper"].get(k) for k in ("id", "source_status", "venue")
                     if view["paper"].get(k)}
    if view["adverse"]:
        item["challenged_by"] = [{"by": a["other"], "relation": a["relation"],
                                  "note": a.get("note")} for a in view["adverse"]]
    rel = {}
    for ln in view["links"]:
        rel.setdefault(ln["relation"] + ("" if ln["direction"] == "out" else "_by"),
                       []).append(ln["other"])
    if rel:
        item["related"] = rel
    code = [{"repo": "https://github.com/" + a["artifact"]["repo"],
             "commit": a["artifact"].get("commit"), "path": a["artifact"].get("path"),
             "by": "authors' release" if a["other"].startswith("artifact:") and
             "official release" in (a["artifact"].get("attribution") or "") else a["other"]}
            for a in view["links"] if a.get("artifact") and a["relation"] == "implements"]
    if code:
        item["code"] = code
    item["urls"] = sorted({e["url"] for e in view["evidence"] if e.get("url")})
    v = verification_of(view["id"])
    item["verification"] = v["verdict"]
    return item


def _claims_calibration():
    import eprofiles as ep
    try:
        return json.loads(ep.CALIBRATION.read_text("utf-8")).get("paper_claims") or {}
    except (OSError, ValueError):
        return {}


def ranked_claims(query, as_of=None):
    """[(score, claim_id, detail)], retrieval label, best dense similarity or None.

    With the embedding service (E16): reciprocal-rank fusion of lexical hits and dense hits at or
    above the calibrated floor (better nDCG@3 than lexical on held-out queries). Without it, or
    when the claims calibration is missing or for another model: lexical only."""
    import eprofiles as ep
    lex = rank_claims(query, as_of)
    cal = _claims_calibration()
    cfg, why = ep._dense_config()
    dense, reason = None, why
    if cfg and cal.get("model") == cfg.get("model") and query.strip():
        try:
            docs = dense_docs()
            dense = ep.dense_search(cfg, docs, ep.corpus_id(docs), query)
        except Exception as exc:  # service down or revision mismatch: degrade, say so
            reason = f"dense unavailable ({type(exc).__name__}: {exc}); lexical claims"
    elif cfg:
        reason = "no claims calibration for the dense model; lexical claims"
    if dense is None:
        return ([(s, c, {"lexical_score": s}) for s, c in lex],
                {"retrieval": "lexical-claims", "reason": reason}, None)
    claims = load()["claims"]
    dense = {c: s for c, s in dense.items() if c in claims and knowable(claims[c], as_of)}
    k, floor = cal.get("rrf_k", 60), cal["dense_floor"]
    fused, detail = {}, {}
    for i, c in enumerate(sorted(dense, key=lambda c: -dense[c])):
        if dense[c] >= floor:
            fused[c] = fused.get(c, 0) + 1 / (k + i + 1)
    for i, (s, c) in enumerate(lex):
        fused[c] = fused.get(c, 0) + 1 / (k + i + 1)
        detail.setdefault(c, {})["lexical_score"] = s
    for c in fused:
        detail.setdefault(c, {})["dense_similarity"] = round(dense.get(c, 0.0), 4)
    order = sorted(fused, key=lambda c: (-fused[c], c))
    best = max(dense.values(), default=None)
    return ([(round(fused[c], 5), c, detail[c]) for c in order],
            {"retrieval": "hybrid-claims:" + cfg["model"], "reason": None}, best)


SCORE_NOTE = ("claims are in rank order; 'score' is the ranking value (reciprocal-rank fusion "
              "when hybrid, IDF sum when lexical), not a quality rating; 'dense_similarity' is "
              "semantic closeness to the query. omitted_ids are lower-ranked claims that did not "
              "fit max_chars: fetch with `trace <id>`.")
NEXT_EMPTY = ("No collected paper claim matches. Do not infer a research basis; use "
              "eprofiles_request_gap to ask for the paper, or proceed on engineering evidence "
              "alone.")
NEXT_LOW = ("The collected papers probably do not address this question (best semantic "
            "similarity {best:.3f} < {gate}). Check each claim's conditions before relying on it; "
            "request the missing research with eprofiles_request_gap.")


def search(query, as_of=None, max_chars=0, limit=None):
    """Claims pack within a size budget. No match -> 'insufficient-evidence'; matches whose best
    dense similarity is below the calibrated coverage gate -> 'low-coverage' (E16: mostly
    questions the collected papers do not answer; the claims are still returned)."""
    hits, backend, best_dense = ranked_claims(query, as_of)
    gate = _claims_calibration().get("coverage_gate")
    result = "matches" if hits else "insufficient-evidence"
    if hits and best_dense is not None and gate is not None and best_dense < gate:
        result = "low-coverage"
    pack = {"query": query, "as_of": as_of, "result": result, "claims": [], "omitted": 0,
            "omitted_ids": []}
    # Everything added after the claims counts against the budget too.
    tail = {"budget": {"max_chars": max_chars, "used_chars": 0, "approx_tokens": 0},
            "retrieval": backend["retrieval"], "retrieval_reason": backend.get("reason"),
            "best_dense_similarity": 0.0, "score_note": SCORE_NOTE, "warning": WARNING,
            "next": max(NEXT_LOW.format(best=0.0, gate=gate), NEXT_EMPTY, key=len)}
    tail["budget"].update(used_chars=10 ** 9, approx_tokens=10 ** 9)
    tail["best_dense_similarity"] = 0.123456
    used = len(json.dumps(pack)) + len(json.dumps(tail, ensure_ascii=False))
    minimum = used
    for score, cid, detail in hits:
        if limit is not None and len(pack["claims"]) >= limit:
            pack["omitted"] += 1
            pack["omitted_ids"].append(cid)
            continue
        item = compact(claim_view(cid, as_of), score)
        item.update(detail)
        size = len(json.dumps(item, ensure_ascii=False))
        if max_chars and used + size > max_chars:
            pack["omitted"] += 1
            if len(pack["omitted_ids"]) == pack["omitted"] - 1 and \
                    used + len(cid) + 4 <= max_chars:  # ids in rank order, while they fit
                pack["omitted_ids"].append(cid)
                used += len(cid) + 4
            continue
        pack["claims"].append(item)
        used += size
    if not hits:
        pack["next"] = NEXT_EMPTY
    elif result == "low-coverage":
        pack["next"] = NEXT_LOW.format(best=best_dense, gate=gate)
    pack["budget"] = {"max_chars": max_chars, "used_chars": used, "approx_tokens": used // 4}
    if max_chars and minimum > max_chars:  # header and notes alone exceed the caller's budget
        pack["budget"].update(exceeded=True, minimum_chars=minimum)
    pack["retrieval"] = backend["retrieval"]
    pack["score_note"] = SCORE_NOTE
    if backend.get("reason"):
        pack["retrieval_reason"] = backend["reason"]
    if best_dense is not None:
        pack["best_dense_similarity"] = round(best_dense, 4)
    pack["warning"] = WARNING
    return pack


def trace(node_id):
    """Full provenance for a paper, claim, paper evidence item or link."""
    data = load()
    if node_id in data["evidence"]:
        ev = data["evidence"][node_id]
        return {"type": "evidence", "record": ev,
                "used_by": [cid for cid, c in data["claims"].items()
                            if node_id in c.get("evidence_ids", [])] +
                [ln["id"] for ln in data["links"] if node_id in ln.get("evidence_ids", [])]}
    for ln in data["links"]:
        if ln["id"] == node_id:
            return {"type": "link", "record": ln,
                    "evidence": [data["evidence"][e] for e in ln.get("evidence_ids", [])
                                 if e in data["evidence"]],
                    "verification": verification_of(node_id)}
    if node_id in data["claims"]:
        c = data["claims"][node_id]
        evs = [data["evidence"][e] for e in c.get("evidence_ids", []) if e in data["evidence"]]
        return {"type": "claim", "record": c, "paper": data["papers"].get(c["paper_id"]),
                "evidence": evs, "links": [_link_view(ln, node_id) for ln in links_of(node_id)]}
    if node_id in data["papers"]:
        claims = [cid for cid, c in data["claims"].items() if c["paper_id"] == node_id]
        return {"type": "paper", "record": data["papers"][node_id], "claims": claims,
                "links": [_link_view(ln, node_id) for ln in links_of(node_id)]}
    raise ValueError("Unknown paper, claim, evidence or link id: " + node_id)


# --- Capability matching (docs/RESEARCH-TO-ENGINEERING.md) ------------------------------------

DIRECT_RELATIONS = {"implements", "uses", "uses-in-production", "replicates", "evaluates",
                    "extends"}


def _paper_of(node):
    data = load()
    if node in data["papers"]:
        return node
    if node in data["claims"]:
        return data["claims"][node]["paper_id"]
    return None


def adjacent_cutoffs():
    """{'dense': {...}, 'lexical': {...}} from research/eval/calibration.json (E15), or {}."""
    import eprofiles as ep
    try:
        return json.loads(ep.CALIBRATION.read_text("utf-8")).get("match_adjacent") or {}
    except (OSError, ValueError):
        return {}


def _cutoff_for(cal, retrieval):
    """The measured adjacent cut-off for the backend that answered, or None (no cut applied)
    when it was not measured for that backend or dense model."""
    if retrieval.startswith("dense:"):
        c = cal.get("dense") or {}
        if c.get("model") != retrieval[len("dense:"):]:
            return None
        backend = "dense"
    else:
        c, backend = cal.get("lexical") or {}, "lexical"
    if not isinstance(c.get("min_best"), (int, float)):
        return None
    test = c.get("test_roles") or {}
    share = c.get("weak_relevant_share")
    frac = c.get("min_fraction_of_top")
    return {"backend": backend, "min_best_similarity": c["min_best"],
            "min_fraction_of_top": frac if isinstance(frac, (int, float)) else None,
            "measured": (f"E15 held-out roles: precision {test.get('precision_relevant')}, recall "
                         f"{test.get('recall_relevant')} for 'adjacent'"
                         + (f"; {round(100 * share)}% of weak_matches were relevant"
                            if isinstance(share, (int, float)) else ""))}


def match(task, roles=None, paper_ids=None, engineer_ids=None, as_of=None, per_role=None):
    """Engineer profiles per implementation role, by tier, from attributable records only.

    direct:   the engineer has a record linked (implements/uses/replicates/evaluates/extends) to
              one of the papers or claims in scope, and a record retrieved for the role.
    adjacent: the engineer's best record retrieved for the role clears the measured cut-off
              (calibration.json match_adjacent, E15: precision 0.947 dense / 0.818 lexical on
              held-out roles); the cited records are the reason.
    weak_matches: retrieved, but below that cut-off (mostly not relevant in E15); ids only.
    no evidence: everyone else; listed by id only, never ranked by fame.
    Every engineer appears in exactly one list per role; per_role limits `candidates` and lists
    the rest in `candidates_not_shown`. The cut-off is per role (the backend can change if the
    embedding service fails mid-call).
    Scores are retrieval similarities, not capability ratings. The caller decomposes the task
    into roles (none given -> one role, the task itself)."""
    import eprofiles as ep
    engineer_ids = engineer_ids or [e["id"] for e in ep.index()]
    roles = roles or [task]
    scope = set(paper_ids or [])
    data = load()
    direct = {}
    for ln in data["links"] if scope else []:  # 'direct' is relative to papers in scope
        if ln.get("relation") not in DIRECT_RELATIONS or not knowable(ln, as_of):
            continue
        for mine, other in ((ln["source"], ln["target"]), (ln["target"], ln["source"])):
            p = _paper_of(other)
            if not p or p not in scope:
                continue
            try:
                eid, kind, rec = ep.find_record(mine)
            except ValueError:
                continue
            if eid in engineer_ids:
                direct.setdefault(eid, []).append({"record": mine, "type": kind,
                                                   "relation": ln["relation"], "paper": p,
                                                   "link": ln["id"], "basis": ln.get("basis")})
    out = {"task": task, "papers_in_scope": sorted(scope), "as_of": as_of, "roles": []}
    cal = adjacent_cutoffs()
    all_ids = [e["id"] for e in ep.index()]
    for role in roles:
        # Retrieve over every engineer: the cut-off's "fraction of the role's top score" was
        # measured against all engineers, not against a caller-chosen subset.
        hits_all = ep.ranked(role, all_ids, ("decisions", "methods", "evolution"), None, as_of)
        wanted = set(engineer_ids)
        hits = [h for h in hits_all if h["engineer_id"] in wanted]
        backend_used = ep.LAST_BACKEND["retrieval"]
        cut = _cutoff_for(cal, backend_used)
        min_best = None
        if cut:
            min_best = cut["min_best_similarity"]
            if cut["min_fraction_of_top"] and hits_all:
                min_best = max(min_best, cut["min_fraction_of_top"] * hits_all[0]["score"])
        by_eng = {}
        for h in hits:
            by_eng.setdefault(h["engineer_id"], []).append(h)
        cands, linked_only, weak = [], [], []
        for eid in engineer_ids:
            recs = by_eng.get(eid, [])
            if not recs:
                # A paper link alone does not show capability for this role (E12: antirez's
                # HNSW link made him 'direct' for capacity planning before this check).
                if eid in direct:
                    linked_only.append(eid)
                continue
            if eid not in direct and min_best is not None and recs[0]["score"] < min_best:
                weak.append({"engineer_id": eid, "best_record": recs[0]["record"]["id"],
                             "similarity": recs[0]["score"]})
                continue
            tier = "direct" if eid in direct else "adjacent"
            ver = []
            for h in recs[:3]:
                v = ep.verification_of(h["record"]["id"])
                ver.append({"id": h["record"]["id"], "type": h["record_type"],
                            "similarity": h["score"], "basis": h["record"].get("basis") or
                            h["record"].get("reason_basis"),
                            "effectiveness": h["record"].get("effectiveness"),
                            "summary": (h["record"].get("choice") or h["record"].get("name") or
                                        h["record"].get("change") or "")[:240],
                            "verification": v.get("verdict")})
            cand = {"engineer_id": eid, "tier": tier, "direct_links": direct.get(eid, []),
                    "records": ver}
            if tier == "direct" and min_best is not None and recs[0]["score"] < min_best:
                # The paper link is the evidence for 'direct'; the role match itself is weak.
                cand["role_match"] = "weak (best record below the adjacent cut-off)"
            cands.append(cand)
        order = {"direct": 0, "adjacent": 1}
        cands.sort(key=lambda c: (order[c["tier"]],
                                  -max([r["similarity"] for r in c["records"]] or [0])))
        for i, c in enumerate(cands, 1):
            c["rank"] = i
        weak.sort(key=lambda w: -w["similarity"])
        listed = ({c["engineer_id"] for c in cands} | set(linked_only)
                  | {w["engineer_id"] for w in weak})
        entry = {"role": role, "retrieval": backend_used, "adjacent_cutoff": cut,
                 "adjacent_min_similarity": round(min_best, 4) if min_best is not None else None,
                 "candidates": cands[:per_role] if per_role else cands,
                 "candidates_not_shown": [c["engineer_id"] for c in cands[per_role:]]
                 if per_role else [],
                 "paper_linked_without_role_evidence": linked_only,
                 "weak_matches": weak,
                 "no_evidence": sorted(set(engineer_ids) - listed)}
        out["roles"].append(entry)
        out.setdefault("_cuts", []).append(cut)
    cuts = out.pop("_cuts", [])
    out["retrieval"] = dict(ep.LAST_BACKEND)
    if cuts and all(c == cuts[0] for c in cuts):
        out["adjacent_cutoff"] = cuts[0]
    elif cuts:
        out["adjacent_cutoff"] = "differs by role (retrieval backend changed); see each role"
    out["warning"] = ("Profile-based suggestions from attributable records, not the engineers' "
                      "participation or endorsement. 'adjacent' means similar recorded work, not "
                      "proven skill at this task; 'weak_matches' are mostly unrelated. Test fit "
                      "with a small experiment.")
    return out
