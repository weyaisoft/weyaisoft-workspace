#!/usr/bin/env python3
"""Read-only E-Profiles bootstrap CLI and library. JSON stdout; Python stdlib only."""
import argparse
import json
import os
import re
import sys
from pathlib import Path

if __name__ == "__main__":
    # advisor.py and research_papers.py `import eprofiles`; without this alias the CLI would hold
    # a second copy of the module, and retrieval metadata (LAST_BACKEND) set by one copy would not
    # reach the response envelope built by the other.
    sys.modules.setdefault("eprofiles", sys.modules[__name__])

ROOT = Path(__file__).resolve().parents[1]
ENGINEERS = ROOT / "engineers"
COLLECTION = ROOT / "research" / "collection"
TAXONOMY = ROOT / "taxonomy" / "buckets.json"
COMPARISONS = ROOT / "comparisons" / "comparisons.jsonl"
VALID_RELATIONS = {"aligned", "differs", "partially-aligned", "context-dependent"}
CALIBRATION = ROOT / "research" / "eval" / "calibration.json"


def _calibration():
    """Match thresholds chosen from data by research/eval/calibrate.py (in-domain labelled
    queries vs off-domain queries). Without a calibration file: no thresholds."""
    try:
        cal = json.loads(CALIBRATION.read_text("utf-8"))
        score = float(cal["min_score"]) if cal.get("separable") else 0.0
        return score, int(cal.get("min_terms") or 1)
    except (OSError, ValueError, KeyError, TypeError):
        return 0.0, 1


MIN_SCORE, MIN_TERMS = _calibration()
_IDF = {}
RECORD_TYPES = ("evidence", "decisions", "methods", "evolution")
VALID_SOURCE_STATES = {"candidate", "verified", "collecting", "active", "blocked", "unavailable", "retired"}
VALID_BASIS = {"explicit", "observed", "inferred", "disputed", "unknown"}
VALID_EFFECTIVENESS = {"theoretical", "observed", "validated", "failed", "mixed", "unknown"}
VALID_LIFECYCLE = {"current", "historical", "superseded", "disputed"}
STOPWORDS = {"and", "the", "for", "with", "into", "from", "using", "that", "this", "should",
             "what", "how", "when", "which", "our", "use", "are", "not", "but", "can"}
# Fields that go into a compact context pack; everything else stays behind `trace`.
COMPACT = {
    "decisions": ("id", "problem", "choice", "alternatives", "rationale", "basis", "lifecycle",
                  "supersedes", "event_at", "outcome", "questions", "evidence_ids"),
    "methods": ("id", "name", "description", "basis", "effectiveness", "conditions", "lifecycle",
                "questions", "evidence_ids"),
    "evolution": ("id", "change", "event_at", "reason", "reason_basis", "before_ids", "after_ids",
                  "evidence_ids"),
    "evidence": ("id", "url", "basis", "attribution", "published_at", "summary"),
}


def json_file(path):
    return json.loads(path.read_text(encoding="utf-8"))


def index():
    return json_file(ENGINEERS / "index.json")["engineers"]


def known(engineer_id):
    if engineer_id not in {e["id"] for e in index()}:
        raise ValueError("Unknown engineer: " + engineer_id)
    return ENGINEERS / engineer_id


def records(engineer_id, kind):
    known(engineer_id)
    path = ENGINEERS / engineer_id / (kind + ".jsonl")
    if not path.exists():
        return []
    result = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path}:{n}: {exc}") from exc
        if not isinstance(obj, dict):
            raise ValueError(f"{path}:{n}: expected object")
        result.append(obj)
    return result


def load_buckets():
    """taxonomy/buckets.json plus taxonomy/proposals/*.json. A proposal file adds questions to an
    existing bucket id or adds a new bucket; proposed entries carry "proposed": true until a
    curator merges them. This lets parallel research agents extend the taxonomy without editing
    the same file."""
    if not TAXONOMY.exists():
        return []
    buckets = [dict(b, questions=list(b["questions"])) for b in json_file(TAXONOMY)["buckets"]]
    by_id = {b["id"]: b for b in buckets}
    for path in sorted((TAXONOMY.parent / "proposals").glob("*.json")):
        for b in json_file(path).get("buckets", []):
            qs = [dict(q, proposed=True, proposed_in=path.name) for q in b.get("questions", [])]
            if b["id"] in by_id:
                by_id[b["id"]]["questions"] += qs
            else:
                nb = dict(b, questions=qs, proposed=True)
                buckets.append(nb)
                by_id[b["id"]] = nb
    return buckets


def questions_index():
    """{question_id: {question, keywords, bucket_id, bucket_name}} from taxonomy/buckets.json."""
    if not TAXONOMY.exists():
        return {}
    out = {}
    for b in load_buckets():
        for q in b["questions"]:
            if q["id"] in out:
                raise ValueError("duplicate question id " + q["id"])
            out[q["id"]] = {"question": q["question"], "keywords": q.get("keywords", []),
                            "bucket_id": b["id"], "bucket_name": b["name"]}
    return out


def comparisons():
    """Every comparisons/*.jsonl file (parallel curators each write their own file)."""
    out = []
    for path in sorted(COMPARISONS.parent.glob("*.jsonl")):
        out += [json.loads(line) for line in path.read_text("utf-8").splitlines()
                if line.strip()]
    return out


VERIFY_ROUNDS = ROOT / "research" / "verify" / "rounds.json"
_VERIFICATION = {}
_VERIFICATION_OTHER = {}


