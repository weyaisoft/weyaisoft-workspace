import asyncio
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from sieve_harness.compaction import compact
from sieve_harness.contracts import load_config
from sieve_harness.provider import LocalProvider, ProviderError
from sieve_harness.runtime import ContextExhausted, Runtime
from sieve_harness.stats_reader import read_session
from sieve_harness.token_counting import StrataCounter, messages_request
from test_runtime import ScriptedProvider, answer


ROOT = Path(__file__).resolve().parents[1]


def units(body):
    return 10 + sum(len(message.get("content") or "") for message in body["messages"])


class FixtureCounter:
    revision = "synthetic-character-units-1"

    def __init__(self, provider, context):
        self.capacity = context["context_window_tokens"]
        self.invalid = False

    async def count(self, body):
        if self.invalid:
            raise ProviderError("Synthetic counter invalidated")
        return units(body), self.capacity


class MeasuredProvider(ScriptedProvider):
    async def complete(self, body, on_dispatch=None):
        if getattr(self, "handler", None):
            self.responses.insert(0, self.handler)
        message, _ = await super().complete(body, on_dispatch)
        return message, {"prompt_tokens": units(body), "completion_tokens": 20}


class ProactiveTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        self.path = self.root / "config.json"
        self.config = json.loads((ROOT / "templates/runtime-v4.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"), instructions="Test.")
        self.config["tools"]["enabled"] = []
        self.config["context"].update(context_window_tokens=1800, headroom_tokens=500, recent_turns=1)

    async def runtime(self, responses=(), session=None, counter=FixtureCounter):
        self.path.write_text(json.dumps(self.config))
        provider = MeasuredProvider(responses)
        runtime = await Runtime.open(self.path, session, lambda _: provider, counter_factory=counter)
        self.addAsyncCleanup(runtime.close)
        return runtime, provider

    async def seed(self, runtime, provider, size=400, turns=3):
        runtime.config["context"]["auto_compact"] = False
        for i in range(turns):
            provider.responses.append(answer("Recorded."))
            await runtime.run_turn(f"Earlier task {i}: artifact audit.tsv. " + "x" * size)
        runtime.config["context"]["auto_compact"] = True

    async def test_preflight_compacts_before_turn_dispatch_and_restart_keeps_correction(self):
        runtime, provider = await self.runtime()
        await self.seed(runtime, provider)
        original = copy.deepcopy(runtime.history)
        requests = len(provider.requests)
        provider.handler = lambda body: answer("Earlier work uses audit.tsv." if "Summarize the following" in body["messages"][-1]["content"] else "audit-v2.tsv")
        result = await runtime.run_turn("Correction: use audit-v2.tsv. Reply with the current filename.")
        self.assertEqual(result, "audit-v2.tsv")
        sent = provider.requests[requests:]
        self.assertIn("Summarize the following", sent[0]["messages"][-1]["content"])
        self.assertIn("Correction: use audit-v2.tsv", sent[-1]["messages"][-1]["content"])
        self.assertTrue(all(units(body) < 1800 for body in sent))
        self.assertTrue(all("max_tokens" not in body for body in sent))
        events = runtime.journal.events
        commit = next(e for e in events if e["event_type"] == "runtime.compaction.committed")
        turn = [e for e in events if e["event_type"] == "runtime.model.requested" and e["payload"]["purpose"] == "turn"][-1]
        self.assertLess(commit["seq"], turn["seq"])
        originals = [e["payload"]["message"] for e in events if e["event_type"] == "runtime.message.accepted"]
        self.assertEqual(originals[:3], [m for m in original if m["role"] == "user"])
        self.assertTrue(all(e["payload"]["status"] == "matched" for e in events if e["event_type"] == "runtime.context.count_compared"))
        self.assertEqual(len(read_session(runtime.journal.path).events), len(events))
        history, session = copy.deepcopy(runtime.history), runtime.session_id
        await runtime.close()
        resumed, _ = await self.runtime(session=session)
        self.assertEqual(resumed.history, history)

    async def test_oversized_summary_source_is_packed_without_intermediate_commits(self):
        runtime, provider = await self.runtime()
        await self.seed(runtime, provider, size=700, turns=4)
        before = len(provider.requests)
        provider.responses.extend([answer("Batch summary.")] * 4 + [answer("done")])
        await runtime.accept_input("Current correction remains outside summaries.")
        self.assertTrue(await compact(runtime))
        sent = provider.requests[before:]
        self.assertGreater(len(sent), 1)
        self.assertTrue(all(units(body) < 1800 for body in sent))
        self.assertIn("Earlier derived summary", sent[1]["messages"][-1]["content"])
        self.assertEqual(sum(e["event_type"] == "runtime.compaction.committed" for e in runtime.journal.events), 1)
        self.assertEqual(runtime.history[-1]["content"], "Current correction remains outside summaries.")

    async def test_failure_continues_if_input_fits_and_exhaustion_retains_history(self):
        runtime, provider = await self.runtime()
        await self.seed(runtime, provider)
        previous = copy.deepcopy(runtime.history)
        provider.responses.extend([ValueError("summary failed"), answer("continued")])
        self.assertEqual(await runtime.next_response(), {"role": "assistant", "content": "continued"})
        self.assertEqual(runtime.history[:len(previous)], previous)
        await runtime.accept_input("Huge recent exchange " + "z" * 2200)
        previous = copy.deepcopy(runtime.history)
        provider.responses.append(answer("short summary"))
        with self.assertRaises(ContextExhausted):
            await runtime.next_response()
        self.assertEqual(runtime.history, previous)

    async def test_indivisible_source_and_cancellation_never_commit_partial_context(self):
        runtime, provider = await self.runtime()
        await self.seed(runtime, provider, size=2200, turns=2)
        previous = copy.deepcopy(runtime.history)
        self.assertFalse(await compact(runtime))
        self.assertEqual(runtime.history, previous)
        runtime.config["context"]["context_window_tokens"] = 10000
        runtime.counters.clear()
        entered = asyncio.Event()

        async def waiting(body):
            entered.set()
            await asyncio.Future()

        provider.responses.append(waiting)
        task = asyncio.create_task(compact(runtime))
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(runtime.history, previous)
        self.assertFalse(any(e["event_type"] == "runtime.compaction.committed" for e in runtime.journal.events))

    async def test_later_input_during_final_count_is_reconciled_before_commit(self):
        runtime, provider = await self.runtime()
        await self.seed(runtime, provider)
        provider.handler = lambda body: answer("Earlier value audit.tsv.")
        called = False
        original = runtime.measure

        async def measure(body, purpose="turn", provider=None, source_refs=None):
            nonlocal called
            result = await original(body, purpose, provider, source_refs)
            if purpose == "candidate" and not called:
                called = True
                await runtime.accept_input("Later correction: audit-v3.tsv.")
            return result

        runtime.measure = measure
        self.assertTrue(await compact(runtime))
        self.assertEqual(runtime.history[-1]["content"], "Later correction: audit-v3.tsv.")

    async def test_disabled_isolation_and_valid_invalid_consumers(self):
        self.config["context"]["auto_compact"] = False
        runtime, provider = await self.runtime([answer("READY")])
        with patch.dict(sys.modules, {"sieve_harness.token_counting": None, "sieve_harness.context_budget": None}):
            self.assertEqual(await runtime.run_turn("Ready?"), "READY")
        self.assertFalse(runtime.counters)
        runtime.config["context"]["auto_compact"] = True
        runtime.config["context"]["headroom_tokens"] = 900
        measured = await runtime.measure(runtime.body())
        self.assertEqual(measured["headroom_tokens"], 900)
        runtime.config["context"]["headroom_tokens"] = None
        learned = await runtime.measure(runtime.body())
        self.assertEqual(learned["headroom_tokens"], 20 + len("READY"))
        for change in ({"context_window_tokens": 0}, {"headroom_tokens": -1}, {"counter": "unknown"},
                       {"headroom_tokens": 1800, "context_window_tokens": 1800}):
            config = copy.deepcopy(self.config)
            config["context"].update(change)
            self.path.write_text(json.dumps(config))
            with self.assertRaises(ValueError):
                load_config(self.path)

    async def test_counter_failure_and_usage_mismatch_are_explicit(self):
        runtime, provider = await self.runtime([answer("READY")])
        counter = FixtureCounter(provider, runtime.config["context"])
        counter.count = AsyncMock(side_effect=ProviderError("count unavailable"))
        runtime.counters[id(provider)] = counter
        with self.assertRaisesRegex(ProviderError, "unavailable"):
            await runtime.run_turn("Ready?")
        self.assertFalse(provider.requests)
        runtime.counters.clear()
        counter = FixtureCounter(provider, runtime.config["context"])
        original = counter.count

        async def wrong(body):
            count, capacity = await original(body)
            return count + 1, capacity

        counter.count = wrong
        runtime.counters[id(provider)] = counter
        await runtime.run_turn("Ready again?")
        comparison = [e["payload"] for e in runtime.journal.events if e["event_type"] == "runtime.context.count_compared"][-1]
        self.assertEqual(comparison["status"], "mismatch")
        self.assertTrue(counter.invalid)
        repeated_body = copy.deepcopy(provider.requests[-1])
        dispatched = len(provider.requests)
        provider.responses.append(answer("Must not dispatch again."))
        with self.assertRaisesRegex(ProviderError, "revalidation"):
            await runtime.request(repeated_body)
        self.assertEqual(len(provider.requests), dispatched)
        with self.assertRaisesRegex(ProviderError, "invalidated"):
            await runtime.run_turn("Do not use an invalid counter.")
        session = runtime.session_id
        await runtime.close()
        resumed, provider = await self.runtime(session=session)
        with self.assertRaisesRegex(ProviderError, "invalidated"):
            await resumed.run_turn("Restart must not erase the mismatch.")
        self.assertFalse(provider.requests)

    async def test_service_rejection_after_preflight_commit_restores_original(self):
        runtime, provider = await self.runtime()
        await self.seed(runtime, provider)
        previous = copy.deepcopy(runtime.history)
        def response(body):
            if "Summarize the following" in body["messages"][-1]["content"]:
                return answer("Earlier context.")
            raise ProviderError("service capacity", code="context_length_exceeded")

        provider.handler = response
        with self.assertRaisesRegex(ContextExhausted, "previous context"):
            await runtime.next_response()
        self.assertEqual(runtime.history, previous)

    async def test_cancelled_preflight_and_missing_usage_preserve_evidence(self):
        runtime, provider = await self.runtime([answer("READY")])
        entered = asyncio.Event()

        class WaitingCounter(FixtureCounter):
            async def count(self, body):
                entered.set()
                await asyncio.Future()

        runtime.counter_factory = WaitingCounter
        task = asyncio.create_task(runtime.run_turn("Retain this unfinished input."))
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(runtime.history[-1]["content"], "Retain this unfinished input.")
        self.assertFalse(provider.requests)
        runtime.counters.clear()
        runtime.counter_factory = FixtureCounter
        original = provider.complete

        async def without_usage(body, on_dispatch=None):
            message, _ = await original(body, on_dispatch)
            return message, {}

        provider.complete = without_usage
        self.assertEqual(await runtime.run_turn("Continue."), "READY")
        comparison = [e["payload"] for e in runtime.journal.events if e["event_type"] == "runtime.context.count_compared"][-1]
        self.assertEqual(comparison["status"], "missing")
        self.assertIsNone(comparison["reported_tokens"])


