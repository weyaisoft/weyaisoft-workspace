import asyncio
import copy
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sieve_harness.compaction import compact
from sieve_harness.contracts import Contracts, EXTENSION, load_config
from sieve_harness.privacy import canonical
from sieve_harness.runtime import ContextExhausted, Runtime
from sieve_harness.transcripts import tool_history
from test_runtime import ScriptedProvider, answer, call


ROOT = Path(__file__).resolve().parents[1]


class IntegratedTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        self.config_path = self.root / "runtime.json"
        self.config = json.loads((ROOT / "templates/runtime-v2.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"))
        self.config["context"].update(auto_compact=False, limit_tokens=50000, compaction_trigger=40000, recent_turns=1)
        self.config["tools"].update(command_timeout_seconds=2, kill_grace_seconds=0.05)

    def save(self):
        self.config_path.write_text(json.dumps(self.config))

    async def runtime(self, responses=(), session=None):
        self.save()
        provider = ScriptedProvider(responses)
        runtime = await Runtime.open(self.config_path, session, lambda _: provider)
        self.addAsyncCleanup(runtime.close)
        return runtime, provider

    async def tool(self, runtime, tool_name, **arguments):
        async def started():
            pass
        return await runtime.tools.execute(tool_name, canonical(arguments), started)

    def events(self, runtime, name):
        return [event for event in runtime.journal.events if event["event_type"] == name]

    async def test_manifests_examples_and_disabled_metadata(self):
        (self.work / "example.txt").write_text("ready\n")
        runtime, _ = await self.runtime()
        catalog = runtime.tools.catalog
        for name, manifest in catalog.manifests.items():
            arguments = copy.deepcopy(manifest["examples"][0]["arguments"])
            if name == "edit_file":
                arguments["expected_sha256"] = hashlib.sha256((self.work / "example.txt").read_bytes()).hexdigest()
            if name == "read_artifact":
                arguments["artifact_id"] = runtime.tools.artifacts.put("ready\n")["id"]
            status, output, code, truncated = await self.tool(runtime, name, **arguments)
            self.assertEqual(status, "completed", (name, output))
            runtime.contracts.validate(EXTENSION + "outcome", {"status": status, "text": output,
                "exit_code": code, "coverage": "truncated" if truncated else "complete", "evidence": runtime.tools.evidence})
        definitions = {item["function"]["name"]: item["function"] for item in runtime.tools.definitions()}
        for name in definitions:
            self.assertEqual(definitions[name]["parameters"], catalog.argument_schema(name)[1])
        catalog.enabled.remove("run_command")
        runtime.tools.config["enabled"].remove("run_command")
        with patch("asyncio.create_subprocess_shell", side_effect=AssertionError("launched disabled tool")):
            _, text, _, _ = await self.tool(runtime, "inspect_tool", name="run_command")
            self.assertFalse(json.loads(text)["available"])
            with self.assertRaisesRegex(ValueError, "unavailable"):
                await self.tool(runtime, "run_command", command="true")

    async def test_unicode_pages_stale_edits_and_change_artifact(self):
        self.config["tools"]["max_file_bytes"] = 7
        (self.work / "example.txt").write_text("a😀ébc😀")
        runtime, _ = await self.runtime()
        text, offset, digest = "", 0, None
        while True:
            arguments = {"path": "example.txt", "offset": offset}
            if digest:
                arguments["expected_sha256"] = digest
            _, output, _, _ = await self.tool(runtime, "read_file", **arguments)
            page = json.loads(output)
            text += page["text"]
            digest = page["sha256"]
            offset = page["next_offset"]
            if offset is None:
                break
        self.assertEqual(text, "a😀ébc😀")
        with self.assertRaisesRegex(ValueError, "UTF-8"):
            await self.tool(runtime, "read_file", path="example.txt", offset=2, expected_sha256=digest)
        (self.work / "example.txt").write_text("ready")
        with self.assertRaisesRegex(ValueError, "Stale"):
            await self.tool(runtime, "edit_file", path="example.txt", old_text="ready", new_text="done", expected_sha256=digest)
        digest = hashlib.sha256(b"ready").hexdigest()
        await self.tool(runtime, "edit_file", path="example.txt", old_text="ready", new_text="done", expected_sha256=digest)
        artifact = runtime.tools.evidence["artifact"]
        result = runtime.tools.artifacts.read(artifact["id"], 0, 4096)
        self.assertIn("-ready", result["text"])
        self.assertIn("+done", result["text"])
        (self.work / "example.txt").write_text("xx xx")
        digest = hashlib.sha256(b"xx xx").hexdigest()
        with self.assertRaisesRegex(ValueError, "exactly one"):
            await self.tool(runtime, "edit_file", path="example.txt", old_text="xx", new_text="y", expected_sha256=digest)
        self.assertEqual((self.work / "example.txt").read_text(), "xx xx")

    async def test_search_budgets_runners_and_output_continuation(self):
        (self.work / "a.txt").write_text("needle")
        (self.work / "b.txt").write_text("second needle")
        self.config["tools"].update(max_search_files=1, inline_output_bytes=8)
        self.config["tools"]["runners"] = {"check": [sys.executable, "-c", "print('runner-ready')"]}
        runtime, _ = await self.runtime()
        command = next(item["function"] for item in runtime.tools.definitions() if item["function"]["name"] == "run_command")
        self.assertIn("check", command["description"])
        _, output, _, partial = await self.tool(runtime, "search_files", glob="*.txt", query="needle")
        self.assertTrue(partial)
        self.assertEqual(len(json.loads(output)["matches"]), 1)
        _, output, code, _ = await self.tool(runtime, "run_command", runner="check")
        self.assertEqual(code, 0)
        result = json.loads(output)
        self.assertEqual(result["text"], "runner-r")
        _, tail, _, _ = await self.tool(runtime, "read_artifact", artifact_id=result["artifact"]["id"], offset=result["next_offset"])
        self.assertEqual(result["text"] + json.loads(tail)["text"], "runner-ready\n")
        with self.assertRaisesRegex(ValueError, "unavailable"):
            await self.tool(runtime, "run_command", runner="missing")
        with self.assertRaisesRegex(ValueError, "exactly one"):
            await self.tool(runtime, "run_command", command="true", runner="check")

    async def test_scoped_source_delivery_changes_and_original_input(self):
        (self.work / "AGENTS.md").write_text("Use project-wide checks.")
        (self.work / "lib").mkdir()
        (self.work / "lib/AGENTS.md").write_text("Use the scoped library check.")
        (self.work / "lib/code.py").write_text("value = 1\n")
        (self.work / "extra-guide.md").write_text("Use the imported checklist.")
        self.config["continuity"]["instructions"]["sources"] = [{
            "path": "AGENTS.md", "required": True, "scope": ".", "imports": ["extra-guide.md"]}]
        runtime, provider = await self.runtime([call("read_file", {"path": "lib/code.py"}), answer("done")])
        await runtime.run_turn("Inspect lib/code.py. Explicit correction: the output is report.tsv.")
        first, second = provider.requests
        self.assertIn("project-wide", canonical(first))
        self.assertIn("imported checklist", canonical(first))
        self.assertIn("workspace file AGENTS.md", canonical(first))
        self.assertNotIn("source root-0/AGENTS.md", canonical(first))
        self.assertNotIn("scoped library", canonical(first))
        self.assertIn("scoped library", canonical(second))
        self.assertIn("Explicit correction", canonical(second))
        manifest = self.events(runtime, "runtime.context.composed")[-1]["payload"]
        self.assertEqual(manifest["serialized_sha256"], hashlib.sha256(canonical(second).encode()).hexdigest())
        (self.work / "lib/AGENTS.md").write_text("Use the revised library check.")
        body = await runtime.prepare()
        self.assertIn("revised library", canonical(body))
        self.assertNotIn("scoped library", canonical(body))
        history = tool_history(runtime.journal)
        self.assertEqual(history[0]["attempts"][0]["outcome"], "completed")
        self.assertIn("artifact", history[0]["attempts"][0]["evidence"])

    async def test_records_precedence_trust_and_disabled_resolution(self):
        original = "Store = PostgreSQL\n"
        (self.work / "decision.txt").write_text(original)
        self.config["continuity"]["records"] = [{"id": "store", "source_path": "decision.txt",
            "source_sha256": hashlib.sha256(original.encode()).hexdigest(), "text": "Store = PostgreSQL",
            "scope": ".", "supersedes": []}]
        runtime, _ = await self.runtime()
        self.assertIn("Store = PostgreSQL", canonical(await runtime.prepare()))
        (self.work / "decision.txt").write_text("Store = stale")
        with self.assertRaisesRegex(ValueError, "stale"):
            await runtime.prepare()
        runtime.context.config["records"] = []
        settings = runtime.context.config["instructions"]
        settings.update(enabled=False, trusted_roots=["/unavailable-root"], sources=[{
            "path": "/missing-source", "required": True, "scope": ".", "imports": []}])
        self.assertNotIn("Store = PostgreSQL", canonical(await runtime.prepare()))
        settings.update(enabled=True, trusted_roots=["."])
        with self.assertRaisesRegex(ValueError, "outside"):
            await runtime.prepare()

    async def test_actual_compaction_repair_new_input_restart_and_cache(self):
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Use PostgreSQL; keep audit.tsv. " + "Completed filler. " * 10)
        await runtime.run_turn("Current task: report the selected database.")
        source = self.events(runtime, "runtime.message.accepted")[0]
        finding = {"schema_version": 1, "findings": [{"source": runtime.journal.reference(source),
            "supported_text": "Use PostgreSQL; keep audit.tsv.", "summary_quote": "Use SQLite",
            "kind": "reversed", "certainty": "supported"}]}

        class Assessor:
            revision = "controlled-assessor-1"
            calls = 0

            async def assess(self, runtime, summary, sources):
                self.calls += 1
                await runtime.accept_input("Later explicit correction: use MariaDB. Keep audit.tsv.")
                return finding

        assessor = Assessor()
        runtime.assessor = assessor
        provider.responses.append(answer("Use SQLite"))
        self.assertTrue(await compact(runtime))
        serialized = canonical(await runtime.prepare())
        self.assertNotIn("Use SQLite", serialized)
        self.assertIn("Use PostgreSQL; keep audit.tsv.", serialized)
        self.assertIn("Later explicit correction: use MariaDB", serialized)
        commits = self.events(runtime, "runtime.compaction.committed")
        self.assertEqual(commits[-1]["payload"]["source_refs"][0], runtime.journal.reference(source))
        session = runtime.session_id
        before = copy.deepcopy(runtime.history)
        await runtime.close()
        resumed, _ = await self.runtime([], session)
        self.assertEqual(resumed.history, before)
        from sieve_harness.assessment import repair_summary
        resumed.assessor = assessor
        await repair_summary(resumed, "Use SQLite", commits[-1]["payload"]["source_refs"])
        self.assertEqual(assessor.calls, 1)

    async def test_assessment_failure_cancellation_and_exhaustion(self):
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Preserve the exact artifact release.tar.")
        await runtime.run_turn("Current unfinished task.")
        before = copy.deepcopy(runtime.history)

        class Failing:
            revision = "failing-assessor-1"

            async def assess(self, runtime, summary, sources):
                raise ValueError("assessment unavailable")

        runtime.assessor = Failing()
        provider.responses.append(answer("candidate"))
        self.assertFalse(await compact(runtime))
        self.assertEqual(runtime.history, before)
        self.assertEqual(len(self.events(runtime, "runtime.compaction.committed")), 0)
        self.assertIn("assessment unavailable", canonical(self.events(runtime, "runtime.compaction.failed")))
        runtime.config["context"].update(auto_compact=True, compaction_trigger=1, limit_tokens=1)
        with self.assertRaises(ContextExhausted):
            await runtime.prepare()
        self.assertEqual(runtime.history, before)

    async def test_configuration_actual_consumers_and_invalid_inputs(self):
        runtime, _ = await self.runtime()
        self.assertIn("edit_file", [item["function"]["name"] for item in runtime.tools.definitions()])
        await runtime.close()
        self.config["tools"]["enabled"] = ["read_file"]
        changed, _ = await self.runtime()
        self.assertEqual([item["function"]["name"] for item in changed.tools.definitions()], ["read_file"])
        self.config["tools"]["inline_output_bytes"] = self.config["tools"]["max_output_bytes"] + 1
        self.save()
        with self.assertRaisesRegex(ValueError, "Inline output"):
            load_config(self.config_path)
        self.config["schema_version"] = 99
        self.save()
        with self.assertRaisesRegex(ValueError, "Unsupported"):
            load_config(self.config_path)
        with self.assertRaisesRegex(ValueError, "Unsupported contract"):
            changed.contracts.validate("urn:unavailable:1#/$defs/example", {})
        approved = copy.deepcopy(changed.config)
        legacy = json.loads((ROOT / "templates/runtime.example.json").read_text())
        legacy.update(workspace=str(self.work), state_dir=str(self.root / "state"))
        self.config = legacy
        (self.work / "legacy.txt").write_text("legacy-source")
        old, _ = await self.runtime([call("read_file", {"path": "legacy.txt"}), answer("legacy answer")])
        await old.run_turn("Read the legacy source.")
        before, session = copy.deepcopy(old.history), old.session_id
        await old.close()
        self.config = approved
        mixed, _ = await self.runtime([], session)
        self.assertEqual(mixed.history, before)
        self.assertEqual(tool_history(mixed.journal)[0]["attempts"][0]["outcome"], "completed")

    async def test_disabled_modules_do_not_import_and_stale_skills_fail(self):
        self.config["tools"]["enabled"] = ["inspect_tool"]
        with patch.dict(sys.modules, {
            "sieve_harness.assessment": None,
            "sieve_harness.tool_modules.run_command.implementation": None,
            "sieve_harness.tool_modules.edit_file.implementation": None,
        }):
            runtime, _ = await self.runtime()
            for name in ("run_command", "edit_file"):
                _, text, _, _ = await self.tool(runtime, "inspect_tool", name=name)
                self.assertFalse(json.loads(text)["available"])
            await runtime.prepare()
        from sieve_harness.catalog import ToolCatalog
        original = Path.read_text

        def stale(path, *args, **kwargs):
            result = original(path, *args, **kwargs)
            return result.replace("Skill revision: 1.", "Skill revision: obsolete.") if path.name == "SKILL.md" else result

        with patch.object(Path, "read_text", stale):
            with self.assertRaisesRegex(ValueError, "Stale"):
                ToolCatalog(runtime.contracts, 2, [])

    async def test_local_assessor_consumer_quiet_control_and_untrusted_findings(self):
        self.config["continuity"]["assessment"]["enabled"] = True
        runtime, provider = await self.runtime([answer("noted"), answer("noted"),
            answer("Use PostgreSQL and audit.tsv."), answer('{"schema_version":1,"findings":[]}')])
        await runtime.run_turn("Use PostgreSQL and audit.tsv.")
        await runtime.run_turn("Report the current database and artifact.")
        self.assertTrue(await compact(runtime))
        assessed = self.events(runtime, "runtime.compaction.assessed")[-1]
        self.assertEqual(assessed["payload"]["result"]["findings"], [])
        self.assertNotIn("Source-backed assessment findings", canonical(runtime.history))
        purposes = [event["payload"]["purpose"] for event in self.events(runtime, "runtime.model.requested")]
        self.assertEqual(purposes, ["turn", "turn", "summary", "assessment"])
        self.assertEqual(provider.requests[-1]["response_format"], {"type": "json_object"})
        source = self.events(runtime, "runtime.message.accepted")[0]
        from sieve_harness.assessment import repair_summary

        class Unsupported:
            revision = "unsupported-1"

            async def assess(self, runtime, summary, sources):
                return {"schema_version": 1, "findings": [{"source": runtime.journal.reference(source),
                    "supported_text": "invented authority", "summary_quote": "SQLite", "kind": "changed", "certainty": "supported"}]}

        runtime.assessor = Unsupported()
        with self.assertRaisesRegex(ValueError, "exact original-source"):
            await repair_summary(runtime, "SQLite", [runtime.journal.reference(source)])

    async def test_assessor_cancellation_retains_original_context(self):
        runtime, provider = await self.runtime([answer("noted"), answer("noted"), answer("candidate")])
        await runtime.run_turn("Use PostgreSQL and audit.tsv.")
        await runtime.run_turn("Preserve the current task.")
        before = copy.deepcopy(runtime.history)
        entered = asyncio.Event()

        class Waiting:
            revision = "waiting-1"

            async def assess(self, runtime, summary, sources):
                entered.set()
                await asyncio.Future()

        runtime.assessor = Waiting()
        task = asyncio.create_task(compact(runtime))
        await asyncio.wait_for(entered.wait(), 3)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(runtime.history, before)
        self.assertEqual(self.events(runtime, "runtime.compaction.failed")[-1]["payload"]["error"], "cancelled")

    async def test_summary_repetition_is_not_independent_evidence(self):
        runtime, _ = await self.runtime([answer("Agent claim: use SQLite."), answer("More agent claims: SQLite.")])
        await runtime.run_turn("Owner decision: use PostgreSQL.")
        await runtime.run_turn("Check the current database.")
        from sieve_harness.assessment import original_sources
        originals = original_sources(runtime, runtime.source_refs())
        self.assertTrue(all(event["actor"]["kind"] != "agent" for event in originals))
        self.assertEqual(len([event for event in originals if event["actor"]["kind"] == "owner"]), 2)

    async def test_changed_files_missing_artifacts_and_secret_diff_boundary(self):
        secret = "synthetic-secret-across-diff-budget"
        token = self.root / "token"
        token.write_text(secret)
        token.chmod(0o600)
        self.config["provider"]["credential_file"] = str(token)
        self.config["tools"]["max_file_bytes"] = 15
        (self.work / "secret.txt").write_text(secret)
        runtime, _ = await self.runtime()
        _, output, _, _ = await self.tool(runtime, "read_file", path="secret.txt")
        self.assertNotIn(secret[:15], output)
        await self.tool(runtime, "write_file", path="secret.txt", content="safe")
        artifact = runtime.tools.evidence["artifact"]["id"]
        content = runtime.tools.artifacts.read(artifact, 0, 4096)["text"]
        self.assertNotIn(secret[:15], content)
        self.assertIn("[REDACTED]", content)
        (runtime.tools.artifacts.root / artifact).write_text("changed")
        with self.assertRaisesRegex(ValueError, "digest"):
            runtime.tools.artifacts.read(artifact, 0, 4096)
        with self.assertRaisesRegex(ValueError, "unavailable"):
            runtime.tools.artifacts.read("0" * 64, 0, 4096)

    async def test_newer_configured_source_during_compaction_and_required_exhaustion(self):
        source = self.work / "AGENTS.md"
        source.write_text("Keep the original project instruction.")
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Earlier completed task.")
        await runtime.run_turn("Current work.")

        async def summary(body):
            source.write_text("Use the revised project instruction.")
            return answer("Earlier task completed.")

        provider.responses.append(summary)
        self.assertTrue(await compact(runtime))
        self.assertIn("revised project", canonical(await runtime.prepare()))
        source.write_text("Required context. " * 5000)
        with self.assertRaises(ContextExhausted):
            await runtime.prepare()
        self.assertTrue(self.events(runtime, "runtime.message.accepted"))

    async def test_v2_unknown_attempt_is_not_replayed(self):
        runtime, provider = await self.runtime([call("write_file", {"path": "effect.txt", "content": "once"})])

        async def interrupted(name, arguments, started):
            await started()
            (self.work / "effect.txt").write_text("once")
            raise RuntimeError("simulated process interruption")

        with patch.object(runtime.tools, "execute", interrupted):
            with self.assertRaisesRegex(RuntimeError, "interruption"):
                await runtime.run_turn("Write the effect exactly once.")
        intent = self.events(runtime, "runtime.tool.requested")[-1]["payload"]
        session = runtime.session_id
        await runtime.close()
        resumed, _ = await self.runtime([], session)
        outcome = self.events(resumed, "runtime.tool.finished")[-1]["payload"]
        self.assertEqual(outcome["attempt_id"], intent["attempt_id"])
        self.assertEqual(outcome["status"], "unknown")
        self.assertEqual((self.work / "effect.txt").read_text(), "once")
        self.assertEqual(len(tool_history(resumed.journal)[0]["attempts"]), 1)

    async def test_search_delivers_scoped_read_lifecycle_context(self):
        (self.work / "lib").mkdir()
        (self.work / "lib/module.py").write_text("value = 1")
        (self.work / "read-guide.md").write_text("Apply the discovered module check.")
        self.config["continuity"]["instructions"]["sources"] = [{
            "path": "read-guide.md", "required": True, "scope": "lib", "imports": [],
            "applies": {"paths": ["lib/*"], "tools": ["edit_file"], "lifecycle": ["read"]}}]
        runtime, provider = await self.runtime([call("search_files", {"glob": "lib/*.py"}), answer("found")])
        await runtime.run_turn("Discover library modules.")
        self.assertNotIn("discovered module check", canonical(provider.requests[0]))
        self.assertIn("discovered module check", canonical(provider.requests[1]))
        self.assertNotIn("discovered module check", canonical(await runtime.prepare()))

    async def test_source_supersession_cycle_is_rejected(self):
        (self.work / "records.txt").write_text("old new")
        digest = hashlib.sha256(b"old new").hexdigest()
        records = [{"id": identity, "source_path": "records.txt", "source_sha256": digest,
                    "text": identity, "scope": ".", "supersedes": supersedes}
                   for identity, supersedes in [("old", []), ("new", ["old"])]]
        self.config["continuity"]["records"] = records
        runtime, _ = await self.runtime()
        body = await runtime.prepare()
        selections = runtime.context.manifest()
        self.assertEqual(len(selections), 1)
        self.assertEqual(runtime.journal.lookup(selections[0]["source"])["payload"]["source_id"], "new")
        runtime.context.config["records"][0]["supersedes"] = ["new"]
        with self.assertRaisesRegex(ValueError, "cycle"):
            await runtime.prepare()

    async def test_file_read_is_cancellable_and_fifo_does_not_block(self):
        (self.work / "large.txt").write_bytes(b"a" * (1024 * 1024))
        os.mkfifo(self.work / "pipe")
        runtime, _ = await self.runtime()
        with self.assertRaisesRegex(ValueError, "regular file"):
            await asyncio.wait_for(self.tool(runtime, "read_file", path="pipe"), 2)
        entered = asyncio.Event()

        async def started():
            entered.set()

        task = asyncio.create_task(runtime.tools.execute("read_file", '{"path":"large.txt"}', started))
        await entered.wait()
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task

    async def test_invalid_assessment_enum_retains_context_and_schema_is_resolved(self):
        self.config["continuity"]["assessment"]["enabled"] = True
        runtime, provider = await self.runtime([answer("noted"), answer("noted")])
        await runtime.run_turn("Use offline deployment.")
        await runtime.run_turn("Keep working.")
        original = self.events(runtime, "runtime.message.accepted")[0]
        invalid = {"schema_version": 1, "findings": [{"source": runtime.journal.reference(original),
            "supported_text": "Use offline deployment.", "summary_quote": "online", "kind": "contradiction", "certainty": "supported"}]}
        provider.responses.extend([answer("online"), answer(canonical(invalid))])
        before = copy.deepcopy(runtime.history)
        self.assertFalse(await compact(runtime))
        self.assertEqual(before, runtime.history)
        schema = runtime.contracts.rendered_schema(EXTENSION + "assessment_result")
        self.assertNotIn('"$ref"', canonical(schema))
        self.assertIn("resurrected", canonical(schema))

    async def test_v2_command_timeout_cancellation_and_format_setting(self):
        self.config["tools"]["command_timeout_seconds"] = 0.05
        self.config["provider"]["response_format"] = {"type": "json_object"}
        runtime, provider = await self.runtime([call("run_command", {"command": "sleep 30"})])
        self.assertEqual(runtime.body()["response_format"], {"type": "json_object"})
        result = await self.tool(runtime, "run_command", command="sleep 30")
        self.assertEqual(result[0], "timed_out")
        runtime.tools.config["command_timeout_seconds"] = 30
        task = asyncio.create_task(runtime.run_turn("Run the long command."))
        for _ in range(200):
            if self.events(runtime, "runtime.tool.started"):
                break
            await asyncio.sleep(0.01)
        self.assertTrue(self.events(runtime, "runtime.tool.started"))
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        outcome = self.events(runtime, "runtime.tool.finished")[-1]["payload"]
        self.assertEqual(outcome["status"], "cancelled")
        self.assertIn("instance_id", outcome["evidence"])

    async def test_read_context_is_not_consumed_before_actual_dispatch(self):
        (self.work / "read-guide.md").write_text("Read-context delivery instruction.")
        self.config["continuity"]["instructions"]["sources"] = [{
            "path": "read-guide.md", "required": True, "scope": ".", "imports": [],
            "applies": {"paths": ["*"], "tools": [], "lifecycle": ["read"]}}]
        runtime, _ = await self.runtime([answer("ack")])
        runtime.context.discover('{"path":"example.txt"}', "read_file")
        body = await runtime.prepare()

        class Undispatched:
            async def complete(self, body, on_dispatch=None):
                raise RuntimeError("request never dispatched")

        with self.assertRaisesRegex(RuntimeError, "never dispatched"):
            await runtime.request(body, provider=Undispatched())
        retained = await runtime.prepare()
        self.assertIn("Read-context delivery instruction", canonical(retained))
        await runtime.request(retained)
        self.assertNotIn("Read-context delivery instruction", canonical(await runtime.prepare()))

    async def test_concurrent_change_before_edit_recheck_is_preserved(self):
        path = self.work / "example.txt"
        path.write_text("original")
        digest = hashlib.sha256(b"original").hexdigest()
        runtime, _ = await self.runtime()

        async def concurrent_writer():
            path.write_text("external writer")

        with self.assertRaisesRegex(ValueError, "changed during edit"):
            await runtime.tools.execute("edit_file", canonical({"path": "example.txt", "old_text": "original",
                "new_text": "replacement", "expected_sha256": digest}), concurrent_writer)
        self.assertEqual(path.read_text(), "external writer")
        self.assertEqual(list(self.work.glob(".sieve-edit-*")), [])

    async def test_reused_provider_call_id_keeps_distinct_unknown_attempt(self):
        runtime, provider = await self.runtime([call("write_file", {"path": "first.txt", "content": "first"}),
            answer("done"), call("write_file", {"path": "second.txt", "content": "second"})])
        await runtime.run_turn("Write the first file.")

        async def interrupted(name, arguments, started):
            await started()
            (self.work / "second.txt").write_text("second")
            raise RuntimeError("simulated interruption")

        with patch.object(runtime.tools, "execute", interrupted):
            with self.assertRaisesRegex(RuntimeError, "interruption"):
                await runtime.run_turn("Write the second file.")
        session = runtime.session_id
        await runtime.close()
        resumed, _ = await self.runtime([], session)
        outcomes = self.events(resumed, "runtime.tool.finished")
        self.assertEqual([event["payload"]["status"] for event in outcomes], ["completed", "unknown"])
        views = tool_history(resumed.journal)
        self.assertEqual(len(views), 2)
        self.assertEqual(len({view["call_id"] for view in views}), 2)


if __name__ == "__main__":
    unittest.main()
