from .operational_stats import reference
from .contracts import DEVELOPMENT, Contracts
from .privacy import canonical
import hashlib


def findings(report, snapshot):
    result = []
    phases = [phase for phase in report["operations"]["by_kind"] if phase["kind"] != "turn"]
    if phases:
        largest = max(phases, key=lambda phase: phase["union_ns"])
        refs = [item["started_ref"] for item in report["operations"]["items"]
                if item["kind"] == largest["kind"] and item["started_ref"]]
        result.append({"kind": "phase_concentration", "evidence_refs": refs,
                       "message_code": "largest_observed_phase_" + largest["kind"],
                       "next_action": "inspect_phase_boundaries_and_unattributed_time"})
    friction, mismatch, continuity = [], [], []
    for event in snapshot.events:
        kind, payload = event["event_type"], event["payload"]
        if kind == "runtime.tool.finished" and (payload["status"] != "completed" or payload["coverage"] != "complete"):
            friction.append(reference(event))
        if kind == "runtime.context.count_compared" and payload["status"] == "mismatch":
            mismatch.append(reference(event))
        if kind in {"runtime.compaction.failed", "runtime.context.restored"}:
            continuity.append(reference(event))
    for refs, kind, code, action in (
        (friction, "tool_friction", "incomplete_or_failed_tool_observations", "inspect_original_attempts_before_changing_tool_settings"),
        (mismatch, "count_mismatch", "counter_disagreed_with_usage", "revalidate_count_mapping_against_exact_requests"),
        (continuity, "continuity_failure", "compaction_or_context_replacement_failed", "inspect_source_and_preserved_context"),
    ):
        if refs:
            result.append({"kind": kind, "evidence_refs": refs, "message_code": code, "next_action": action})
    if not result:
        result.append({"kind": "insufficient_evidence", "evidence_refs": [],
                       "message_code": "no_measured_pattern", "next_action": "collect_operation_and_outcome_observations"})
    return result


def report_lineage(report, evaluation):
    task = report.get("task")
    if task is None:
        return None, [], False
    contradictions = []
    if task["task_id"] != evaluation["task_id"]:
        contradictions.append("report_task_mismatch")
    if task["attempt_id"] != evaluation["attempt_id"]:
        contradictions.append("report_attempt_mismatch")
    if task["artifact_revision"] is not None and task["artifact_revision"] != evaluation["artifact_revision"]:
        contradictions.append("report_artifact_mismatch")
    if task["evaluation_ref"] is not None and task["evaluation_ref"] != hashlib.sha256(canonical(evaluation).encode()).hexdigest():
        contradictions.append("report_evaluation_ref_mismatch")
    source = report.get("source") or {}
    if source.get("session_id") is not None and source["session_id"] != task["session_id"]:
        contradictions.append("report_session_mismatch")
    bound = task["artifact_revision"] is not None and not contradictions
    return task, contradictions, bound


def compare(baseline, candidate, before, after, baseline_evaluation, candidate_evaluation):
    contracts = Contracts()
    for value in (baseline, candidate):
        contracts.validate(DEVELOPMENT + "baseline", value)
    for value in (baseline_evaluation, candidate_evaluation):
        contracts.validate(DEVELOPMENT + "evaluation", value)
    profile_a, profile_b = baseline["comparison_profile"], candidate["comparison_profile"]
    varied = set(baseline["varied_factors"]) | set(candidate["varied_factors"])
    reasons = []
    _, contradictions_a, bound_a = report_lineage(before, baseline_evaluation)
    _, contradictions_b, bound_b = report_lineage(after, candidate_evaluation)
    reasons.extend(contradictions_a)
    reasons.extend(contradictions_b)
    if baseline["task_class"] != candidate["task_class"]:
        reasons.append("different_task_class")
    if any(profile_a[key] != profile_b[key] for key in profile_a if key not in varied):
        reasons.append("incompatible_comparison_profile")
    checks_a = {(item["check_id"], item["evaluator_revision"]) for item in baseline_evaluation["assertions"]}
    checks_b = {(item["check_id"], item["evaluator_revision"]) for item in candidate_evaluation["assertions"]}
    if not checks_a or checks_a != checks_b:
        reasons.append("incompatible_independent_checks")
    if baseline_evaluation["artifact_revision"] != baseline["artifact_revision"] or candidate_evaluation["artifact_revision"] != candidate["artifact_revision"]:
        reasons.append("artifact_revision_mismatch")
    if not baseline_evaluation["accepted"]:
        reasons.append("baseline_not_accepted")
    unknown = any(item["outcome"] == "unknown" for item in candidate_evaluation["assertions"])
    if not candidate_evaluation["accepted"] and all(item["outcome"] == "pass" for item in candidate_evaluation["assertions"]):
        reasons.append("candidate_not_accepted")
    regression = not reasons and not unknown and any(item["outcome"] == "fail" for item in candidate_evaluation["assertions"])
    if unknown:
        reasons.append("unknown_check_outcome")
    lineage_bound = bound_a and bound_b
    deltas = {}
    for key in (("input_tokens", "output_tokens") if lineage_bound else ()):
        a, b = before["usage"][key], after["usage"][key]
        deltas[key] = b["total"] - a["total"] if all(v["total"] is not None and not v["missing_count"] and not v["invalid_count"] for v in (a, b)) else None
    if lineage_bound:
        a, b = before["operations"], after["operations"]
        deltas["observed_time_ns"] = b["observed_time_ns"] - a["observed_time_ns"] if (
            a["coverage"] == b["coverage"] == "complete" and a["observed_time_ns"] is not None and b["observed_time_ns"] is not None) else None
    value = {"baseline_id": baseline["baseline_id"], "candidate_id": candidate["baseline_id"],
            "baseline_sha256": hashlib.sha256(canonical(baseline).encode()).hexdigest(),
            "candidate_sha256": hashlib.sha256(canonical(candidate).encode()).hexdigest(),
            "baseline_artifact_revision": baseline["artifact_revision"],
            "candidate_artifact_revision": candidate["artifact_revision"],
            "baseline_evaluation_ref": baseline["evaluation_ref"], "candidate_evaluation_ref": candidate["evaluation_ref"],
            "failed_assertions": [item for item in candidate_evaluation["assertions"] if item["outcome"] == "fail"],
            "correctness": "insufficient_evidence" if reasons else "regression" if regression else "no_regression_observed",
            "reasons": reasons, "observed_deltas": deltas if not reasons and lineage_bound else {},
            "performance": "insufficient_variability_evidence", "varied_factors": sorted(varied),
            "next_action": "inspect_failed_independent_check" if regression else "collect_compatible_repeated_measurements"}
    return contracts.validate(DEVELOPMENT + "comparison", value)
