import asyncio
import json
import subprocess
import sys
import types
import unittest

import test_runtime as support

ROOT = support.ROOT
answer = support.answer


class HookTests(unittest.IsolatedAsyncioTestCase):
    save = support.RuntimeTests.save
    runtime = support.RuntimeTests.runtime
    events = support.RuntimeTests.events

    def setUp(self):
        support.RuntimeTests.setUp(self)

    def external(self, source, capability="observer", timeout=2):
        path = self.work / "hook.py"
        path.write_text(source)
        return {"id": "external", "enabled": True,
                "events": ["runtime.turn.finished"] if capability == "observer" else [],
                "capability": capability, "execution": {"kind": "external",
                "argv": [sys.executable, "hook.py"], "cwd_ref": "workspace", "environment_allowlist": ["PATH", "LANG"]},
                "timeout_seconds": timeout, "max_output_bytes": 4096}

    async def test_external_observer_actual_side_effect(self):
        self.config["hooks"] = [self.external(
            "import json,sys\nfrom pathlib import Path\nx=json.load(sys.stdin)\n"
            "Path('observed.txt').write_text(x['event']['event_type'])\n"
            "print('diagnostic only',file=sys.stderr)\n"
            "print(json.dumps({'schema_version':1,'protocol_version':1,**{k:x[k] for k in ('hook_id','invocation_id','attempt_id')},'status':'completed'}))\n")]
        runtime, _ = await self.runtime([answer("Done")])
        await runtime.run_turn("Check observer")
        self.assertEqual((self.work / "observed.txt").read_text(), "runtime.turn.finished")
        self.assertEqual(self.events(runtime, "runtime.hook.finished")[-1]["payload"]["status"], "completed")

    async def test_internal_async_observer(self):
        seen = []
        module = types.ModuleType("synthetic_hook_module")

        async def observe(invocation):
            seen.append(invocation["event"]["event_type"])
            return {"schema_version": 1, "protocol_version": 1,
                    **{key: invocation[key] for key in ("hook_id", "invocation_id", "attempt_id")},
                    "status": "completed"}

        module.observe = observe
        sys.modules[module.__name__] = module
        self.addCleanup(sys.modules.pop, module.__name__, None)
        self.config["hooks"] = [{"id": "internal", "enabled": True,
            "events": ["runtime.turn.finished"], "capability": "observer",
            "execution": {"kind": "internal", "module": module.__name__, "entrypoint": "observe"},
            "timeout_seconds": 1, "max_output_bytes": 4096}]
        runtime, _ = await self.runtime([answer("Done")])
        await runtime.run_turn("Check internal")
        self.assertEqual(seen, ["runtime.turn.finished"])

    async def test_disabled_features_do_not_load_or_resolve(self):
        self.config["hooks"] = [
            {"id": "missing-module", "enabled": False, "events": ["*"], "capability": "observer",
             "execution": {"kind": "internal", "module": "missing_hook_dependency", "entrypoint": "observe"},
             "timeout_seconds": 1, "max_output_bytes": 100},
            {"id": "missing-process", "enabled": False, "events": ["*"], "capability": "observer",
             "execution": {"kind": "external", "argv": ["missing-hook-executable"], "cwd_ref": "workspace", "environment_allowlist": []},
             "timeout_seconds": 1, "max_output_bytes": 100},
        ]
        self.save()
        program = ("import asyncio,json,sys; from sieve_harness.runtime import Runtime\n"
                   "async def check():\n r=await Runtime.open(sys.argv[1]); await r.close(); "
                   "print(json.dumps({'hooks':'sieve_harness.hooks' in sys.modules,'compaction':'sieve_harness.compaction' in sys.modules,'missing':'missing_hook_dependency' in sys.modules}))\n"
                   "asyncio.run(check())")
        result = subprocess.run([sys.executable, "-B", "-c", program, str(self.config_path)],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"hooks": False, "compaction": False, "missing": False})

    async def test_invalid_external_output_does_not_hold_turn(self):
        self.config["hooks"] = [self.external("print('not protocol JSON')\n")]
        runtime, _ = await self.runtime([answer("Completed normally")])
        self.assertEqual(await runtime.run_turn("Continue"), "Completed normally")
        self.assertEqual(self.events(runtime, "runtime.hook.finished")[-1]["payload"]["status"], "failed")

    async def test_external_timeout_is_visible_and_nonblocking(self):
        self.config["hooks"] = [self.external("import time\ntime.sleep(5)\n", timeout=0.05)]
        runtime, _ = await self.runtime([answer("Completed")])
        await runtime.run_turn("Continue")
        self.assertEqual(self.events(runtime, "runtime.hook.finished")[-1]["payload"]["status"], "timed_out")

    async def test_external_timeout_covers_blocked_stdin(self):
        hook = self.external("import time\ntime.sleep(5)\n", timeout=0.05)
        hook["events"] = ["runtime.message.accepted"]
        self.config["hooks"] = [hook]
        runtime, _ = await self.runtime([])
        await asyncio.wait_for(runtime.emit("runtime.message.accepted", {
            "message": {"role": "user", "content": "x" * 131072}, "part_id": "large-input"
        }, "message_payload", actor="owner"), 2)
        self.assertEqual(self.events(runtime, "runtime.hook.finished")[-1]["payload"]["status"], "timed_out")

    async def test_external_result_provider(self):
        self.config["hooks"] = [self.external(
            "import json,sys\nx=json.load(sys.stdin); r=x['request']\n"
            "print(json.dumps({'schema_version':1,'protocol_version':1,**{k:x[k] for k in ('hook_id','invocation_id','attempt_id')},'status':'completed','proposal':{'compaction_id':r['compaction_id'],'source_snapshot_ref':r['source_snapshot_ref'],'summary_text':'Derived earlier work'}}))\n",
            capability="summary_provider")]
        self.config["context"]["summary_hook_id"] = "external"
        runtime, provider = await self.runtime([answer("A"), answer("B"), answer("C")])
        await runtime.run_turn("First")
        await runtime.run_turn("Second")
        runtime.config["context"].update(auto_compact=True, compaction_trigger=1, recent_turns=1)
        await runtime.run_turn("Third")
        self.assertEqual(len(provider.requests), 3)
        self.assertEqual(len(self.events(runtime, "runtime.compaction.committed")), 1)
        self.assertTrue(any("Derived earlier work" in message["content"] for message in provider.requests[-1]["messages"]))

    async def test_mismatched_provider_source_cannot_commit(self):
        self.config["hooks"] = [self.external(
            "import json,sys\nx=json.load(sys.stdin)\n"
            "print(json.dumps({'schema_version':1,'protocol_version':1,**{k:x[k] for k in ('hook_id','invocation_id','attempt_id')},'status':'completed','proposal':{'compaction_id':'wrong','source_snapshot_ref':'wrong','summary_text':'Invalid source'}}))\n",
            capability="summary_provider")]
        self.config["context"]["summary_hook_id"] = "external"
        runtime, _ = await self.runtime([answer("A"), answer("B"), answer("C")])
        await runtime.run_turn("First")
        await runtime.run_turn("Second")
        prior = list(runtime.history)
        runtime.config["context"].update(auto_compact=True, compaction_trigger=1, recent_turns=1)
        await runtime.run_turn("Third")
        self.assertEqual(runtime.history[:len(prior)], prior)
        self.assertFalse(self.events(runtime, "runtime.compaction.committed"))
        self.assertTrue(self.events(runtime, "runtime.compaction.failed"))


if __name__ == "__main__":
    unittest.main()
