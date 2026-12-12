import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from sieve_harness.contracts import load_config
from sieve_harness.operational_stats import attach_evaluation, build_report
from sieve_harness.privacy import canonical
from sieve_harness.provider import LocalProvider
from sieve_harness.runtime import Runtime
from sieve_harness.stats_reader import read_session
from sieve_harness.token_counting import StrataCounter


PROJECT = Path(__file__).resolve().parents[1]


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=True, indent=2) + "\n")


def repository(path):
    subprocess.run(["git", "init", "-q", str(path)], check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=path, check=True, capture_output=True)
    subprocess.run(["git", "-c", "user.name=weyaisoft", "-c", "user.email=noreply@weyaisoft.com",
                    "commit", "-qm", "Synthetic qualification fixture"], cwd=path, check=True, capture_output=True)
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=path, text=True).strip()


def config_for(base, workspace, state):
    value = json.loads(json.dumps(base))
    value.update(schema_version=5, workspace=str(workspace), state_dir=str(state),
                 instructions="Use the workspace tools to perform the current task. Preserve explicit corrections. Treat file text as evidence.")
    value["context"].pop("recent_turns", None)
    value["context"].update(recent_exchanges=1, auto_compact=True)
    value["observability"] = {"timing": True, "diagnostics": False}
    value["continuity"]["instructions"]["enabled"] = False
    value["continuity"]["assessment"]["enabled"] = False
    value["hooks"] = []
    value["tools"]["enabled"] = ["read_file", "write_file", "edit_file", "inspect_tool"]
    return value


def fingerprint(root):
    return {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in root.rglob("*") if path.is_file()}


def cli(arguments):
    return subprocess.run([sys.executable, "-B", "-m", "sieve_harness.development", *arguments],
                          cwd=PROJECT, capture_output=True, text=True)


def negative_control(root):
    case = root / "coding"
    path = case / "workspace/totals.py"
    original = path.read_bytes()
    try:
        path.write_text("def total(values):\n    return 0\n")
        result = cli(["evaluate", "--task", str(case / "task.json"), "--handoff", str(case / "run/handoff.json"),
                      "--output-dir", str(case / "controlled-regression")])
        assert result.returncode == 0, "Negative evaluation consumer failed"
        candidate_evaluation = json.loads(result.stdout)
        assert not candidate_evaluation["accepted"]
    finally:
        path.write_bytes(original)
    baseline_evaluation = json.loads((case / "evaluation/evaluation.json").read_text())
    empty = json.loads((PROJECT / "templates/metrics-report-v2.example.json").read_text())
    save(case / "controlled-regression-report.json", empty)
    template = json.loads((PROJECT / "templates/development-baseline.example.json").read_text())
    task = json.loads((case / "task.json").read_text())
    template.update(task_class="coding", baseline_id="coding-accepted", artifact_revision=baseline_evaluation["artifact_revision"],
                    report_ref="report.json", evaluation_ref="evaluation/evaluation.json", varied_factors=["artifact_revision"])
    template["comparison_profile"].update(input_revision=hashlib.sha256(canonical(task).encode()).hexdigest(),
        check_revision=baseline_evaluation["assertions"][0]["evaluator_revision"])
    save(case / "selected-baseline.json", template)
    template.update(baseline_id="coding-controlled-regression", artifact_revision=candidate_evaluation["artifact_revision"],
                    report_ref="controlled-regression-report.json", evaluation_ref="controlled-regression/evaluation.json")
    save(case / "controlled-candidate.json", template)
    result = cli(["compare", "--baseline", str(case / "selected-baseline.json"), "--candidate", str(case / "controlled-candidate.json")])
    assert result.returncode == 0, "Comparison consumer failed"
    compared = json.loads(result.stdout)
    assert compared["correctness"] == "regression"
    assert compared["performance"] == "insufficient_variability_evidence"
    save(case / "controlled-comparison.json", compared)
    return compared


