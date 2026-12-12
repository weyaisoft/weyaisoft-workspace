import argparse
import asyncio
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time

from .contracts import DEVELOPMENT, Contracts, load_config, strict_json
from .privacy import canonical


def packet(path, kind, contracts):
    return contracts.validate(DEVELOPMENT + kind, strict_json(Path(path).read_text()))


def snapshot(workspace):
    output = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "."], cwd=workspace)
    result = {}
    for raw in output.split(b"\0"):
        if not raw:
            continue
        name = os.fsdecode(raw)
        path = workspace / name
        if path.is_symlink():
            data, mode = os.fsencode(os.readlink(path)), "symlink"
        elif path.is_file():
            data, mode = path.read_bytes(), str(path.stat().st_mode & 0o777)
        else:
            continue
        result[name] = mode, hashlib.sha256(data).hexdigest()
    return result


def artifact_revision(workspace):
    return hashlib.sha256(canonical(snapshot(workspace)).encode()).hexdigest()


def binding_rejections(task, handoff, workspace, revision):
    reasons = []
    recorded = handoff.get("artifact_revision")
    if recorded is None:
        reasons.append("artifact_revision_missing")
    elif recorded != revision:
        reasons.append("artifact_revision_changed")
    head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=workspace, capture_output=True, text=True)
    if head.returncode != 0 or head.stdout.strip() != task["base_revision"]:
        reasons.append("base_revision_changed")
    selected = subprocess.run(["git", "symbolic-ref", "--quiet", "--short", "HEAD"], cwd=workspace,
                              capture_output=True, text=True)
    branch = selected.stdout.strip() if selected.returncode == 0 else None
    if branch != handoff.get("branch") or ("branch" in task and task["branch"] != branch):
        reasons.append("branch_changed")
    return reasons


def write_packet(path, value, kind, contracts):
    contracts.validate(DEVELOPMENT + kind, value)
    with Path(path).open("x", encoding="utf-8") as target:
        target.write(canonical(value) + "\n")


def private_output(path, workspace):
    root = Path(path).expanduser().resolve()
    if root.is_relative_to(workspace):
        raise ValueError("Development evidence must remain outside the worker workspace")
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    if root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
        raise ValueError("Development evidence directory must be private")
    return root


def owned(name, paths):
    return any(name == path or name.startswith(path.rstrip("/") + "/") for path in paths)


