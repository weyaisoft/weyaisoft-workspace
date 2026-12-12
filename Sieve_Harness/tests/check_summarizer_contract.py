import json
from pathlib import Path

from jsonschema import Draft202012Validator


root = Path(__file__).resolve().parents[1]
schema = json.loads((root / "templates/schemas/summarizer.schema.json").read_text())
Draft202012Validator.check_schema(schema)
validator = Draft202012Validator(schema)
config = json.loads((root / "templates/summarizer.json").read_text())
identity = {
    "schema_version": 1,
    "invocation_id": "summary-attempt-1",
    "compaction_id": "compaction-1",
    "source_snapshot_ref": "source-snapshot-1",
}
request = {
    **identity,
    "prior_context_ref": "context-1",
    "config_snapshot_ref": "config-1",
    "input_content_ref": "safe-input-1",
    "budget": {
        "input_token_budget": 8000,
        "output_token_reserve": 1000,
        "accounting_kind": "estimated",
        "accounting_ref": "accounting-1",
    },
}
candidate = {
    **identity,
    "status": "candidate",
    "summary_content_ref": "summary-content-1",
    "generator_config_ref": "config-1",
    "input_coverage": "complete",
    "limitations": [],
}
valid = [
    ("default configuration", config),
    ("explicit local override", {
        **config,
        "selection": {
            "kind": "configured_local_model",
            "provider_ref": "local-provider",
            "model_ref": "local-model",
        },
    }),
    ("estimated request", request),
    ("measured request with previous summary", {
        **request,
        "prior_summary_ref": "summary-0",
        "budget": {**request["budget"], "accounting_kind": "measured"},
    }),
    ("complete candidate", candidate),
    ("partial candidate with limitation", {
        **candidate,
        "input_coverage": "partial",
        "limitations": ["source artifact unavailable"],
    }),
    *[(code, {**identity, "status": "failed", "error_code": code}) for code in (
        "provider_failure", "invalid_candidate", "budget_unavailable"
    )],
    ("cancellation", {**identity, "status": "cancelled", "error_code": "cancelled"}),
]
invalid = [
    ("credential configuration field", {**config, "api_key": "synthetic-secret"}),
    ("remote binding", {**config, "selection": {"kind": "remote_model"}}),
    ("contradictory default selection", {
        **config, "selection": {"kind": "active_local_model", "model_ref": "model-2"}
    }),
    ("incomplete override", {
        **config, "selection": {"kind": "configured_local_model", "provider_ref": "provider-2"}
    }),
    ("silent history loss on failure", {**config, "failure_policy": "drop_history"}),
    ("silent history trim on exhaustion", {**config, "exhaustion_policy": "trim_history"}),
    ("unsupported version", {**config, "schema_version": 2}),
    ("zero input budget", {
        **request, "budget": {**request["budget"], "input_token_budget": 0}
    }),
    ("negative output budget", {
        **request, "budget": {**request["budget"], "output_token_reserve": -1}
    }),
    ("unknown accounting", {
        **request, "budget": {**request["budget"], "accounting_kind": "unknown"}
    }),
    ("missing source snapshot", {
        key: value for key, value in request.items() if key != "source_snapshot_ref"
    }),
    ("failure carrying a candidate", {
        **identity, "status": "failed", "error_code": "provider_failure",
        "summary_content_ref": "invalid-summary",
    }),
    ("candidate missing generator snapshot", {
        key: value for key, value in candidate.items() if key != "generator_config_ref"
    }),
    ("cancellation with wrong error", {
        **identity, "status": "cancelled", "error_code": "provider_failure"
    }),
    ("failure claims cancellation", {
        **identity, "status": "failed", "error_code": "cancelled"
    }),
    ("empty invocation identity", {**request, "invocation_id": ""}),
]
failures = []
for label, value in valid:
    if list(validator.iter_errors(value)):
        failures.append(f"Rejected valid case: {label}")
for label, value in invalid:
    if not list(validator.iter_errors(value)):
        failures.append(f"Accepted invalid case: {label}")
if failures:
    raise SystemExit("\n".join(failures))
print(f"Summarizer schema conformance passed: {len(valid)} valid, {len(invalid)} invalid cases.")
