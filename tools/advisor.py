#!/usr/bin/env python3
"""E-Profiles decision support: turn records into options and a labelled suggestion, and log
what consuming agents decided and how it turned out.

The engine SUGGESTS; the calling agent DECIDES (AGENTS.md). Every suggestion is basis 'inferred',
says why, and never rates confidence 'high' without a validated method or a resolved comparison.
Logs are local (data/feedback/, gitignored) because they may describe private projects.
"""
import hashlib
import json
import os
from datetime import date, datetime, timezone
from pathlib import Path

import eprofiles as ep

FEEDBACK = Path(os.environ.get("EPROFILES_FEEDBACK_DIR") or ep.ROOT / "data" / "feedback")
# Evidence tiers from docs/EVIDENCE.md, used for ORDER only (no numeric weights):
# effectiveness: validated > observed/mixed > theoretical/unknown > failed
# basis:         explicit > observed > inferred/disputed/unknown
EFFECT_TIER = {"validated": 3, "observed": 2, "mixed": 2, "theoretical": 1, "unknown": 1,
               "failed": 0}
BASIS_TIER = {"explicit": 2, "observed": 1, "inferred": 0, "disputed": 0, "unknown": 0}
EFFECT_RANK = EFFECT_TIER
AGENT_MARKERS = ("agent marker", "Generated with", "Co-Authored-By", "agent-written",
                 "agent-drafted")


def _knowable_records(eid, qid, as_of):
    ev_dates = {r["id"]: (r.get("published_at") or "")[:10] for r in ep.records(eid, "evidence")}
    out = []
    for kind in ("decisions", "methods"):
        for rec in ep.records(eid, kind):
            if qid not in rec.get("questions", []):
                continue
            if as_of and not ep.knowable(rec, kind, ep.record_date(rec), ev_dates, as_of):
                continue
            out.append((kind, rec))
    return out


def _option(eid, recs, ref_date, rank):
    evidence = {r["id"]: r for r in ep.records(eid, "evidence")}
    current = [(k, r) for k, r in recs if r.get("lifecycle") in (None, "current")] or recs
    current.sort(key=lambda kr: rank.get(kr[1]["id"], 999))
    superseded = [r["id"] for k, r in recs if r.get("lifecycle") in ("superseded", "historical")]
    approach, requires, ev_ids = [], [], []
    best_eff, explicit = None, 0
    for kind, rec in current:
        approach.append({"id": rec["id"], "type": kind,
                         "what": rec.get("choice") or rec.get("name"),
                         "rationale": rec.get("rationale"), "basis": rec.get("basis"),
                         "effectiveness": rec.get("effectiveness"),
                         "outcome": rec.get("outcome"), "date": ep.record_date(rec)})
        requires += rec.get("constraints", []) + rec.get("conditions", [])
        explicit += rec.get("basis") == "explicit"
        if kind == "methods":
            eff = rec.get("effectiveness", "unknown")
            if best_eff is None or EFFECT_RANK.get(eff, 0) > EFFECT_RANK.get(best_eff, 0):
                best_eff = eff
        for i in rec.get("evidence_ids", []):
            if i not in ev_ids:
                ev_ids.append(i)
    agent_flagged = sum(1 for i in ev_ids if any(
        m in " ".join(evidence.get(i, {}).get("limitations", [])) for m in AGENT_MARKERS))
    ids = {r["id"] for _, r in recs}
    # Volatility is reported as facts (each recorded change and its date), not judged against an
    # invented window or count.
    changes = sorted(({"id": e["id"], "date": (e.get("event_at") or "")[:10] or None}
                      for e in ep.records(eid, "evolution")
                      if ids & set(e.get("before_ids", []) + e.get("after_ids", []))),
                     key=lambda c: c["date"] or "")
    last = changes[-1]["date"] if changes else None
    days_since = (ref_date - date.fromisoformat(last)).days if last else None
    best_basis = max((BASIS_TIER.get(a["basis"], 0) for a in approach), default=0)
    return {
        "engineer_id": eid, "approach": approach, "requires": requires,
        "superseded_ids": superseded,
        "evidence": [{"id": i, "url": evidence.get(i, {}).get("url")} for i in ev_ids],
        "strength": {"records": len(current), "explicit_records": explicit,
                     "evidence_items": len(ev_ids), "agent_written_evidence": agent_flagged,
                     "best_method_effectiveness": best_eff or "n/a (decisions only)",
                     "tiers": {"effectiveness": EFFECT_TIER.get(best_eff or "unknown", 1),
                               "basis": best_basis}},
        "volatility": {"recorded_changes": changes, "last_change": last,
                       "days_since_last_change": days_since},
    }


