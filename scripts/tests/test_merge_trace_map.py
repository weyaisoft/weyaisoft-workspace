# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Real merges through scripts/merge_trace_map.py, registered as a Git merge driver in throwaway repositories under
temp/."""
from __future__ import annotations

import copy
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import yaml

import test_traceability as base
import update_trace_hashes
from git_test_support import isolate_git_environment

ROOT, trace = base.ROOT, base.trace

SCRIPT = ROOT / "scripts" / "merge_trace_map.py"
MAP = "PRD/traceability.yaml"
# The 477/457 case: main after ticket 477 merged, and ticket 457's branch, which both remapped lib.rs.
MAIN_477 = "05d075a98b5ff5cbc2e9f53400491f4c0e601be2"
SEAT_457 = "d232d40ef10b5e61a9d755287117207ae9efcc2d"


def run_git(root, *args):
    # The isolated hook environment cannot inherit the host's sandbox ownership exception.
    return subprocess.run(["git", "-c", f"safe.directory={root.resolve().as_posix()}", "-C", str(root), *args],
                          capture_output=True, text=True, encoding="utf-8",
                          creationflags=trace.HIDDEN)


def use_driver(root):
    """Register the driver the way PRD/README.md does, with attributes kept out of the fixture's tracked files."""
    (root / ".git/info").mkdir(parents=True, exist_ok=True)
    (root / ".git/info/attributes").write_text(f"{MAP} merge=tracemap\n", encoding="utf-8", newline="\n")
    driver = f'"{Path(sys.executable).as_posix()}" -B "{SCRIPT.as_posix()}" %O %A %B'
    for key, value in (("merge.tracemap.name", "trace map entry merge"), ("merge.tracemap.driver", driver)):
        result = run_git(root, "config", key, value)
        assert result.returncode == 0, result.stderr
    assert (root / ".git/info/attributes").read_bytes() == f"{MAP} merge=tracemap\n".encode("utf-8")
    assert b"\r\n" not in (root / ".git/config").read_bytes()


def entries(text):
    return {entry["path"]: entry for entry in yaml.safe_load(text)["files"]}


def has_markers(text):
    return any(line.startswith(("<<<<<<<", "=======", ">>>>>>>")) for line in text.splitlines())


