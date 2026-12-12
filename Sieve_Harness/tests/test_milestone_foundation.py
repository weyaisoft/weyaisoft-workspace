import asyncio
import copy
import json
import sys
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sieve_harness.compaction import compact
from sieve_harness.contracts import DEVELOPMENT, OBSERVATIONS, Contracts, load_config
from sieve_harness.exchanges import plan_compaction
from sieve_harness.journal import Journal
from sieve_harness.privacy import Redactor, canonical
from sieve_harness.provider import ProviderError
from sieve_harness.runtime import Runtime
from sieve_harness.stats_reader import read_session
from sieve_harness.timing import Timing
from test_proactive import FixtureCounter, MeasuredProvider
from test_runtime import answer, call


ROOT = Path(__file__).resolve().parents[1]


def result(identity):
    return {"role": "tool", "tool_call_id": identity, "content": "observed"}


class ExchangeTests(unittest.TestCase):
    def test_users_pending_and_interleaved_multi_call_groups_are_preserved(self):
        user = {"role": "user", "content": "Original task"}
        multi = call("read_file", {}, "a")
        multi["tool_calls"] += call("read_file", {}, "b")["tool_calls"]
        messages = [user, multi, result("a"), {"role": "user", "content": "Correction"}, result("b"),
                    call("read_file", {}, "pending"), answer("Complete answer")]
        before = copy.deepcopy(messages)
        plan = plan_compaction(messages, 1)
        self.assertEqual(plan, {"older_indices": [1, 2, 4], "retained_indices": [0, 3, 5, 6], "source_groups": [[1, 2, 4]]})
        self.assertIsNone(plan_compaction(messages, 2))
        self.assertEqual(messages, before)

    def test_summary_and_orphans_do_not_create_an_exchange(self):
        messages = [{"role": "system", "content": "Derived summary"}, result("orphan"), answer("one")]
        self.assertIsNone(plan_compaction(messages, 1))
        messages += [answer("two")]
        self.assertEqual(plan_compaction(messages, 1)["retained_indices"], [1, 3])
        for bad in ([call("read_file", {}, "a"), call("read_file", {}, "a")],
                    [result("a"), result("a")], [result("a"), call("read_file", {}, "a")]):
            with self.assertRaises(ValueError):
                plan_compaction(bad, 1)


class TimingTests(unittest.TestCase):
    def test_nested_clock_intervals_and_safe_failure_observations(self):
        with tempfile.TemporaryDirectory() as root:
            journal = Journal(Path(root) / "state", "timing", Contracts(), Redactor())
            self.addCleanup(journal.close)
            ticks = iter((10, 20, 30, 50, 60, 70))
            timing = Timing(journal, lambda: next(ticks))
            with timing.operation("turn"):
                with timing.operation("tool_attempt") as operation:
                    operation.status = "timed_out"
            with self.assertRaisesRegex(ValueError, "private sentinel"):
                with timing.operation("provider_request"):
                    raise ValueError("private sentinel")
            starts = [e["payload"] for e in journal.events if e["event_type"] == "runtime.operation.started"]
            ends = [e["payload"] for e in journal.events if e["event_type"] == "runtime.operation.finished"]
            self.assertEqual(starts[1]["parent_operation_id"], starts[0]["operation_id"])
            self.assertIsNone(starts[2]["parent_operation_id"])
            self.assertEqual([e["elapsed_ns"] for e in ends], [10, 40, 10])
            self.assertEqual([e["status"] for e in ends], ["timeout", "completed", "failed"])
            self.assertNotIn("private sentinel", canonical(journal.events))
            self.assertEqual(len(read_session(journal.path).events), 6)


class MilestoneRuntimeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        self.path = self.root / "config.json"
        self.config = json.loads((ROOT / "templates/runtime-v5.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"), instructions="Test.")
        self.config["tools"]["enabled"] = ["read_file"]
        self.config["context"].update(context_window_tokens=2100, headroom_tokens=500, recent_exchanges=1)

    async def runtime(self, responses=(), session=None):
        self.path.write_text(json.dumps(self.config))
        provider = MeasuredProvider(responses)
        runtime = await Runtime.open(self.path, session, lambda _: provider, counter_factory=FixtureCounter)
        self.addAsyncCleanup(runtime.close)
        return runtime, provider

    async def test_single_task_compacts_complete_tool_cycles_preserves_correction_and_restart(self):
        (self.work / "data.txt").write_text("x" * 600)
        runtime, provider = await self.runtime()
        turns = 0
        corrected = False

        async def respond(body):
            nonlocal turns, corrected
            if "Summarize the following" in body["messages"][-1]["content"]:
                if not corrected:
                    corrected = True
                    await runtime.accept_input("Correction: use audit-v2.tsv.")
                return answer("Completed earlier file inspection.")
            turns += 1
            return call("read_file", {"path": "data.txt"}, "cycle-" + str(turns)) if turns <= 6 else answer("audit-v2.tsv")

        provider.handler = respond
        original = "Inspect the project and report the chosen artifact audit.tsv."
        self.assertEqual(await runtime.run_turn(original), "audit-v2.tsv")
        commits = [e for e in runtime.journal.events if e["event_type"] == "runtime.compaction.committed"]
        self.assertGreaterEqual(len(commits), 2)
        final = provider.requests[-1]
        self.assertIn({"role": "user", "content": original}, final["messages"])
        self.assertIn({"role": "user", "content": "Correction: use audit-v2.tsv."}, final["messages"])
        for commit in commits:
            calls = {c["id"] for m in commit["payload"]["messages"] for c in m.get("tool_calls", [])}
            results = {m["tool_call_id"] for m in commit["payload"]["messages"] if m["role"] == "tool"}
            self.assertEqual(calls, results)
        self.assertTrue(all("max_tokens" not in request for request in provider.requests))
        history, session = copy.deepcopy(runtime.history), runtime.session_id
        await runtime.close()
        resumed, _ = await self.runtime(session=session)
        self.assertEqual(resumed.history, history)
        self.assertEqual(len(read_session(resumed.journal.path).events), len(resumed.journal.events))

    async def test_failed_cancelled_and_completed_requests_keep_safe_terminals(self):
        self.config["context"]["auto_compact"] = False
        runtime, provider = await self.runtime([ValueError("private sentinel"), answer("READY")])
        with self.assertRaisesRegex(ValueError, "private sentinel"):
            await runtime.run_turn("First")
        self.assertEqual(await runtime.run_turn("Second"), "READY")
        entered = asyncio.Event()

        async def waiting(body):
            entered.set()
            await asyncio.Future()

        provider.handler = waiting
        task = asyncio.create_task(runtime.run_turn("Third"))
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        terminals = [e["payload"] for e in runtime.journal.events if e["event_type"] == "runtime.request.finished"]
        self.assertEqual([p["status"] for p in terminals], ["failed", "completed", "cancelled"])
        self.assertNotIn("private sentinel", canonical(terminals))
        self.assertEqual(terminals[0]["error_code"], "request_failed")
        self.assertTrue(all(p["phase"] in ("dispatched", "response_received") for p in terminals))

    async def test_disabled_timing_does_not_import_the_module(self):
        self.config["context"]["auto_compact"] = False
        self.config["observability"]["timing"] = False
        with patch.dict(sys.modules, {"sieve_harness.timing": None, "sieve_harness.diagnostics": None}):
            runtime, _ = await self.runtime([answer("READY")])
            self.assertEqual(await runtime.run_turn("Test"), "READY")
        self.assertFalse(any(e["event_type"].startswith("runtime.operation.") for e in runtime.journal.events))
        self.assertTrue(any(e["event_type"] == "runtime.request.finished" for e in runtime.journal.events))

    async def test_enabled_diagnostics_run_through_the_actual_turn_consumer(self):
        self.config["context"]["auto_compact"] = False
        self.config["observability"]["diagnostics"] = True
        runtime, _ = await self.runtime([answer("READY")])
        self.assertEqual(await runtime.run_turn("Test"), "READY")
        findings = [e["payload"]["findings"] for e in runtime.journal.events if e["event_type"] == "runtime.diagnostics.reported"]
        self.assertEqual(len(findings), 1)
        self.assertTrue(any(item["kind"] == "phase_concentration" for item in findings[0]))
        with patch("sieve_harness.diagnostics.findings", side_effect=ValueError("private sentinel")):
            runtime.provider.responses.append(answer("STILL READY"))
            self.assertEqual(await runtime.run_turn("Test diagnostics failure"), "STILL READY")
        payload = [e["payload"] for e in runtime.journal.events if e["event_type"] == "runtime.diagnostics.reported"][-1]
        self.assertEqual(payload["findings"][0]["message_code"], "diagnostics_unavailable")
        self.assertNotIn("private sentinel", canonical(payload))

    async def test_failed_and_cancelled_single_task_summaries_preserve_previous_context(self):
        runtime, provider = await self.runtime()
        await runtime.accept_input("Original task and correction audit-v2.tsv")
        for i in range(3):
            runtime.history.extend([call("read_file", {}, str(i)), result(str(i))])
            runtime.history_refs.extend([[], []])
        before = copy.deepcopy(runtime.history)
        provider.responses.append(ValueError("summary unavailable"))
        self.assertFalse(await compact(runtime))
        self.assertEqual(runtime.history, before)
        entered = asyncio.Event()

        async def waiting(body):
            entered.set()
            await asyncio.Future()

        provider.handler = waiting
        task = asyncio.create_task(compact(runtime))
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(runtime.history, before)
        self.assertFalse(any(e["event_type"] == "runtime.compaction.committed" for e in runtime.journal.events))

    async def test_actual_cli_process_interruption_never_fabricates_terminals_or_elapsed_time(self):
        from sieve_harness.operational_stats import build_report
        release, finished = asyncio.Event(), asyncio.Event()

        async def serve(reader, writer):
            try:
                await reader.readuntil(b"\r\n\r\n")
                await release.wait()
            finally:
                writer.close()
                await writer.wait_closed()
                finished.set()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        self.config["provider"]["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        self.config["context"]["auto_compact"] = False
        self.path.write_text(json.dumps(self.config))
        process = await asyncio.create_subprocess_exec(sys.executable, "-B", "-m", "sieve_harness", "--config", str(self.path),
            "--prompt", "Preserve the unfinished task", cwd=ROOT, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)

        async def dispatched():
            while True:
                for path in (self.root / "state").glob("*/segment-*.jsonl"):
                    for raw in path.read_bytes().splitlines(keepends=True):
                        if raw.endswith(b"\n") and json.loads(raw)["event_type"] == "runtime.model.dispatched":
                            return path.parent.name
                await asyncio.sleep(0.01)

        try:
            session = await asyncio.wait_for(dispatched(), 3)
            process.kill()
            await process.communicate()
        finally:
            if process.returncode is None:
                process.kill()
                await process.communicate()
            release.set()
            await asyncio.wait_for(finished.wait(), 3)
        resumed, provider = await self.runtime(session=session)
        self.assertFalse(provider.requests)
        report = build_report(read_session(resumed.journal.path))
        self.assertEqual(report["request_outcomes"]["unknown"], 1)
        self.assertGreaterEqual(report["operations"]["unresolved"], 2)
        self.assertEqual(report["operations"]["coverage"], "partial")
        unfinished = [item for item in report["operations"]["items"] if item["finished_ref"] is None]
        self.assertTrue(all(item["elapsed_ns"] is None for item in unfinished))
        self.assertIn("Preserve the unfinished task", canonical(resumed.history))

    def test_contract_examples_and_invalid_acceptance_have_real_validators(self):
        contracts = Contracts()
        for kind in ("task", "handoff", "evaluation", "baseline"):
            packet = json.loads((ROOT / ("templates/development-" + kind + ".example.json")).read_text())
            contracts.validate(DEVELOPMENT + kind, packet)
            if kind == "evaluation":
                for assertions in ([], [{**packet["assertions"][0], "outcome": "unknown"}]):
                    with self.assertRaises(ValueError):
                        contracts.validate(DEVELOPMENT + kind, {**packet, "assertions": assertions})
        self.path.write_text(json.dumps(self.config))
        self.assertEqual(load_config(self.path)[0]["context"]["recent_exchanges"], 1)
        self.config["context"]["recent_turns"] = 1
        self.path.write_text(json.dumps(self.config))
        with self.assertRaises(ValueError):
            load_config(self.path)


if __name__ == "__main__":
    unittest.main()