def _suggest(question, options, comparison, constraints):
    """Transparent rules, not a model call. Returns kind, text, confidence and why."""
    validated = any(o["strength"]["best_method_effectiveness"] == "validated" for o in options)
    if not options:
        return {"kind": "insufficient-evidence", "confidence": "none",
                "text": "No attributable records answer this question. Decide with normal "
                        "engineering assessment; consider eprofiles_request_gap.",
                "why": ["no records tagged with this question"]}
    if comparison and comparison.get("status") == "resolved" and comparison.get("result"):
        return {"kind": "adopt-tested-result", "confidence": "medium",
                "text": f"A recorded test resolved this fork: {comparison['result']}. "
                        "Check that its conditions match yours.",
                "why": [f"{comparison['id']} status resolved"]}
    if len(options) == 1:
        o = options[0]
        what = o["approach"][0]["what"]
        return {"kind": "single-source", "confidence": "medium" if validated else "low",
                "text": f"Only {o['engineer_id']} has attributable records here. Candidate "
                        f"starting point: {what} Not compared with other engineers. Check its "
                        "requirements against your constraints and prove it in your context.",
                "why": [f"1 engineer with records; best method effectiveness "
                        f"{o['strength']['best_method_effectiveness']}"]}
    why = [f"{len(options)} engineers with records"]
    if comparison:
        why.append(f"{comparison['id']}: {comparison['relation']}")
    if comparison and comparison["relation"] == "aligned":
        return {"kind": "adopt-shared-practice", "confidence": "medium" if validated else "low",
                "text": "Engineers align: " + "; ".join(comparison.get("shared", [])) +
                        ". Agreement is not proof of effectiveness.", "why": why}
    shared = "; ".join(comparison.get("shared", [])) if comparison else ""
    variables = [d["variable"] for d in (comparison or {}).get("differences", [])]
    recorded = (comparison or {}).get("result")
    text = ("This is a fork. " + (f"Shared ground: {shared}. " if shared else "") +
            (f"Decide on: {', '.join(variables)}. " if variables else "") +
            ("A recorded test did not settle it; read recorded_result (what it showed and its "
             "limits) before choosing. " if recorded else "") +
            "Pick the option whose context and requirements match yours; if the choice is costly "
            "to reverse, run a scaled-down version of the test design first.")
    if recorded:
        why.append(f"{comparison['id']} has a recorded test result but status "
                   f"{comparison.get('status')}")
    return {"kind": "fork", "confidence": "medium" if validated else "low", "text": text,
            "recorded_result": recorded,
            "constraint_check": ("Compare each option's 'requires' and context with your "
                                 "constraints yourself; E-Profiles does not judge fit.")
            if constraints else None,
            "test_design": (comparison or {}).get("test_design"),
            "hypothesis": (comparison or {}).get("hypothesis"), "why": why}


def _compact_question(q):
    """Smaller form of one matched question: options keep what each engineer chose, its
    requirements and evidence links; rationale and outcome stay behind trace."""
    q = dict(q, compacted=True)
    opts = []
    for o in q["options"]:
        o = dict(o)
        o["approach"] = [{k: a.get(k) for k in ("id", "type", "what", "basis", "effectiveness",
                                                  "date")} for a in o["approach"]]
        opts.append(o)
    q["options"] = opts
    return q


def _fit(items, max_chars, base, compact=None):
    """Whole items in rank order within an optional max_chars (0 = all). Relevance order is
    kept: after the first item that does not fit, the rest are omitted. The first item is always
    returned (compacted if that helps) so a match is never hidden; if it still exceeds the budget
    the response says so. Returns (kept, omitted ids, exceeded)."""
    if not max_chars:
        return items, [], False
    kept, omitted, used = [], [], base
    for item in items:
        size = len(json.dumps(item, ensure_ascii=False))
        if not omitted and used + size <= max_chars:
            kept.append(item)
            used += size
        elif not kept:
            small = compact(item) if compact else item
            kept.append(small)
            used += len(json.dumps(small, ensure_ascii=False))
        else:
            omitted.append(item.get("question_id"))
    return kept, omitted, used > max_chars