class MergeTraceMapTests(unittest.TestCase):
    # Reuse the traceability tests' fixture repository without inheriting (and rerunning) their tests.
    git = base.TraceabilityTests.git
    write = base.TraceabilityTests.write
    add_mapping = base.TraceabilityTests.add_mapping
    save = base.TraceabilityTests.save
    commit = base.TraceabilityTests.commit

    def setUp(self):
        base.TraceabilityTests.setUp(self)
        use_driver(self.root)
        self.commit()
        self.baseline = copy.deepcopy(self.files)

    def branch(self, name, change):
        """Commit `change` on a new branch from main, starting from main's map."""
        self.git("checkout", "-q", "-b", name, "main")
        self.files = copy.deepcopy(self.baseline)
        change()
        return self.commit()

    def merge(self, ours_change, theirs_change):
        """Merge theirs into ours; returns (git merge exit code, ours' map, theirs' map, merged map)."""
        self.branch("theirs", theirs_change)
        self.branch("ours", ours_change)
        sides = [self.git("show", f"{side}:{MAP}") + "\n" for side in ("ours", "theirs")]  # before the merge moves ours
        result = run_git(self.root, "merge", "--no-edit", "theirs")
        return result.returncode, *sides, (self.root / MAP).read_text(encoding="utf-8")

    def entry(self, path):
        return next(entry for entry in self.files if entry["path"] == path)

    def unmerged(self):
        return self.git("diff", "--name-only", "--diff-filter=U").splitlines()

    def add_file(self, path):
        self.write(path, "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        self.add_mapping(path, ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")

    def test_entries_added_on_each_side_are_both_kept_without_rewrapping_others(self):
        code, ours, theirs, merged = self.merge(lambda: self.add_file("one.py"), lambda: self.add_file("two.py"))
        self.assertEqual(code, 0, merged)
        self.assertIn("two.py", entries(merged))
        self.assertIn("one.py", entries(merged))
        start = theirs.index("- path: two.py\n")
        added = theirs[start:theirs.find("\n- path: ", start) + 1 or len(theirs)]
        # Ours byte for byte plus theirs' new entry: nothing else moved or re-wrapped.
        self.assertEqual(merged.replace(added, "", 1), ours)
        self.assertEqual((self.root / MAP).read_bytes(), merged.encode("utf-8"))
        trace.validate(self.root)

    def test_different_entries_changed_on_each_side_merge_cleanly(self):
        def ours():
            self.entry("sample.py")["reason"] = "Changed on ours."

        def theirs():
            self.entry("acceptance.py")["reason"] = "Changed on theirs."

        code, _, _, merged = self.merge(ours, theirs)
        self.assertEqual(code, 0, merged)
        self.assertEqual(entries(merged)["sample.py"]["reason"], "Changed on ours.")
        self.assertEqual(entries(merged)["acceptance.py"]["reason"], "Changed on theirs.")
        trace.validate(self.root)

    def test_one_entry_changed_differently_on_both_sides_conflicts_on_that_entry_only(self):
        def change(note):
            return lambda: self.entry("sample.py")["references"][0].update(review_note=note)

        code, ours, _, merged = self.merge(change("Reviewed on ours."), change("Reviewed on theirs."))
        self.assertNotEqual(code, 0)
        self.assertEqual(self.unmerged(), [MAP])
        lines = merged.splitlines()
        start, middle, end = (next(i for i, line in enumerate(lines) if line.startswith(marker))
                              for marker in ("<<<<<<< ", "=======", ">>>>>>> "))
        self.assertEqual(sum(has_markers(line) for line in lines), 3)
        conflicted = lines[start:end + 1]
        self.assertEqual([line for line in conflicted if line.startswith("- path: ")], ["- path: sample.py"] * 2)
        self.assertIn("    review_note: Reviewed on ours.", lines[start:middle])
        self.assertIn("    review_note: Reviewed on theirs.", lines[middle:end])
        # Outside the markers is ours, less the conflicted entry.
        ours_lines = ours.splitlines()
        at = ours_lines.index("- path: sample.py")
        self.assertEqual(lines[:start] + lines[end + 1:], ours_lines[:at] + ours_lines[at + middle - start - 1:])

    def test_hash_only_difference_merges_and_the_hash_refresh_sets_it(self):
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nA = 1\nB = 1\nC = 1\nD = 1\nE = 1\n")
        self.commit()
        self.baseline = copy.deepcopy(self.files)

        def edit(old, new):
            def change():
                path = self.root / "sample.py"
                self.write("sample.py", path.read_text(encoding="utf-8").replace(old, new))
            return change  # commit() refreshes the hash, as each branch's update_trace_hashes.py run would

        code, ours, theirs, merged = self.merge(edit("A = 1", "A = 2"), edit("E = 1", "E = 2"))
        self.assertEqual(code, 0, merged)
        self.assertNotEqual(entries(ours)["sample.py"]["reviewed_sha256"],
                            entries(theirs)["sample.py"]["reviewed_sha256"])
        self.assertIsNone(entries(merged)["sample.py"]["reviewed_sha256"])
        self.assertFalse(has_markers(merged))
        with self.assertRaisesRegex(trace.TraceError, "sample.py: content changed since its recorded review"):
            trace.validate(self.root)
        self.assertEqual(update_trace_hashes.refresh(self.root), ["sample.py"])
        refreshed = entries((self.root / MAP).read_text(encoding="utf-8"))["sample.py"]
        self.assertEqual(refreshed["reviewed_sha256"], trace.artifact_hash(self.root / "sample.py"))
        trace.validate(self.root)

    def test_deletion_against_a_change_conflicts(self):
        def ours():
            self.files.remove(self.entry("acceptance.py"))
            (self.root / "acceptance.py").unlink()

        def theirs():
            self.entry("acceptance.py")["reason"] = "Changed on theirs."

        code, _, _, merged = self.merge(ours, theirs)
        self.assertNotEqual(code, 0)
        self.assertIn(MAP, self.unmerged())
        self.assertIn("=======\n- path: acceptance.py\n", merged)

    def test_schema_version_changed_differently_conflicts(self):
        path = self.root / MAP
        original = path.read_text(encoding="utf-8")
        for name, version in (("theirs", 2), ("ours", 3)):
            self.git("checkout", "-q", "-b", name, "main")
            self.write(MAP, original.replace("schema_version: 1", f"schema_version: {version}"))
            self.git("commit", "-qam", "Change the schema version")
        result = run_git(self.root, "merge", "--no-edit", "theirs")
        merged = (self.root / MAP).read_text(encoding="utf-8")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("<<<<<<< ours\n# trace: BRN-0001 REQ-0001\nschema_version: 3\nfiles:\n=======\n", merged)
        self.assertEqual(merged.count("<<<<<<< "), 1)