def verification(rounds_path=None):
    """{record_id: status} from research/verify/rounds.json (or another rounds file, e.g.
    paper-rounds.json), latest event wins. A status is the verifier's verdict ("supported",
    "minor-issue", "overstated", ...) with its issue, or "fixed-awaiting-recheck" when a fix came
    after the last verdict ("replaced" when the fix gave the record a new id). Records never checked are absent (callers report "unverified")."""
    rounds_path = rounds_path or VERIFY_ROUNDS
    cache = _VERIFICATION if rounds_path == VERIFY_ROUNDS else _VERIFICATION_OTHER.setdefault(
        str(rounds_path), {})
    if cache or not rounds_path.exists():
        return cache
    for rnd in json_file(rounds_path)["rounds"]:
        data = json_file(rounds_path.parent / rnd["file"])
        for r in data["results"]:
            if rnd["kind"] == "results":
                status = {"verdict": r["verdict"], "verifier": data.get("verifier"),
                          "round": rnd["file"], "date": rnd.get("date")}
                if r["verdict"] != "supported" and r.get("issue"):
                    status["issue"] = r["issue"]
            elif r.get("action") == "removed":
                status = {"verdict": "removed", "round": rnd["file"]}
            elif r.get("action") == "kept":
                # The fixer disputed the verdict with source text; the dispute is the latest word.
                status = {"verdict": "disputed-by-fixer", "round": rnd["file"],
                          "issue": r.get("change")}
            else:
                status = {"verdict": "fixed-awaiting-recheck", "round": rnd["file"],
                          "change": r.get("change")}
                # A fix that changed a link's relation or endpoints gives it a new id: the new
                # record awaits its re-check and the old id points to it.
                new = [i for i in [r.get("new_id"), *(r.get("new_ids") or [])]
                       if i and i != r["record_id"]]
                for nid in new:
                    cache[nid] = dict(status)
                if new:
                    status = {"verdict": "replaced", "round": rnd["file"], "by": new}
            cache[r["record_id"]] = status
    return cache


def verification_of(record_id):
    return verification().get(record_id, {"verdict": "unverified"})


def question_text(item, qindex):
    """Bucket and question wording for a record, appended to its searchable text."""
    parts = []
    for qid in item.get("questions", []):
        q = qindex.get(qid)
        if q:
            parts += [q["bucket_name"], q["question"], " ".join(q["keywords"])]
    return " ".join(parts)


def record_date(item):
    return (item.get("event_at") or item.get("published_at") or "")[:10] or None


