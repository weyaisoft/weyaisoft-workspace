from .contracts import EXTENSION


def tool_history(journal, call_id=None):
    calls = {}
    for event in journal.events:
        if event["event_type"] not in {"runtime.tool.requested", "runtime.tool.started", "runtime.tool.finished"}:
            continue
        payload = event["payload"]
        identity = payload["call_id"]
        if call_id is not None and identity != call_id:
            continue
        call = calls.setdefault(identity, {"call_id": identity, "agent_id": "main-agent", "attempts": {}})
        if "name" in payload:
            call["tool"] = payload["name"]
        call.setdefault("tool", payload.get("evidence", {}).get("tool", "unknown"))
        attempt = call["attempts"].setdefault(payload["attempt_id"], {"attempt_id": payload["attempt_id"],
                                                                      "events": [], "outcome": "unknown"})
        attempt["events"].append(journal.reference(event))
        if event["event_type"] == "runtime.tool.finished":
            attempt["outcome"] = payload["status"]
            attempt["evidence"] = payload.get("evidence", {})
    return [journal.contracts.validate(EXTENSION + "tool_view", {
        **call, "attempts": list(call["attempts"].values())}) for call in calls.values()]
