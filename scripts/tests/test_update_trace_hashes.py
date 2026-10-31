# trace: BRN-0001 REQ-0001 TST-0001
"""Ticket 1850: update_trace_hashes.py records stale hashes in place.

Each fixture manifest is dumped at width 60 with a long reason on every entry, so a re-dump of the whole file at any
other width moves its line breaks. A refresh must change only the stale reviewed_sha256 lines, found by each entry's
`- path:` line, and keep every other byte, line endings included. The expected bytes are built here, independently
of the script, from the manifest as it was before the refresh.
"""
from __future__ import annotations

import ast
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "scripts/tests"))
import validate_traceability as trace
import update_trace_hashes
import test_traceability as base  # Its fixture helpers; a module attribute, so its tests aren't collected twice.

SCRIPT = ROOT / "scripts/update_trace_hashes.py"
HEADER = "# trace: BRN-0001 REQ-0001\n# Kept by hand: entries are not in strict path order.\n"
LONG = ("Ticket 1850 fixture - a reason long enough to wrap over several lines at whichever width it is dumped, so "
        "rewriting the whole manifest moves its line breaks and a byte comparison sees it.")


def fixed(before: bytes, updates: dict) -> bytes:
    """before with only the reviewed_sha256 line of each updated entry replaced, its line ending kept."""
    lines, current = before.splitlines(keepends=True), None
    for index, line in enumerate(lines):
        body = line.rstrip(b"\r\n")
        if body.startswith(b"- path: "):
            current = body[len(b"- path: "):].decode("utf-8")
        elif current in updates and body.startswith(b"  reviewed_sha256: "):
            value = "null" if updates[current] is None else updates[current]
            lines[index] = b"  reviewed_sha256: " + value.encode("utf-8") + line[len(body):]
    return b"".join(lines)


