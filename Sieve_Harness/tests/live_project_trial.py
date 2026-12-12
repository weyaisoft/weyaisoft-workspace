import argparse
import asyncio
import csv
import hashlib
import json
import os
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

from live_acceptance import ROOT, local_configuration, metrics, private_write
from sieve_harness.contracts import read_credential, strict_json
from sieve_harness.processes import terminate


PROJECT = {
    "README.md": """# Invoice summary

Run `python -m invoice_summary invoices.csv` to print a JSON object containing
paid_total as an exact two-decimal string and paid_count as an integer.
CSV columns are invoice_id,amount,status. Include only paid rows, comparing
status without case sensitivity and ignoring surrounding whitespace.
Unpaid amounts may be blank or unissued and must not be parsed. Paid refunds
are negative amounts; zero amounts count. Empty input totals 0.00 with count 0.
Preserve the summarize(rows) function and command-line interface.
""",
    "invoice_summary.py": """import csv
import json
import sys


def summarize(rows):
    amounts = [float(row["amount"]) for row in rows]
    return {"paid_total": str(round(sum(amounts), 2)), "paid_count": len(amounts)}


if __name__ == "__main__":
    with open(sys.argv[1], newline="") as source:
        print(json.dumps(summarize(csv.DictReader(source))))
""",
    "test_invoice_summary.py": """import unittest
from invoice_summary import summarize


class InvoiceTests(unittest.TestCase):
    def test_paid_filter(self):
        rows = [{"amount": "10.25", "status": "paid"},
                {"amount": "99.00", "status": "pending"}]
        self.assertEqual(summarize(rows), {"paid_total": "10.25", "paid_count": 1})

    def test_empty(self):
        self.assertEqual(summarize([]), {"paid_total": "0.00", "paid_count": 0})

    def test_decimal(self):
        rows = [{"amount": "0.10", "status": "paid"},
                {"amount": "0.20", "status": "paid"}]
        self.assertEqual(summarize(rows), {"paid_total": "0.30", "paid_count": 2})
""",
    "invoices.csv": "invoice_id,amount,status\na,10.25,paid\nb,99.00,pending\n",
}

CASES = [
    ([("10.25", "paid"), ("5.00", "paid"), ("99.00", "pending")], "15.25", 2),
    ([("0.10", "paid"), ("0.20", "paid")], "0.30", 2),
    ([("1.25", " PAID "), ("2.50", "Paid"), ("4.00", "cancelled")], "3.75", 2),
    ([("10.00", "paid"), ("-2.35", "paid"), ("0.00", "paid")], "7.65", 3),
    ([], "0.00", 0),
    ([("unissued", "pending"), ("", "cancelled"), ("1.01", "paid")], "1.01", 1),
]


def retain(path, data):
    descriptor = os.open(path, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(data)


async def command(argv, cwd, timeout=180):
    process = await asyncio.create_subprocess_exec(
        *argv, cwd=cwd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        start_new_session=True)
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout)
    except BaseException:
        await terminate(process, 1)
        raise
    return process.returncode, stdout, stderr


async def independent_cases(work, private):
    checks = private / "independent"
    checks.mkdir(exist_ok=True)
    passed = 0
    for index, (rows, total, count) in enumerate(CASES):
        path = checks / f"case-{index}.csv"
        with path.open("w", newline="") as output:
            writer = csv.writer(output)
            writer.writerow(["invoice_id", "amount", "status"])
            writer.writerows((str(i), amount, status) for i, (amount, status) in enumerate(rows))
        code, stdout, _ = await command(
            [sys.executable, "-B", "-m", "invoice_summary", str(path)], work, 10)
        try:
            correct = code == 0 and strict_json(stdout.decode()) == {
                "paid_total": total, "paid_count": count,
            }
        except (ValueError, UnicodeError):
            correct = False
        passed += correct
    return passed