async def run_task(args):
    from .runtime import Runtime
    config, contracts = load_config(args.config)
    if config["schema_version"] < 2:
        raise ValueError("Development tasks require explicit tool availability in configuration version 2 or later")
    task = packet(args.task, "task", contracts)
    workspace = Path(config["workspace"])
    if Path(task["workspace"]).expanduser().resolve() != workspace:
        raise ValueError("Task workspace does not match configuration")
    expected = hashlib.sha256(canonical(config).encode()).hexdigest()
    if task["config_ref"] != expected:
        raise ValueError("Task configuration identity does not match")
    current = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=workspace, text=True).strip()
    if current != task["base_revision"]:
        raise ValueError("Task base revision does not match the checkout")
    selected_branch = subprocess.run(["git", "symbolic-ref", "--quiet", "--short", "HEAD"], cwd=workspace,
                                     capture_output=True, text=True)
    branch = selected_branch.stdout.strip() if selected_branch.returncode == 0 else None
    if "branch" in task and task["branch"] != branch:
        raise ValueError("Task branch does not match the checkout")
    for name in task["owned_paths"]:
        path = Path(name)
        if path.is_absolute() or ".." in path.parts or name in (".", ""):
            raise ValueError("Task ownership requires scoped relative paths")
    enabled = set(config["tools"].get("enabled", []))
    if "run_command" in enabled:
        raise ValueError("Development worker commands require separately authorized task support")
    if not set(task["allowed_effects"]) >= {"read"} and enabled & {"read_file", "search_files", "read_artifact"}:
        raise ValueError("Read tools exceed declared task effects")
    if "write" not in task["allowed_effects"] and enabled & {"write_file", "edit_file"}:
        raise ValueError("Write tools exceed declared task effects")
    output = private_output(args.output_dir, workspace)
    if (output / "handoff.json").exists():
        raise ValueError("An existing handoff cannot be overwritten")
    before = snapshot(workspace)
    session = getattr(args, "session", None)
    if session is not None:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", session):
            raise ValueError("Invalid session identity")
        from .stats_reader import read_session
        prior = read_session(Path(config["state_dir"]) / session, contracts).events
        starts = [event["payload"] for event in prior if event["event_type"] == "runtime.development.started"]
        if not starts or any(starts[-1][key] != task[key] for key in ("task_id", "attempt_id", "base_revision", "config_ref")):
            raise ValueError("Resume does not match the observed development attempt")
        if "branch" in starts[-1] and starts[-1]["branch"] != branch:
            raise ValueError("Resume branch does not match the observed attempt")
        if any(event["event_type"] == "runtime.development.finished" for event in prior):
            raise ValueError("A closed attempt requires a new task attempt")
        if "workspace_snapshot" not in starts[-1]:
            raise ValueError("This older attempt has no retained initial workspace snapshot")
        before = {key: tuple(value) for key, value in starts[-1]["workspace_snapshot"].items()}
    runtime = await Runtime.open(args.config, session) if session else await Runtime.open(args.config)
    status, summary = "failed", "Worker attempt failed; inspect the retained journal."
    observed = session is not None
    try:
        if session is None:
            await runtime.emit("runtime.development.started", {"schema_version": 1,
                **{key: task[key] for key in ("task_id", "attempt_id", "parent_task_id", "base_revision", "config_ref")},
                "session_id": runtime.session_id, "branch": branch,
                "workspace_snapshot": {key: list(value) for key, value in before.items()}}, DEVELOPMENT + "task_identity")
            observed = True
        brief = (task["prompt"] + "\nOwned relative paths: " + canonical(task["owned_paths"]) +
                 "\nAllowed workspace effects: " + canonical(task["allowed_effects"]) +
                 "\nIndependent check identities: " + canonical([check["check_id"] for check in task["checks"]]) +
                 "\nDo not run commands or delegate. Return a factual handoff after completing the owned work.")
        summary = await runtime.run_turn(brief)
        status = "completed"
    except asyncio.CancelledError:
        status, summary = "cancelled", "Worker attempt cancelled; inspect uncertain effects before retrying."
        raise
    finally:
        try:
            after = snapshot(workspace)
            changed = sorted(name for name in before.keys() | after.keys() if before.get(name) != after.get(name))
            handoff = {"schema_version": 1, **{key: task[key] for key in ("task_id", "attempt_id", "base_revision")},
                "session_id": runtime.session_id, "branch": branch, "status": status, "changed_paths": changed,
                "summary": summary, "limitations": ["worker_claim_requires_independent_evaluation"]}
            if any(not owned(name, task["owned_paths"]) for name in changed):
                handoff["limitations"].append("out_of_scope_changes_observed")
            if status == "completed":
                handoff["artifact_revision"] = hashlib.sha256(canonical(after).encode()).hexdigest()
            write_packet(output / "handoff.json", handoff, "handoff", contracts)
            if observed and not runtime.journal.failed:
                runtime.journal.append("runtime.development.finished", handoff, DEVELOPMENT + "handoff")
        finally:
            await runtime.close()
    return handoff