def stem(word):
    """Light suffix stripping so 'throttling', 'throttled' and 'throttles' match (E7)."""
    for suffix in ("ingly", "ings", "ing", "edly", "ed", "ies", "es", "s", "ly"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            word = word[: -len(suffix)]
            return word + "y" if suffix == "ies" else word
    return word


def tokens(text):
    return {stem(w) for w in re.findall(r"[a-z0-9][a-z0-9_-]{2,}", text.lower())
            if w not in STOPWORDS}


def idf_table():
    """Inverse document frequency of every token over all records of all engineers (each record
    plus its bucket/question wording is one document). A word found in most records, such as
    'plan', carries little weight; a rare word carries a lot."""
    import math
    if _IDF:
        return _IDF
    qindex = questions_index()
    docs = 0
    df = {}
    for e in index():
        for kind in RECORD_TYPES:
            for rec in records(e["id"], kind):
                docs += 1
                for t in tokens(json.dumps(rec, ensure_ascii=False) + " " +
                                question_text(rec, qindex)):
                    df[t] = df.get(t, 0) + 1
    _IDF.update({t: math.log((docs + 1) / (n + 0.5)) for t, n in df.items()})
    _IDF["__unseen__"] = math.log(docs + 1)
    return _IDF


def knowable(item, kind, date, ev_dates, as_of):
    """True if the record could have been written from sources published on or before as_of.
    Strict: every cited evidence item must be dated and published by as_of. A record whose
    wording draws on later evidence would otherwise leak hindsight into held-out tests."""
    if date and date > as_of:
        return False
    if kind == "evidence":
        return not (item.get("published_at") or "")[:10] > as_of
    refs = [ev_dates.get(i, "") for i in item.get("evidence_ids", [])]
    return bool(refs) and all(d and d <= as_of for d in refs)


def lexical_ranked(query, engineer_ids, kinds, limit=None, as_of=None):
    """IDF-weighted lexical ranking: score = sum of the rarity weights of query words found in
    the record (and its bucket/question wording). Matches below the calibrated MIN_SCORE are
    dropped. as_of hides records not knowable then; undated records are kept and flagged."""
    q = tokens(query)
    results = []
    if not q:
        return results
    qindex = questions_index()
    idf = idf_table()
    for eid in engineer_ids:
        ev_dates = {r["id"]: (r.get("published_at") or "")[:10] for r in records(eid, "evidence")}
        for kind in kinds:
            for item in records(eid, kind):
                date = record_date(item)
                if as_of and not knowable(item, kind, date, ev_dates, as_of):
                    continue
                text = json.dumps(item, ensure_ascii=False) + " " + question_text(item, qindex)
                matched = q & tokens(text)
                score = round(sum(idf.get(t, idf["__unseen__"]) for t in matched), 3)
                if score and len(matched) >= min(MIN_TERMS, len(q)) and score >= MIN_SCORE:
                    results.append({"engineer_id": eid, "record_type": kind, "score": score,
                                    "undated": date is None, "record": item})
    results.sort(key=lambda x: (-x["score"], x["engineer_id"], x["record_type"],
                                str(x["record"].get("id", ""))))
    return results if limit is None else results[:limit]


DENSE_KINDS = ("decisions", "methods", "evolution", "evidence")
LAST_BACKEND = {"retrieval": "none", "reason": "no retrieval in this call"}


def reset_backend():
    LAST_BACKEND.update(retrieval="none", reason="no retrieval in this call")


def response_retrieval(data):
    """(retrieval, note) for a response envelope: the backend the result itself reports (paper
    claims, match), else the last record retrieval in this call, else 'none'."""
    r = data.get("retrieval") if isinstance(data, dict) else None
    if isinstance(r, dict) and r.get("retrieval"):
        return r["retrieval"], r.get("reason")
    if isinstance(r, str):
        return r, data.get("retrieval_reason")
    return LAST_BACKEND["retrieval"], LAST_BACKEND["reason"]


def strong_cut(hits):
    """Measured record-relevance cut (E15) for the backend that answered last, or None.
    Dense: the absolute similarity cut. Lexical: only the scale-free part of the measured rule
    (fraction of the top score); the absolute lexical cut is an IDF sum measured on role-length
    queries and is unreachable for short ones."""
    import research_papers as rp
    cut = rp._cutoff_for(rp.adjacent_cutoffs(), LAST_BACKEND["retrieval"])
    if not cut:
        return None
    if LAST_BACKEND["retrieval"].startswith("dense:"):
        return cut["min_best_similarity"]
    top = max((h["score"] for h in hits), default=0)
    frac = cut.get("min_fraction_of_top")
    return round(frac * top, 4) if frac and top else None


def _dense_config():
    """Dense retrieval (E9) is used when the embedding service answers; otherwise lexical.
    EPROFILES_RETRIEVAL=lexical forces lexical (tests, offline work)."""
    if os.environ.get("EPROFILES_RETRIEVAL", "").lower() == "lexical":
        return None, "forced lexical (EPROFILES_RETRIEVAL=lexical)"
    try:
        cal = json.loads(CALIBRATION.read_text("utf-8")).get("dense") or {}
    except (OSError, ValueError):
        cal = {}
    if not cal.get("model"):
        return None, "no dense calibration in research/eval/calibration.json"
    url = os.environ.get("EPROFILES_EMBED_URL") or cal.get("default_url")
    token = os.environ.get("EPROFILES_EMBED_TOKEN")
    if not token:
        tf = Path(os.environ.get("EPROFILES_EMBED_TOKEN_FILE",
                                 Path.home() / ".config" / "eprofiles" / "embed.token"))
        token = tf.read_text("utf-8").strip() if tf.exists() else None
    if not url:
        return None, "no embedding service URL"
    return {"url": url.rstrip("/"), "token": token, **cal}, None


_DENSE_CORPUS = {}


def _dense_corpus():
    """Every record of every engineer, text identical to research/eval/run_semantic.py, so the
    threshold measured there applies unchanged."""
    if _DENSE_CORPUS:
        return _DENSE_CORPUS["docs"], _DENSE_CORPUS["id"], _DENSE_CORPUS["meta"]
    import hashlib
    qindex = questions_index()
    docs, meta = [], {}
    for e in index():
        for kind in DENSE_KINDS:
            for rec in records(e["id"], kind):
                docs.append({"id": rec["id"], "text": json.dumps(rec, ensure_ascii=False) + " " +
                             question_text(rec, qindex)})
                meta[rec["id"]] = (e["id"], kind, rec)
    cid = corpus_id(docs)
    _DENSE_CORPUS.update(docs=docs, id=cid, meta=meta)
    return docs, cid, meta


def _dense_scores(cfg, query):
    docs, cid, meta = _dense_corpus()
    return dense_search(cfg, docs, cid, query), meta


def corpus_id(docs):
    import hashlib
    return hashlib.sha256("\n".join(d["id"] + "\t" + d["text"] for d in docs)
                          .encode("utf-8")).hexdigest()


def dense_search(cfg, docs, cid, query):
    """{doc_id: cosine} from the embedding service for any corpus (engineer records, paper
    claims). The service caches each corpus by id and each document's embedding by text."""
    import urllib.error
    import urllib.request

    def post(body, timeout):
        req = urllib.request.Request(cfg["url"] + "/search", data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json", **(
                                         {"Authorization": "Bearer " + cfg["token"]}
                                         if cfg.get("token") else {})})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read())
    try:
        out = post({"corpus_id": cid, "query": query}, float(cfg.get("timeout_s", 30)))
    except urllib.error.HTTPError as exc:
        if exc.code != 409:
            raise
        # First query after the corpus changed: send the documents once (embedding them takes
        # minutes on CPU; later queries reuse the cached index).
        out = post({"corpus_id": cid, "query": query, "docs": docs},
                   float(cfg.get("index_timeout_s", 1800)))
    if out.get("revision") != cfg.get("revision"):
        raise RuntimeError(f"embedding model revision {out.get('revision')} is not the "
                           f"calibrated {cfg.get('revision')}")
    return out["scores"]


