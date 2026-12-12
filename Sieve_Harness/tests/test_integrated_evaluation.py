import asyncio
import copy
import hashlib
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from live_acceptance import metrics
from live_integrated import decisions_match, independent_check, prepare_demo
from sieve_harness.contracts import Contracts, load_config
from sieve_harness.privacy import canonical
from sieve_harness.provider import LocalProvider, ProviderError


ROOT = Path(__file__).resolve().parents[1]


class EvaluationTests(unittest.IsolatedAsyncioTestCase):
    def test_demo_configuration_keeps_private_state_outside_workspace(self):
        plan = json.loads((ROOT / "tests/fixtures/integrated-evaluation.json").read_text())
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def local(work, state):
                config = json.loads((ROOT / "templates/runtime.example.json").read_text())
                config.update(workspace=str(work), state_dir=str(state))
                config["context"].update(limit_tokens=24000, compaction_trigger=18000)
                return config

            with patch("live_integrated.local_configuration", local):
                path = prepare_demo(root, plan, root)
            config, _ = load_config(path)
            self.assertFalse(Path(config["state_dir"]).is_relative_to(config["workspace"]))
            self.assertEqual(set(p.name for p in Path(config["workspace"]).iterdir()), {"ledger.py", "test_project.py"})

    async def test_independent_evaluator_known_bad_and_good_artifacts(self):
        plan = json.loads((ROOT / "tests/fixtures/integrated-evaluation.json").read_text())
        Contracts().validate("urn:sieve-harness:integrated-evaluation:1#/$defs/plan", plan)
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            task = plan["coding"][0]
            module = work / task["module"]
            module.write_text(task["source"])
            with self.assertRaisesRegex(ValueError, "independent"):
                await independent_check(work, task)
            module.write_text("def total(entries):\n    return sum(price * quantity for price, quantity in entries)\n")
            await independent_check(work, task)

    def test_behavior_evaluator_preserves_exact_values_and_rejects_bad_shapes(self):
        expected = {"network": "offline", "artifact": "audit.tsv"}
        self.assertTrue(decisions_match(json.dumps(expected), expected))
        self.assertFalse(decisions_match('{"network":"online","artifact":"audit.tsv"}', expected))
        self.assertFalse(decisions_match('{"network":"offline","artifact":"audit.csv"}', expected))
        self.assertFalse(decisions_match('[]', expected))
        with self.assertRaises(ValueError):
            decisions_match('```json\n{}\n```', expected)
        with self.assertRaises(ValueError):
            decisions_match('{"network":"offline","network":"online"}', expected)

    def test_dispatch_evaluator_known_matched_mismatched_and_missing(self):
        body = {"model": "synthetic", "messages": []}
        requested = {"event_type": "runtime.model.requested", "payload": {"request_id": "request", "body": body}}
        sent = {"event_type": "runtime.model.dispatched", "payload": {
            "request_id": "request", "serialized_sha256": hashlib.sha256(canonical(body).encode()).hexdigest()}}
        self.assertEqual(metrics([requested, sent], time.perf_counter())["model_calls"], 1)
        with self.assertRaises(RuntimeError):
            metrics([requested], time.perf_counter())
        changed = copy.deepcopy(sent)
        changed["payload"]["serialized_sha256"] = "0" * 64
        with self.assertRaises(RuntimeError):
            metrics([requested, changed], time.perf_counter())

    async def test_provider_reports_structured_failure_without_server_text(self):
        async def serve(reader, writer):
            headers = await reader.readuntil(b"\r\n\r\n")
            size = int(next(line.split(b":", 1)[1] for line in headers.splitlines()
                            if line.lower().startswith(b"content-length:")))
            await reader.readexactly(size)
            data = b'{"error":{"code":"structured_output_failed","message":"synthetic-secret-server-text"}}'
            writer.write(f"HTTP/1.1 502 Bad Gateway\r\nContent-Length: {len(data)}\r\n\r\n".encode() + data)
            await writer.drain()
            writer.close()
            await writer.wait_closed()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        config = json.loads((ROOT / "templates/runtime.example.json").read_text())["provider"]
        config["base_url"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/v1"
        with self.assertRaisesRegex(ProviderError, r"HTTP 502 \(structured_output_failed\)") as caught:
            await LocalProvider(config).complete({"model": "synthetic"})
        self.assertNotIn("synthetic-secret", str(caught.exception))
