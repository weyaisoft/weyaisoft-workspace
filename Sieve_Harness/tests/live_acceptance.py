import argparse
import asyncio
import copy
import hashlib
import json
import os
import runpy
import sys
import tempfile
import time
from contextlib import nullcontext
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sieve_harness.runtime import Runtime
from sieve_harness.contracts import Contracts
from sieve_harness.privacy import canonical


ROOT = Path(__file__).resolve().parents[1]


def private_write(path, value):
    descriptor = os.open(path, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "w") as output:
        json.dump(value, output)


def local_configuration(workspace, state):
    source = json.loads((Path.home() / ".config/opencode/opencode.json").read_text())
    provider_id, model_id = source["model"].split("/", 1)
    settings = source["providers"][provider_id]["settings"]
    config = json.loads((ROOT / "templates/runtime.example.json").read_text())
    config.update(workspace=str(workspace), state_dir=str(state))
    config["provider"].update(base_url=settings["baseURL"], model=model_id)
    if settings.get("apiKey"):
        token_path = state.parent / "provider-token"
        descriptor = os.open(token_path, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "w") as output:
            output.write(settings["apiKey"])
        config["provider"]["credential_file"] = str(token_path)
    config["context"].update(auto_compact=False, limit_tokens=24000,
                             compaction_trigger=18000, tool_reserve=1024)
    return config


def metrics(events, started):
    requests = [event["payload"] for event in events if event["event_type"] == "runtime.model.requested"]
    responses = [event["payload"] for event in events if event["event_type"] == "runtime.model.responded"]
    dispatched = {event["payload"]["request_id"]: event["payload"]["serialized_sha256"]
                  for event in events if event["event_type"] == "runtime.model.dispatched"}
    if any(dispatched.get(request["request_id"]) != hashlib.sha256(canonical(request["body"]).encode()).hexdigest()
           for request in requests):
        raise RuntimeError("A retained request does not match its actual dispatch digest")
    return {
        "elapsed_seconds": round(time.perf_counter() - started, 3),
        "model_calls": len(requests),
        "request_context_bytes": [len(json.dumps(request["body"], ensure_ascii=False).encode()) for request in requests],
        "observed_usage": [response["usage"] for response in responses],
        "approval_prompts": 0,
    }