def decide(decision, engineer_ids, constraints=(), as_of=None, max_questions=None,
           max_chars=0):
    """Options and a labelled suggestion for a decision, per matching decision question.

    match_strength per question: 'strong' when a record tagged with it scores at or above the
    measured relevance cut-off (E15), 'weak' below it, 'unmeasured' when no cut-off was measured
    for the backend that answered; weak questions come last. Optional
    max_chars (default 0 = none) bounds the response by whole questions; omitted question ids
    are listed."""
    constraints = [c for c in constraints if c and c.strip()]
    query = decision + " " + " ".join(constraints)
    hits = ep.ranked(query, engineer_ids, ("decisions", "methods"), None, as_of)
    cut = ep.strong_cut(hits)
    best = {}
    for h in hits:
        for qid in h["record"].get("questions", []):
            best[qid] = max(best.get(qid, 0), h["score"])
    ranked_q = ep.rank_questions(query, hits)
    strength = {qid: "unmeasured" if cut is None else
                "strong" if best.get(qid, 0) >= cut else "weak" for qid, _ in ranked_q}
    ranked_q.sort(key=lambda qs: strength[qs[0]] == "weak")  # stable: keeps score order
    if max_questions:
        ranked_q = ranked_q[:max_questions]
    rank = {h["record"]["id"]: i for i, h in enumerate(hits)}
    ref_date = date.fromisoformat(as_of) if as_of else date.today()
    qindex = ep.questions_index()
    cmps = {}
    for c in ep.comparisons():
        if not (as_of and as_of < c["as_of"]):
            cmps.setdefault(c["question_id"], c)
    results = []
    for qid, score in ranked_q:
        options, gaps = [], []
        for eid in engineer_ids:
            recs = _knowable_records(eid, qid, as_of)
            if recs:
                options.append(_option(eid, recs, ref_date, rank))
            else:
                gaps.append(eid)
        comparison = cmps.get(qid)
        for o in options:
            for pos in (comparison or {}).get("positions", []):
                if pos["engineer_id"] == o["engineer_id"]:
                    o["context"] = pos.get("context")
                    o["effectiveness_evidence"] = pos.get("effectiveness_evidence")
        results.append({
            "question_id": qid, "question": qindex[qid]["question"],
            "bucket": qindex[qid]["bucket_name"], "match_score": score,
            "match_strength": strength[qid], "best_record_similarity": round(best.get(qid, 0), 4),
            "options": options, "no_records": gaps,
            "comparison": {k: comparison.get(k) for k in ("id", "relation", "shared",
                           "differences", "hypothesis", "test_design", "status", "result")}
            if comparison else None,
            "suggestion": {**_suggest(qindex[qid], options, comparison, constraints),
                           "basis": "inferred"},
        })
    out = {"decision": decision, "constraints": constraints, "as_of": as_of,
           "matched_questions": [], "omitted_questions": [r["question_id"] for r in results],
           "budget": {"max_chars": max_chars, "exceeded": False},
        "strong_match_min_similarity": cut,
        "unmatched": not results,
        "next_steps": [
            "Read each option's 'requires' against your constraints; drill in with "
            "eprofiles_trace <record id>.",
            "Make and test the decision yourself; E-Profiles records are observations, not "
            "endorsements.",
            "Log it with eprofiles_record_decision (decision, chosen, influenced_by), then "
            "again with decision_id + outcome once you know how it went.",
        ] if results else [
            "No decision question matched. Decide with normal engineering assessment.",
            "If this is a recurring decision, file eprofiles_request_gap."],
        "warning": "Suggestions are rule-based E-Profiles inferences (basis 'inferred'). "
                   "Confidence is never 'high'; 'medium' needs a validated method or a resolved "
                   "comparison. match_strength 'weak' means the best record tagged with the "
                   "question scored below the measured relevance cut-off: the question may still "
                   "be yours (compare its wording with your decision), but the evidence is a "
                   "looser match.",
    }
    base = len(json.dumps(out, ensure_ascii=False)) - len(json.dumps(out["omitted_questions"]))
    out["matched_questions"], out["omitted_questions"], out["budget"]["exceeded"] = _fit(
        results, max_chars, base, _compact_question)
    return out