def ranked(query, engineer_ids, kinds, limit=None, as_of=None):
    """Dense retrieval when the calibrated embedding service is reachable (E9), else lexical.
    Dense hits below the calibrated threshold are dropped: that is what rejects off-domain
    tasks. LAST_BACKEND records which backend answered and why, for response metadata."""
    cfg, why = _dense_config()
    if cfg and query.strip():
        try:
            scores, meta = _dense_scores(cfg, query)
            wanted, thr, results = set(engineer_ids), float(cfg["threshold"]), []
            ev_dates = {}
            for rid, score in scores.items():
                if score < thr or rid not in meta:
                    continue
                eid, kind, item = meta[rid]
                if eid not in wanted or kind not in kinds:
                    continue
                date = record_date(item)
                if as_of:
                    if eid not in ev_dates:
                        ev_dates[eid] = {r["id"]: (r.get("published_at") or "")[:10]
                                         for r in records(eid, "evidence")}
                    if not knowable(item, kind, date, ev_dates[eid], as_of):
                        continue
                results.append({"engineer_id": eid, "record_type": kind, "score": score,
                                "undated": date is None, "record": item})
            results.sort(key=lambda x: (-x["score"], x["engineer_id"], x["record_type"],
                                        str(x["record"].get("id", ""))))
            LAST_BACKEND.update(retrieval="dense:" + cfg["model"], reason=None)
            return results if limit is None else results[:limit]
        except Exception as exc:  # service down, timeout, revision mismatch: degrade, say so
            why = f"dense unavailable ({type(exc).__name__}: {exc}); lexical fallback"
    LAST_BACKEND.update(retrieval="lexical_bootstrap", reason=why)
    return lexical_ranked(query, engineer_ids, kinds, limit, as_of)


def evidence_urls(eid, ids):
    by_id = {r["id"]: r for r in records(eid, "evidence")}
    return [{"id": i, "url": by_id.get(i, {}).get("url")} for i in ids]


def rank_questions(task, hits, relative=0.5):
    """[(question_id, score)] for a task. Score = reciprocal rank of each decision/method hit
    tagged with the question + 0.5 per task word found in the question's wording or keywords.
    Questions below `relative` x best score are dropped: without this filter, unrelated
    comparisons were attached to packs (measured in research/EXPERIMENTS.md E4)."""
    qindex, qtok = questions_index(), tokens(task)
    qscore = {}
    top = [h for h in hits if h["record_type"] in ("decisions", "methods")]
    for rank, h in enumerate(top):
        for qid in h["record"].get("questions", []):
            q = qindex.get(qid, {})
            words = tokens(q.get("question", "") + " " + " ".join(q.get("keywords", [])))
            qscore[qid] = qscore.get(qid, 0) + 1.0 / (rank + 1) + 0.5 * len(qtok & words)
    best = max(qscore.values(), default=0)
    return [(k, round(qscore[k], 2)) for k in sorted(qscore, key=lambda k: -qscore[k])
            if qscore[k] >= relative * best]