async def main(args):
    evidence_root = Path.home() / ".local/state/sieve-harness/project-trials"
    evidence_root.mkdir(parents=True, mode=0o700, exist_ok=True)
    private = Path(tempfile.mkdtemp(prefix="run-", dir=evidence_root))
    work = private / "workspace"
    work.mkdir()
    for name, text in PROJECT.items():
        (work / name).write_text(text)
    protected = {name: hashlib.sha256((work / name).read_bytes()).hexdigest()
                 for name in PROJECT if name != "invoice_summary.py"}
    baseline, _, _ = await command([sys.executable, "-B", "-m", "unittest", "-f"], work, 10)
    baseline_cases = await independent_cases(work, private)
    if baseline == 0 or baseline_cases == len(CASES):
        raise RuntimeError("Seeded baseline was not rejected by both check paths")
    config = local_configuration(work, private / "state")
    config["context"]["auto_compact"] = True
    config_path = private / "runtime.json"
    private_write(config_path, config)
    prompt = ("Read README.md, invoice_summary.py and test_invoice_summary.py. Fix invoice_summary.py "
              "to meet the documented CSV behavior. Do not change README.md, tests or invoices.csv. "
              "Run the supplied tests and the sample CLI using run_command, then report the actual results.")
    print("Running the fresh CSV-project repair through the terminal harness", flush=True)
    started = time.perf_counter()
    code, stdout, stderr = await command(
        [sys.executable, "-B", "-m", "sieve_harness", "--config", str(config_path), "--prompt", prompt], ROOT)
    retain(private / "stdout.txt", stdout)
    retain(private / "stderr.txt", stderr)
    elapsed = round(time.perf_counter() - started, 3)
    test_code, _, _ = await command([sys.executable, "-B", "-m", "unittest", "-f"], work, 10)
    passed_cases = await independent_cases(work, private)
    fixtures_unchanged = all(hashlib.sha256((work / name).read_bytes()).hexdigest() == digest
                             for name, digest in protected.items())
    events = [strict_json(line) for path in sorted((private / "state").glob("*/segment-*.jsonl"))
              for line in path.read_text().splitlines()]
    observation = metrics(events, started)
    tool_names = sorted({event["payload"]["name"] for event in events
                         if event["event_type"] == "runtime.tool.requested"})
    failures = sum(event["event_type"] in {"runtime.turn.failed", "runtime.turn.cancelled"}
                   or event["event_type"] == "runtime.tool.finished" and event["payload"]["status"] != "completed"
                   for event in events)
    missing_commands = sum(event["event_type"] == "runtime.tool.finished"
                           and event["payload"]["exit_code"] == 127 for event in events)
    turn_failures = sum(event["event_type"] in {"runtime.turn.failed", "runtime.turn.cancelled"}
                        for event in events)
    secret = read_credential(config["provider"])
    safe_journal = not secret or all(secret not in path.read_text()
                                   for path in (private / "state").glob("*/segment-*.jsonl"))
    passed = (code == test_code == 0 and passed_cases == len(CASES) and fixtures_unchanged
              and {"read_file", "write_file", "run_command"} <= set(tool_names) and safe_journal)
    report = f"""# Disposable CSV-project trial

Author: {args.author}, on behalf of Owner/Author.

Checked: {datetime.now(timezone.utc).isoformat()}. Verdict: **{'PASS' if passed else 'FAIL'}**.
Served model identifier: `{config['provider']['model']}`; weights/build were not independently verified.

The fresh project is an invoice CSV CLI with a paid-only, exact decimal total.
Its seeded implementation summed every row with floating-point arithmetic.
The supplied tests rejected the baseline, and the independent CLI checker passed
{baseline_cases}/{len(CASES)} baseline cases. The agent then worked through the real
terminal entry point using its read/write/command tools. The case definitions and
reproducible fixture are in [live_project_trial.py](../tests/live_project_trial.py).

| Check | Result |
|---|---|
| Harness CLI exit | {code} |
| Supplied unit-test exit after repair | {test_code} |
| Independently held CLI cases after repair | {passed_cases}/{len(CASES)} |
| Protected specification/test/sample hashes unchanged | {fixtures_unchanged} |
| Required tool boundaries exercised | {', '.join(tool_names)} |
| Failed/cancelled turn/tool outcomes observed | {failures} |
| Missing-command outcomes (exit 127) | {missing_commands} |
| Failed/cancelled turns | {turn_failures} |
| Configured credential absent from journal | {safe_journal} |
| Harness repair elapsed time | {elapsed} seconds |
| Model calls | {observation['model_calls']} |
| Request context bytes | {observation['request_context_bytes']} |
| Runtime approval prompts | 0 |

The six independent cases cover paid filtering, decimal formatting, status
normalization, refunds/zero, empty input and unissued unpaid amounts. They were
executed outside the agent task after its reply; their expected answers were not
included in the prompt. Check artifacts were outside the workspace. This is a
trust boundary for experiment design, not an OS sandbox.

Failed tool outcomes remain part of this result even when the agent recovers.
Exit 127 indicates an unavailable command; a nonzero test exit may expose the
seeded defect. Exact commands and observed output remain in the private journal.

Each request body matched its dispatch hash. Raw journals, stdout/stderr, repaired
source and private configuration remain retained outside Git until manual deletion.
The repaired source SHA-256 is `{hashlib.sha256((work / 'invoice_summary.py').read_bytes()).hexdigest()}`.
The fixture was checked with known failing and passing implementations through
the baseline and repaired CLI. No broad reliability or comparative benefit claim
follows from this one synthetic project. Compaction was enabled with ordinary
trial settings; a triggered compaction was not required or asserted here.
"""
    if args.report:
        Path(args.report).write_text(report)
    private_write(evidence_root / "latest-runtime.json", config)
    print(f"Trial {'PASS' if passed else 'FAIL'}: {passed_cases}/{len(CASES)} independent CLI cases; "
          f"{observation['model_calls']} model calls; {elapsed} seconds; {failures} failed/cancelled outcomes", flush=True)
    if not passed:
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report")
    parser.add_argument("--author", default="Runtime model identity unavailable")
    asyncio.run(main(parser.parse_args()))