def evidence_rank(option):
    """Order key from docs/EVIDENCE.md tiers: (effectiveness tier, basis tier, evidence items).
    The first two decide whether a choice is clear; the item count only breaks ties for which
    option is listed first and never makes a choice 'clear' (more sources is not better proof)."""
    st = option["strength"]
    return (st["tiers"]["effectiveness"], st["tiers"]["basis"], st["evidence_items"])


def wwtd(decision, engineer_ids, constraints=(), exclude=(), as_of=None, max_questions=None,
         max_chars=0):
    """'What would they do': pick the most aligned course of action per decision question and
    name an alternative when there is no clear choice.

    Rule (in order): 1) do what all engineers with records agree on (comparison 'shared');
    2) for the remaining fork, drop options the caller excluded as not fitting its constraints;
    3) order the rest by evidence tier (docs/EVIDENCE.md: effectiveness, then basis);
    4) the choice is clear only if the pick is in a higher tier than the runner-up; otherwise it is
    no clear choice and the runner-up is carried as the alternative with the test that would
    settle it. Single-engineer questions are picked but flagged as uncompared."""
    exclude = {x for x in exclude if x}
    base = decide(decision, engineer_ids, constraints, as_of, max_questions, 0)
    plans = []
    for q in base["matched_questions"]:
        cmp_ = q["comparison"] or {}
        ranked = []
        for o in q["options"]:
            ids = {a["id"] for a in o["approach"]}
            if o["engineer_id"] in exclude or ids & exclude:
                continue
            ranked.append({"engineer_id": o["engineer_id"], "rank_key": evidence_rank(o),
                           "strength": o["strength"],
                           "do": [a["what"] for a in o["approach"]],
                           "record_ids": sorted(ids), "requires": o["requires"],
                           "context": o.get("context"),
                           "volatility": o["volatility"]})
        ranked.sort(key=lambda r: (tuple(-x for x in r["rank_key"]), r["engineer_id"]))
        excluded = [o["engineer_id"] for o in q["options"]
                    if o["engineer_id"] in exclude or {a["id"] for a in o["approach"]} & exclude]
        pick = ranked[0] if ranked else None
        alt = ranked[1] if len(ranked) > 1 else None
        tier_gap = (pick["rank_key"][:2] > alt["rank_key"][:2]) if pick and alt else None
        if not pick:
            status = "no-viable-option"
        elif len(q["options"]) == 1:
            status = "single-source"
        elif cmp_.get("status") == "resolved":
            status = "tested"
        elif alt is None:
            status = "only-remaining-option"
        elif cmp_.get("relation") == "aligned":
            status = "aligned"
        elif tier_gap:
            status = "clear-choice"
        else:
            status = "no-clear-choice"
        plans.append({
            "question_id": q["question_id"], "question": q["question"],
            "consensus": cmp_.get("shared") or [],
            "decide_on": [d["variable"] for d in cmp_.get("differences", [])],
            "status": status, "pick": pick,
            "why_status": ("pick is in a higher evidence tier than the alternative" if tier_gap
                           else "options are in the same evidence tier" if alt else None),
            "alternative": alt,
            "excluded": excluded,
            "settle_with": cmp_.get("test_design"),
            "recorded_result": cmp_.get("result"),
            "match_strength": q["match_strength"],
            "no_records": q["no_records"],
            "basis": "inferred",
        })
    out = {
        "decision": decision, "constraints": list(constraints), "excluded": sorted(exclude),
        "as_of": as_of, "plans": [], "omitted_questions": [p["question_id"] for p in plans],
        "budget": {"max_chars": max_chars, "exceeded": False}, "unmatched": not plans,
        "next_steps": [] if plans else [
            "No decision question matched. Decide with normal engineering assessment.",
            "If this is a recurring decision, file eprofiles_request_gap."],
        "rank_key": "per option: (effectiveness tier, basis tier, evidence items) from "
                    "docs/EVIDENCE.md; higher sorts first; only the first two decide 'clear-choice'",
        "rule": "consensus first; then exclude options that break your constraints; then order "
                "by evidence tier (docs/EVIDENCE.md: effectiveness, then basis). Clear choice only "
                "when the pick is in a higher tier; same tier = no clear choice, carry the "
                "alternative and the test that settles it. Tiers measure support, not quality.",
        "warning": base["warning"],
    }
    head = len(json.dumps(out, ensure_ascii=False)) - len(json.dumps(out["omitted_questions"]))
    out["plans"], out["omitted_questions"], out["budget"]["exceeded"] = _fit(plans, max_chars, head)
    return out