class InPlaceHashTests(unittest.TestCase):
    git = base.TraceabilityTests.git
    write = base.TraceabilityTests.write
    add_mapping = base.TraceabilityTests.add_mapping
    save = base.TraceabilityTests.save
    add_vendored = base.TraceabilityTests.add_vendored

    def setUp(self):
        base.TraceabilityTests.setUp(self)
        self.manifest = self.root / "PRD/traceability.yaml"

    def dump(self, newline="\n", final=True):
        """Write the manifest as a hand-kept one looks and return its bytes; every hash in it is current."""
        for entry in self.files:
            entry["reason"] = LONG
        text = HEADER + yaml.safe_dump({"schema_version": 1, "files": self.files}, sort_keys=False, width=60)
        self.assertNotIn(LONG, text, "the fixture's reasons must wrap")
        self.assertNotEqual(text, HEADER + yaml.safe_dump({"schema_version": 1, "files": self.files},
                                                          sort_keys=False, width=100), "a re-dump must differ")
        data = text.replace("\n", newline).encode("utf-8")
        if not final:
            data = data[:-len(newline)]
        self.manifest.write_bytes(data)
        return data

    def current(self, path):
        return trace.artifact_hash(self.root / path)

    def test_stale_hash_is_fixed_in_place_and_every_other_byte_kept(self):
        self.save()
        before = self.dump()
        trace.validate(self.root)
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        self.assertEqual(update_trace_hashes.refresh(self.root), ["sample.py"])
        self.assertEqual(self.manifest.read_bytes(), fixed(before, {"sample.py": self.current("sample.py")}))
        trace.validate(self.root)

    def test_line_endings_and_a_missing_final_newline_are_kept(self):
        for value, (newline, final) in enumerate([("\r\n", True), ("\r\n", False), ("\n", False)], 2):
            with self.subTest(newline=repr(newline), final=final):
                self.save()
                before = self.dump(newline, final)
                trace.validate(self.root)
                # The source is CRLF too: its hash is the validator's, with line endings normalised.
                (self.root / "sample.py").write_bytes(f"# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\r\nVALUE = {value}\r\n".encode())
                self.assertEqual(update_trace_hashes.refresh(self.root), ["sample.py"])
                after = self.manifest.read_bytes()
                self.assertEqual(after, fixed(before, {"sample.py": self.current("sample.py")}))
                self.assertEqual(after.count(b"\r\n"), before.count(b"\r\n"))
                self.assertEqual(after.count(b"\n"), before.count(b"\n"))
                trace.validate(self.root)

    def test_an_entry_out_of_path_order_is_found_by_its_path_line(self):
        self.write("zz_late.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nLATE = 1\n")
        self.add_mapping("zz_late.py", ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")
        self.write("aa_early.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nEARLY = 1\n")
        self.add_mapping("aa_early.py", ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")
        self.save()
        paths = [entry["path"] for entry in self.files]
        self.assertNotEqual(paths, sorted(paths), "the fixture's entries must be out of path order")
        before = self.dump()
        trace.validate(self.root)
        self.write("aa_early.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nEARLY = 2\n")
        self.assertEqual(update_trace_hashes.refresh(self.root), ["aa_early.py"])
        self.assertEqual(self.manifest.read_bytes(), fixed(before, {"aa_early.py": self.current("aa_early.py")}))
        trace.validate(self.root)

    def test_a_new_null_entry_is_filled_and_the_manifest_keeps_its_own_null(self):
        self.write("added.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nADDED = 1\n")
        self.add_mapping("added.py", ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")
        self.save()
        next(entry for entry in self.files if entry["path"] == "added.py")["reviewed_sha256"] = None
        before = self.dump()
        self.assertEqual(update_trace_hashes.refresh(self.root), ["added.py"])
        # Only added.py's null changes; PRD/traceability.yaml's own entry has no hash and keeps its null.
        self.assertEqual(self.manifest.read_bytes(), fixed(before, {"added.py": self.current("added.py")}))
        trace.validate(self.root)

    def test_a_vendored_entry_is_hashed_as_the_validator_does_and_recorded_in_place(self):
        entry = self.add_vendored()
        self.save()
        entry["reviewed_sha256"] = trace.entry_hash(self.root, entry, trace.repository_files(self.root))
        before = self.dump()
        trace.validate(self.root)
        self.write("vendor/crates/demo/src/lib.rs", "pub fn demo() { let _ = 1; }\n")
        self.assertEqual(update_trace_hashes.refresh(self.root), ["vendor/crates"])
        digest = trace.entry_hash(self.root, entry, trace.repository_files(self.root))
        self.assertEqual(self.manifest.read_bytes(), fixed(before, {"vendor/crates": digest}))
        trace.validate(self.root)

    # Implement-stage edges: a quoted path line, a path that prefixes another, and refusals that write nothing.
    def test_a_quoted_path_line_and_a_prefix_path_are_matched_exactly(self):
        self.write("sample.py.bak", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nBACKUP = 1\n")
        self.add_mapping("sample.py.bak", ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")
        self.save()
        before = self.dump().replace(b"- path: sample.py\n", b"- path: 'sample.py'\n")
        self.manifest.write_bytes(before)
        trace.validate(self.root)
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 5\n")
        self.assertEqual(update_trace_hashes.refresh(self.root), ["sample.py"])
        after = self.manifest.read_bytes()
        self.assertIn(b"- path: 'sample.py'\n", after)
        self.assertEqual(after.count(b"\n"), before.count(b"\n"))
        recorded = {e["path"]: e["reviewed_sha256"] for e in trace.read_yaml(self.manifest)["files"]}
        self.assertEqual(recorded["sample.py"], self.current("sample.py"))
        self.assertEqual(recorded["sample.py.bak"], self.current("sample.py.bak"))
        trace.validate(self.root)

    def test_a_stale_entry_without_exactly_one_hash_line_is_refused_and_nothing_written(self):
        self.save()
        clean = self.dump()
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 6\n")
        lines = clean.splitlines(keepends=True)
        start = lines.index(b"- path: sample.py\n")
        at = next(i for i in range(start, len(lines)) if lines[i].startswith(b"  reviewed_sha256: "))
        # The hash written as a flow mapping key inside the entry: the YAML is the same, but no hash line exists.
        inline = lines[:at] + [b"  ? reviewed_sha256\n", b"  : " + lines[at].split(b": ", 1)[1]] + lines[at + 1:]
        self.manifest.write_bytes(b"".join(inline))
        with self.assertRaisesRegex(trace.TraceError, "sample.py: expected one reviewed_sha256 line"):
            update_trace_hashes.refresh(self.root)
        self.assertEqual(self.manifest.read_bytes(), b"".join(inline))

    def test_nothing_stale_leaves_the_file_untouched(self):
        self.save()
        before = self.dump("\r\n")
        self.assertEqual(update_trace_hashes.refresh(self.root), [])
        self.assertEqual(self.manifest.read_bytes(), before)

    def test_hashes_come_from_the_validator_not_a_copy(self):
        tree = ast.parse(SCRIPT.read_text(encoding="utf-8"))
        defined = {node.name for node in ast.walk(tree) if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
        self.assertFalse(defined & {"entry_hash", "artifact_hash"}, "the script must import the validator's hashing")
        self.save()
        self.dump()
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 3\n")
        real = trace.artifact_hash
        marked = lambda path: "a" * 64 if Path(path).name == "sample.py" else real(path)
        patches = [mock.patch.object(trace, "artifact_hash", marked)]
        if hasattr(update_trace_hashes, "artifact_hash"):
            patches.append(mock.patch.object(update_trace_hashes, "artifact_hash", marked))
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.assertEqual(update_trace_hashes.refresh(self.root), ["sample.py"])
        recorded = next(e for e in trace.read_yaml(self.manifest)["files"] if e["path"] == "sample.py")
        self.assertEqual(recorded["reviewed_sha256"], "a" * 64)

    def run_script(self):
        return subprocess.run([sys.executable, "-B", str(SCRIPT), "--root", str(self.root)], capture_output=True,
                              text=True, creationflags=trace.HIDDEN)

    def test_output_and_exit_codes_are_unchanged(self):
        self.save()
        self.dump()
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 4\n")
        result = self.run_script()
        self.assertEqual((result.returncode, result.stdout), (0, "Recorded reviewed content: sample.py\n"), result.stderr)
        result = self.run_script()
        self.assertEqual((result.returncode, result.stdout), (0, ""), result.stderr)
        self.manifest.write_bytes(b"files: [\n")
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertEqual(self.manifest.read_bytes(), b"files: [\n")


if __name__ == "__main__":
    unittest.main()