class CounterTests(unittest.IsolatedAsyncioTestCase):
    async def test_actual_http_count_boundary_and_rendering(self):
        requests = []
        model = "synthetic"
        content = {"build_info": "Strata 0.1.76"}

        async def serve(reader, writer):
            headers = await reader.readuntil(b"\r\n\r\n")
            path = headers.splitlines()[0].split()[1].decode()
            size = int(next(line.split(b":", 1)[1] for line in headers.splitlines() if line.lower().startswith(b"content-length:")))
            body = json.loads(await reader.readexactly(size)) if size else None
            requests.append((path, body))
            response = content if path == "/props" else {"data": [{"id": model, "meta": {"n_ctx": 4096}}]} if path.endswith("/models") else {"input_tokens": 731}
            data = json.dumps(response).encode()
            writer.write(f"HTTP/1.1 200 OK\r\nContent-Length: {len(data)}\r\n\r\n".encode() + data)
            await writer.drain()
            writer.close()
            await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        provider = LocalProvider({"base_url": f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1", "timeout_seconds": None, "max_response_bytes": None})
        counter = StrataCounter(provider, {"context_window_tokens": None})
        body = {"model": model, "reasoning_effort": "high", "messages": [
            {"role": "system", "content": "Rules."}, {"role": "user", "content": "αβ 😀"},
            {"role": "assistant", "content": None, "tool_calls": [{"id": "call1", "function": {"name": "read", "arguments": '{"path":"a"}'}}]},
            {"role": "tool", "tool_call_id": "call1", "content": "result"}],
            "tools": [{"type": "function", "function": {"name": "read", "description": "Read", "parameters": {"type": "object"}}}]}
        before = copy.deepcopy(body)
        self.assertEqual(await counter.count(body), (731, 4096))
        self.assertEqual(body, before)
        count_body = requests[-1][1]
        self.assertEqual([x[0] for x in requests], ["/props", "/v1/models", "/v1/messages/count_tokens"])
        self.assertEqual(count_body["output_config"], {"effort": "high"})
        self.assertEqual(count_body["messages"][2]["content"], [{"type": "tool_use", "id": "call1", "name": "read", "input": '{"path":"a"}'}])
        self.assertEqual(count_body["messages"][3]["content"], [{"type": "tool_result", "tool_use_id": "call1", "content": "result"}])
        self.assertEqual(count_body["tools"], [{"name": "read", "description": "Read", "input_schema": {"type": "object"}}])
        structured = messages_request({**body, "response_format": {"type": "json_object"}})
        self.assertIn('JSON Schema:\n{"type":"object"}', structured["messages"][0]["content"])
        self.assertIn("final answer", structured["messages"][0]["content"])
        content["build_info"] = "unvalidated"
        with self.assertRaisesRegex(ProviderError, "not validated"):
            await StrataCounter(provider, {"context_window_tokens": None}).count(body)
        content["build_info"] = "Strata 0.1.76"
        with self.assertRaisesRegex(ProviderError, "exceeds"):
            await StrataCounter(provider, {"context_window_tokens": 5000}).count(body)