def _clean(value, field):
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return [_clean(v, field) for v in value]
    if isinstance(value, dict):
        json.dumps(value)  # must be JSON-serialisable
        return value
    if isinstance(value, (int, float, bool)):
        return value
    raise ValueError(f"{field}: unsupported type")


def _append(name, entry):
    FEEDBACK.mkdir(parents=True, exist_ok=True)
    with (FEEDBACK / name).open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False, sort_keys=True) + "\n")


def _known_record_ids():
    """Ids a decision can cite as influences: engineer records, comparisons, papers, paper
    claims and evidence, paper links and their code artifacts."""
    import research_papers as rp
    ids = set()
    for e in ep.index():
        for kind in ep.RECORD_TYPES:
            ids |= {r["id"] for r in ep.records(e["id"], kind)}
    data = rp.load()
    ids |= set(data["papers"]) | set(data["claims"]) | set(data["evidence"])
    for ln in data["links"]:
        ids.add(ln["id"])
        ids |= {x for x in (ln["source"], ln["target"]) if x.startswith("artifact:")}
    return ids | {c["id"] for c in ep.comparisons()}


def record_decision(payload):
    """Log a consuming agent's decision, or (with decision_id) its later outcome."""
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    fields = ("decision", "chosen", "considered", "question_ids", "influenced_by", "rationale",
              "agent", "project_ref", "outcome", "metrics", "decision_id")
    entry = {k: _clean(payload.get(k), k) for k in fields if payload.get(k) is not None}
    if entry.get("decision_id"):
        if not entry.get("outcome") and not entry.get("metrics"):
            raise ValueError("an outcome update needs 'outcome' or 'metrics'")
        entry["kind"] = "outcome"
    else:
        if not entry.get("decision") or not entry.get("chosen"):
            raise ValueError("'decision' and 'chosen' are required")
        entry["kind"] = "decision"
    qindex = ep.questions_index()
    bad_q = [q for q in entry.get("question_ids", []) if q not in qindex]
    if bad_q:
        raise ValueError("unknown question ids: " + ", ".join(bad_q))
    known = _known_record_ids()
    entry["unknown_influences"] = [r for r in entry.get("influenced_by", []) if r not in known]
    entry["logged_at"] = now
    entry["id"] = entry.get("decision_id") if entry["kind"] == "outcome" else (
        "dlog-" + hashlib.sha256((now + entry["decision"]).encode()).hexdigest()[:12])
    _append("decisions.jsonl", entry)
    return {"id": entry["id"], "kind": entry["kind"], "stored": str(FEEDBACK / "decisions.jsonl"),
            "unknown_influences": entry["unknown_influences"]}


def request_gap(payload):
    question = _clean(payload.get("question"), "question")
    if not question:
        raise ValueError("'question' is required")
    engineers = payload.get("engineers") or []
    for eid in engineers:
        ep.known(eid)
    entry = {"question": question, "engineers": engineers,
             "question_id": payload.get("question_id"),
             "context": _clean(payload.get("context"), "context"),
             "logged_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    entry["id"] = "gap-" + hashlib.sha256((entry["logged_at"] + question).encode()).hexdigest()[:12]
    _append("gaps.jsonl", entry)
    return {"id": entry["id"], "stored": str(FEEDBACK / "gaps.jsonl")}


def feedback_summary():
    """What consuming agents decided, which records influenced them, which outcomes came back."""
    def load(name):
        path = FEEDBACK / name
        return [json.loads(l) for l in path.read_text("utf-8").splitlines() if l.strip()] \
            if path.exists() else []
    logs, gaps = load("decisions.jsonl"), load("gaps.jsonl")
    decisions = [d for d in logs if d["kind"] == "decision"]
    outcomes = {d["id"]: d for d in logs if d["kind"] == "outcome"}
    influence = {}
    for d in decisions:
        for r in d.get("influenced_by", []):
            influence[r] = influence.get(r, 0) + 1
    return {"decisions": len(decisions), "with_outcome": sum(d["id"] in outcomes for d in decisions),
            "influence_counts": dict(sorted(influence.items(), key=lambda x: -x[1])),
            "open_gaps": [{"id": g["id"], "question": g["question"]} for g in gaps],
            "decisions_logged": [{"id": d["id"], "decision": d["decision"], "chosen": d["chosen"],
                        "outcome": outcomes.get(d["id"], {}).get("outcome")}
                       for d in decisions]}
