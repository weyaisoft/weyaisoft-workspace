import asyncio
import copy
import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from sieve_harness.contracts import Contracts, load_config, strict_json
from sieve_harness.privacy import canonical
from sieve_harness.provider import LocalProvider, ProviderError
from sieve_harness.runtime import ContextExhausted, Runtime


ROOT = Path(__file__).resolve().parents[1]


def answer(text):
    return {"role": "assistant", "content": text}


def call(name, arguments, identity="call-1"):
    return {"role": "assistant", "content": None, "tool_calls": [{
        "id": identity, "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)},
    }]}


class ScriptedProvider:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []

    async def complete(self, body, on_dispatch=None):
        self.requests.append(copy.deepcopy(body))
        if on_dispatch:
            await on_dispatch(hashlib.sha256(canonical(body).encode()).hexdigest())
        value = self.responses.pop(0)
        if isinstance(value, Exception):
            raise value
        if callable(value):
            value = value(body)
        if asyncio.iscoroutine(value):
            value = await value
        return value, {}


class RuntimeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        self.config_path = self.root / "private.json"
        self.config = json.loads((ROOT / "templates/runtime.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"))
        self.config["context"].update(auto_compact=False, limit_tokens=50000, compaction_trigger=40000)
        self.config["tools"].update(command_timeout_seconds=2, kill_grace_seconds=0.05)
        self.save()

    def save(self):
        self.config_path.write_text(json.dumps(self.config))

    async def runtime(self, responses, session=None):
        self.save()
        provider = ScriptedProvider(responses)
        runtime = await Runtime.open(self.config_path, session, lambda _: provider)
        self.addAsyncCleanup(runtime.close)
        return runtime, provider

    def events(self, runtime, kind):
        return [event for event in runtime.journal.events if event["event_type"] == kind]

    async def test_real_http_tools_and_independent_artifact(self):
        (self.work / "totals.py").write_text("def total(values):\n    return values[0]\n")
        (self.work / "test_totals.py").write_text(
            "import unittest\nfrom totals import total\nclass Check(unittest.TestCase):\n"
            " def test_cases(self):\n  self.assertEqual(total([3, 7]),10)\n"
            "  self.assertEqual(total([]),0)\n  self.assertEqual(total([-2, 5]),3)\n")
        responses = [call("read_file", {"path": "totals.py"}),
                     call("write_file", {"path": "totals.py", "content": "def total(values):\n    return sum(values)\n"}, "call-2"),
                     call("run_command", {"command": f"{sys.executable} -m unittest test_totals.py"}, "call-3"),
                     answer("Independent tests passed")]
        received = []
        credential = self.root / "provider-token"
        credential.write_text("synthetic-provider-key")
        credential.chmod(0o600)
        self.config["provider"].update(credential_file=str(credential), temperature=0.33)

        async def serve(reader, writer):
            headers = await reader.readuntil(b"\r\n\r\n")
            self.assertIn(b"Authorization: Bearer synthetic-provider-key", headers)
            size = int(next(line.split(b":", 1)[1] for line in headers.splitlines()
                            if line.lower().startswith(b"content-length:")))
            received.append(strict_json((await reader.readexactly(size)).decode()))
            data = json.dumps({"choices": [{"message": responses.pop(0)}]}).encode()
            writer.write(f"HTTP/1.1 200 OK\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n".encode() + data)
            await writer.drain()
            writer.close()
            await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        self.config["provider"]["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        self.save()
        runtime = await Runtime.open(self.config_path)
        self.addAsyncCleanup(runtime.close)
        self.assertIn("passed", await runtime.run_turn("Fix the total function and test it"))
        result = subprocess.run([sys.executable, "-m", "unittest", "test_totals.py"], cwd=self.work, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        requests = self.events(runtime, "runtime.model.requested")
        dispatch = self.events(runtime, "runtime.model.dispatched")
        self.assertEqual([event["payload"]["body"] for event in requests], received)
        self.assertTrue(all(body["temperature"] == 0.33 for body in received))
        self.assertEqual([event["payload"]["serialized_sha256"] for event in dispatch],
                         [hashlib.sha256(canonical(body).encode()).hexdigest() for body in received])
        self.assertEqual(len(self.events(runtime, "runtime.tool.finished")), 3)

    async def test_restart_preserves_messages(self):
        runtime, _ = await self.runtime([answer("Remembered")])
        await runtime.run_turn("The chosen store is SQLite")
        session = runtime.session_id
        await runtime.close()
        resumed, provider = await self.runtime([answer("SQLite")], session)
        self.assertEqual(await resumed.run_turn("Which store?"), "SQLite")
        self.assertTrue(any("chosen store is SQLite" in (message["content"] or "")
                            for message in provider.requests[0]["messages"]))

    async def test_unknown_side_effect_is_not_replayed(self):
        command = f"{sys.executable} -c \"from pathlib import Path; p=Path('counter'); p.write_text(p.read_text()+'x' if p.exists() else 'x')\""
        runtime, _ = await self.runtime([call("run_command", {"command": command})])
        await runtime.request(runtime.body())
        await runtime.emit("runtime.tool.requested", {"call_id": "call-1", "attempt_id": "attempt-1", "name": "run_command", "arguments_json": json.dumps({"command": command})}, "tool_request_payload")

        async def started():
            await runtime.emit("runtime.tool.started", {"call_id": "call-1", "attempt_id": "attempt-1"}, "tool_started_payload")

        await runtime.tools.execute("run_command", json.dumps({"command": command}), started)
        session = runtime.session_id
        runtime.journal.close()
        runtime.closed = True
        resumed, provider = await self.runtime([answer("Inspect before another action")], session)
        await resumed.run_turn("Continue safely")
        self.assertEqual((self.work / "counter").read_text(), "x")
        self.assertTrue(any("UNKNOWN" in (message["content"] or "") for message in provider.requests[0]["messages"]))

    async def test_configured_secret_is_excluded(self):
        secret = "synthetic-credential-12345"
        os.environ["SIEVE_TEST_CREDENTIAL"] = secret
        self.addCleanup(os.environ.pop, "SIEVE_TEST_CREDENTIAL", None)
        self.config["provider"]["credential_env"] = "SIEVE_TEST_CREDENTIAL"
        runtime, _ = await self.runtime([answer("Value " + secret)])
        await runtime.run_turn("Input " + secret)
        await runtime.close()
        text = "".join(path.read_text() for path in runtime.journal.path.glob("*.jsonl"))
        self.assertNotIn(secret, text)
        self.assertIn("[REDACTED]", text)
        self.assertTrue(any(event["coverage"] == "redacted" for event in runtime.journal.events))

    async def test_command_cancellation_cleans_child_group(self):
        runtime, _ = await self.runtime([call("run_command", {"command": "sleep 0.5; echo late > late.txt"})])
        task = asyncio.create_task(runtime.run_turn("Run a cancellable command"))
        for _ in range(100):
            if self.events(runtime, "runtime.tool.started"):
                break
            await asyncio.sleep(0.01)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        await asyncio.sleep(0.6)
        self.assertFalse((self.work / "late.txt").exists())
        self.assertEqual(self.events(runtime, "runtime.tool.finished")[-1]["payload"]["status"], "cancelled")

    async def test_command_timeout_is_reported(self):
        self.config["tools"]["command_timeout_seconds"] = 0.05
        runtime, _ = await self.runtime([call("run_command", {"command": "sleep 5"}), answer("Timed out")])
        await runtime.run_turn("Check timeout")
        self.assertEqual(self.events(runtime, "runtime.tool.finished")[-1]["payload"]["status"], "timed_out")

    async def test_invalid_tool_path_is_rejected(self):
        runtime, _ = await self.runtime([call("write_file", {"path": "../outside", "content": "bad"}), answer("Rejected")])
        await runtime.run_turn("Try invalid path")
        self.assertFalse((self.root / "outside").exists())
        self.assertEqual(self.events(runtime, "runtime.tool.finished")[-1]["payload"]["status"], "failed")

    async def test_utf8_file_truncation_preserves_complete_characters(self):
        self.config["tools"]["max_file_bytes"] = 4
        (self.work / "unicode.txt").write_text("abc€tail")
        runtime, _ = await self.runtime([
            call("read_file", {"path": "unicode.txt"}), answer("Read the truncated prefix"),
        ])
        await runtime.run_turn("Read unicode.txt")
        result = self.events(runtime, "runtime.tool.finished")[-1]["payload"]
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["coverage"], "truncated")
        self.assertEqual(result["message"]["content"].split("\n", 1)[1], "abc")

    async def test_compaction_commit_and_newer_correction(self):
        runtime, provider = await self.runtime([answer("Noted"), answer("Noted"), answer("Old store SQLite"), answer("PostgreSQL")])
        await runtime.run_turn("Use SQLite. " + "Earlier detail. " * 40)
        await runtime.run_turn("Additional completed work")
        runtime.config["context"].update(auto_compact=True, compaction_trigger=1, recent_turns=1)
        result = await runtime.run_turn("Owner correction: use PostgreSQL now")
        self.assertEqual(result, "PostgreSQL")
        self.assertEqual(len(self.events(runtime, "runtime.compaction.committed")), 1)
        self.assertTrue(any(message["role"] == "user" and "PostgreSQL" in message["content"]
                            for message in provider.requests[-1]["messages"]))
        self.assertTrue(any("Earlier detail" in event["payload"].get("message", {}).get("content", "")
                            for event in runtime.journal.events))

    async def test_summary_failure_retains_prior_context(self):
        runtime, _ = await self.runtime([answer("A"), answer("B"), RuntimeError("Synthetic summary failure"), answer("C")])
        await runtime.run_turn("First choice")
        await runtime.run_turn("Second choice")
        old = copy.deepcopy(runtime.history)
        runtime.config["context"].update(auto_compact=True, compaction_trigger=1, recent_turns=1)
        await runtime.run_turn("Third choice")
        self.assertEqual(runtime.history[:len(old)], old)
        self.assertFalse(self.events(runtime, "runtime.compaction.committed"))
        self.assertTrue(self.events(runtime, "runtime.compaction.failed"))

    async def test_explicit_summary_selection_reaches_its_provider(self):
        self.config["summary_provider"] = {
            **self.config["provider"], "model": "synthetic-summary-model", "temperature": 0.27,
        }
        self.config["summarizer"]["selection"] = {
            "kind": "configured_local_model", "provider_ref": "summary_provider",
            "model_ref": "synthetic-summary-model",
        }
        self.save()
        active = ScriptedProvider([answer("A"), answer("B"), answer("C")])
        summary = ScriptedProvider([answer("Derived earlier work")])
        runtime = await Runtime.open(self.config_path, provider_factory=lambda config:
                                     summary if config["model"] == "synthetic-summary-model" else active)
        self.addAsyncCleanup(runtime.close)
        await runtime.run_turn("First")
        await runtime.run_turn("Second")
        runtime.config["context"].update(auto_compact=True, compaction_trigger=1, recent_turns=1)
        await runtime.run_turn("Third")
        self.assertEqual(len(summary.requests), 1)
        self.assertEqual(summary.requests[0]["model"], "synthetic-summary-model")
        self.assertEqual(summary.requests[0]["temperature"], 0.27)
        self.assertIn("Derived earlier work", active.requests[-1]["messages"][1]["content"])

    def test_unresolved_or_contradictory_summary_selection_is_rejected(self):
        self.config["summary_provider"] = {**self.config["provider"], "model": "summary-model"}
        for selection in [
            {"kind": "active_local_model"},
            {"kind": "configured_local_model", "provider_ref": "missing-provider", "model_ref": "summary-model"},
            {"kind": "configured_local_model", "provider_ref": "summary_provider", "model_ref": "missing-model"},
        ]:
            with self.subTest(selection=selection):
                self.config["summarizer"]["selection"] = selection
                self.save()
                with self.assertRaisesRegex(ValueError, "summarizer"):
                    load_config(self.config_path)

    async def test_exhaustion_preserves_history(self):
        runtime, _ = await self.runtime([answer("A"), answer("B")])
        await runtime.run_turn("First " + "old " * 400)
        await runtime.run_turn("Second")
        old = copy.deepcopy(runtime.history)
        runtime.config["context"].update(auto_compact=True, limit_tokens=3000, compaction_trigger=1, recent_turns=1)
        with self.assertRaises(ContextExhausted):
            await runtime.run_turn("New input " + "large " * 400)
        self.assertEqual(runtime.history[:len(old)], old)
        self.assertFalse(self.events(runtime, "runtime.compaction.committed"))

    async def test_source_spans_and_cross_checkpoint_lookup(self):
        runtime, _ = await self.runtime([answer("Done")])
        await runtime.run_turn("évidence")
        event = self.events(runtime, "runtime.message.accepted")[0]
        span = {"event": runtime.journal.reference(event), "part_id": event["payload"]["part_id"],
                "captured_sha256": hashlib.sha256("évidence".encode()).hexdigest(), "start_byte": 0, "end_byte": 2}
        self.assertEqual(runtime.journal.source_span(span), "é")
        checkpoint = {**runtime.journal.reference(event), "seq": event["seq"], "consumer_ref": "test-reader", "projection_version": "1"}
        self.assertTrue(runtime.journal.read_after(checkpoint))
        self.assertEqual(runtime.journal.lookup(span["event"]), event)
        with self.assertRaises(UnicodeDecodeError):
            runtime.journal.source_span({**span, "start_byte": 1})

    async def test_partial_tail_is_preserved_in_sealed_segment(self):
        runtime, _ = await self.runtime([answer("Saved")])
        await runtime.run_turn("Retained input")
        session = runtime.session_id
        await runtime.close()
        segment = sorted(runtime.journal.path.glob("segment-*.jsonl"))[-1]
        with segment.open("ab") as output:
            output.write(b'{"interrupted":')
        resumed, _ = await self.runtime([answer("Resumed")], session)
        await resumed.run_turn("Continue")
        self.assertTrue(segment.read_bytes().endswith(b'{"interrupted":'))
        self.assertEqual(len(list(runtime.journal.path.glob("segment-*.jsonl"))), 2)
        self.assertTrue(self.events(resumed, "runtime.journal.recovered"))

    def test_invalid_config_and_duplicate_json(self):
        self.config["provider"]["output_tokens"] = 100000
        self.save()
        with self.assertRaisesRegex(ValueError, "output tokens"):
            load_config(self.config_path)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            strict_json('{"a":1,"a":2}')

    async def test_private_credential_file_and_permissions(self):
        path = self.root / "credential"
        path.write_text("synthetic-file-secret")
        path.chmod(0o600)
        self.config["provider"]["credential_file"] = str(path)
        runtime, _ = await self.runtime([answer("synthetic-file-secret")])
        self.assertEqual(await runtime.run_turn("Check privacy"), "[REDACTED]")
        path.chmod(0o644)
        self.save()
        with self.assertRaisesRegex(ValueError, "private to its owner"):
            load_config(self.config_path)

    async def test_stream_secret_filter_precedes_output_truncation(self):
        secret = "synthetic-stream-secret"
        os.environ["SIEVE_STREAM_TEST"] = secret
        self.addCleanup(os.environ.pop, "SIEVE_STREAM_TEST", None)
        self.config["provider"]["credential_env"] = "SIEVE_STREAM_TEST"
        self.config["tools"]["max_output_bytes"] = 8
        runtime, _ = await self.runtime([])

        async def started():
            pass

        command = f"{sys.executable} -c \"import sys,time; sys.stdout.write('synthetic-'); sys.stdout.flush(); time.sleep(.02); print('stream-secret')\""
        status, output, _, truncated = await runtime.tools.execute("run_command", json.dumps({"command": command}), started)
        self.assertEqual(status, "completed")
        self.assertTrue(truncated)
        self.assertEqual(output, "[REDACTE")

    async def test_cancelled_summary_preserves_previous_context(self):
        ready = asyncio.Event()

        async def slow(body):
            ready.set()
            await asyncio.sleep(10)
            return answer("Late summary")

        runtime, _ = await self.runtime([answer("A"), answer("B"), slow])
        await runtime.run_turn("First")
        await runtime.run_turn("Second")
        previous = copy.deepcopy(runtime.history)
        context_ref = runtime.context_ref
        runtime.config["context"]["recent_turns"] = 1
        from sieve_harness.compaction import compact
        task = asyncio.create_task(compact(runtime))
        await asyncio.wait_for(ready.wait(), 2)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(runtime.history, previous)
        self.assertEqual(runtime.context_ref, context_ref)
        self.assertFalse(self.events(runtime, "runtime.compaction.committed"))

    async def test_persistence_failure_stops_writer(self):
        runtime, _ = await self.runtime([])
        previous = list(runtime.journal.events)
        with patch("sieve_harness.journal.os.fsync", side_effect=OSError("Synthetic sync failure")):
            with self.assertRaises(OSError):
                await runtime.emit("runtime.turn.started", {"reason": "synthetic"})
        self.assertTrue(runtime.journal.failed)
        self.assertEqual(runtime.journal.events, previous)
        with self.assertRaisesRegex(OSError, "writer stopped"):
            await runtime.emit("runtime.turn.started", {"reason": "not retried"})

    async def test_interactive_cli_can_cancel_while_waiting_for_input(self):
        self.save()
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-B", "-m", "sieve_harness", "--config", str(self.config_path),
            cwd=ROOT, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, start_new_session=True)
        await asyncio.wait_for(process.stdout.readuntil(b"You> "), 3)
        process.send_signal(signal.SIGINT)
        await asyncio.wait_for(process.communicate(), 3)
        self.assertEqual(process.returncode, 130)

    async def test_provider_cancellation_closes_connection_without_retry(self):
        received = asyncio.Event()
        disconnected = asyncio.Event()
        calls = []

        async def serve(reader, writer):
            try:
                headers = await reader.readuntil(b"\r\n\r\n")
                size = int(next(line.split(b":", 1)[1] for line in headers.splitlines()
                                if line.lower().startswith(b"content-length:")))
                calls.append(await reader.readexactly(size))
                received.set()
                await reader.read()
                disconnected.set()
            finally:
                writer.close()
                await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        self.config["provider"]["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        self.save()
        runtime = await Runtime.open(self.config_path)
        self.addAsyncCleanup(runtime.close)
        task = asyncio.create_task(runtime.run_turn("Wait for a response"))
        await asyncio.wait_for(received.wait(), 2)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        await asyncio.wait_for(disconnected.wait(), 2)
        self.assertEqual(len(calls), 1)
        self.assertTrue(self.events(runtime, "runtime.turn.cancelled"))

    async def test_malformed_provider_response_raises_provider_error(self):
        bodies = [b"[]", b'{"choices":[{"message":"text"}]}', b"{}",
                  b'{"choices":[{"message":{"content":"ok"}}]}']

        async def serve(reader, writer):
            try:
                headers = await reader.readuntil(b"\r\n\r\n")
                size = int(next(line.split(b":", 1)[1] for line in headers.splitlines()
                                if line.lower().startswith(b"content-length:")))
                await reader.readexactly(size)
                data = bodies.pop(0)
                writer.write(f"HTTP/1.1 200 OK\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n".encode() + data)
                await writer.drain()
            finally:
                writer.close()
                await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        provider = LocalProvider({
            "base_url": f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1",
            "timeout_seconds": 5,
            "max_response_bytes": 65536,
        })
        for _ in range(3):
            with self.assertRaises(ProviderError):
                await provider.complete({"messages": []})
        message, usage = await provider.complete({"messages": []})
        self.assertEqual(message, {"role": "assistant", "content": "ok"})
        self.assertEqual(usage, {})


if __name__ == "__main__":
    unittest.main()
