import copy
import hashlib

from .contracts import Contracts
from .privacy import canonical
from .stats_reader import StatsError


REPORT = "urn:sieve-harness:metrics-report:1"
USAGE_PATHS = {
    "input_tokens": ("prompt_tokens",),
    "output_tokens": ("completion_tokens",),
    "cached_input_tokens": ("prompt_tokens_details", "cached_tokens"),
    "reasoning_tokens": ("completion_tokens_details", "reasoning_tokens"),
}


def _counts(schema):
    return dict.fromkeys(schema["properties"], 0)


def _usage_value(usage, path):
    value = usage
    for key in path:
        if not isinstance(value, dict):
            return "invalid", None
        if key not in value:
            return "missing", None
        value = value[key]
    if type(value) is not int or value < 0:
        return "invalid", None
    return "reported", value


def build_report(snapshot, contracts=None):
    contracts = contracts or Contracts()
    schema = contracts.schemas[REPORT]
    definitions, properties = schema["$defs"], schema["properties"]
    request_counts = lambda: _counts(definitions["requests"])
    tool_counts = lambda: {
        **dict.fromkeys(("requested", "started", "finished", "unresolved"), 0),
        "outcomes": _counts(definitions["outcomes"]),
        "coverage": _counts(definitions["coverage"]),
    }
    report = {
        "schema_version": properties["schema_version"]["const"],
        "definition_revision": properties["definition_revision"]["const"],
        "source": copy.deepcopy(snapshot.source),
        "sessions": _counts(properties["sessions"]),
        "turns": _counts(properties["turns"]),
        "requests": {purpose: request_counts() for purpose in properties["requests"]["properties"]},
        "usage": {"mapping_revision": properties["usage"]["properties"]["mapping_revision"]["const"],
                  "response_count": 0},
        "request_bytes": {"total": 0, "peak": 0, "unit": "bytes",
                          "basis": "canonical_recorded_request_body"},
        "tools": {**tool_counts(), "orphan_starts": 0, "orphan_results": 0, "by_tool": []},
        "compactions": _counts(properties["compactions"]),
        "unavailable": copy.deepcopy(properties["unavailable"]["const"]),
        "warnings": [],
    }
    for name in USAGE_PATHS:
        report["usage"][name] = {"total": None, "reported_count": 0, "missing_count": 0,
                                 "invalid_count": 0, "unit": "tokens", "basis": "provider_reported"}
    warnings = set(snapshot.warnings)
    requests, attempts, by_tool = {}, {}, {}
    active_turn = False

    def tool(name):
        if name not in by_tool:
            by_tool[name] = {"tool": name, "manifest_revisions": [], **tool_counts()}
        return by_tool[name]

    for event in snapshot.events:
        kind, payload = event["event_type"], event["payload"]
        if kind in {"runtime.session.started", "runtime.session.resumed", "runtime.session.closed"}:
            report["sessions"][kind.rsplit(".", 1)[1]] += 1
        elif kind == "runtime.journal.recovered":
            report["sessions"]["journal_recoveries"] += 1
        elif kind == "runtime.turn.started":
            report["turns"]["started"] += 1
            report["turns"]["unresolved"] += 1
            active_turn = True
        elif kind in {"runtime.turn.finished", "runtime.turn.failed", "runtime.turn.cancelled"}:
            report["turns"][kind.rsplit(".", 1)[1]] += 1
            if active_turn:
                report["turns"]["unresolved"] -= 1
                active_turn = False
            else:
                report["turns"]["orphan_terminals"] += 1
        elif kind in {"runtime.model.requested", "runtime.model.dispatched", "runtime.model.responded"}:
            stage, identity, purpose = kind.rsplit(".", 1)[1], payload["request_id"], payload["purpose"]
            state = requests.setdefault(identity, {"purpose": purpose, "seen": set(), "body": None,
                                                   "matched_response": False})
            if state["purpose"] != purpose or stage in state["seen"]:
                raise StatsError("Conflicting request observations")
            state["seen"].add(stage)
            counts = report["requests"][purpose]
            counts[stage] += 1
            if stage == "requested":
                state["body"] = payload["body"]
                size = len(canonical(payload["body"]).encode())
                report["request_bytes"]["total"] += size
                report["request_bytes"]["peak"] = max(report["request_bytes"]["peak"], size)
            elif stage == "dispatched":
                if state["body"] is None:
                    counts["orphan_dispatches"] += 1
                elif state["matched_response"]:
                    raise StatsError("Conflicting request observation order")
                elif hashlib.sha256(canonical(state["body"]).encode()).hexdigest() != payload["serialized_sha256"]:
                    raise StatsError("Request dispatch digest does not match recorded body")
            else:
                if state["body"] is None:
                    counts["orphan_responses"] += 1
                else:
                    state["matched_response"] = True
                report["usage"]["response_count"] += 1
                for name, path in USAGE_PATHS.items():
                    availability, value = _usage_value(payload["usage"], path)
                    counter = report["usage"][name]
                    counter[availability + "_count"] += 1
                    if availability == "reported":
                        counter["total"] = (counter["total"] or 0) + value
        elif kind in {"runtime.tool.requested", "runtime.tool.started", "runtime.tool.finished"}:
            stage, identity = kind.rsplit(".", 1)[1], payload["attempt_id"]
            state = attempts.setdefault(identity, {"call_id": payload["call_id"], "seen": set(),
                                                   "name": None, "requested_name": None,
                                                   "matched_result": False})
            if state["call_id"] != payload["call_id"] or stage in state["seen"]:
                raise StatsError("Conflicting tool attempt observations")
            if stage == "started" and "finished" in state["seen"]:
                raise StatsError("Conflicting tool observation order")
            evidence = payload.get("evidence", {})
            name = payload["name"] if stage == "requested" else evidence.get("tool")
            if name is not None:
                if state["name"] is not None and name != state["name"]:
                    raise StatsError("Conflicting tool identity")
                state["name"] = name
            name = state["requested_name"] or name or "unknown"
            bucket = tool(name)
            report["tools"][stage] += 1
            bucket[stage] += 1
            if stage == "requested":
                state["requested_name"] = name
            elif stage == "started":
                if state["requested_name"] is None:
                    report["tools"]["orphan_starts"] += 1
            else:
                if payload["message"].get("tool_call_id") != payload["call_id"]:
                    raise StatsError("Conflicting tool result identity")
                if state["requested_name"] is None:
                    report["tools"]["orphan_results"] += 1
                else:
                    state["matched_result"] = True
                for field, value in (("outcomes", payload["status"]), ("coverage", payload["coverage"])):
                    report["tools"][field][value] += 1
                    bucket[field][value] += 1
                revision = evidence.get("manifest_revision")
                if revision is not None and revision not in bucket["manifest_revisions"]:
                    bucket["manifest_revisions"].append(revision)
            state["seen"].add(stage)
        elif kind in {"runtime.compaction.requested", "runtime.compaction.prepared",
                      "runtime.compaction.committed", "runtime.compaction.failed"}:
            report["compactions"][kind.rsplit(".", 1)[1]] += 1
            if kind == "runtime.compaction.failed" and payload.get("error") == "cancelled":
                report["compactions"]["cancelled"] += 1

    for state in requests.values():
        if state["body"] is not None and not state["matched_response"]:
            report["requests"][state["purpose"]]["unresolved"] += 1
    for purpose, counts in report["requests"].items():
        if purpose != "total":
            for key, value in counts.items():
                report["requests"]["total"][key] += value
    for state in attempts.values():
        if state["requested_name"] is not None and not state["matched_result"]:
            report["tools"]["unresolved"] += 1
            tool(state["requested_name"])["unresolved"] += 1
    for name in sorted(by_tool):
        by_tool[name]["manifest_revisions"].sort()
        report["tools"]["by_tool"].append(by_tool[name])
    if report["turns"]["unresolved"]:
        warnings.add("unresolved_turns")
    if report["requests"]["total"]["unresolved"]:
        warnings.add("unresolved_requests")
    if report["tools"]["unresolved"] or report["tools"]["outcomes"]["unknown"]:
        warnings.add("unknown_tool_outcomes")
    if (report["turns"]["orphan_terminals"] or report["tools"]["orphan_starts"]
            or report["tools"]["orphan_results"] or report["requests"]["total"]["orphan_dispatches"]
            or report["requests"]["total"]["orphan_responses"]):
        warnings.add("orphan_observations")
    for name in USAGE_PATHS:
        for availability in ("missing", "invalid"):
            if report["usage"][name][availability + "_count"]:
                warnings.add(availability + "_usage")
    report["warnings"] = sorted(warnings)
    try:
        contracts.validate(REPORT, report)
    except ValueError:
        raise StatsError("Scorecard cannot be validated") from None
    return report
