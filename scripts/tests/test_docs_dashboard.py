# trace: BRN-0042 REQ-0053 ARC-0025 IMP-0029 TST-0037
"""Read-only source loading and HTTP boundaries for the project dashboard."""
from __future__ import annotations

import http.client
import stat
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from http.server import ThreadingHTTPServer

import yaml

from scripts.docs_dashboard import PLANNING, RECORDS, ROOT, Repository, make_handler


def fixture(root):
    for path in PLANNING:
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("items: []\n", encoding="utf-8")
    for path, fields in RECORDS.items():
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(yaml.safe_dump({field: [] for field in fields}), encoding="utf-8")
    for path in ["README.md", "AGENTS.md", "CLAUDE.md"]:
        (root / path).write_text("# Example\n", encoding="utf-8")


class DashboardTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        fixture(self.root)
        self.repo = Repository(self.root)

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8", newline="\n")

    def test_real_sources_reconcile_without_changing_statuses(self):
        repo = Repository(ROOT)
        actual = repo.snapshot()
        self.assertEqual(actual["errors"], [])
        expected = []
        for name in PLANNING:
            data = yaml.safe_load((ROOT / name).read_text(encoding="utf-8"))
            expected.extend((row["id"], row["status"]) for row in data["items"])
        self.assertEqual([(row["id"], row["status"]) for row in actual["items"]], expected)
        for name, fields in RECORDS.items():
            data = yaml.safe_load((ROOT / name).read_text(encoding="utf-8"))
            for field in fields:
                self.assertEqual(len(actual["collections"][field]), len(data[field]))
        inventory = {entry["path"] for entry in actual["documents"]}
        self.assertTrue({p.relative_to(ROOT).as_posix() for p in (ROOT / "PRD").rglob("*") if p.is_file()} <= inventory)

    def test_updates_additions_and_deletions_change_fingerprint(self):
        first = self.repo.snapshot()
        self.write("PRD/research/new.md", "# New source\n")
        second = self.repo.snapshot()
        self.assertNotEqual(first["fingerprint"], second["fingerprint"])
        self.assertIn("PRD/research/new.md", {doc["path"] for doc in second["documents"]})
        self.write("PRD/research/new.md", "# Changed source and content\n")
        third = self.repo.snapshot()
        self.assertNotEqual(second["fingerprint"], third["fingerprint"])
        self.assertEqual(self.repo.document("PRD/research/new.md")["text"], "# Changed source and content\n")
        (self.root / "PRD/research/new.md").unlink()
        self.assertNotEqual(third["fingerprint"], self.repo.snapshot()["fingerprint"])

    def test_missing_source_reports_unknown_not_empty_success(self):
        (self.root / "memory.yaml").unlink()
        snapshot = self.repo.snapshot()
        self.assertNotIn("active_tasks", snapshot["collections"])
        self.assertTrue(any(error["path"] == "memory.yaml" for error in snapshot["errors"]))

    def test_bad_sources_are_visible_and_recover(self):
        invalid = ["active_tasks: [", "active_tasks: []\nactive_tasks: []\n", "active_tasks: not-a-list\n",
                   "active_tasks: [true]\n", "[]\n", "value: &loop [*loop]\n", "1: wrong\n", "value: .nan\n"]
        for content in invalid:
            with self.subTest(content=content):
                self.write("memory.yaml", content)
                data = self.repo.snapshot()
                self.assertTrue(any(error["path"] == "memory.yaml" for error in data["errors"]))
                self.assertNotIn("active_tasks", data["collections"])
        self.write("memory.yaml", "active_tasks: []\nopen_questions: []\n")
        self.assertEqual(self.repo.snapshot()["errors"], [])

    def test_duplicate_keys_and_invalid_utf8_are_not_cached_as_good(self):
        self.repo.snapshot()
        (self.root / "decisions.yaml").write_bytes(b"\xff\xfe")
        self.assertTrue(any(error["path"] == "decisions.yaml" for error in self.repo.snapshot()["errors"]))

    def test_dates_survive_json_and_content_is_not_html_rendered(self):
        self.write("changelog.yaml", "entries:\n- date: 2026-10-30\n  summary: '<img src=x onerror=alert(1)>'\n  status: verified\n")
        data = self.repo.snapshot()
        self.assertEqual(data["collections"]["entries"][0]["date"], "2026-10-30")
        self.assertIn("<img", json.dumps(data))

    def test_only_documents_are_allowed_and_symlinks_are_refused(self):
        self.write(".env", "SECRET=not-real\n")
        self.write("scripts/private.md", "not mapped")
        for name in ["../.env", "/.env", ".env", "scripts/private.md", "PRD/../.env", "..\\.env"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.repo.document(name)
        link = self.root / "PRD" / "linked.md"
        try:
            link.symlink_to(self.root / ".env")
        except OSError:
            self.skipTest("Host does not permit creation of test symlinks")
        with self.assertRaises(ValueError):
            self.repo.document("PRD/linked.md")

    def test_link_guards_do_not_depend_on_symlink_creation_permission(self):
        with patch.object(Path, "is_symlink", return_value=True):
            with self.assertRaisesRegex(ValueError, "Linked sources"):
                self.repo.path("README.md")
        with patch("scripts.docs_dashboard.stat.FILE_ATTRIBUTE_REPARSE_POINT", 1024, create=True), \
                patch.object(Path, "lstat", return_value=SimpleNamespace(st_file_attributes=1024, st_mode=stat.S_IFREG)):
            with self.assertRaisesRegex(ValueError, "Linked sources"):
                self.repo.path("README.md")

    def test_mapped_guides_are_included_but_tool_and_vendor_sources_are_not(self):
        paths = ["app/README.md", "vendor/guide.md", ".claude/private.md", "temp/scratch.md"]
        for path in paths:
            self.write(path, "# Guide")
        self.write("PRD/traceability.yaml", yaml.safe_dump({"files": [{"path": p} for p in paths]}))
        documents = {doc["path"] for doc in self.repo.snapshot()["documents"]}
        self.assertIn(paths[0], documents)
        self.assertFalse(set(paths[1:]) & documents)

    def test_zip_is_listed_but_cannot_be_read(self):
        self.write("PRD/archive.zip", "not executed")
        doc = next(doc for doc in self.repo.snapshot()["documents"] if doc["path"] == "PRD/archive.zip")
        self.assertFalse(doc["readable"])
        with self.assertRaises(ValueError):
            self.repo.document("PRD/archive.zip")

    def test_http_boundaries_and_read_only_service(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.repo))
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(worker.join)
        self.addCleanup(server.shutdown)
        port = server.server_port

        def request(path, method="GET", headers=None):
            connection = http.client.HTTPConnection("127.0.0.1", port)
            try:
                connection.request(method, path, headers=headers or {})
                response = connection.getresponse()
                return response.status, dict(response.getheaders()), response.read()
            finally:
                connection.close()

        status, headers, body = request("/")
        self.assertEqual(status, 200)
        self.assertIn(b"Project status", body)
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertEqual(request("/api/snapshot")[0], 200)
        self.assertEqual(request("/api/snapshot", headers={"Host": f"attacker.invalid:{port}"})[0], 403)
        self.assertEqual(request("/api/snapshot", headers={"Origin": "https://attacker.invalid"})[0], 403)
        self.assertEqual(request("/api/snapshot", "POST")[0], 501)
        self.assertEqual(request("/api/document?path=..%2F.env")[0], 404)
        self.assertEqual(request("/api/document?path=README.md&path=memory.yaml")[0], 400)
        self.assertEqual(request("/memory.yaml")[0], 404)
        self.assertEqual(request("/api/document?path=README.md")[0], 200)


if __name__ == "__main__":
    unittest.main()