@unittest.skipUnless(all(run_git(ROOT, "cat-file", "-e", f"{sha}^{{commit}}").returncode == 0
                         for sha in (MAIN_477, SEAT_457)), "this clone doesn't have the 477/457 commits")
class RealMergeTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / "temp").mkdir(exist_ok=True)
        work = tempfile.TemporaryDirectory(prefix="merge-trace-map-", dir=ROOT / "temp")
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        source = run_git(ROOT, "rev-parse", "--path-format=absolute", "--git-common-dir")
        self.assertEqual(source.returncode, 0, source.stderr)
        objects = source.stdout.strip()
        for args in (("init", "-q", "-b", "main"), ("config", "user.name", "Merge tests"),
                     ("config", "user.email", "merge-tests@example.invalid"), ("config", "core.autocrlf", "false")):
            self.assertEqual(run_git(self.root, *args).returncode, 0)
        # Borrow this clone's objects instead of copying them.
        (self.root / ".git/objects/info/alternates").write_text(f"{objects}/objects\n", encoding="utf-8", newline="\n")
        self.assertEqual((self.root / ".git/objects/info/alternates").read_bytes(),
                         f"{objects}/objects\n".encode("utf-8"))
        use_driver(self.root)

    def show(self, revision):
        return entries(run_git(self.root, "show", f"{revision}:{MAP}").stdout)

    def test_main_after_477_and_ticket_457_merge_cleanly_in_the_map(self):
        for args in (("update-ref", "refs/heads/main", MAIN_477), ("reset", "-q", "--hard", "main")):
            result = run_git(self.root, *args)
            self.assertEqual(result.returncode, 0, result.stderr)
        merge = run_git(self.root, "merge", "--no-edit", SEAT_457)
        unmerged = run_git(self.root, "diff", "--name-only", "--diff-filter=U").stdout.splitlines()
        self.assertNotIn(MAP, unmerged, merge.stdout + merge.stderr)
        merged_text = (self.root / MAP).read_text(encoding="utf-8")
        self.assertFalse(has_markers(merged_text))
        merged = entries(merged_text)
        fork = run_git(self.root, "merge-base", MAIN_477, SEAT_457).stdout.strip()
        old, ours, theirs = self.show(fork), self.show(MAIN_477), self.show(SEAT_457)
        self.assertEqual(set(merged), (set(ours) | set(theirs)) - {p for p in old if p not in ours or p not in theirs})
        for path, entry in merged.items():
            if ours.get(path) == old.get(path):
                self.assertEqual(entry, theirs[path], path)
            elif theirs.get(path) == old.get(path):
                self.assertEqual(entry, ours[path], path)
            else:  # lib.rs: both remapped it; 477's references stay and the hash waits for the refresh
                self.assertEqual(path, "crates/capsule-compiler/src/lib.rs")
                self.assertEqual(entry, {**ours[path], "reviewed_sha256": None})


class DriverNewlineTests(unittest.TestCase):
    def test_cli_preserves_untouched_lf_and_crlf_bytes(self):
        (ROOT / "temp").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="merge-trace-newlines-", dir=ROOT / "temp") as directory:
            paths = [Path(directory) / name for name in ("base", "ours", "theirs")]
            for newline in ("\n", "\r\n"):
                with self.subTest(newline=repr(newline)):
                    original = "schema_version: 1\nfiles:\n- path: café.txt\n  reason: " + "keep this spacing " * 9 + "\n"
                    added = "- path: next.txt\n  reason: Added on one side.\n"
                    before = original.replace("\n", newline).encode("utf-8")
                    expected = before + added.replace("\n", newline).encode("utf-8")
                    for path, content in zip(paths, (before, before, expected)):
                        path.write_bytes(content)
                    result = subprocess.run([sys.executable, "-B", str(SCRIPT), *map(str, paths)],
                                            capture_output=True, creationflags=trace.HIDDEN)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(paths[1].read_bytes(), expected)


if __name__ == "__main__":
    unittest.main()
