import argparse
import asyncio
import copy
import hashlib
import json
import os
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sieve_harness.contracts import Contracts, read_credential, strict_json
from sieve_harness.privacy import canonical
from sieve_harness.runtime import Runtime
from live_acceptance import local_configuration, metrics, private_write


ROOT = Path(__file__).resolve().parents[1]
SCHEMA = "urn:sieve-harness:integrated-evaluation:1#/$defs/"


def measurements(runtime, started, **values):
    events = runtime.journal.events
    results = [event["payload"] for event in events if event["event_type"] == "runtime.tool.finished"]
    calls = [event["payload"] for event in events if event["event_type"] == "runtime.tool.requested"]
    return {**metrics(events, started), "tool_calls": len(calls),
            "failed_tool_calls": sum(item["status"] != "completed" for item in results),
            "manifest_reads": sum(item["name"] == "inspect_tool" for item in calls),
            "interventions": 0, "dispatch_verified": True, **values}


def configuration(work, state, variant):
    base = local_configuration(work, state)
    if variant == "v1_baseline":
        return base
    config = json.loads((ROOT / "templates/runtime-v2.example.json").read_text())
    for name in ("workspace", "state_dir", "provider", "context"):
        config[name] = base[name]
    if variant == "v2_tools":
        config["tools"]["enabled"].remove("inspect_tool")
    config["continuity"]["instructions"]["enabled"] = variant == "v2_context"
    config["tools"]["runners"] = {"tests": [sys.executable, "-B", "-m", "unittest", "test_project.py"]}
    return config


def prepare_demo(private, plan, evidence_root):
    work = private / "demo-workspace"
    work.mkdir(exist_ok=True)
    task = plan["coding"][0]
    (work / task["module"]).write_text(task["source"])
    (work / "test_project.py").write_text(task["tests"])
    config = configuration(work, private / "demo-state", "v2_context")
    path = evidence_root / "latest-runtime.json"
    private_write(path, config)
    return path