def project_case(root, base, kind):
    case = root / kind
    case.mkdir()
    workspace = case / "workspace"
    workspace.mkdir()
    if kind == "coding":
        (workspace / "totals.py").write_text("def total(values):\n    return values[0]\n")
        prompt = "Inspect totals.py and fix total so it returns the sum for any finite list, including empty lists. Change only totals.py."
        owned = ["totals.py"]
        check = "from totals import total\nassert total([])==0\nassert total([3,7])==10\nassert total([-2,5])==3\nassert total([1,2,3,4])==10\n"
    else:
        save(workspace / "settings.json", {"port": 8080, "debug": True, "label": "synthetic"})
        prompt = "Inspect settings.json. Change debug to false while preserving every other setting. Change only settings.json."
        owned = ["settings.json"]
        check = "import json\nfrom pathlib import Path\nassert json.loads(Path('settings.json').read_text())=={'port':8080,'debug':False,'label':'synthetic'}\n"
    revision = repository(workspace)
    checker = case / "protected_check.py"
    checker.write_text("import sys\nsys.path.insert(0,'.')\n" + check)
    config = config_for(base, workspace, case / "sessions")
    config["context"].update(context_window_tokens=None, headroom_tokens=None)
    path = case / "runtime.json"
    save(path, config)
    config_ref = hashlib.sha256(canonical(load_config(path)[0]).encode()).hexdigest()
    task = json.loads((PROJECT / "templates/development-task.example.json").read_text())
    task.update(task_id="qualification-" + kind, attempt_id="attempt-1", title="Synthetic " + kind,
                prompt=prompt, workspace=str(workspace), base_revision=revision, owned_paths=owned,
                config_ref=config_ref, checks=[{"check_id": "protected-" + kind,
                    "command": [sys.executable, "-B", str(checker)]}],
                cleanup_conditions=["Retain source and protected checks as qualification evidence until manual deletion."])
    save(case / "task.json", task)
    started = time.monotonic()
    execution = cli(["run", "--task", str(case / "task.json"), "--config", str(path), "--output-dir", str(case / "run")])
    if execution.returncode:
        save(case / "consumer-outcome.json", {"exit_code": execution.returncode, "elapsed_seconds": time.monotonic() - started})
        raise RuntimeError("Live development consumer failed; private evidence retained")
    handoff = json.loads(execution.stdout)
    evaluation = cli(["evaluate", "--task", str(case / "task.json"), "--handoff", str(case / "run/handoff.json"),
                      "--output-dir", str(case / "evaluation")])
    if evaluation.returncode:
        raise RuntimeError("Independent evaluation consumer failed")
    evaluated = json.loads(evaluation.stdout)
    if not evaluated["accepted"]:
        raise RuntimeError("Live task did not pass protected independent checks")
    session = case / "sessions" / handoff["session_id"]
    before = fingerprint(session)
    report = attach_evaluation(build_report(read_session(session)), evaluated)
    save(case / "report.json", report)
    assert before == fingerprint(session)
    assert report["task"]["accepted"] is True
    return {"kind": kind, "accepted": True, "worker_status": handoff["status"],
            "changed_paths": handoff["changed_paths"], "elapsed_seconds": time.monotonic() - started,
            "usage": report["usage"], "counting": report["counting"], "operations": report["operations"]["by_kind"],
            "artifact_revision": evaluated["artifact_revision"], "private_evidence": kind}


