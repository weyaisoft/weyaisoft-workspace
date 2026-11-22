#!/usr/bin/env python3
"""Experimental MCP server (stdio, JSON-RPC 2.0, stdlib only) over tools/eprofiles.py and
tools/advisor.py. All tools are read-only except eprofiles_record_decision and
eprofiles_request_gap, which append to local, gitignored logs in data/feedback/.

A thin adapter so agents in Claude Code, Codex, T3 Code etc. can query E-Profiles without shell
access. It adds no logic of its own: every tool calls the same functions as the CLI. Kept small on
purpose until real consumers show whether MCP, HTTP or plain CLI is the right long-term surface.
Run: python tools/eprofiles_mcp.py   (the client starts it; it reads stdin and writes stdout).
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import advisor  # noqa: E402
import eprofiles as ep  # noqa: E402

SERVER_VERSION = "0.3.0"
# Dual-era server (spec https://modelcontextprotocol.io/specification/2026-07-28, checked
# 2026-11-21): stateless 2026-07-28 requests carry the version in params._meta; a legacy
# `initialize` selects handshake semantics for this stdio process.
MODERN_VERSIONS = ("2026-07-28",)
LEGACY_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
META_VERSION = "io.modelcontextprotocol/protocolVersion"
META_CAPS = "io.modelcontextprotocol/clientCapabilities"
META_SERVER = "io.modelcontextprotocol/serverInfo"
SERVER_INFO = {"name": "eprofiles", "version": "0.3.0"}
INSTRUCTIONS = ("E-Profiles: attributable engineering evidence. Facing a choice, call "
                "eprofiles_wwtd (pick + alternative) or eprofiles_decide (all options) with your "
                "constraints; for background, eprofiles_context. Drill down with eprofiles_trace. "
                "You make and test the decision; log it with eprofiles_record_decision. Never "
                "present a record as an engineer's endorsement of your task.")
READ_ONLY = {"readOnlyHint": True, "openWorldHint": False}
LOCAL_WRITE = {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False,
               "openWorldHint": False}
ENGINEERS_PROP = {"type": "array", "items": {"type": "string"},
                  "description": "Engineer ids (see eprofiles_list). Omit for all."}
AS_OF_PROP = {"type": "string", "description": "YYYY-MM-DD. Only records knowable from sources "
              "published on or before this date."}

TOOLS = [
    {"name": "eprofiles_context",
     "description": "Compact, size-budgeted evidence pack for an engineering task: matched "
                    "decisions, methods, changes of opinion and evidence URLs from researched "
                    "engineers. Advisory only; records are attributable observations, not "
                    "endorsements. Empty matches mean no evidence, not a negative answer.",
     "inputSchema": {"type": "object", "required": ["task"], "properties": {
         "task": {"type": "string", "description": "Task and constraints in plain words"},
         "engineers": ENGINEERS_PROP, "as_of": AS_OF_PROP,
         "limit": {"type": "integer", "minimum": 1,
                   "description": "Optional maximum number of records; default none"},
         "max_chars": {"type": "integer", "default": 0, "minimum": 0,
                       "description": "Pack size budget in characters; 0 = no budget"}}}},
    {"name": "eprofiles_search",
     "description": "Lexical search across evidence, decisions, methods and evolution records.",
     "inputSchema": {"type": "object", "required": ["query"], "properties": {
         "query": {"type": "string"}, "engineers": ENGINEERS_PROP, "as_of": AS_OF_PROP,
         "limit": {"type": "integer", "minimum": 1,
                   "description": "Optional maximum number of results; default none"}}}},
    {"name": "eprofiles_trace",
     "description": "Full provenance for one record id: the record, its evidence with URLs, "
                    "quotes and collection envelopes (content hashes, revisions), and related "
                    "records (supersession, evolution). Also takes paper, claim, paper evidence "
                    "and link ids.",
     "inputSchema": {"type": "object", "required": ["record_id"], "properties": {
         "record_id": {"type": "string"}}}},
    {"name": "eprofiles_timeline",
     "description": "Dated decisions, methods and changes of opinion for one engineer.",
     "inputSchema": {"type": "object", "required": ["engineer"], "properties": {
         "engineer": {"type": "string"},
         "from": {"type": "string", "description": "YYYY-MM-DD"},
         "to": {"type": "string", "description": "YYYY-MM-DD"}}}},
    {"name": "eprofiles_profile",
     "description": "An engineer's summary profile (status, as-of date, principles with record "
                    "ids, research gaps) and source manifest status.",
     "inputSchema": {"type": "object", "required": ["engineer"], "properties": {
         "engineer": {"type": "string"},
         "include_sources": {"type": "boolean", "default": False}}}},
    {"name": "eprofiles_list",
     "description": "List engineers with their research stage and domains.",
     "inputSchema": {"type": "object", "additionalProperties": False}},
    {"name": "eprofiles_buckets",
     "description": "Engineering buckets and decision questions, showing which engineers have "
                    "records for each question, coverage (compared / needs-comparison / single / "
                    "empty), gaps and comparison ids.",
     "inputSchema": {"type": "object", "properties": {
         "engineers": ENGINEERS_PROP, "bucket": {"type": "string"},
         "compact": {"type": "boolean", "default": False,
                     "description": "record ids only, without summaries or gaps"}}}},
    {"name": "eprofiles_compare",
     "description": "Side-by-side positions of engineers on one decision question (from "
                    "eprofiles_buckets), with comparison records: where they align, the exact "
                    "variable where they differ, and a test that could settle which works better. "
                    "Comparisons are hypotheses, not verdicts.",
     "inputSchema": {"type": "object", "required": ["question_id"], "properties": {
         "question_id": {"type": "string"}, "engineers": ENGINEERS_PROP}}},
    {"name": "eprofiles_decide",
     "description": "Decision support. Give the decision you face and your constraints; get the "
                    "matching decision questions, each engineer's option (what they chose, "
                    "requirements, context, evidence strength incl. agent-written evidence, "
                    "volatility), the comparison (shared ground, differing variables, test "
                    "design) and a rule-based suggestion labelled 'inferred' with confidence and "
                    "reasons. It suggests; you decide, judge fit to your constraints, and test. "
                    "Unmatched decisions return no suggestion. Each question has "
                    "match_strength strong/weak (weak: only reached through records below the "
                    "measured relevance cut-off; check fit).",
     "inputSchema": {"type": "object", "required": ["decision"], "properties": {
         "decision": {"type": "string", "description": "The decision to make, in plain words"},
         "constraints": {"type": "array", "items": {"type": "string"},
                         "description": "Your constraints, e.g. 'only Anthropic and OpenAI models'"},
         "engineers": ENGINEERS_PROP, "as_of": AS_OF_PROP,
         "max_questions": {"type": "integer", "minimum": 1,
                           "description": "Optional; default: every relevant question"},
         "max_chars": {"type": "integer", "default": 0, "minimum": 0,
                       "description": "Optional size budget; whole questions in rank order, the "
                                      "first compacted if needed (0 = none)"}}}},
    {"name": "eprofiles_wwtd",
     "description": "What would they do: for a decision you face, returns per decision question "
                    "the consensus to follow, a pick (strongest-supported option after removing "
                    "options you excluded as not fitting your constraints), an alternative, and a "
                    "status: aligned, clear-choice, no-clear-choice (carry the alternative), "
                    "single-source (uncompared) or no-viable-option. Ordering uses evidence "
                    "tiers (effectiveness, then basis): support, not proven quality. Call again with exclude=[engineer or record ids] "
                    "after judging fit.",
     "inputSchema": {"type": "object", "required": ["decision"], "properties": {
         "decision": {"type": "string"},
         "constraints": {"type": "array", "items": {"type": "string"}},
         "exclude": {"type": "array", "items": {"type": "string"},
                     "description": "Engineer ids or record ids whose option breaks your "
                                    "constraints"},
         "engineers": ENGINEERS_PROP, "as_of": AS_OF_PROP,
         "max_questions": {"type": "integer", "minimum": 1,
                           "description": "Optional; default: every relevant question"},
         "max_chars": {"type": "integer", "default": 0, "minimum": 0,
                       "description": "Optional size budget; whole questions in rank order, the "
                                      "first compacted if needed (0 = none)"}}}},
    {"name": "eprofiles_record_decision",
     "description": "Log the decision you made (decision, chosen, considered, question_ids, "
                    "influenced_by record ids, rationale, agent) or, with decision_id from the "
                    "first call, its outcome (outcome text and/or metrics). Stored only in a local "
                    "gitignored log; used to measure whether E-Profiles advice helps. Do not "
                    "include secrets or private code.",
     "inputSchema": {"type": "object", "properties": {
         "decision": {"type": "string"}, "chosen": {"type": "string"},
         "considered": {"type": "array", "items": {"type": "string"}},
         "question_ids": {"type": "array", "items": {"type": "string"}},
         "influenced_by": {"type": "array", "items": {"type": "string"},
                           "description": "E-Profiles record or comparison ids you relied on"},
         "rationale": {"type": "string"}, "agent": {"type": "string"},
         "project_ref": {"type": "string", "description": "Optional non-secret project label"},
         "decision_id": {"type": "string", "description": "Set to report an outcome later"},
         "outcome": {"type": "string"},
         "metrics": {"type": "object"}}}},
    {"name": "eprofiles_papers",
     "description": "Research-paper claims for a method or question: each claim's conditions, "
                    "source status (preprint/peer-reviewed/retracted), basis, effectiveness "
                    "(observed = authors' own measurement; validated = independently replicated), "
                    "version changes, and challenges from other papers (shown first). "
                    "result 'low-coverage' when the collected papers probably do not address "
                    "the question, 'insufficient-evidence' when nothing matches. Pass id instead of query for "
                    "full provenance of a paper or claim.",
     "inputSchema": {"type": "object", "properties": {
         "query": {"type": "string"}, "id": {"type": "string",
                                             "description": "paper or claim id to trace"},
         "as_of": AS_OF_PROP,
         "max_chars": {"type": "integer", "default": 0, "minimum": 0, "description": "Optional size budget in characters; 0 = none"}}}},
    {"name": "eprofiles_match",
     "description": "Which researched engineers' attributable work fits each implementation role "
                    "of a task or paper: tier direct (linked to the paper), adjacent (similar "
                    "recorded work above a measured cut-off), weak_matches (below it, mostly "
                    "unrelated) or no evidence, with record ids. Pass one role per capability. "
                    "Suggests profiles to consult, never participation or endorsement; no fame "
                    "ranking.",
     "inputSchema": {"type": "object", "required": ["task"], "properties": {
         "task": {"type": "string"},
         "roles": {"type": "array", "items": {"type": "string"},
                   "description": "Implementation roles you decomposed the task into"},
         "papers": {"type": "array", "items": {"type": "string"},
                    "description": "Paper ids in scope (see eprofiles_papers)"},
         "engineers": ENGINEERS_PROP, "as_of": AS_OF_PROP}}},
    {"name": "eprofiles_request_gap",
     "description": "Ask E-Profiles researchers to cover a question it could not answer (local "
                    "log).",
     "inputSchema": {"type": "object", "required": ["question"], "properties": {
         "question": {"type": "string"}, "engineers": ENGINEERS_PROP,
         "question_id": {"type": "string"}, "context": {"type": "string"}}}},
]
for _tool in TOOLS:
    _tool["annotations"] = LOCAL_WRITE if _tool["name"] in (
        "eprofiles_record_decision", "eprofiles_request_gap") else READ_ONLY


def call_tool(name, args):
    ep.reset_backend()
    all_ids = [e["id"] for e in ep.index()]
    ids = args.get("engineers") or all_ids
    for eid in ids:
        ep.known(eid)
    if name == "eprofiles_context":
        return ep.context(args["task"], ids, args.get("limit"), args.get("as_of"),
                          int(args.get("max_chars") or 0))
    if name == "eprofiles_search":
        return ep.ranked(args["query"], ids, ("decisions", "methods", "evolution", "evidence"),
                         args.get("limit"), args.get("as_of"))
    if name == "eprofiles_trace":
        return ep.trace(args["record_id"])
    if name == "eprofiles_timeline":
        return ep.timeline(args["engineer"], args.get("from"), args.get("to"))
    if name == "eprofiles_profile":
        d = ep.known(args["engineer"])
        out = {"profile": ep.json_file(d / "profile.json")}
        if args.get("include_sources"):
            out["sources"] = [{k: s.get(k) for k in ("id", "title", "url", "status", "notes")}
                              for s in ep.json_file(d / "sources.json")["sources"]]
        return out
    if name == "eprofiles_list":
        return ep.index()
    if name in ("eprofiles_buckets", "eprofiles_compare"):
        researched = args.get("engineers") or [
            e for e in all_ids if ep.records(e, "decisions") or ep.records(e, "methods")]
        if name == "eprofiles_buckets":
            return ep.buckets(researched, args.get("bucket"), not args.get("compact"))
        return ep.compare(args["question_id"], researched)
    if name == "eprofiles_decide":
        researched = args.get("engineers") or [
            e for e in all_ids if ep.records(e, "decisions") or ep.records(e, "methods")]
        return advisor.decide(args["decision"], researched, args.get("constraints") or [],
                              args.get("as_of"), args.get("max_questions"),
                              int(args.get("max_chars") or 0))
    if name == "eprofiles_wwtd":
        researched = args.get("engineers") or [
            e for e in all_ids if ep.records(e, "decisions") or ep.records(e, "methods")]
        return advisor.wwtd(args["decision"], researched, args.get("constraints") or [],
                            args.get("exclude") or [], args.get("as_of"),
                            args.get("max_questions"), int(args.get("max_chars") or 0))
    if name in ("eprofiles_papers", "eprofiles_match"):
        import research_papers as rp
        if name == "eprofiles_match":
            return rp.match(args["task"], args.get("roles"), args.get("papers"),
                            args.get("engineers"), args.get("as_of"))
        if args.get("id"):
            return rp.trace(args["id"])
        if not args.get("query"):
            raise ValueError("give query or id")
        return rp.search(args["query"], args.get("as_of"), int(args.get("max_chars") or 0))
    if name == "eprofiles_record_decision":
        return advisor.record_decision(args)
    if name == "eprofiles_request_gap":
        return advisor.request_gap(args)
    raise LookupError("Unknown tool: " + str(name))


STATE = {"legacy_version": None}


def _error(mid, code, message, data=None):
    err = {"code": code, "message": message}
    if data is not None:
        err["data"] = data
    return {"jsonrpc": "2.0", "id": mid, "error": err}


def _tool_result(params):
    try:
        data = call_tool(params.get("name"), params.get("arguments") or {})
    except LookupError as exc:
        return None, str(exc)
    except (ValueError, KeyError, TypeError, OSError) as exc:
        body = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        return {"content": [{"type": "text", "text": json.dumps(body)}],
                "structuredContent": body, "isError": True}, None
    retrieval, note = ep.response_retrieval(data)
    body = {"ok": True, "data": data, "meta": {"retrieval": retrieval, "retrieval_note": note,
                                               "server_version": SERVER_VERSION}}
    return {"content": [{"type": "text", "text": json.dumps(body, ensure_ascii=False)}],
            "structuredContent": body, "isError": False}, None


def handle(msg):
    method, mid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if mid is None:
        return None  # notifications (initialized, cancelled) need no reply here
    meta = params.get("_meta") or {}
    modern = META_VERSION in meta
    if method == "initialize":  # legacy era for this stdio process
        requested = params.get("protocolVersion")
        version = requested if requested in LEGACY_VERSIONS else LEGACY_VERSIONS[0]
        STATE["legacy_version"] = version
        return {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": version, "capabilities": {"tools": {}},
            "serverInfo": SERVER_INFO, "instructions": INSTRUCTIONS}}
    if modern:
        if meta[META_VERSION] not in MODERN_VERSIONS:
            return _error(mid, -32022, "Unsupported protocol version", {
                "supported": list(MODERN_VERSIONS + LEGACY_VERSIONS),
                "requested": meta[META_VERSION]})
        if META_CAPS not in meta:
            return _error(mid, -32602, "Invalid params: missing " + META_CAPS)
    elif STATE["legacy_version"] is None and method != "ping":
        return _error(mid, -32602, "Invalid params: missing " + META_VERSION +
                      " (or send initialize first for a legacy session)",
                      {"supported": list(MODERN_VERSIONS + LEGACY_VERSIONS)})
    if method == "server/discover":
        result = {"supportedVersions": list(MODERN_VERSIONS + LEGACY_VERSIONS),
                  "capabilities": {"tools": {}}, "instructions": INSTRUCTIONS,
                  "ttlMs": 300000, "cacheScope": "public"}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
        if modern:
            result.update({"ttlMs": 300000, "cacheScope": "public"})
    elif method == "tools/call":
        result, unknown = _tool_result(params)
        if unknown:
            return _error(mid, -32602, unknown)
    else:
        return _error(mid, -32601, "Method not found: " + str(method))
    if modern:
        result = {"resultType": "complete", **result,
                  "_meta": {**result.get("_meta", {}), META_SERVER: SERVER_INFO}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            reply = {"jsonrpc": "2.0", "id": None,
                     "error": {"code": -32700, "message": "Parse error"}}
        else:
            reply = handle(msg)
        if reply is not None:
            sys.stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
