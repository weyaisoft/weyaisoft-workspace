from collections import defaultdict

from .contracts import Contracts
from .stats_projection import build_report as legacy_report
from .stats_reader import StatsError


REPORT = "urn:sieve-harness:metrics-report:2"


def union_ns(intervals):
    end, total = None, 0
    for start, finish in sorted(intervals):
        total += max(0, finish - max(start, end if end is not None else start))
        end = max(end if end is not None else finish, finish)
    return total


def reference(event):
    return {key: event[key] for key in ("journal_id", "stream_id", "event_id")}


def build_report(snapshot, contracts=None):
    contracts = contracts or Contracts()
    report = legacy_report(snapshot, contracts)
    report.update(schema_version=2, definition_revision="2", task=None, diagnostics=[])
    recorded_diagnostics = []
    operations, requests, measurements = {}, {}, {}
    outcomes = dict.fromkeys(("completed", "failed", "cancelled", "unknown", "orphan_terminals"), 0)
    purposes = {name: dict(outcomes) for name in ("turn", "summary", "assessment")}
    terminal_ids = set()
    counting = {"measurements": 0, "peak_input_tokens": None, "matched": 0,
                "mismatch": 0, "missing": 0, "orphan_comparisons": 0}
    task = None
    for event in snapshot.events:
        kind, payload = event["event_type"], event["payload"]
        if kind == "runtime.operation.started":
            identity = payload["operation_id"]
            if identity in operations:
                raise StatsError("Conflicting operation observations")
            operations[identity] = {"start": event, "finish": None}
        elif kind == "runtime.operation.finished":
            state = operations.setdefault(payload["operation_id"], {"start": None, "finish": None})
            if state["finish"] is not None:
                raise StatsError("Conflicting operation observations")
            state["finish"] = event
            if state["start"] is not None:
                start = state["start"]["payload"]
                if (payload["clock_domain"] != start["clock_domain"]
                        or payload["ended_ns"] - start["started_ns"] != payload["elapsed_ns"]):
                    raise StatsError("Operation interval is inconsistent")
        elif kind == "runtime.model.requested":
            requests[payload["request_id"]] = {"purpose": payload["purpose"], "terminal": None}
        elif kind == "runtime.request.finished":
            if payload["request_id"] in terminal_ids:
                raise StatsError("Conflicting request terminal observations")
            terminal_ids.add(payload["request_id"])
            state = requests.get(payload["request_id"])
            if state is None:
                outcomes["orphan_terminals"] += 1
                purposes[payload["purpose"]]["orphan_terminals"] += 1
                continue
            if state["terminal"] is not None or state["purpose"] != payload["purpose"]:
                raise StatsError("Conflicting request terminal observations")
            state["terminal"] = payload["status"]
            outcomes[payload["status"]] += 1
            purposes[payload["purpose"]][payload["status"]] += 1
        elif kind == "runtime.context.counted":
            if payload["measurement_id"] in measurements:
                raise StatsError("Conflicting token count observations")
            measurements[payload["measurement_id"]] = payload
            counting["measurements"] += 1
            counting["peak_input_tokens"] = max(counting["peak_input_tokens"] or 0, payload["input_tokens"])
        elif kind == "runtime.context.count_compared":
            measured = measurements.get(payload["measurement_id"])
            if measured is None:
                counting["orphan_comparisons"] += 1
            else:
                expected = "missing" if payload["reported_tokens"] is None else (
                    "matched" if payload["reported_tokens"] == measured["input_tokens"] else "mismatch")
                if expected != payload["status"] or payload["counted_tokens"] != measured["input_tokens"]:
                    raise StatsError("Token comparison is inconsistent")
            counting[payload["status"]] += 1
        elif kind == "runtime.diagnostics.reported":
            recorded_diagnostics = payload["findings"]
        elif kind == "runtime.development.started":
            if task is not None and task["attempt_id"] != payload["attempt_id"]:
                raise StatsError("Session has conflicting development attempts")
            task = {key: payload[key] for key in ("task_id", "attempt_id", "parent_task_id", "session_id", "base_revision")}
            task.update(handoff_status="unknown", accepted=None, evaluation_ref=None,
                        artifact_revision=None, evaluator=None, active_effort_seconds=None,
                        interventions_recorded=None, assertions=[], branch=payload.get("branch"))
        elif kind == "runtime.development.finished":
            if task is None or any(task[k] != payload[k] for k in ("task_id", "attempt_id", "session_id", "base_revision")):
                raise StatsError("Development handoff identity is inconsistent")
            task["handoff_status"] = payload["status"]
            task["artifact_revision"] = payload.get("artifact_revision")
    outcomes["unknown"] = sum(state["terminal"] is None for state in requests.values())
    for name in purposes:
        purposes[name]["unknown"] = sum(state["terminal"] is None and state["purpose"] == name for state in requests.values())
    outcomes["by_purpose"] = purposes
    items, intervals, kinds = [], defaultdict(list), {}
    partial = False
    for identity, state in operations.items():
        first, last = state["start"], state["finish"]
        start, finish = first["payload"] if first else {}, last["payload"] if last else {}
        item = {"operation_id": identity, "parent_operation_id": start.get("parent_operation_id"),
                "clock_domain": start.get("clock_domain", finish.get("clock_domain")),
                "kind": start.get("kind"), "purpose": start.get("purpose"),
                "started_ns": start.get("started_ns"), "ended_ns": finish.get("ended_ns"),
                "elapsed_ns": finish.get("elapsed_ns") if first and last else None,
                "unattributed_ns": None, "status": finish.get("status", "unknown"),
                "started_ref": reference(first) if first else None,
                "finished_ref": reference(last) if last else None}
        if first and last:
            interval = item["started_ns"], item["ended_ns"]
            intervals[item["clock_domain"]].append(interval)
            bucket = kinds.setdefault(item["kind"], {"kind": item["kind"], "inclusive_ns": 0,
                                                    "completed": 0, "intervals": defaultdict(list)})
            bucket["inclusive_ns"] += item["elapsed_ns"]
            bucket["completed"] += 1
            bucket["intervals"][item["clock_domain"]].append(interval)
        else:
            partial = True
        items.append(item)
    by_id = {item["operation_id"]: item for item in items}
    for item in items:
        seen, cursor = set(), item
        while cursor and cursor["parent_operation_id"] is not None:
            if cursor["operation_id"] in seen:
                raise StatsError("Operation parent relationship is cyclic")
            seen.add(cursor["operation_id"])
            cursor = by_id.get(cursor["parent_operation_id"])
            if cursor is None:
                partial = True
        if item["elapsed_ns"] is None:
            continue
        children = [child for child in items if child["parent_operation_id"] == item["operation_id"]]
        if any(child["elapsed_ns"] is None or child["clock_domain"] != item["clock_domain"]
               or child["started_ns"] < item["started_ns"] or child["ended_ns"] > item["ended_ns"] for child in children):
            partial = True
            continue
        item["unattributed_ns"] = item["elapsed_ns"] - union_ns((child["started_ns"], child["ended_ns"]) for child in children)
    by_kind = []
    for name in sorted(kinds):
        bucket = kinds[name]
        bucket["union_ns"] = sum(union_ns(values) for values in bucket.pop("intervals").values())
        by_kind.append(bucket)
    report["operations"] = {"started": sum(state["start"] is not None for state in operations.values()),
        "finished": sum(state["finish"] is not None for state in operations.values()),
        "unresolved": sum(state["start"] is not None and state["finish"] is None for state in operations.values()),
        "orphan_terminals": sum(state["start"] is None for state in operations.values()),
        "observed_time_ns": sum(union_ns(values) for values in intervals.values()) if intervals else None,
        "coverage": "unavailable" if not operations else "partial" if partial else "complete",
        "by_kind": by_kind, "items": items}
    report.update(request_outcomes=outcomes, counting=counting, task=task, diagnostics=recorded_diagnostics)
    if intervals:
        report["unavailable"].remove("monotonic_durations")
    if task:
        report["unavailable"].remove("task_lineage")
    contracts.validate(REPORT, report)
    return report


def attach_evaluation(report, evaluation, contracts=None):
    import hashlib
    from .contracts import DEVELOPMENT
    from .privacy import canonical
    contracts = contracts or Contracts()
    contracts.validate(DEVELOPMENT + "evaluation", evaluation)
    task = report["task"]
    if task is None or any(task[key] != evaluation[key] for key in ("task_id", "attempt_id")):
        raise StatsError("Evaluation identity does not match the observed task")
    if task["artifact_revision"] is not None and task["artifact_revision"] != evaluation["artifact_revision"]:
        raise StatsError("Evaluation artifact revision does not match the observed handoff binding")
    task.update(accepted=evaluation["accepted"], evaluation_ref=hashlib.sha256(canonical(evaluation).encode()).hexdigest(),
                artifact_revision=evaluation["artifact_revision"], evaluator=evaluation["evaluator"],
                active_effort_seconds=evaluation["active_effort_seconds"],
                interventions_recorded=len(evaluation["interventions"]), assertions=evaluation["assertions"])
    report["unavailable"].remove("task_acceptance")
    if evaluation["active_effort_seconds"] is not None:
        report["unavailable"].remove("intervention_effort")
    return contracts.validate(REPORT, report)