def evaluate(args):
    contracts = Contracts()
    task, handoff = packet(args.task, "task", contracts), packet(args.handoff, "handoff", contracts)
    if any(task[key] != handoff[key] for key in ("task_id", "attempt_id", "base_revision")):
        raise ValueError("Task and handoff identities differ")
    workspace = Path(task["workspace"]).expanduser().resolve()
    output = private_output(args.output_dir, workspace)
    revision = artifact_revision(workspace)
    assertions, seen = [], set()
    for check in task["checks"]:
        if check["check_id"] in seen:
            raise ValueError("Independent check identities must be unique")
        seen.add(check["check_id"])
        binding = list(check["command"])
        bound = []
        for arg in binding:
            path = Path(arg)
            path = path if path.is_absolute() else workspace / path
            if path.is_file():
                bound.append(hashlib.sha256(path.read_bytes()).hexdigest())
        evaluator = hashlib.sha256(canonical({"argv": binding, "files": bound}).encode()).hexdigest()
        started = time.monotonic_ns()
        try:
            result = subprocess.run(binding, cwd=workspace, capture_output=True)
            outcome, code = "pass" if result.returncode == 0 else "fail", result.returncode
            stdout, stderr = result.stdout, result.stderr
        except OSError:
            outcome, code, stdout, stderr = "unknown", None, b"", b""
        evidence = {"schema_version": 1, "task_id": task["task_id"], "attempt_id": task["attempt_id"],
                    "check_id": check["check_id"], "outcome": outcome, "exit_code": code,
                    "elapsed_ns": time.monotonic_ns() - started, "artifact_revision": revision,
                    "evaluator_revision": evaluator, "stdout_sha256": hashlib.sha256(stdout).hexdigest(),
                    "stderr_sha256": hashlib.sha256(stderr).hexdigest()}
        name = hashlib.sha256(check["check_id"].encode()).hexdigest() + ".json"
        write_packet(output / name, evidence, "check_result", contracts)
        assertions.append({key: evidence[key] for key in ("check_id", "outcome", "evaluator_revision")} | {"evidence_ref": name})
    stable = revision == artifact_revision(workspace)
    scope_ok = not any(not owned(name, task["owned_paths"]) for name in handoff["changed_paths"])
    rejected = binding_rejections(task, handoff, workspace, revision)
    value = {"schema_version": 1, "task_id": task["task_id"], "attempt_id": task["attempt_id"],
             "evaluator": "independent_configured_checks", "artifact_revision": revision,
             "assertions": assertions, "accepted": bool(assertions) and all(item["outcome"] == "pass" for item in assertions)
             and stable and scope_ok and handoff["status"] == "completed" and not rejected,
             "interventions": args.intervention, "active_effort_seconds": None}
    if rejected:
        value["binding_rejections"] = rejected
    write_packet(output / "evaluation.json", value, "evaluation", contracts)
    return value


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError("Invalid development arguments; use --help")


def main(argv=None):
    parser = Parser(description="Supervised development packet consumers")
    commands = parser.add_subparsers(dest="action", required=True)
    run = commands.add_parser("run")
    for name in ("task", "config", "output-dir"):
        run.add_argument("--" + name, required=True)
    run.add_argument("--session", help="Intentionally resume an unfinished matching attempt")
    status = commands.add_parser("status")
    status.add_argument("--session-dir", required=True)
    check = commands.add_parser("evaluate")
    for name in ("task", "handoff", "output-dir"):
        check.add_argument("--" + name, required=True)
    check.add_argument("--intervention", action="append", default=[])
    comparison = commands.add_parser("compare")
    comparison.add_argument("--baseline", required=True)
    comparison.add_argument("--candidate", required=True)
    try:
        args = parser.parse_args(argv)
        if args.action == "run":
            value = asyncio.run(run_task(args))
        elif args.action == "evaluate":
            value = evaluate(args)
        elif args.action == "status":
            from .operational_stats import build_report
            from .stats_reader import read_session
            report = build_report(read_session(args.session_dir))
            value = {"task": report["task"], "source": report["source"], "request_outcomes": report["request_outcomes"]}
        else:
            from .diagnostics import compare
            from .operational_stats import REPORT
            contracts = Contracts()
            descriptors = [packet(path, "baseline", contracts) for path in (args.baseline, args.candidate)]
            reports, evaluations = [], []
            for descriptor, path in zip(descriptors, (args.baseline, args.candidate)):
                base = Path(path).resolve().parent
                report = strict_json((base / descriptor["report_ref"]).read_text())
                contracts.validate(REPORT, report)
                reports.append(report)
                evaluations.append(packet(base / descriptor["evaluation_ref"], "evaluation", contracts))
            value = compare(*descriptors, *reports, *evaluations)
        print(json.dumps(value, ensure_ascii=True, indent=2))
        return 0
    except KeyboardInterrupt:
        print("Development: cancelled; inspect retained history before retrying", file=sys.stderr)
        return 130
    except (ValueError, RuntimeError, OSError, KeyError, TypeError, subprocess.SubprocessError):
        print("Development: packet, configuration or evidence could not be processed", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
