# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Behaviour of scripts/map_new_files.py in isolated Git repositories under temp/."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock

import yaml

import test_traceability as base
import map_new_files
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

    # Ticket 1880: compare bytes, including hand-kept prose, rather than only parsed entries.
    def kept_manifest(self, newline="\n", final=True):
        self.manifest_path = self.root / "PRD/traceability.yaml"
        reason = ("Ticket 1880 keeps this long reason wrapped exactly as reviewed, including its existing "
                  "line breaks, comments and spacing, while adding only the new entries to the file map.")
        for entry in self.files:
            entry["reason"] = reason
        header = "# trace: BRN-0001 REQ-0001\n# Hand-kept comment: café, £, and spacing.\n\n"
        text = header + yaml.safe_dump({"schema_version": 1, "files": self.files}, sort_keys=False, width=60)
        self.assertNotIn(reason, text, "the fixture must contain wrapped prose")
        self.assertNotEqual(text, header + yaml.safe_dump(trace.load_yaml(text, "fixture"), sort_keys=False, width=100))
        data = text.replace("\n", newline).encode("utf-8")
        if not final:
            data = data[:-len(newline)]
        self.manifest_path.write_bytes(data)
        trace.validate(self.root)
        return data

    def new_entry(self, path, *, mode="inline", reason=None, ids=None):
        # The existing entry format is part of the ticket's contract, independent of the insertion algorithm.
        ids = ids or ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"]
        return {"path": path, "role": "implementation" if "IMP-0001" in ids else "support", "mode": mode,
                "reason": reason if reason is not None else f"Mapped from its trace comment ({' '.join(ids)}).",
                "references": [{"id": identity, "reviewed_revision": 1,
                                "review_note": "Mapped when the file was added; reviewed against revision 1."}
                               for identity in ids], "reviewed_sha256": None}

    def entry_bytes(self, entry, newline="\n"):
        return yaml.safe_dump([entry], sort_keys=False, width=100).replace("\n", newline).encode("utf-8")

    def new_source(self, path):
        self.write(path, "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 1880\n")

    def test_1880_multiple_insertions_keep_every_existing_byte(self):
        before = self.kept_manifest()
        paths = ["00_first.py", "q_alpha.py", "q_beta.py", "zz_last.py"]
        for path in reversed(paths):
            self.new_source(path)
        first = b"- path: PRD/brainstorm.yaml\n"
        middle = b"- path: templates/schemas/planning.schema.json\n"
        expected = before.replace(first, self.entry_bytes(self.new_entry(paths[0])) + first, 1)
        expected = expected.replace(middle, b"".join(self.entry_bytes(self.new_entry(p)) for p in paths[1:3]) + middle, 1)
        expected += self.entry_bytes(self.new_entry(paths[3]))
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "".join(
            f"Mapped: {p} (implementation, BRN-0001 REQ-0001 ARC-0001 IMP-0001)\n" for p in paths))
        self.assertEqual(self.manifest_path.read_bytes(), expected)
        update_trace_hashes.refresh(self.root)
        trace.validate(self.root)

    def test_1880_crlf_is_preserved_when_inserting(self):
        before = self.kept_manifest("\r\n")
        self.new_source("q_added.py")
        anchor = b"- path: templates/schemas/planning.schema.json\r\n"
        expected = before.replace(anchor, self.entry_bytes(self.new_entry("q_added.py"), "\r\n") + anchor, 1)
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.manifest_path.read_bytes(), expected)

    def test_1880_first_later_path_is_found_in_an_unsorted_map(self):
        sample = next(e for e in self.files if e["path"] == "sample.py")
        self.files.remove(sample)
        self.files.insert(0, sample)  # sample.py is later than r_added.py; later entries include earlier paths.
        before = self.kept_manifest()
        anchor = b"- path: 'sample.py' # keep this quoted path\n"
        before = before.replace(b"- path: sample.py\n", anchor, 1)
        self.manifest_path.write_bytes(before)
        trace.validate(self.root)
        self.new_source("r_added.py")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        paths = list(self.entries())
        self.assertEqual(paths[:2], ["r_added.py", "sample.py"])
        self.assertEqual(self.manifest_path.read_bytes(),
                         before.replace(anchor, self.entry_bytes(self.new_entry("r_added.py")) + anchor, 1))

    def test_1880_manifest_mode_entry_is_inserted_without_rewrapping(self):
        before = self.kept_manifest()
        (self.root / "data.bin").write_bytes(b"\xff\x00\xfe")
        reason = "Fixture binary: retain this explicit reason, including its colon and the supplied references."
        result = self.run_script("--manifest", "data.bin=" + reason, "--ids", "BRN-0001 REQ-0001")
        self.assertEqual((result.returncode, result.stdout, result.stderr),
                         (0, "Mapped: data.bin (support, BRN-0001 REQ-0001)\n", ""))
        anchor = b"- path: templates/schemas/planning.schema.json\n"
        entry = self.new_entry("data.bin", mode="manifest", reason=reason, ids=["BRN-0001", "REQ-0001"])
        self.assertEqual(self.manifest_path.read_bytes(), before.replace(anchor, self.entry_bytes(entry) + anchor, 1))
        update_trace_hashes.refresh(self.root)
        trace.validate(self.root)

    def test_1880_insertion_keeps_a_missing_final_newline(self):
        before = self.kept_manifest(final=False)
        self.new_source("q_added.py")
        anchor = b"- path: templates/schemas/planning.schema.json\n"
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.manifest_path.read_bytes(),
                         before.replace(anchor, self.entry_bytes(self.new_entry("q_added.py")) + anchor, 1))

    def test_1880_append_after_an_unterminated_line_keeps_old_bytes(self):
        before = self.kept_manifest("\r\n", final=False)
        self.new_source("zz_last.py")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.manifest_path.read_bytes(),
                         before + b"\r\n" + self.entry_bytes(self.new_entry("zz_last.py"), "\r\n"))

    def refused_serialization(self, corrupt):
        before = self.kept_manifest()
        self.new_source("tool.py")
        manifest, added, problems, _ = map_new_files.plan(self.root, {}, {}, [])
        self.assertEqual(problems, [])
        dump = yaml.safe_dump

        def corrupted_dump(*args, **kwargs):
            return corrupt(dump(*args, **kwargs))

        with mock.patch.object(yaml, "safe_dump", side_effect=corrupted_dump):
            with self.assertRaises(trace.TraceError):
                map_new_files.write(self.root, manifest, added)
        self.assertEqual(self.manifest_path.read_bytes(), before, "a refused insertion must write nothing")

    def test_1880_changed_entry_in_serialized_yaml_is_refused_before_writing(self):
        self.refused_serialization(lambda text: text.replace("- path: tool.py\n", "- path: other.py\n"))

    def test_1880_duplicate_yaml_key_is_refused_by_validator_loader_before_writing(self):
        self.refused_serialization(lambda text: text.replace("- path: tool.py\n", "- path: tool.py\n  path: tool.py\n"))

    def test_1880_invalid_serialized_yaml_is_refused_before_writing(self):
        self.refused_serialization(lambda text: text + "\ninvalid: [\n")

    def test_1880_no_new_files_and_dry_run_keep_the_manifest_untouched(self):
        before = self.kept_manifest("\r\n", final=False)
        result = self.run_script()
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "", ""))
        self.assertEqual(self.manifest_path.read_bytes(), before)
        self.new_source("tool.py")
        result = self.run_script("--dry-run")
        self.assertEqual((result.returncode, result.stdout, result.stderr),
                         (0, "Would map: tool.py (implementation, BRN-0001 REQ-0001 ARC-0001 IMP-0001)\n", ""))
        self.assertEqual(self.manifest_path.read_bytes(), before)

    # Implement-stage edges; the spec's acceptance tests above are unchanged.
    def test_multiline_existing_paths_keep_bytes_and_use_the_complete_path_for_ordering(self):
        prefix = "k" * 90
        old, new = prefix + " z.py", prefix + " y.py"
        self.new_source(old)
        self.add_mapping(old, ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")
        self.save()
        self.files.insert(0, self.files.pop())  # The first later path is out of order.
        original = yaml.safe_dump([{"path": old}], sort_keys=False, width=60)
        self.assertIn("\n    z.py\n", original, "safe_dump must wrap the fixture path")
        spellings = {
            "plain": original,
            "single quoted": f"- path: '{prefix}\n    z.py'\n",
            "double quoted": f'- path: "{prefix}\n    z.py"\n',
            "folded": f"- path: >-\n    {prefix}\n    z.py\n",
            "literal": f"- path: |-\n    {old}\n",
        }
        for name, spelling in spellings.items():
            for newline in ("\n", "\r\n"):
                with self.subTest(spelling=name, newline=repr(newline)):
                    before = self.kept_manifest(newline)
                    anchor = spelling.replace("\n", newline).encode()
                    before = before.replace(original.replace("\n", newline).encode(), anchor, 1)
                    self.manifest_path.write_bytes(before)
                    trace.validate(self.root)
                    self.new_source(new)
                    result = self.run_script()
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(list(self.entries())[:2], [new, old])
                    self.assertEqual(self.manifest_path.read_bytes(),
                                     before.replace(anchor, self.entry_bytes(self.new_entry(new), newline) + anchor, 1))
                    self.assertEqual(self.entries()[new], self.new_entry(new))
                    (self.root / new).unlink()

    def test_append_precedes_an_explicit_yaml_document_end_and_keeps_footer_comments(self):
        before = self.kept_manifest() + b"# Kept footer.\n... # End of this manifest.\n# Kept after the document.\n"
        self.manifest_path.write_bytes(before)
        trace.validate(self.root)
        self.new_source("zz_last.py")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        marker = b"... # End of this manifest.\n"
        self.assertEqual(self.manifest_path.read_bytes(),
                         before.replace(marker, self.entry_bytes(self.new_entry("zz_last.py")) + marker, 1))
        update_trace_hashes.refresh(self.root)
        trace.validate(self.root)

    def test_insertion_keeps_mixed_and_cr_only_line_endings(self):
        for newline in ("\r\n", "\r"):
            with self.subTest(newline=repr(newline)):
                before = self.kept_manifest(newline)
                if newline == "\r\n":
                    before = before.replace(b"\r\n", b"\n", 1)  # New blocks follow the first line's ending.
                self.manifest_path.write_bytes(before)
                self.new_source("q_added.py")
                anchor = b"- path: templates/schemas/planning.schema.json" + newline.encode()
                result = self.run_script()
                self.assertEqual(result.returncode, 0, result.stderr)
                expected = before.replace(anchor, self.entry_bytes(self.new_entry("q_added.py"),
                                                                  "\n" if newline == "\r\n" else newline) + anchor, 1)
                self.assertEqual(self.manifest_path.read_bytes(), expected)
                (self.root / "q_added.py").unlink()


if __name__ == "__main__":
    unittest.main()
