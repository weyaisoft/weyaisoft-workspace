#!/usr/bin/env python3
"""Read-only E-Profiles bootstrap CLI. JSON stdout; Python stdlib only."""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENGINEERS = ROOT / "engineers"
RECORD_TYPES = ("evidence", "decisions", "methods", "evolution")
VALID_SOURCE_STATES = {"candidate", "verified", "collecting", "active", "blocked", "unavailable", "retired"}
VALID_EFFECTIVENESS = {"theoretical", "observed", "validated", "failed", "mixed", "unknown"}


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


def tokens(text):
    return {w for w in re.findall(r"[a-z0-9][a-z0-9_-]{2,}", text.lower())
            if w not in {"and", "the", "for", "with", "into", "from", "using", "that"}}


def ranked(query, engineer_ids, kinds, limit):
    q = tokens(query)
    results = []
    if not q:
        return results
    for eid in engineer_ids:
        for kind in kinds:
            for item in records(eid, kind):
                searchable = json.dumps(item, ensure_ascii=False).lower()
                score = len(q & tokens(searchable))
                if score:
                    results.append({"engineer_id": eid, "record_type": kind,
                                    "score": score, "record": item})
    results.sort(key=lambda x: (-x["score"], x["engineer_id"], x["record_type"],
                                str(x["record"].get("id", ""))))
    return results[:limit]


def validate(engineer_ids):
    problems = []
    validated = 0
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
                if kind == "evidence":
                    if item.get("source_id") not in seen_sources:
                        problems.append(eid + ": unknown source_id in " + str(rid))
                    if item.get("basis") not in {"explicit", "observed", "inferred", "disputed", "unknown"}:
                        problems.append(eid + ": invalid evidence basis " + str(rid))
                else:
                    refs = item.get("evidence_ids", [])
                    if not refs or any(ref not in evidence_ids for ref in refs):
                        problems.append(eid + ": missing/dangling evidence_ids in " + str(rid))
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
    return {"engineers_checked": len(engineer_ids), "records_checked": validated,
            "problems": problems}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("list")
    for cmd in ("sources", "profile", *RECORD_TYPES):
        sp = sub.add_parser(cmd)
        sp.add_argument("engineer")
        if cmd in RECORD_TYPES:
            sp.add_argument("--limit", type=int, default=30)
    search = sub.add_parser("search")
    search.add_argument("query")
    search.add_argument("--engineer", action="append")
    search.add_argument("--limit", type=int, default=10)
    context = sub.add_parser("context")
    context.add_argument("task")
    context.add_argument("--engineer", action="append")
    context.add_argument("--limit", type=int, default=8)
    check = sub.add_parser("validate")
    check.add_argument("--engineer", action="append")
    a = p.parse_args()
    try:
        all_ids = [e["id"] for e in index()]
        if a.command == "list":
            data = index()
        elif a.command in ("sources", "profile"):
            directory = known(a.engineer)
            data = json_file(directory / (a.command + ".json"))
        elif a.command in RECORD_TYPES:
            data = records(a.engineer, a.command)[:max(0, a.limit)]
        elif a.command in ("search", "context"):
            ids = a.engineer or all_ids
            for eid in ids:
                known(eid)
            query = a.query if a.command == "search" else a.task
            hits = ranked(query, ids, ("decisions", "methods", "evolution", "evidence"),
                          max(0, a.limit))
            if a.command == "search":
                data = hits
            else:
                data = {"task": a.task, "engineers": [
                    {"id": eid, "profile": json_file(known(eid) / "profile.json")}
                    for eid in ids
                ], "matches": hits, "warning": ("Keyword-only bootstrap. No inferred "
                    "recommendations, verified results or citations are fabricated.")}
        elif a.command == "validate":
            ids = a.engineer or all_ids
            data = validate(ids)
        else:
            raise ValueError("Unrecognised command")
        out = {"ok": True, "data": data, "meta": {
            "source": "local_git_records", "retrieval": "lexical_bootstrap",
            "engineers_seeded": len(all_ids)}}
        if a.command == "validate" and data["problems"]:
            out["ok"] = False
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0 if out["ok"] else 1
    except (ValueError, OSError, json.JSONDecodeError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
