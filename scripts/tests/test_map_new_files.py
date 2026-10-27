# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Behaviour of scripts/map_new_files.py in isolated Git repositories under temp/."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import unittest

import yaml

import test_traceability as base
import update_trace_hashes

ROOT, trace = base.ROOT, base.trace

SCRIPT = ROOT / "scripts" / "map_new_files.py"


class MapNewFilesTests(unittest.TestCase):
    # Reuse the traceability tests' fixture repository without inheriting (and rerunning) their tests.
    setUp = base.TraceabilityTests.setUp
    git = base.TraceabilityTests.git
    write = base.TraceabilityTests.write
    add_mapping = base.TraceabilityTests.add_mapping
    save = base.TraceabilityTests.save
    record = base.TraceabilityTests.record
    add_vendored = base.TraceabilityTests.add_vendored

    def run_script(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), "--root", str(self.root), *args],
                              capture_output=True, text=True,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def entries(self):
        manifest = yaml.safe_load((self.root / "PRD/traceability.yaml").read_text(encoding="utf-8"))
        return {entry["path"]: entry for entry in manifest["files"]}

    def test_maps_new_file_from_trace_comment_and_validates_after_hash_refresh(self):
        self.write("tool.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        entry = self.entries()["tool.py"]
        self.assertEqual(entry["role"], "implementation")
        self.assertEqual(entry["mode"], "inline")
        self.assertIsNone(entry["reviewed_sha256"])
        self.assertEqual([(r["id"], r["reviewed_revision"]) for r in entry["references"]],
                         [("BRN-0001", 1), ("REQ-0001", 1), ("ARC-0001", 1), ("IMP-0001", 1)])
        update_trace_hashes.refresh(self.root)
        self.assertEqual(trace.validate(self.root)["files"], len(self.files) + 1)

    def test_test_files_default_to_test_role(self):
        self.write("scripts/tests/test_tool.py", "# trace: BRN-0001 REQ-0001 TST-0001\nassert True\n")
        self.assertEqual(self.run_script().returncode, 0)
        self.assertEqual(self.entries()["scripts/tests/test_tool.py"]["role"], "test")

    def test_existing_entries_are_left_exactly_as_they_were(self):
        before = {path: entry for path, entry in self.entries().items()}
        self.write("tool.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        self.assertEqual(self.run_script().returncode, 0)
        after = self.entries()
        self.assertEqual({path: after[path] for path in before}, before)

    def test_existing_entries_keep_their_order(self):
        # A map merged from parallel branches isn't sorted; adding a file must not reorder it.
        map_path = self.root / "PRD/traceability.yaml"
        header, body = map_path.read_text(encoding="utf-8").split("\n", 1)
        manifest = yaml.safe_load(body)
        manifest["files"].reverse()
        map_path.write_text(header + "\n" + yaml.safe_dump(manifest, sort_keys=False, width=100), encoding="utf-8")
        before = [entry["path"] for entry in manifest["files"]]
        self.write("tool.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        self.assertEqual(self.run_script().returncode, 0)
        after = list(self.entries())
        self.assertIn("tool.py", after)
        self.assertEqual([path for path in after if path != "tool.py"], before)

    def test_file_without_trace_comment_is_refused(self):
        self.write("notes.md", "No trace comment here.\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn("notes.md: no trace comment", result.stderr)
        self.assertNotIn("notes.md", self.entries())

    def test_manifest_file_needs_reason_and_ids(self):
        self.write("data.json", json.dumps({"value": 1}))
        refused = self.run_script("--manifest", "data.json=Fixture data")
        self.assertEqual(refused.returncode, 1)
        self.assertIn("needs --ids", refused.stderr)
        result = self.run_script("--manifest", "data.json=Fixture data", "--ids", "BRN-0001 REQ-0001")
        self.assertEqual(result.returncode, 0, result.stderr)
        entry = self.entries()["data.json"]
        self.assertEqual((entry["mode"], entry["reason"]), ("manifest", "Fixture data"))

    def test_maps_file_with_non_ascii_name(self):
        self.write("café.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("café.py", self.entries())

    def test_binary_file_is_reported_not_fatal(self):
        (self.root / "logo.png").write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\xff\xfe")
        self.write("tool.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn("logo.png: not text; pass --manifest", result.stderr)
        self.assertIn("tool.py", self.entries())

    def test_unknown_ids_are_refused(self):
        self.write("tool.py", "# trace: BRN-0001 REQ-0009\nVALUE = 2\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn("unknown IDs ['REQ-0009']", result.stderr)

    def test_stale_reviews_are_reported_not_advanced(self):
        record = self.record("REQ-0001")
        record["revision"] = 2
        record["history"].append({"revision": 2, "summary": "Change the contract."})
        self.save()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("sample.py: REQ-0001 reviewed at 1, now 2", result.stdout)
        refs = {r["id"]: r["reviewed_revision"] for r in self.entries()["sample.py"]["references"]}
        self.assertEqual(refs["REQ-0001"], 1)

    # trace: BRN-0001 REQ-0001 TST-0001
    def test_files_under_a_vendored_directory_are_not_mapped(self):
        self.add_vendored()
        self.save()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([path for path in self.entries() if path.startswith("vendor/")], ["vendor/crates"])

    def test_dry_run_writes_nothing(self):
        before = (self.root / "PRD/traceability.yaml").read_bytes()
        self.write("tool.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        result = self.run_script("--dry-run")
        self.assertIn("Would map: tool.py", result.stdout)
        self.assertEqual((self.root / "PRD/traceability.yaml").read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