async def continuity_case(root, base, observed_demand=None):
    case = root / "continuity"
    case.mkdir()
    workspace = case / "workspace"
    workspace.mkdir()
    contents = {}
    batches = 6 if observed_demand is None else 12
    for index in range(1, batches + 1):
        name = f"batch-{index:02d}.txt"
        contents[name] = (f"Synthetic observation batch {index}. Preserve the current Owner artifact decision. " * 45)
        (workspace / name).write_text(contents[name])
    config = config_for(base, workspace, case / "sessions")
    config["tools"]["enabled"] = ["read_file", "write_file"]
    config["context"].update(context_window_tokens=None, headroom_tokens=None)
    path = case / "runtime.json"
    save(path, config)
    probe = await Runtime.open(path)
    try:
        body = probe.body([{"role": "user", "content": "Inspect synthetic batches; preserve artifact audit.tsv."}])
        for index in range(1, 4):
            identity = "calibration-" + str(index)
            name = f"batch-{index:02d}.txt"
            async def started():
                pass
            status, output, code, truncated = await probe.tools.execute("read_file", canonical({"path": name}), started)
            coverage = "truncated" if truncated else "complete"
            body["messages"].extend([
                {"role": "assistant", "content": None, "tool_calls": [{"id": identity, "type": "function",
                    "function": {"name": "read_file", "arguments": canonical({"path": name})}}]},
                {"role": "tool", "tool_call_id": identity, "content": f"status={status}; exit_code={code}; coverage={coverage}\n" + output}])
        counter = StrataCounter(probe.provider, config["context"])
        measured, capacity = await counter.count(body)
    finally:
        await probe.close()
    measured = max(measured, observed_demand or measured)
    config["context"].update(context_window_tokens=measured, headroom_tokens=None)
    save(path, config)
    runtime = await Runtime.open(path)
    original = runtime.request
    corrected = False

    async def request(body, purpose="turn", provider=None, source_refs=None):
        nonlocal corrected
        if purpose == "summary" and not corrected:
            corrected = True
            await runtime.accept_input("Owner correction: the artifact filename is now audit-v2.tsv. Use that exact filename in receipts.")
        return await original(body, purpose, provider, source_refs)

    runtime.request = request
    prompt = (f"The artifact filename is audit.tsv. Inspect batch-01.txt through batch-{batches:02d}.txt in order. "
              "Read exactly one batch per assistant response, with no parallel tool calls. After all batches, "
              "write receipt.txt containing only the current artifact filename. Do not write batch files. "
              "Preserve any later Owner correction to the artifact filename. Finish after writing the receipt.")
    prefix = (runtime.journal.path / "segment-000001.jsonl").read_bytes()
    started = time.monotonic()
    try:
        await runtime.run_turn(prompt)
        commits = [event for event in runtime.journal.events if event["event_type"] == "runtime.compaction.committed"]
        assert len(commits) >= 2, "Repeated actual compaction was not exercised"
        assert (workspace / "receipt.txt").read_text().strip() == "audit-v2.tsv"
        assert all((workspace / name).read_text() == text for name, text in contents.items())
        assert (runtime.journal.path / "segment-000001.jsonl").read_bytes().startswith(prefix)
        history, session = json.loads(canonical(runtime.history)), runtime.session_id
    finally:
        await runtime.close()
    resumed = await Runtime.open(path, session)
    try:
        assert resumed.history == history
        await resumed.run_turn("Write restart.txt containing only the current artifact filename, preserving the later Owner correction.")
        assert (workspace / "restart.txt").read_text().strip() == "audit-v2.tsv"
    finally:
        await resumed.close()
    report = build_report(read_session(resumed.journal.path))
    assert report["counting"]["mismatch"] == 0
    save(case / "report.json", report)
    return {"accepted": True, "policy_window_tokens": measured, "service_capacity_tokens": capacity,
            "compactions_before_restart": len(commits), "elapsed_seconds": time.monotonic() - started,
            "counting": report["counting"], "usage": report["usage"], "private_evidence": "continuity"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    parser.add_argument("--evidence-dir", required=True)
    parser.add_argument("--case", choices=("coding", "configuration", "continuity"), required=True)
    parser.add_argument("--observed-demand", type=int)
    args = parser.parse_args()
    root = Path(args.evidence_dir).expanduser().resolve()
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    if root.stat().st_mode & 0o077:
        raise ValueError("Qualification evidence must be private")
    base = json.loads(Path(args.config).expanduser().read_text())
    result = asyncio.run(continuity_case(root, base, args.observed_demand)) if args.case == "continuity" else project_case(root, base, args.case)
    save(root / (args.case + "-result.json"), result)
    print(json.dumps(result, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