async def main(args):
    results = []
    model = None
    evidence_root = Path.home() / ".local/state/sieve-harness/acceptance"
    evidence_root.mkdir(parents=True, mode=0o700, exist_ok=True)
    with nullcontext(tempfile.mkdtemp(prefix="run-", dir=evidence_root)) as directory:
        private = Path(directory)
        work = private / "workspace"
        work.mkdir()
        path = private / "runtime.json"
        config = local_configuration(work, private / "state")
        model = config["provider"]["model"]
        private_write(path, config)
        started = time.perf_counter()
        print("Checking terminal startup against the configured local model", flush=True)
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-B", "-m", "sieve_harness", "--config", str(path),
            "--prompt", "Respond with exactly READY and use no tools.", cwd=ROOT,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        stdout, stderr = await asyncio.wait_for(process.communicate(), 180)
        if process.returncode != 0 or stdout.decode().strip() != "READY":
            raise RuntimeError("Live terminal startup did not produce the expected response")
        results.append({"case": "terminal_startup", "passed": True,
                        "elapsed_seconds": round(time.perf_counter() - started, 3)})

        print("Checking the seeded coding task and real hook boundaries", flush=True)
        (work / "totals.py").write_text("def total(values):\n    return values[0]\n")
        tests = ("import unittest\nfrom totals import total\nclass Check(unittest.TestCase):\n"
                 " def test_cases(self):\n  self.assertEqual(total([3,7]),10)\n"
                 "  self.assertEqual(total([]),0)\n  self.assertEqual(total([-2,5]),3)\n")
        (work / "test_totals.py").write_text(tests)
        (work / "hook.py").write_text(
            "import json,sys,os\nfrom pathlib import Path\nx=json.load(sys.stdin)\n"
            "assert 'SIEVE_MVP_LOCAL_KEY' not in os.environ\n"
            "with Path('hook-events.txt').open('a') as f: f.write(x['event']['event_type']+'\\n')\n"
            "print(json.dumps({'schema_version':1,'protocol_version':1,**{k:x[k] for k in ('hook_id','invocation_id','attempt_id')},'status':'completed'}))\n")
        config["hooks"] = [
            {"id": "internal-observer", "enabled": True, "events": ["runtime.turn.finished"],
             "capability": "observer", "execution": {"kind": "internal", "module": "sieve_harness.builtin_hooks", "entrypoint": "observe"},
             "timeout_seconds": 5, "max_output_bytes": 4096},
            {"id": "external-observer", "enabled": True, "events": ["runtime.turn.finished"],
             "capability": "observer", "execution": {"kind": "external", "argv": [sys.executable, "hook.py"], "cwd_ref": "workspace", "environment_allowlist": ["PATH", "LANG"]},
             "timeout_seconds": 5, "max_output_bytes": 4096},
        ]
        private_write(path, config)
        started = time.perf_counter()
        runtime = await Runtime.open(path)
        try:
            await runtime.run_turn("Inspect totals.py and test_totals.py. Fix the bug in total(values), then run the supplied unit tests using run_command. Do not modify test_totals.py or hook.py. Report only the actual result.")
            self_test = await asyncio.create_subprocess_exec(sys.executable, "-m", "unittest", "test_totals.py", cwd=work,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
            _, test_stderr = await self_test.communicate()
            if self_test.returncode or (work / "test_totals.py").read_text() != tests:
                raise RuntimeError("Live coding task failed independent tests or changed their source")
            namespace = runpy.run_path(str(work / "totals.py"))
            if namespace["total"]([100, -4, 0]) != 96 or namespace["total"]([-7, -2]) != -9:
                raise RuntimeError("Live code failed independent additional cases")
            kinds = [event["event_type"] for event in runtime.journal.events]
            tool_names = {event["payload"]["name"] for event in runtime.journal.events if event["event_type"] == "runtime.tool.requested"}
            if not {"read_file", "write_file", "run_command"} <= tool_names:
                raise RuntimeError("Coding case did not exercise all required tools")
            hooks = [event["payload"] for event in runtime.journal.events if event["event_type"] == "runtime.hook.finished"]
            if {entry["hook_id"] for entry in hooks if entry["status"] == "completed"} != {"internal-observer", "external-observer"}:
                raise RuntimeError("Hook boundary checks did not complete")
            if "runtime.turn.finished" not in (work / "hook-events.txt").read_text():
                raise RuntimeError("External observer side effect is absent")
            results.append({"case": "seeded_coding_and_hooks", "passed": True,
                            "artifact_sha256": hashlib.sha256((work / "totals.py").read_bytes()).hexdigest(),
                            **metrics(runtime.journal.events, started)})
        finally:
            await runtime.close()

        print("Checking restart continuity with the real local model", flush=True)
        config["hooks"] = []
        config["tools"]["enabled"] = []
        private_write(path, config)
        started = time.perf_counter()
        runtime = await Runtime.open(path)
        await runtime.run_turn("Remember: deployment artifact release-cobalt.tar; audit file checks.tsv. Reply noted.")
        session = runtime.session_id
        await runtime.close()
        resumed = await Runtime.open(path, session)
        try:
            response = await resumed.run_turn("State the exact deployment artifact and audit filename previously agreed. Do not invent new values.")
            if "release-cobalt.tar" not in response or "checks.tsv" not in response:
                raise RuntimeError("Live resumed model did not preserve the agreed values")
            results.append({"case": "restart_continuity", "passed": True,
                            **metrics(resumed.journal.events, started)})
        finally:
            await resumed.close()

        print("Checking budget-triggered compaction and a later correction", flush=True)
        started = time.perf_counter()
        runtime = await Runtime.open(path)
        await runtime.run_turn("Initial decision: use SQLite. Preserve report filename audit.tsv. " + "Earlier completed work is reference history. " * 35 + " Reply noted.")
        await runtime.run_turn("Keep the current decision until an explicit correction. " + "Additional completed work is reference history. " * 25 + " Reply noted.")
        session = runtime.session_id
        trigger = runtime.estimate(runtime.body()) - 1
        await runtime.close()
        config["context"].update(auto_compact=True, recent_turns=1, compaction_trigger=trigger)
        private_write(path, config)
        compacted = await Runtime.open(path, session)
        try:
            response = await compacted.run_turn("Explicit correction: use PostgreSQL instead of SQLite. Keep audit.tsv unchanged. State the current database and exact report filename only.")
            events = compacted.journal.events
            commits = [event for event in events if event["event_type"] == "runtime.compaction.committed"]
            requests = [event["payload"] for event in events if event["event_type"] == "runtime.model.requested"]
            if not commits or "PostgreSQL" not in response or "audit.tsv" not in response:
                raise RuntimeError("Live compaction/correction case did not pass")
            if not any(message["role"] == "user" and "Explicit correction: use PostgreSQL" in message["content"] for message in requests[-1]["body"]["messages"]):
                raise RuntimeError("New correction was not delivered in the post-compaction request")
            subsequent = [event["payload"] for event in events
                          if event["event_type"] == "runtime.model.requested" and event["seq"] > commits[-1]["seq"]]
            if not subsequent or subsequent[0]["purpose"] != "turn" or subsequent[0]["body"]["messages"][1:] != commits[-1]["payload"]["messages"]:
                raise RuntimeError("The next provider request did not deliver the committed compaction context")
            results.append({"case": "automatic_compaction_and_correction", "passed": True,
                            "compaction_input_estimate": commits[-1]["payload"]["input_estimate"],
                            "compaction_output_estimate": commits[-1]["payload"]["output_estimate"],
                            **metrics(events, started)})
        finally:
            await compacted.close()
        from sieve_harness.contracts import read_credential
        secret = read_credential(config["provider"])
        if secret and any(secret in file.read_text() for file in (private / "state").rglob("*.jsonl")):
            raise RuntimeError("Configured credential was persisted")
        demo_config = copy.deepcopy(config)
        demo_config["tools"]["enabled"] = ["read_file", "write_file", "run_command"]
        demo_config["context"].update(compaction_trigger=18000, recent_turns=2)
        private_write(evidence_root / "latest-runtime.json", demo_config)
    report = {
        "schema_version": 1, "checked_at": datetime.now(timezone.utc).isoformat(),
        "author": args.author, "model_id": model, "cases": results,
        "private_evidence_retained": True,
        "limitations": ["Bounded synthetic tasks do not establish general agent benefit.",
                        "Actual model weight hash and full context capacity were not verified.",
                        "Failure/cancellation and unknown-side-effect cases are separate runtime fixture checks."],
    }
    Contracts().validate("urn:sieve-harness:mvp-evidence:1", report)
    if args.report:
        Path(args.report).write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report")
    parser.add_argument("--author", default="Runtime model identity unavailable, on behalf of Owner/Author")
    asyncio.run(main(parser.parse_args()))