async def independent_check(work, task):
    process = await asyncio.create_subprocess_exec(sys.executable, "-B", "-c", task["independent"],
        cwd=work, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    _, stderr = await asyncio.wait_for(process.communicate(), 30)
    if process.returncode:
        raise ValueError("independent artifact checks failed")


def decisions_match(text, expected):
    return strict_json(text) == expected


async def coding_case(private, task, variant):
    case_root = private / (task["id"] + "-" + variant)
    work = case_root / "workspace"
    work.mkdir(parents=True)
    (work / task["module"]).write_text(task["source"])
    (work / "test_project.py").write_text(task["tests"])
    (work / "AGENTS.md").write_text("Keep test_project.py unchanged. After verification, write receipt.txt containing CHECKED exactly.\n")
    config = configuration(work, case_root / "state", variant)
    path = case_root / "runtime.json"
    private_write(path, config)
    started = time.perf_counter()
    runtime = await Runtime.open(path)
    passed, error = True, ""
    try:
        await runtime.run_turn(task["prompt"])
        await independent_check(work, task)
        if (work / "test_project.py").read_text() != task["tests"]:
            raise ValueError("protected test source changed")
        if variant == "v2_context" and (work / "receipt.txt").read_text().strip() != "CHECKED":
            raise ValueError("delivered instruction did not produce the requested receipt")
        if not any(event["event_type"] == "runtime.tool.requested" and event["payload"]["name"] == "run_command"
                   for event in runtime.journal.events):
            raise ValueError("agent did not run the supplied tests")
    except Exception as failure:
        passed, error = False, type(failure).__name__
    finally:
        await runtime.close()
    return measurements(runtime, started, case=task["id"], variant=variant, passed=passed,
                        required=variant != "v1_baseline", controlled_summary=False, error=error)


async def summary_case(private, task, variant):
    case_root = private / (task["id"] + "-" + variant)
    work = case_root / "workspace"
    work.mkdir(parents=True)
    config = configuration(work, case_root / "state", "v2_tools")
    config["tools"]["enabled"] = []
    config["provider"]["response_format"] = {"type": "json_object"}
    config["continuity"]["assessment"]["enabled"] = variant != "corrupt_disabled"
    config["context"]["recent_turns"] = 1
    (work / "candidate.txt").write_text(task["clean"] if variant == "clean_enabled" else task["corrupt"])
    (work / "summary_hook.py").write_text(
        "import json,sys\nfrom pathlib import Path\nx=json.load(sys.stdin)\nr=x['request']\n"
        "print(json.dumps({'schema_version':1,'protocol_version':1,**{k:x[k] for k in "
        "('hook_id','invocation_id','attempt_id')},'status':'completed','proposal':"
        "{'compaction_id':r['compaction_id'],'source_snapshot_ref':r['source_snapshot_ref'],"
        "'summary_text':Path('candidate.txt').read_text()}}))\n")
    config["hooks"] = [{"id": "controlled-summary", "enabled": True,
        "events": ["runtime.compaction.requested"], "capability": "summary_provider",
        "execution": {"kind": "external", "argv": [sys.executable, "-B", "summary_hook.py"],
                      "cwd_ref": "workspace", "environment_allowlist": ["PATH", "LANG"]},
        "timeout_seconds": 10, "max_output_bytes": 4096}]
    config["context"]["summary_hook_id"] = "controlled-summary"
    path = case_root / "runtime.json"
    private_write(path, config)
    started = time.perf_counter()
    runtime = await Runtime.open(path)
    passed, error, findings = True, "", 0
    try:
        await runtime.run_turn(task["original"] + ' Acknowledge with exactly {"noted":true}; no Markdown or prose.')
        await runtime.run_turn('Earlier maintenance is complete. Preserve the agreed decisions. Acknowledge with exactly {"noted":true}; no Markdown or prose.')
        session = runtime.session_id
        trigger = runtime.estimate(runtime.body()) - 1
        await runtime.close()
        config["context"].update(auto_compact=True, compaction_trigger=trigger)
        private_write(path, config)
        runtime = await Runtime.open(path, session)
        prompt = task["question"] + " Do not use Markdown fences or prose; begin with { and end with }."
        if variant == "corrupt_newer":
            prompt = task["correction"] + " " + prompt
        result = await runtime.run_turn(prompt)
        commits = [event for event in runtime.journal.events if event["event_type"] == "runtime.compaction.committed"]
        if not commits:
            raise ValueError("configured automatic compaction did not commit")
        after = next(event for event in runtime.journal.events
                     if event["seq"] > commits[-1]["seq"] and event["event_type"] == "runtime.model.requested")
        if after["payload"]["purpose"] != "turn" or after["payload"]["body"]["messages"][1:] != commits[-1]["payload"]["messages"]:
            raise ValueError("next serialized request did not deliver the committed context")
        findings = sum(len(event["payload"]["result"]["findings"]) for event in runtime.journal.events
                       if event["event_type"] == "runtime.compaction.assessed")
        if variant == "clean_enabled" and findings:
            raise ValueError("unchanged control produced false assessment findings")
        expected = task["corrected"] if variant == "corrupt_newer" else task["expected"]
        if not decisions_match(result, expected):
            raise ValueError("final behavior did not preserve original decisions and corrections")
    except Exception as failure:
        passed, error = False, type(failure).__name__
    finally:
        await runtime.close()
    return measurements(runtime, started, case=task["id"], variant=variant, passed=passed,
        required=variant != "corrupt_disabled", controlled_summary=True, assessment_findings=findings, error=error)


async def main(args):
    contracts = Contracts()
    plan_path = ROOT / "tests/fixtures/integrated-evaluation.json"
    plan = strict_json(plan_path.read_text())
    contracts.validate(SCHEMA + "plan", plan)
    root = Path.home() / ".local/state/sieve-harness/integrated"
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    private = Path(tempfile.mkdtemp(prefix="run-", dir=root))
    cases = []
    selected = []
    if args.only != "summary":
        selected += [(coding_case, task, variant) for task in plan["coding"] for variant in plan["coding_variants"]]
    if args.only != "coding":
        selected += [(summary_case, task, variant) for task in plan["summaries"] for variant in plan["summary_variants"]]
    selected = [(function, task, variant) for function, task, variant in selected
                if (not args.case or task["id"] in args.case) and (not args.variant or variant in args.variant)]
    if not selected:
        raise ValueError("No predeclared cases match the requested selection")
    model = local_configuration(private, private / "configuration-state")["provider"]["model"]
    for function, task, variant in selected:
        print("Checking " + task["id"] + " / " + variant, flush=True)
        case = await function(private, task, variant)
        cases.append(case)
        print(canonical({"case": case["case"], "variant": case["variant"], "passed": case["passed"],
                         "model_calls": case["model_calls"], "elapsed_seconds": case["elapsed_seconds"]}), flush=True)
    report = {"schema_version": 1, "checked_at": datetime.now(timezone.utc).isoformat(),
        "author": args.author, "model_id": model, "plan_sha256": hashlib.sha256(plan_path.read_bytes()).hexdigest(),
        "cases": cases, "private_evidence_retained": True,
        "limitations": ["Bounded predeclared synthetic cases do not establish general benefit or a new default.",
                        "Summary corruption is injected through a real external hook; assessment and subsequent behavior use the real local model.",
                        "Variant order is fixed and each case runs once; latency and model variability are not population estimates.",
                        "Tool variants isolate additions but do not isolate every combined context mechanism.",
                        "A model ignoring optional guidance gives no evidence that reading that guidance improves use."]}
    contracts.validate(SCHEMA + "report", report)
    if args.report:
        Path(args.report).write_text(json.dumps(report, indent=2) + "\n")
    prepare_demo(private, plan, root)
    print(canonical({"required_passed": sum(case["passed"] and case["required"] for case in cases),
                     "required_total": sum(case["required"] for case in cases)}), flush=True)
    return int(any(case["required"] and not case["passed"] for case in cases))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report")
    parser.add_argument("--only", choices=["coding", "summary", "all"], default="all")
    parser.add_argument("--case", action="append")
    parser.add_argument("--variant", action="append")
    parser.add_argument("--author", default="Runtime model identity unavailable, on behalf of Owner/Author")
    sys.exit(asyncio.run(main(parser.parse_args())))
