import json
import shutil
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from serve_progress import ProgressStore, handler_for


class LiveProgressTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        source = Path(__file__).resolve().parents[1]
        files = (
            "PRD/brainstorm.json", "PRD/prd.json", "PRD/architecture.json",
            "PRD/implementation.json", "templates/schemas/planning.schema.json",
            "templates/schemas/harness-graph.schema.json",
            "templates/schemas/live-progress.schema.json",
            "docs/progress/graph.json", "docs/progress/index.html",
            "tests/check_summarizer_contract.py",
        )
        for name in files:
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / name, target)
        graph = json.loads((self.root / "docs/progress/graph.json").read_text())
        self.schema_work = next(node["work_refs"] for node in graph["nodes"]
                                if node["id"] == "schemas")
        for identity in {ref for node in graph["nodes"] for ref in node["work_refs"]}:
            self.change_record(identity, status="draft", evidence=[])
        self.change_record("IMP-0002", status="implemented", evidence=[{
            "path": "tests/check_summarizer_contract.py", "check": "Synthetic fixture evidence",
            "result": "pass",
        }])
        self.store = ProgressStore(self.root)

    def change_record(self, identity, **changes):
        path = self.root / "PRD/implementation.json"
        document = json.loads(path.read_text())
        item = next(item for item in document["items"] if item["id"] == identity)
        item.update(changes)
        item["revision"] += 1
        document["revision"] += 1
        path.write_text(json.dumps(document))

    def change_graph(self, mutate):
        path = self.root / "docs/progress/graph.json"
        definition = json.loads(path.read_text())
        mutate(definition)
        path.write_text(json.dumps(definition))

    def node(self, identity):
        return next(node for node in self.store.snapshot()["nodes"] if node["id"] == identity)

    def test_baseline_has_no_implemented_runtime(self):
        data = self.store.snapshot()
        self.assertEqual(data["version_id"], "unreleased")
        self.assertTrue(all(node["status"] == "not_started"
                            for node in data["nodes"] if node["phase"] == "runtime"))
        self.assertEqual(self.node("schemas")["status"], "in_progress")
        self.assertTrue(all(source["revision"] >= 1 for node in data["nodes"]
                            for source in node["sources"]))

    def test_record_change_recomputes_status_and_digest(self):
        before = self.store.snapshot()
        self.change_record("IMP-0002", status="draft")
        after = self.store.snapshot()
        self.assertNotEqual(before["revision_digest"], after["revision_digest"])
        self.assertEqual(self.node("schemas")["status"], "not_started")

    def test_accepted_work_is_not_implementation(self):
        self.change_record("IMP-0002", status="accepted")
        self.assertEqual(self.node("schemas")["status"], "not_started")

    def test_all_completed_work_completes_only_its_phase(self):
        for identity in self.schema_work:
            self.change_record(identity, status="implemented", evidence=[{
                "path": "tests/check_summarizer_contract.py", "check": "Synthetic fixture evidence",
                "result": "pass",
            }])
        self.assertEqual(self.node("schemas")["status"], "implemented")
        self.assertEqual(self.node("journal")["status"], "not_started")

    def test_completed_work_needs_existing_evidence(self):
        self.change_record("IMP-0002", evidence=[])
        with self.assertRaisesRegex(ValueError, "lacks evidence"):
            self.store.snapshot()

    def test_valid_configuration_changes_take_effect(self):
        def change(data):
            data["title"] = "Changed synthetic title"
            data["refresh_interval_ms"] = 3500
        self.change_graph(change)
        data = self.store.snapshot()
        self.assertEqual(data["title"], "Changed synthetic title")
        self.assertEqual(data["refresh_interval_ms"], 3500)

    def test_configured_completion_claim_is_rejected(self):
        self.change_graph(lambda data: data["nodes"][0].update(status="implemented"))
        with self.assertRaisesRegex(ValueError, "Invalid graph definition"):
            self.store.snapshot()

    def test_invalid_refresh_is_rejected(self):
        self.change_graph(lambda data: data.update(refresh_interval_ms=0))
        with self.assertRaisesRegex(ValueError, "refresh_interval_ms"):
            self.store.snapshot()

    def test_unknown_source_is_rejected(self):
        self.change_graph(lambda data: data["nodes"][0].update(design_refs=["BRN-9999"]))
        with self.assertRaisesRegex(ValueError, "Unknown source record"):
            self.store.snapshot()

    def test_invalid_connector_is_rejected(self):
        self.change_graph(lambda data: data["edges"][0].update(to="unknown-node"))
        with self.assertRaisesRegex(ValueError, "unknown endpoint"):
            self.store.snapshot()

    def test_design_reference_cannot_be_used_as_work(self):
        self.change_graph(lambda data: data["nodes"][0].update(
            work_refs=["BRN-0002"], design_refs=[]))
        with self.assertRaisesRegex(ValueError, "Non-implementation work source"):
            self.store.snapshot()

    def test_http_reloads_records_and_scopes_served_content(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler_for(self.store))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}"
            with urlopen(base + "/progress.json") as response:
                before = json.load(response)
                self.assertIn("no-store", response.headers["Cache-Control"])
            self.change_record("IMP-0002", status="draft")
            with urlopen(base + "/progress.json") as response:
                after = json.load(response)
            self.assertNotEqual(before["revision_digest"], after["revision_digest"])
            with urlopen(base + "/REQ-0014.html") as response:
                page = response.read().decode()
            self.assertIn("Live progress", page)
            self.assertNotIn("__RENDERER_DIGEST__", page)
            self.assertNotIn("foundation-example", page)
            with self.assertRaises(HTTPError) as error:
                urlopen(base + "/PRD/prd.json")
            self.assertEqual(error.exception.code, 404)
            error.exception.close()
            self.change_graph(lambda data: data.update(refresh_interval_ms=0))
            with self.assertRaises(HTTPError) as error:
                urlopen(base + "/progress.json")
            self.assertEqual(error.exception.code, 503)
            error.exception.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == "__main__":
    unittest.main()