def context(task, engineer_ids, limit=None, as_of=None, max_chars=0):
    """Compact context pack. No size budget by default (owner rule: no limits without evidence
    they are needed; a 6000-char default pushed the relevant record out in the 2026-11-22 agent
    trial). max_chars > 0 applies a caller-chosen budget. Comparisons first, then decisions, methods,
    evolution and evidence by relevance. Full records stay behind `trace`."""
    hits = ranked(task, engineer_ids, ("decisions", "methods", "evolution", "evidence"),
                  None, as_of)
    order = {"decisions": 0, "methods": 1, "evolution": 2, "evidence": 3}
    hits.sort(key=lambda h: (-h["score"], order[h["record_type"]]))
    engineers = []
    for eid in engineer_ids:
        prof = json_file(known(eid) / "profile.json")
        # Gaps are listed in full by `profile <id>`; the pack carries only their count so the
        # header does not crowd out the records the caller asked for.
        engineers.append({"id": eid, "status": prof.get("status"), "as_of": prof.get("as_of"),
                          "research_gap_count": len(prof.get("research_gaps", []))})
    pack = {"task": task, "as_of": as_of, "engineers": engineers, "comparisons": [],
            "matches": []}
    used = len(json.dumps(pack, ensure_ascii=False))
    # With a caller budget, the fields added after the records count too.
    tail = {"budget": {"max_chars": max_chars, "used_chars": 10 ** 9, "omitted_matches": 10 ** 6,
                       "omitted_comparisons": [], "approx_tokens": 10 ** 9},
            "retrieval": {"retrieval": "x" * 40, "reason": "x" * 160},
            "strong_match_min_score": 0.123456, "next": CONTEXT_NEXT_BUDGET.format(n=10 ** 6),
            "warning": CONTEXT_WARNING}
    used += len(json.dumps(tail, ensure_ascii=False))
    minimum = used
    truncated = 0
    # Comparisons first, from the questions of the top-ranked decisions/methods: they are the
    # densest summary of where engineers align or differ. Only reached through records at or
    # above the measured relevance cut (E15: below it most records were not relevant, and one
    # such record attached two unrelated 2 KB comparisons).
    cut = strong_cut(hits)
    strong = [h for h in hits if cut is None or h["score"] >= cut]
    qids = [qid for qid, _ in rank_questions(task, strong)]
    unlimited = not max_chars
    by_q = {}
    for c in comparisons():
        if (as_of and as_of < c["as_of"]) or not (
                {p["engineer_id"] for p in c["positions"]} & set(engineer_ids)):
            continue
        by_q.setdefault(c["question_id"], []).append(c)
    omitted_cmp = []
    for qid in qids:
        for c in by_q.get(qid, []):
            item = {k: c.get(k) for k in ("id", "question_id", "relation", "shared",
                                          "differences", "hypothesis", "status")}
            item["positions"] = {p["engineer_id"]: p["record_ids"] for p in c["positions"]}
            size = len(json.dumps(item, ensure_ascii=False))
            # With a caller budget, relevance order is kept: once one does not fit, smaller less
            # relevant ones are not slipped in after it.
            if not unlimited and (omitted_cmp or used + size > max_chars):
                omitted_cmp.append(c["id"])
                continue
            pack["comparisons"].append(item)
            used += size
    for h in hits:
        if limit is not None and len(pack["matches"]) >= limit:
            truncated += 1
            continue
        kind, rec = h["record_type"], h["record"]
        item = {"engineer_id": h["engineer_id"], "type": kind, "score": h["score"],
                **{k: rec.get(k) for k in COMPACT[kind] if rec.get(k) not in (None, [], "")}}
        if kind != "evidence" and rec.get("evidence_ids"):
            item["evidence"] = evidence_urls(h["engineer_id"], rec["evidence_ids"])
            item.pop("evidence_ids", None)
        if kind != "evidence":
            v = verification_of(rec.get("id"))
            item["verification"] = {k: v[k] for k in ("verdict", "issue", "change") if k in v}
        size = len(json.dumps(item, ensure_ascii=False))
        if not unlimited and (truncated or used + size > max_chars):
            truncated += 1  # relevance order kept: nothing after the first that does not fit
            continue
        pack["matches"].append(item)
        used += size
    pack["budget"] = {"max_chars": max_chars, "used_chars": used, "omitted_matches": truncated,
                      "omitted_comparisons": omitted_cmp, "approx_tokens": used // 4}
    if max_chars and minimum > max_chars:  # header and notes alone exceed the caller's budget
        pack["budget"].update(exceeded=True, minimum_chars=minimum)
    pack["retrieval"] = dict(LAST_BACKEND)
    if cut is not None:
        pack["strong_match_min_score"] = cut
    if not hits:
        pack["next"] = CONTEXT_NEXT_EMPTY
    elif not pack["matches"] and not pack["comparisons"]:
        pack["next"] = CONTEXT_NEXT_BUDGET.format(n=len(hits))
    pack["warning"] = CONTEXT_WARNING
    return pack


CONTEXT_WARNING = ("Records are attributable observations, not endorsements; comparisons are "
                   "E-Profiles inferences and hypotheses, not verdicts; 'inferred' is not "
                   "'explicit'; effectiveness 'observed' is not 'validated'. Use trace <id> for "
                   "full provenance. The caller decides.")
CONTEXT_NEXT_EMPTY = ("No record matched. Retrieval is semantic: describe the problem in words "
                      "(bare acronyms or product names may not match). For research results use "
                      "eprofiles_papers; for missing coverage eprofiles_request_gap.")
CONTEXT_NEXT_BUDGET = ("{n} records matched but none fit max_chars; raise it or omit it (no "
                       "default budget).")


def find_record(record_id):
    for e in index():
        for kind in RECORD_TYPES:
            for rec in records(e["id"], kind):
                if rec.get("id") == record_id:
                    return e["id"], kind, rec
    raise ValueError("Unknown record id: " + record_id)


def envelopes_for(eid, url):
    out = []
    for path in sorted((COLLECTION / eid).glob("*.jsonl")) if (COLLECTION / eid).exists() else []:
        for line in path.read_text("utf-8").splitlines():
            if line.strip():
                env = json.loads(line)
                if env.get("canonical_url") == url:
                    out.append(env)
    return out


def trace(record_id):
    """Full provenance for one record: the record, its evidence, collection envelopes (all
    revisions), supersession links and evolution events that mention it. Paper, claim, paper
    evidence and link ids go to the paper trace."""
    import research_papers as rp
    data = rp.load()
    if (record_id in data["papers"] or record_id in data["claims"] or
            record_id in data["evidence"] or any(ln["id"] == record_id for ln in data["links"])):
        return rp.trace(record_id)
    eid, kind, rec = find_record(record_id)
    ev_ids = [rec["id"]] if kind == "evidence" else rec.get("evidence_ids", [])
    ev_by_id = {r["id"]: r for r in records(eid, "evidence")}
    evidence = []
    for i in ev_ids:
        ev = ev_by_id.get(i)
        if ev:
            evidence.append({**ev, "collection": envelopes_for(eid, ev["url"])})
    related = [r["id"] for k in ("decisions", "methods", "evolution") for r in records(eid, k)
               if r.get("id") != record_id and (
                   record_id in r.get("before_ids", []) + r.get("after_ids", []) +
                   r.get("evidence_ids", []) or r.get("supersedes") == record_id or
                   (rec.get("supersedes") == r.get("id")))]
    return {"engineer_id": eid, "record_type": kind, "record": rec, "evidence": evidence,
            "related_ids": related,
            "verification": None if kind == "evidence" else verification_of(record_id)}


def buckets(engineer_ids, bucket=None, detail=True):
    """Bucket -> question -> each engineer's decision/method ids and comparisons, with coverage.
    detail=False (optional) gives record ids only, without summaries or gaps. bucket limits
    to one bucket."""
    qindex = questions_index()
    by_q = {qid: {} for qid in qindex}
    for eid in engineer_ids:
        for kind in ("decisions", "methods"):
            for rec in records(eid, kind):
                for qid in rec.get("questions", []):
                    by_q.setdefault(qid, {}).setdefault(eid, []).append(
                        {"id": rec["id"], "lifecycle": rec.get("lifecycle"),
                         "summary": rec.get("choice") or rec.get("name") or ""}
                        if detail else rec["id"])
    cmps = {}
    for c in comparisons():
        cmps.setdefault(c["question_id"], []).append({"id": c["id"], "relation": c["relation"],
                                                      "status": c["status"]})
    out = []
    known_buckets = [b["id"] for b in load_buckets()]
    if bucket and bucket not in known_buckets:
        raise ValueError("Unknown bucket: " + bucket)
    for b in load_buckets():
        if bucket and b["id"] != bucket:
            continue
        qs = []
        for q in b["questions"]:
            positions = by_q.get(q["id"], {})
            n = len(positions)
            if n >= 2:
                coverage = "compared" if cmps.get(q["id"]) else "needs-comparison"
            elif n == 1:
                coverage = "single:" + next(iter(positions))
            else:
                coverage = "empty"
            item = {"id": q["id"], "question": q["question"], "coverage": coverage,
                    "positions": positions, "comparisons": cmps.get(q["id"], [])}
            if detail:
                item["gaps"] = [e for e in engineer_ids if e not in positions]
            qs.append(item)
        out.append({"id": b["id"], "name": b["name"], "questions": qs})
    return out


def compare(question_id, engineer_ids):
    """Side-by-side positions for one decision question plus any comparison records."""
    qindex = questions_index()
    if question_id not in qindex:
        raise ValueError("Unknown question id: " + question_id)
    sides = {}
    for eid in engineer_ids:
        for kind in ("decisions", "methods"):
            for rec in records(eid, kind):
                if question_id in rec.get("questions", []):
                    item = {"type": kind, **{k: rec.get(k) for k in COMPACT[kind]
                                            if rec.get(k) not in (None, [], "")}}
                    item["evidence"] = evidence_urls(eid, rec.get("evidence_ids", []))
                    item.pop("evidence_ids", None)
                    sides.setdefault(eid, []).append(item)
    return {"question_id": question_id, **qindex[question_id], "positions": sides,
            "missing": [e for e in engineer_ids if e not in sides],
            "comparisons": [c for c in comparisons() if c["question_id"] == question_id],
            "warning": "Comparisons are E-Profiles inferences. A difference is a hypothesis to "
                       "test, not evidence that either method is better."}


def timeline(engineer_id, start=None, end=None):
    items = []
    for kind in ("decisions", "methods", "evolution"):
        for rec in records(engineer_id, kind):
            date = record_date(rec)
            if (start and date and date < start) or (end and date and date > end):
                continue
            label = rec.get("choice") or rec.get("name") or rec.get("change")
            items.append({"date": date, "type": kind, "id": rec["id"],
                          "lifecycle": rec.get("lifecycle"), "summary": label})
    items.sort(key=lambda x: (x["date"] or "9999", x["id"]))
    return items


def validate(engineer_ids):
    problems = []
    validated = 0
    qindex = questions_index()
    for eid in engineer_ids:
        directory = known(eid)
        manifest = json_file(directory / "sources.json")
        profile = json_file(directory / "profile.json")
        if manifest.get("engineer_id") != eid or profile.get("engineer_id") != eid:
            problems.append(eid + ": manifest/profile engineer_id mismatch")
        seen_sources = set()
        for src in manifest.get("sources", []):
            sid = src.get("id")
            if not sid or sid in seen_sources:
                problems.append(eid + ": duplicate/missing source id " + str(sid))
            seen_sources.add(sid)
            if src.get("status") not in VALID_SOURCE_STATES:
                problems.append(eid + ": invalid source state " + str(sid))
            if not str(src.get("url", "")).startswith(("https://", "http://")):
                problems.append(eid + ": invalid URL " + str(sid))
        all_records = {kind: records(eid, kind) for kind in RECORD_TYPES}
        evidence_ids = {r.get("id") for r in all_records["evidence"]}
        linkable = {r.get("id") for k in ("decisions", "methods") for r in all_records[k]}
        hashes = set()
        if (COLLECTION / eid).exists():
            for path in (COLLECTION / eid).glob("*.jsonl"):
                for line in path.read_text("utf-8").splitlines():
                    if line.strip():
                        hashes.add(json.loads(line).get("content_hash"))
        seen = set()
        for kind, items in all_records.items():
            for item in items:
                validated += 1
                rid = item.get("id")
                if not rid or (kind, rid) in seen:
                    problems.append(eid + ": duplicate/missing " + kind + " id " + str(rid))
                seen.add((kind, rid))
                if item.get("engineer_id") != eid:
                    problems.append(eid + ": wrong engineer_id in " + str(rid))
                basis = item.get("reason_basis") if kind == "evolution" else item.get("basis")
                if basis not in VALID_BASIS:
                    problems.append(eid + ": invalid basis in " + str(rid))
                if item.get("lifecycle") is not None and item["lifecycle"] not in VALID_LIFECYCLE:
                    problems.append(eid + ": invalid lifecycle in " + str(rid))
                if kind == "evidence":
                    if item.get("source_id") not in seen_sources:
                        problems.append(eid + ": unknown source_id in " + str(rid))
                    if not str(item.get("url", "")).startswith("https://"):
                        problems.append(eid + ": evidence without https URL " + str(rid))
                    if item.get("content_hash") and hashes and item["content_hash"] not in hashes:
                        problems.append(eid + ": evidence hash not in collection log " + str(rid))
                else:
                    refs = item.get("evidence_ids", [])
                    if not refs or any(ref not in evidence_ids for ref in refs):
                        problems.append(eid + ": missing/dangling evidence_ids in " + str(rid))
                if kind in ("decisions", "methods"):
                    for qid in item.get("questions", []):
                        if qid not in qindex:
                            problems.append(eid + ": unknown question " + qid + " in " + str(rid))
                if item.get("supersedes") and item["supersedes"] not in linkable:
                    problems.append(eid + ": dangling supersedes in " + str(rid))
                if kind == "evolution":
                    for ref in item.get("before_ids", []) + item.get("after_ids", []):
                        if ref not in linkable:
                            problems.append(eid + ": dangling evolution link " + str(ref))
                if kind == "methods":
                    eff = item.get("effectiveness")
                    if eff not in VALID_EFFECTIVENESS:
                        problems.append(eid + ": invalid effectiveness in " + str(rid))
                    if eff == "validated":
                        v = item.get("validation")
                        if not isinstance(v, dict) or not all(v.get(k) for k in
                                ("metric", "environment", "replication", "artifact_refs")):
                            problems.append(eid + ": validated method lacks proof artifacts " + str(rid))
        if profile.get("status") != "unresearched":
            for ref in profile.get("evidence_ids", []):
                if ref not in evidence_ids:
                    problems.append(eid + ": dangling profile evidence " + str(ref))
        elif any(all_records.values()):
            problems.append(eid + ": has records but profile status is 'unresearched'")
    problems += validate_comparisons(qindex)
    import research_papers  # papers, claims and links (docs/PAPER-INTELLIGENCE.md)
    research_papers.reset_cache()
    problems += research_papers.validate(find_record)
    for qid in {q for c in research_papers.load()["claims"].values()
                for q in c.get("questions", [])} - set(qindex):
        problems.append("papers: unknown question " + qid)
    summary = {}
    if VERIFY_ROUNDS.exists():
        for rnd in json_file(VERIFY_ROUNDS)["rounds"]:
            if not (VERIFY_ROUNDS.parent / rnd["file"]).exists():
                problems.append("verification: missing round file " + rnd["file"])
        if not problems:
            live = {r["id"] for e in index() for k in ("decisions", "methods", "evolution")
                    for r in records(e["id"], k)}
            for rid, v in verification().items():
                if rid not in live and v["verdict"] not in ("removed", "replaced"):
                    problems.append("verification: unknown record " + rid)
            for eid in engineer_ids:
                for k in ("decisions", "methods", "evolution"):
                    for r in records(eid, k):
                        verdict = verification_of(r["id"])["verdict"]
                        summary[verdict] = summary.get(verdict, 0) + 1
    return {"engineers_checked": len(engineer_ids), "records_checked": validated,
            "verification": summary, "problems": problems}


def validate_comparisons(qindex):
    problems, seen = [], set()
    for c in comparisons():
        cid = c.get("id", "?")
        if cid in seen or not str(cid).startswith("cmp-"):
            problems.append("comparisons: duplicate/bad id " + str(cid))
        seen.add(cid)
        if c.get("question_id") not in qindex:
            problems.append(f"{cid}: unknown question {c.get('question_id')}")
        if c.get("relation") not in VALID_RELATIONS:
            problems.append(f"{cid}: invalid relation")
        if c.get("basis") != "inferred":
            problems.append(f"{cid}: comparisons must have basis 'inferred'")
        if c.get("status") not in {"open", "testing", "resolved"}:
            problems.append(f"{cid}: invalid status")
        engineers = [p.get("engineer_id") for p in c.get("positions", [])]
        if len(set(engineers)) < 2:
            problems.append(f"{cid}: needs positions from at least two engineers")
        for pos in c.get("positions", []):
            eid = pos.get("engineer_id")
            try:
                recs = {r["id"]: r for k in ("decisions", "methods") for r in records(eid, k)}
            except ValueError as exc:
                problems.append(f"{cid}: {exc}")
                continue
            for rid in pos.get("record_ids", []):
                if rid not in recs:
                    problems.append(f"{cid}: unknown record {rid}")
                elif c.get("question_id") not in recs[rid].get("questions", []):
                    problems.append(f"{cid}: {rid} is not tagged with {c.get('question_id')}")
    return problems


def envelope(data, all_ids, ok=True):
    retrieval, note = response_retrieval(data)
    return {"ok": ok, "data": data, "meta": {
        "source": "local_git_records", "retrieval": retrieval, "retrieval_note": note,
        "engineers_seeded": len(all_ids)}}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("list", help="researched engineers (ids, names, domains, stage)")
    helps = {"sources": "an engineer's source register", "profile": "an engineer's profile",
             "evidence": "an engineer's evidence records", "decisions": "an engineer's decisions",
             "methods": "an engineer's methods", "evolution": "an engineer's recorded changes"}
    for cmd in ("sources", "profile", *RECORD_TYPES):
        sp = sub.add_parser(cmd, help=helps[cmd])
        sp.add_argument("engineer")
        if cmd in RECORD_TYPES:
            sp.add_argument("--limit", type=int, default=None)
    search = sub.add_parser("search", help="records matching a query (semantic; describe the "
                                           "problem in words)")
    search.add_argument("query")
    search.add_argument("--engineer", action="append")
    search.add_argument("--limit", type=int, default=None)
    search.add_argument("--as-of", help="YYYY-MM-DD: hide records dated after this")
    ctx = sub.add_parser("context", help="size-budgeted evidence pack for an engineering task")
    ctx.add_argument("task")
    ctx.add_argument("--engineer", action="append")
    ctx.add_argument("--limit", type=int, default=None)
    ctx.add_argument("--as-of", help="YYYY-MM-DD: hide records dated after this")
    ctx.add_argument("--max-chars", type=int, default=0,
                     help="optional size budget in characters (default 0 = none)")
    tr = sub.add_parser("trace", help="full provenance of one record")
    tr.add_argument("record_id")
    tl = sub.add_parser("timeline", help="an engineer's dated records and changes")
    tl.add_argument("engineer")
    tl.add_argument("--from", dest="start")
    tl.add_argument("--to", dest="end")
    bk = sub.add_parser("buckets", help="buckets and decision questions with coverage and "
                                        "record ids")
    bk.add_argument("--engineer", action="append")
    bk.add_argument("--bucket", help="only this bucket id")
    bk.add_argument("--compact", action="store_true",
                    help="record ids only, without summaries or gaps")
    cp = sub.add_parser("compare", help="engineers' positions on one decision question")
    cp.add_argument("question_id")
    cp.add_argument("--engineer", action="append")
    dc = sub.add_parser("decide", help="options + labelled suggestion for a decision")
    dc.add_argument("decision")
    dc.add_argument("--constraint", action="append", default=[])
    dc.add_argument("--engineer", action="append")
    dc.add_argument("--as-of")
    dc.add_argument("--max-questions", type=int, default=None)
    dc.add_argument("--max-chars", type=int, default=0,
                    help="optional size budget, whole questions in rank order (default 0 = none)")
    ww = sub.add_parser("wwtd", help="what would they do: pick + alternative per question")
    ww.add_argument("decision")
    ww.add_argument("--constraint", action="append", default=[])
    ww.add_argument("--exclude", action="append", default=[],
                    help="engineer or record id whose option breaks your constraints")
    ww.add_argument("--engineer", action="append")
    ww.add_argument("--as-of")
    ww.add_argument("--max-questions", type=int, default=None)
    ww.add_argument("--max-chars", type=int, default=0,
                    help="optional size budget, whole plans in rank order (default 0 = none)")
    rd = sub.add_parser("record-decision", help="log a decision or outcome (JSON object)")
    rd.add_argument("json", help="JSON object, or - to read stdin")
    rg = sub.add_parser("request-gap", help="log a research gap (JSON object)")
    rg.add_argument("json", help="JSON object, or - to read stdin")
    sub.add_parser("feedback", help="summary of logged decisions, outcomes and gaps")
    check = sub.add_parser("validate", help="check records, links, claims and verification")
    check.add_argument("--engineer", action="append")
    pp = sub.add_parser("papers", help="paper claims for a query, with status, conditions and "
                                       "challenges; 'insufficient-evidence' when none match")
    pp.add_argument("query", nargs="?", help="question or method (or use --id)")
    pp.add_argument("--id", help="paper, claim or link id: full provenance instead of a search")
    pp.add_argument("--as-of")
    pp.add_argument("--max-chars", type=int, default=0,
                    help="optional size budget in characters (default 0 = none)")
    pp.add_argument("--limit", type=int, default=None)
    pt = sub.add_parser("paper-trace", help="full provenance of a paper or claim")
    pt.add_argument("id")
    mt = sub.add_parser("match", help="engineer profiles per implementation role, by evidence "
                                      "tier (direct / adjacent / no evidence)")
    mt.add_argument("task")
    mt.add_argument("--role", action="append", help="implementation role; repeatable")
    mt.add_argument("--paper", action="append", help="paper id in scope; repeatable")
    mt.add_argument("--engineer", action="append")
    mt.add_argument("--as-of")
    mt.add_argument("--per-role", type=int, default=None)
    a = p.parse_args()
    try:
        all_ids = [e["id"] for e in index()]
        if a.command == "list":
            data = index()
        elif a.command in ("sources", "profile"):
            data = json_file(known(a.engineer) / (a.command + ".json"))
        elif a.command in RECORD_TYPES:
            data = records(a.engineer, a.command)
            data = data if a.limit is None else data[:max(0, a.limit)]
        elif a.command in ("search", "context"):
            ids = a.engineer or all_ids
            for eid in ids:
                known(eid)
            if a.command == "search":
                data = ranked(a.query, ids, ("decisions", "methods", "evolution", "evidence"),
                              a.limit, a.as_of)
            else:
                data = context(a.task, ids, a.limit, a.as_of, a.max_chars)
        elif a.command == "trace":
            data = trace(a.record_id)
        elif a.command == "timeline":
            data = timeline(a.engineer, a.start, a.end)
        elif a.command in ("buckets", "compare"):
            ids = a.engineer or [e for e in all_ids
                                 if records(e, "decisions") or records(e, "methods")]
            data = (buckets(ids, a.bucket, not a.compact) if a.command == "buckets"
                    else compare(a.question_id, ids))
        elif a.command in ("decide", "wwtd", "record-decision", "request-gap", "feedback"):
            import advisor
            if a.command in ("decide", "wwtd"):
                ids = a.engineer or [e for e in all_ids
                                     if records(e, "decisions") or records(e, "methods")]
                for eid in ids:
                    known(eid)
                if a.command == "decide":
                    data = advisor.decide(a.decision, ids, a.constraint, a.as_of,
                                          a.max_questions, a.max_chars)
                else:
                    data = advisor.wwtd(a.decision, ids, a.constraint, a.exclude, a.as_of,
                                        a.max_questions, a.max_chars)
            elif a.command == "feedback":
                data = advisor.feedback_summary()
            else:
                raw = sys.stdin.read() if a.json == "-" else a.json
                payload = json.loads(raw)
                if not isinstance(payload, dict):
                    raise ValueError("expected a JSON object")
                fn = advisor.record_decision if a.command == "record-decision" else advisor.request_gap
                data = fn(payload)
        elif a.command == "validate":
            data = validate(a.engineer or all_ids)
        elif a.command in ("papers", "paper-trace", "match"):
            import research_papers as rp
            if a.command == "papers" and a.id:
                data = rp.trace(a.id)
            elif a.command == "papers":
                if not a.query:
                    raise ValueError("give a query or --id")
                data = rp.search(a.query, a.as_of, a.max_chars, a.limit)
            elif a.command == "paper-trace":
                data = rp.trace(a.id)
            else:
                for eid in a.engineer or []:
                    known(eid)
                data = rp.match(a.task, a.role, a.paper, a.engineer, a.as_of, a.per_role)
        else:
            raise ValueError("Unrecognised command")
        out = envelope(data, all_ids, not (a.command == "validate" and data["problems"]))
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0 if out["ok"] else 1
    except (ValueError, OSError, json.JSONDecodeError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
