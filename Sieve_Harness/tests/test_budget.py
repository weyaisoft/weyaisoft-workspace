import asyncio
import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

from sieve_harness.contracts import BUDGET, load_config
from sieve_harness.privacy import canonical
from sieve_harness.provider import LocalProvider, ProviderError
from sieve_harness.runtime import ContextExhausted, Runtime
from test_runtime import ScriptedProvider, answer, call


ROOT = Path(__file__).resolve().parents[1]


class BudgetTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        self.path = self.root / "config.json"
        self.config = json.loads((ROOT / "templates/runtime-v3.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"))
        self.config["provider"]["reasoning_effort"] = "high"
        self.config["tools"]["enabled"] = []
        self.config["context"].update(auto_compact=False, recent_turns=1, advertised_context_tokens=196608)

    def save(self):
        self.path.write_text(json.dumps(self.config))

    async def runtime(self, responses=(), session=None):
        self.save()
        provider = ScriptedProvider(responses)
        runtime = await Runtime.open(self.path, session, lambda _: provider)
        self.addAsyncCleanup(runtime.close)
        return runtime, provider

    async def test_real_http_omits_caps_and_retains_finish_reason(self):
        self.save()
        received = []

        async def serve(reader, writer):
            headers = await reader.readuntil(b"\r\n\r\n")
            size = int(next(line.split(b":", 1)[1] for line in headers.splitlines() if line.lower().startswith(b"content-length:")))
            received.append(json.loads((await reader.readexactly(size)).decode()))
            data = json.dumps({"choices": [{"message": answer("READY"), "finish_reason": "stop"}],
                               "usage": {"prompt_tokens": 50, "completion_tokens": 1}, "padding": "x" * 300000}).encode()
            writer.write(f"HTTP/1.1 200 OK\r\nContent-Length: {len(data)}\r\n\r\n".encode() + data)
            await writer.drain()
            writer.close()
            await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        self.config["provider"]["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        self.save()
        runtime = await Runtime.open(self.path)
        self.addAsyncCleanup(runtime.close)
        response = await runtime.run_turn("Reply READY. " + "😀" * 50000)
        self.assertEqual(response, "READY")
        self.assertNotIn("max_tokens", received[0])
        self.assertEqual(received[0]["reasoning_effort"], "high")
        event = next(e for e in runtime.journal.events if e["event_type"] == "runtime.model.responded")
        self.assertEqual(event["payload"]["finish_reason"], "stop")
        self.assertEqual(event["payload_schema"], BUDGET + "response_payload")
        observation = next(e["payload"] for e in runtime.journal.events if e["event_type"] == "runtime.context.budgeted")
        self.assertEqual(observation["accounting"], "provider_managed")
        self.assertIsNone(observation["output_limit_tokens"])
        self.assertGreater(observation["serialized_request_bytes"], 196608)
        self.assertEqual(observation["serialized_request_bytes"], len(canonical(received[0]).encode()))

    async def test_explicit_limit_takes_effect_and_length_executes_no_tool(self):
        self.config["provider"]["output_tokens"] = 7
        self.config["tools"]["enabled"] = ["write_file"]
        runtime, provider = await self.runtime()

        def truncated(body):
            provider.last_finish_reason = "length"
            return call("write_file", {"path": "not-written.txt", "content": "no"})

        provider.responses.append(truncated)
        with self.assertRaisesRegex(RuntimeError, "reported limit"):
            await runtime.run_turn("Do the work.")
        self.assertEqual(provider.requests[0]["max_tokens"], 7)
        self.assertFalse((self.work / "not-written.txt").exists())
        self.assertEqual([e["payload"]["finish_reason"] for e in runtime.journal.events
                          if e["event_type"] == "runtime.model.responded"], ["length"])
        self.assertFalse(any(message.get("tool_calls") for message in runtime.history))
        session = runtime.session_id
        await runtime.close()
        resumed, _ = await self.runtime([], session)
        self.assertFalse(any(e["event_type"] == "runtime.tool.finished" for e in resumed.journal.events))
        self.assertFalse(any(message.get("tool_calls") for message in resumed.history))

    async def test_length_summary_or_assessment_cannot_commit_derived_context(self):
        for purpose in ("summary", "assessment"):
            with self.subTest(purpose=purpose):
                self.config["continuity"]["assessment"]["enabled"] = purpose == "assessment"
                runtime, provider = await self.runtime([answer("noted"), answer("noted")])
                await runtime.run_turn("Original decision audit.tsv.")
                await runtime.run_turn("Retained current work.")
                before = copy.deepcopy(runtime.history)
                runtime.config["context"]["auto_compact"] = True

                def truncated(body):
                    provider.last_finish_reason = "length"
                    return answer('{"schema_version":1,"findings":[]}' if purpose == "assessment" else "Incomplete candidate")

                provider.responses.append(ProviderError("capacity", code="context_length_exceeded"))
                if purpose == "assessment":
                    provider.responses.append(answer("Original decision audit.tsv."))
                provider.responses.append(truncated)
                provider.responses.append(answer("Retry would use the incomplete candidate"))
                with self.assertRaises(ContextExhausted):
                    await runtime.next_response()
                self.assertEqual(runtime.history, before)
                self.assertFalse(any(e["event_type"] == "runtime.compaction.committed" for e in runtime.journal.events))
                observation = [e for e in runtime.journal.events if e["event_type"] == "runtime.model.responded"][-1]
                self.assertEqual(observation["payload"]["purpose"], purpose)
                self.assertEqual(observation["payload"]["finish_reason"], "length")

    async def test_context_rejection_compacts_from_actual_service_signal(self):
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Original task and exact value audit.tsv.")
        await runtime.run_turn("Current work.")
        runtime.config["context"]["auto_compact"] = True
        provider.responses.extend([ProviderError("capacity", code="context_length_exceeded", status=400),
                                   answer("Keep audit.tsv and current work."), answer("audit.tsv")])
        self.assertEqual(await runtime.run_turn("Report the artifact."), "audit.tsv")
        self.assertTrue(any(e["event_type"] == "runtime.compaction.committed" for e in runtime.journal.events))
        self.assertTrue(all("max_tokens" not in body for body in provider.requests))

    async def test_rejected_replacement_restores_previous_and_newer_input(self):
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Original value audit.tsv.")
        await runtime.run_turn("Current work.")
        previous = copy.deepcopy(runtime.history)
        runtime.config["context"]["auto_compact"] = True
        observer = AsyncMock()
        runtime.hooks = SimpleNamespace(observe=observer)

        async def summary(body):
            await runtime.accept_input("Newer correction: keep audit-v2.tsv.")
            return answer("Unusable oversized candidate")

        provider.responses.extend([ProviderError("capacity", code="context_length_exceeded"), summary,
                                   ProviderError("capacity", code="context_length_exceeded")])
        with self.assertRaisesRegex(ContextExhausted, "previous context"):
            await runtime.run_turn("Continue work.")
        self.assertEqual(runtime.history[:len(previous)], previous)
        self.assertIn("audit-v2.tsv", canonical(runtime.history))
        self.assertNotIn("Unusable oversized candidate", canonical(runtime.history))
        restored = next(e for e in runtime.journal.events if e["event_type"] == "runtime.context.restored")
        self.assertEqual(restored["payload"]["messages"], runtime.history)
        observer.assert_any_await(restored)
        session, history = runtime.session_id, copy.deepcopy(runtime.history)
        await runtime.close()
        resumed, _ = await self.runtime([], session)
        self.assertEqual(resumed.history, history)

    async def test_failed_or_cancelled_compaction_retains_previous(self):
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Original work.")
        await runtime.run_turn("Current work.")
        runtime.config["context"]["auto_compact"] = True
        before = copy.deepcopy(runtime.history)
        provider.responses.extend([ProviderError("capacity", code="context_length_exceeded"), ValueError("summary unavailable")])
        with self.assertRaises(ContextExhausted):
            await runtime.next_response()
        self.assertEqual(runtime.history, before)
        entered = asyncio.Event()

        async def waiting(body):
            entered.set()
            await asyncio.Future()

        provider.responses.extend([ProviderError("capacity", code="context_length_exceeded"), waiting])
        task = asyncio.create_task(runtime.next_response())
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(runtime.history, before)

    async def test_request_limit_none_and_finite_are_actual_policy(self):
        self.config["tools"]["enabled"] = ["read_file"]
        (self.work / "x.txt").write_text("value")
        runtime, _ = await self.runtime([call("read_file", {"path": "x.txt"}, str(i)) for i in range(17)] + [answer("done")])
        self.assertEqual(await runtime.run_turn("Read as needed."), "done")
        finite, _ = await self.runtime([call("read_file", {"path": "x.txt"})])
        finite.config["turn_max_requests"] = 1
        with self.assertRaisesRegex(RuntimeError, "request budget"):
            await finite.run_turn("Read as needed.")

    def test_invalid_units_and_limits_rejected(self):
        for kind, change in [
            ("byte estimator fields", lambda c: c["context"].update(limit_tokens=196608)),
            ("output zero", lambda c: c["provider"].update(output_tokens=0)),
            ("wrong mode", lambda c: c["context"].update(accounting="tokens")),
            ("request zero", lambda c: c.update(turn_max_requests=0)),
        ]:
            with self.subTest(kind=kind):
                config = copy.deepcopy(self.config)
                change(config)
                self.path.write_text(json.dumps(config))
                with self.assertRaises(ValueError):
                    load_config(self.path)

    async def test_known_service_context_error_is_structured(self):
        async def serve(reader, writer):
            headers = await reader.readuntil(b"\r\n\r\n")
            size = int(next(line.split(b":", 1)[1] for line in headers.splitlines() if line.lower().startswith(b"content-length:")))
            await reader.readexactly(size)
            data = b'{"error":{"type":"invalid_request_error","message":"request exceeds the context window: synthetic"}}'
            writer.write(f"HTTP/1.1 400 Bad Request\r\nContent-Length: {len(data)}\r\n\r\n".encode() + data)
            await writer.drain()
            writer.close()
            await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        config = copy.deepcopy(self.config["provider"])
        config["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        with self.assertRaises(ProviderError) as error:
            await LocalProvider(config).complete({"model": "synthetic", "messages": []})
        self.assertEqual(error.exception.code, "context_length_exceeded")
        self.assertEqual(error.exception.status, 400)

    async def test_explicit_transport_policies_apply_to_each_framing_and_timeout(self):
        framing = "length"
        release = asyncio.Event()

        async def serve(reader, writer):
            try:
                headers = await reader.readuntil(b"\r\n\r\n")
                size = int(next(line.split(b":", 1)[1] for line in headers.splitlines() if line.lower().startswith(b"content-length:")))
                await reader.readexactly(size)
                if framing == "wait":
                    await release.wait()
                    return
                data = json.dumps({"choices": [{"message": answer("READY"), "finish_reason": "stop"}]}).encode()
                if framing == "chunked":
                    response = b"Transfer-Encoding: chunked\r\n\r\n" + f"{len(data):x}\r\n".encode() + data + b"\r\n0\r\n\r\n"
                elif framing == "close":
                    response = b"Connection: close\r\n\r\n" + data
                else:
                    response = f"Content-Length: {len(data)}\r\n\r\n".encode() + data
                writer.write(b"HTTP/1.1 200 OK\r\n" + response)
                await writer.drain()
            finally:
                writer.close()
                await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        self.config["provider"]["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        for framing in ("length", "chunked", "close"):
            for limit in (None, 1):
                with self.subTest(framing=framing, limit=limit):
                    self.config["provider"]["max_response_bytes"] = limit
                    self.save()
                    config, _ = load_config(self.path)
                    provider = LocalProvider(config["provider"])
                    if limit is None:
                        message, _ = await provider.complete({"model": "synthetic"})
                        self.assertEqual(message["content"], "READY")
                    else:
                        with self.assertRaisesRegex(ProviderError, "byte budget"):
                            await provider.complete({"model": "synthetic"})
        framing = "wait"
        self.config["provider"].update(max_response_bytes=None, timeout_seconds=0.02)
        self.save()
        config, _ = load_config(self.path)
        try:
            with self.assertRaisesRegex(ProviderError, "timed out"):
                await LocalProvider(config["provider"]).complete({"model": "synthetic"})
        finally:
            release.set()
