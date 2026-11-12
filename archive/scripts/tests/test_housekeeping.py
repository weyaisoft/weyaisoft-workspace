# trace: BRN-0005 REQ-0005 ARC-0005 IMP-0005 TST-0005
# trace: BRN-0006 REQ-0006 ARC-0006 IMP-0006 TST-0006
"""Behaviour of scripts/housekeeping.py on throwaway folders and Git repositories under temp/."""
from __future__ import annotations

from contextlib import redirect_stderr, redirect_stdout
from datetime import date
import errno
import io
import json
import ntpath
import os
from pathlib import Path, PureWindowsPath
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import housekeeping as hk
from git_test_support import isolate_git_environment

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
DAY = 86400


def age(path, days):
    """Set a file's and its folder's times to `days` ago."""
    when = time.time() - days * DAY
    for p in [path, *Path(path).rglob("*")] if Path(path).is_dir() else [path]:
        os.utime(p, (when, when))


def native(path):
    """path as the OS takes it past 260 characters: Windows needs the \\\\?\\ prefix."""
    return "\\\\?\\" + str(Path(path).resolve()) if os.name == "nt" else str(path)


def tree(path):
    """Every file under path (or path itself, as "."): relative POSIX name -> bytes, read past 260 characters too."""
    top = native(path)
    if os.path.isfile(top):
        with open(top, "rb") as handle:
            return {".": handle.read()}
    found = {}
    for folder, _, names in os.walk(top):
        for name in names:
            with open(os.path.join(folder, name), "rb") as handle:
                found[os.path.relpath(os.path.join(folder, name), top).replace(os.sep, "/")] = handle.read()
    return found


def other_drive(path):
    """A path on another drive (Windows) or file system (elsewhere) than path, or None. Nothing is written there."""
    if os.name == "nt":
        drive = PureWindowsPath(str(Path(path).resolve())).drive.lower()
        return next((f"{letter}:\\elsewhere" for letter in "CZ" if f"{letter}:".lower() != drive), None)
    device = os.stat(path).st_dev
    return next((p for p in ("/proc", "/sys", "/dev/shm", "/run") if os.path.isdir(p) and os.stat(p).st_dev != device),
                None)


def same_drive(path, root):
    if os.name == "nt":
        return PureWindowsPath(str(path)).drive.lower() == PureWindowsPath(str(Path(root).resolve())).drive.lower()
    existing = Path(path)
    while not existing.exists():  # the quarantine may not exist yet; its nearest folder tells the file system
        existing = existing.parent
    return os.stat(existing).st_dev == os.stat(root).st_dev


def crossing_drives():
    """Every rename fails as it does between drives, so a move has to copy."""
    def refuse(src, dst, *args, **kwargs):
        raise OSError(errno.EXDEV, "Invalid cross-device link (simulated)", str(src))
    return patch.multiple(os, rename=refuse, replace=refuse)


def failing_copy(after):
    """Fail at housekeeping's copy calls, including copytree's files, regardless of the OS copy backend."""
    real, calls = hk.copy_path, []

    def copy(src, dst, *args, **kwargs):
        if os.path.isdir(src) and not os.path.islink(src):
            return real(src, dst, *args, **kwargs)
        calls.append(src)
        if len(calls) > after:
            with open(dst, "wb") as handle:
                handle.write(b"part")
            raise OSError(errno.ENOSPC, "No space left on device (simulated)", str(dst))
        return real(src, dst, *args, **kwargs)

    return patch.object(hk, "copy_path", side_effect=copy)


class HousekeepingTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / "temp").mkdir(exist_ok=True)
        self._tmp = tempfile.TemporaryDirectory(dir=ROOT / "temp")
        self.root = Path(self._tmp.name) / "repo"
        self.temp = self.root / "temp"
        self.temp.mkdir(parents=True)
        (self.temp / "README.md").write_text("scratch\n", encoding="utf-8")
        self.quarantine = Path(self._tmp.name) / "quarantine"

    def tearDown(self):
        self._tmp.cleanup()

    def git(self, *args, cwd=None):
        result = subprocess.run(["git", "-C", str(cwd or self.root), *args], capture_output=True, text=True,
                                creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def make(self, name, days, folder=True):
        path = self.temp / name
        if folder:
            path.mkdir()
            (path / "out.txt").write_text("x" * 100, encoding="utf-8")
        else:
            path.write_text("x", encoding="utf-8")
        age(path, days)
        return path

    def statuses(self):
        return {row["name"]: row["status"] for row in hk.classify_temp(self.root, stale_days=7)}

    def test_classifies_temp_entries_by_claim_reference_and_age(self):
        self.make("old-scratch", 30)
        self.make("new-scratch", 1)
        self.make("tool-env", 60)
        self.make("evidence", 60)
        self.make("lapsed", 60)
        (self.root / "changelog.yaml").write_text("evidence: temp/evidence/out.txt\n", encoding="utf-8")
        hk.claim(self.root, "temp/tool-env", always=True, reason="validation environment")
        hk.claim(self.root, "temp/lapsed", until="2020-01-01", reason="finished experiment")
        self.assertEqual(self.statuses(), {
            "temp/README.md": "protected", "temp/retention.json": "protected", "temp/evidence": "referenced",
            "temp/lapsed": "expired", "temp/new-scratch": "fresh", "temp/old-scratch": "stale",
            "temp/tool-env": "claimed"})

    def test_a_reference_must_name_the_whole_entry(self):
        self.make("run", 30)
        (self.root / "memory.yaml").write_text("see temp/runs-old and temp/run.bak\n", encoding="utf-8")
        self.assertEqual(self.statuses()["temp/run"], "stale")

    def test_claim_refuses_bad_input(self):
        self.make("thing", 1)
        with self.assertRaises(SystemExit):
            hk.claim(self.root, "temp/thing", always=True)  # no reason
        with self.assertRaises(SystemExit):
            hk.claim(self.root, "temp/thing", until="2030-01-01", always=True, reason="both")
        with self.assertRaises(SystemExit):
            hk.claim(self.root, "temp/missing", always=True, reason="nothing there")
        with self.assertRaises(ValueError):
            hk.claim(self.root, "temp/thing", until="next week", reason="not a date")
        hk.claim(self.root, "temp/thing", until="2030-01-01", reason="kept for the pilot")
        saved = json.loads((self.temp / "retention.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["entries"]["thing"], {"until": "2030-01-01", "reason": "kept for the pilot"})

    def test_apply_temp_moves_only_stale_and_expired_entries(self):
        self.make("old-scratch", 30)
        self.make("new-scratch", 1)
        self.make("evidence", 60)
        self.make("lapsed.out", 60, folder=False)
        (self.root / "PRD").mkdir()
        (self.root / "PRD" / "implementation.yaml").write_text("path: temp/evidence\n", encoding="utf-8")
        hk.claim(self.root, "temp/lapsed.out", until="2020-01-01", reason="finished")
        report = {"temp": hk.classify_temp(self.root, 7)}
        done = hk.apply(self.root, report, {"temp"}, quarantine=self.quarantine)
        self.assertEqual(len(done), 2, done)
        self.assertFalse((self.temp / "old-scratch").exists())
        self.assertFalse((self.temp / "lapsed.out").exists())
        for kept in ("new-scratch", "evidence", "README.md", "retention.json"):
            self.assertTrue((self.temp / kept).exists(), kept)
        day = next(self.quarantine.iterdir())
        self.assertEqual(sorted(p.name for p in day.iterdir()), ["lapsed.out", hk.MANIFEST, "old-scratch"])
        logged = [json.loads(line) for line in (day / hk.MANIFEST).read_text(encoding="utf-8").splitlines()]
        self.assertEqual({Path(e["from"]).name for e in logged}, {"lapsed.out", "old-scratch"})

    def test_report_alone_changes_nothing(self):
        self.make("old-scratch", 30)
        before = sorted(p.name for p in self.temp.iterdir())
        report = hk.gather(self.root, 7, temp_dir=self._tmp.name, processes=False)
        self.assertEqual(report["processes"], None)
        self.assertEqual(sorted(p.name for p in self.temp.iterdir()), before)

    def test_git_deletes_only_merged_branches_and_keeps_fixtures(self):
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Housekeeping tests")
        self.git("config", "user.email", "housekeeping-tests@example.invalid")
        (self.root / "a.txt").write_text("a\n", encoding="utf-8")
        self.git("add", "a.txt")
        self.git("commit", "-q", "-m", "a")
        self.git("branch", "done-work")
        self.git("branch", "eval/fixture")
        self.git("switch", "-q", "-c", "open-work")
        (self.root / "b.txt").write_text("b\n", encoding="utf-8")
        self.git("add", "b.txt")
        self.git("commit", "-q", "-m", "b")
        self.git("switch", "-q", "main")
        report = {"git": hk.classify_git(self.root)}
        statuses = {b["name"]: b["status"] for b in report["git"]["branches"]}
        self.assertEqual(statuses, {"main": "keep", "done-work": "merged", "eval/fixture": "keep", "open-work": "keep"})
        hk.apply(self.root, report, {"git"}, quarantine=self.quarantine)
        self.assertEqual(set(self.git("branch", "--format=%(refname:short)").split()),
                         {"main", "eval/fixture", "open-work"})

    def repo_with_worktree(self, entry, days, merged=True):
        """A repository with a worktree at temp/<entry>/wt on branch wt-branch, aged `days`."""
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Housekeeping tests")
        self.git("config", "user.email", "housekeeping-tests@example.invalid")
        (self.root / ".gitignore").write_text("temp/\n*.log\n", encoding="utf-8")
        self.git("add", ".gitignore")
        self.git("commit", "-q", "-m", "a")
        wt = self.temp / entry / "wt"
        wt.parent.mkdir()
        self.git("worktree", "add", "-q", "-b", "wt-branch", str(wt))
        if not merged:
            (wt / "spike.txt").write_text("spike\n", encoding="utf-8")
            self.git("add", "spike.txt", cwd=wt)
            self.git("commit", "-q", "-m", "spike", cwd=wt)
        (wt / "run.log").write_text("ignored output\n", encoding="utf-8")
        age(self.temp / entry, days)
        return wt

    def test_worktree_removable_only_when_its_temp_entry_is_stale_or_expired(self):
        wt = self.repo_with_worktree("runs", 30)
        rows = {Path(w["path"]).resolve(): w["status"] for w in hk.classify_git(self.root)["worktrees"]}
        self.assertEqual(rows[wt.resolve()], "removable")
        hk.claim(self.root, "temp/runs", until="2099-01-01", reason="still comparing runs")
        rows = {Path(w["path"]).resolve(): w["status"] for w in hk.classify_git(self.root)["worktrees"]}
        self.assertEqual(rows[wt.resolve()], "keep")

    def test_apply_git_quarantines_the_worktree_with_its_ignored_files_then_deletes_its_branch(self):
        wt = self.repo_with_worktree("runs", 30)
        report = hk.gather(self.root, 7, temp_dir=self._tmp.name, processes=False, quarantine=self.quarantine)
        self.assertEqual(report["git"]["branches"][-1], {"name": "wt-branch", "status": "merged",
                                                         "reason": "already in main"})
        done = hk.apply(self.root, report, {"git"}, quarantine=self.quarantine)
        self.assertFalse(wt.exists(), done)
        self.assertEqual(self.git("worktree", "list", "--porcelain").count("worktree "), 1)
        self.assertNotIn("wt-branch", self.git("branch", "--format=%(refname:short)").split())
        day = next(self.quarantine.iterdir())
        self.assertEqual((day / "wt" / "run.log").read_text(encoding="utf-8"), "ignored output\n")

    def test_temp_entry_holding_a_worktree_with_work_is_kept(self):
        wt = self.repo_with_worktree("spike", 30, merged=False)
        report = hk.gather(self.root, 7, temp_dir=self._tmp.name, processes=False, quarantine=self.quarantine)
        row = next(r for r in report["temp"] if r["name"] == "temp/spike")
        self.assertEqual((row["status"], row["retention"]), ("worktree", "stale"))
        self.assertEqual(report["git"]["worktrees"][0]["status"], "keep")
        hk.apply(self.root, report, {"temp", "git"}, quarantine=self.quarantine)
        self.assertTrue((wt / "spike.txt").exists())
        self.assertIn("wt-branch", self.git("branch", "--format=%(refname:short)").split())

    def test_untracked_files_keep_a_worktree_whatever_the_status_setting(self):
        wt = self.repo_with_worktree("runs", 30)
        self.git("config", "status.showUntrackedFiles", "no")
        (wt / "unfinished.py").write_text("work in progress\n", encoding="utf-8")
        age(self.temp / "runs", 30)
        row = {Path(w["path"]).resolve(): w for w in hk.classify_git(self.root)["worktrees"]}[wt.resolve()]
        self.assertEqual(row["status"], "keep")
        self.assertIn("untracked", row["reason"])

    def test_detached_worktree_is_kept_while_its_commit_is_unmerged(self):
        self.repo_with_worktree("runs", 30)  # sets up the repository; this test adds its own detached worktree
        wt = self.temp / "detached" / "wt"
        wt.parent.mkdir()
        self.git("worktree", "add", "-q", "--detach", str(wt), "main")
        age(self.temp / "detached", 30)
        rows = lambda: {Path(w["path"]).resolve(): w for w in hk.classify_git(self.root)["worktrees"]}
        self.assertEqual(rows()[wt.resolve()]["status"], "removable")  # detached at a commit already in main
        (wt / "only-here.txt").write_text("x\n", encoding="utf-8")
        self.git("add", "only-here.txt", cwd=wt)
        self.git("commit", "-q", "-m", "only on the detached HEAD", cwd=wt)
        age(self.temp / "detached", 30)
        row = rows()[wt.resolve()]
        self.assertEqual((row["status"], row["branch"]), ("keep", None))
        self.assertIn("detached HEAD", row["reason"])

    def test_a_merged_worktree_inside_a_removable_one_moves_with_it(self):
        parent = self.repo_with_worktree("runs", 30)
        child = parent / "temp" / "child"  # inside the parent's ignored temp/, so the parent stays clean
        self.git("worktree", "add", "-q", "--detach", str(child), "main")
        age(self.temp / "runs", 30)
        rows = lambda: {Path(w["path"]).resolve(): w for w in hk.classify_git(self.root)["worktrees"]}
        self.assertEqual({rows()[p.resolve()]["status"] for p in (parent, child)}, {"removable"})
        hk.apply(self.root, {"git": hk.classify_git(self.root)}, {"git"}, quarantine=self.quarantine)
        self.assertFalse(parent.exists())  # the merged child went with its parent, without an error

    def test_a_worktree_holding_an_unmerged_worktree_is_kept(self):
        parent = self.repo_with_worktree("runs", 30)
        child = parent / "temp" / "child"
        self.git("worktree", "add", "-q", "--detach", str(child), "main")
        (child / "only-here.txt").write_text("x\n", encoding="utf-8")
        self.git("add", "only-here.txt", cwd=child)
        self.git("commit", "-q", "-m", "only on the nested detached HEAD", cwd=child)
        age(self.temp / "runs", 30)
        report = {"git": hk.classify_git(self.root)}
        rows = {Path(w["path"]).resolve(): w for w in report["git"]["worktrees"]}
        self.assertEqual(rows[child.resolve()]["status"], "keep")
        self.assertEqual(rows[parent.resolve()]["status"], "keep")
        self.assertIn("holds kept worktree", rows[parent.resolve()]["reason"])
        hk.apply(self.root, report, {"git"}, quarantine=self.quarantine)
        self.assertTrue((child / "only-here.txt").exists())

    def test_purge_deletes_only_quarantine_older_than_the_grace_period(self):
        for name in ("2020-01-01", date.today().isoformat(), "not-a-date"):
            (self.quarantine / name).mkdir(parents=True)
            (self.quarantine / name / "x.txt").write_text("x", encoding="utf-8")
        rows = hk.classify_quarantine(self.quarantine, purge_days=14)
        self.assertEqual({Path(r["path"]).name: r["status"] for r in rows},
                         {"2020-01-01": "purgeable", date.today().isoformat(): "held"})
        hk.apply(self.root, {"quarantine": rows}, {"purge"}, quarantine=self.quarantine)
        self.assertEqual(sorted(p.name for p in self.quarantine.iterdir()), sorted([date.today().isoformat(), "not-a-date"]))

    def test_sessions_older_than_the_limit_are_stale(self):
        base = hk.session_base(self.root, temp_dir=self._tmp.name)
        for name, days in (("old-session", 20), ("live-session", 0)):
            (base / name / "tasks").mkdir(parents=True)
            (base / name / "tasks" / "t.output").write_text("{}", encoding="utf-8")
            age(base / name, days)
        rows = {Path(r["path"]).name: r["status"] for r in hk.classify_sessions(self.root, 7, temp_dir=self._tmp.name)}
        self.assertEqual(rows, {"old-session": "stale", "live-session": "active"})


class QuarantineTests(unittest.TestCase):
    """Where removals go by default, and moves that would cross drives (memory: housekeeping_cross_drive_quarantine)."""
    setUp = HousekeepingTests.setUp

    def tearDown(self):
        shutil.rmtree(native(self._tmp.name), ignore_errors=True)  # deep fixtures defeat a plain rmtree on Windows
        self._tmp.cleanup()

    def elsewhere(self):
        """Point %LOCALAPPDATA% and the home folder at another drive, so a default that follows them leaves the project's."""
        other = other_drive(self.root)
        if other is None:
            self.skipTest("no other drive or file system to point %LOCALAPPDATA% at")
        return patch.dict(os.environ, {"LOCALAPPDATA": other, "HOME": other, "USERPROFILE": other})

    def deep_folder(self, name):
        """temp/<name> holding files whose quarantined paths run past 260 characters; returns its files."""
        depth = Path(*["d" * 40] * 8)
        destination = self.quarantine.resolve() / date.today().isoformat() / name / depth / "deep.txt"
        self.assertGreater(len(str(destination)), 260)
        source = self.temp / name
        try:
            os.makedirs(native(source / depth))
            for relative in (Path("top.txt"), Path(*depth.parts[:4]) / "middle.txt", depth / "deep.txt"):
                with open(native(source / relative), "w", encoding="utf-8", newline="\n") as handle:
                    handle.write(f"{relative.as_posix()}\n")
        except OSError as exc:
            self.skipTest(f"this OS can't make a {len(str(source / depth / 'deep.txt'))}-character path: {exc}")
        return tree(source)

    def stale(self, name):
        return {"temp": [{"name": f"temp/{name}", "path": str(self.temp / name), "status": "stale"}]}

    def test_default_quarantine_is_on_the_projects_drive_outside_the_project(self):
        with self.elsewhere():
            default = Path(hk.quarantine_base(self.root))
        self.assertTrue(default.is_absolute(), default)
        self.assertTrue(same_drive(default, self.root), f"{default} is not on {self.root}'s drive")
        self.assertNotIn(self.root.resolve(), [default.resolve(), *default.resolve().parents])
        self.assertEqual((default.parent.name, default.name), (".housekeeping", hk.slug(self.root)))
        if os.name == "nt":  # the place the 2026-10-30 rerun used: D:/.housekeeping/D--Projects-Capsuleer
            drive = PureWindowsPath(str(self.root.resolve())).drive
            self.assertEqual(PureWindowsPath(default), PureWindowsPath(f"{drive}\\.housekeeping\\{hk.slug(self.root)}"))

    def test_help_docstring_and_skill_give_the_new_default(self):
        result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/housekeeping.py"), "--help"],
                                capture_output=True, text=True, encoding="utf-8", creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        for name, text in (("--help", result.stdout), ("docstring", hk.__doc__)):
            self.assertIn(".housekeeping", text, name)
            self.assertNotIn("%LOCALAPPDATA%", text, name)
        self.assertIn("--quarantine", result.stdout)  # still there to choose another place

    def test_default_quarantine_moves_a_deep_folder_by_rename(self):
        with self.elsewhere():
            default = hk.quarantine_base(self.root)
        self.assertTrue(same_drive(default, self.root), f"{default} is not on {self.root}'s drive")
        # The default sits at the drive's root, outside these tmp folders; a quarantine in them is on the same drive,
        # so the move takes the default's path: a rename, never a copy.
        self.assertTrue(same_drive(self.quarantine.parent, self.root))
        files = self.deep_folder("npm-cache")
        copied = AssertionError("a move on one drive copied instead of renaming")
        with patch.object(hk, "copy_path", side_effect=copied):
            done = hk.apply(self.root, self.stale("npm-cache"), {"temp"}, quarantine=self.quarantine)
        moved = self.quarantine / date.today().isoformat() / "npm-cache"
        self.assertEqual(done, [f"temp: temp/npm-cache -> {moved}"])
        self.assertFalse(os.path.exists(native(self.temp / "npm-cache")))
        self.assertEqual(tree(moved), files)

    def test_cross_drive_move_copies_a_deep_folder_whole(self):
        files = self.deep_folder("npm-cache")
        with crossing_drives():
            hk.apply(self.root, self.stale("npm-cache"), {"temp"}, quarantine=self.quarantine)
        self.assertFalse(os.path.exists(native(self.temp / "npm-cache")))
        self.assertEqual(tree(self.quarantine / date.today().isoformat() / "npm-cache"), files)

    def test_copy_failure_injection_works_when_the_backend_bypasses_copyfile(self):
        # Model Python 3.14's Windows CopyFile2 backend without requiring Windows for this regression.
        real_copy = hk.copy_path

        def accelerated_copy(src, dst, **kwargs):
            if os.path.isdir(src) and not os.path.islink(src):
                return real_copy(src, dst, **kwargs)
            with open(src, "rb") as source, open(dst, "wb") as target:
                target.write(source.read())
            return dst

        for folder in (False, True):
            with self.subTest(folder=folder):
                source = self.temp / ("cache" if folder else "single.log")
                if folder:
                    source.mkdir()
                    (source / "a.txt").write_bytes(b"first file")
                    (source / "b.txt").write_bytes(b"second file")
                else:
                    source.write_bytes(b"source remains")
                before = tree(source)
                with patch.object(hk, "copy_path", side_effect=accelerated_copy), crossing_drives(), \
                        failing_copy(1 if folder else 0), self.assertRaises(OSError):
                    hk.remove(source, self.quarantine)
                self.assertEqual(tree(source), before)
                self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])

    def test_failed_cross_drive_copy_leaves_no_partial_copy_and_the_source_untouched(self):
        day = self.quarantine / date.today().isoformat()
        (day / "cache").mkdir(parents=True)  # an earlier removal of the same name, which must survive
        (day / "cache" / "earlier.txt").write_bytes(b"earlier\n")
        logged = json.dumps({"from": "earlier", "to": str(day / "cache"), "at": "2026-10-30T09:00:00"}) + "\n"
        (day / hk.MANIFEST).write_text(logged, encoding="utf-8")
        (self.temp / "cache" / "nested").mkdir(parents=True)
        for relative in ("a.txt", "nested/b.txt", "nested/c.txt"):
            (self.temp / "cache" / relative).write_bytes((f"{relative}\n" * 50).encode("utf-8"))
        (self.temp / "single.log").write_bytes(b"log line\n" * 50)
        for name, after in (("cache", 1), ("single.log", 0)):
            with self.subTest(name):
                source = self.temp / name
                before = tree(source)
                with crossing_drives(), failing_copy(after), self.assertRaises(OSError) as raised:
                    hk.remove(source, self.quarantine)
                self.assertIn(str(source), str(raised.exception))  # the report names what wasn't quarantined
                self.assertEqual(tree(source), before)
                self.assertEqual(sorted(p.name for p in day.iterdir()), ["cache", hk.MANIFEST])
                self.assertEqual(tree(day / "cache"), {"earlier.txt": b"earlier\n"})
                self.assertEqual((day / hk.MANIFEST).read_text(encoding="utf-8"), logged)  # no record of a move

    def test_failed_copy_byte_fixtures_survive_windows_text_newlines(self):
        write_text = Path.write_text

        def windows_text(path, text, *args, **kwargs):
            kwargs.setdefault("newline", "\r\n")
            return write_text(path, text, *args, **kwargs)

        with patch.object(Path, "write_text", windows_text):
            self.test_failed_cross_drive_copy_leaves_no_partial_copy_and_the_source_untouched()
        log = self.quarantine / date.today().isoformat() / hk.MANIFEST
        self.assertIn(b"\r\n", log.read_bytes(), "the regression must exercise Windows text newline translation")

    def test_windows_long_paths_cover_drive_unc_and_already_prefixed_paths(self):
        # Exercise Windows spelling on Linux too; no Windows filesystem calls are made here.
        paths = [(r"D:\quarantine\cache", r"\\?\D:\quarantine\cache"),
                 (r"\\server\share\quarantine\cache", r"\\?\UNC\server\share\quarantine\cache"),
                 (r"\\?\D:\quarantine\cache", r"\\?\D:\quarantine\cache"),
                 (r"\\?\UNC\server\share\cache", r"\\?\UNC\server\share\cache")]
        with patch.object(hk, "os", SimpleNamespace(name="nt", path=ntpath)):
            for path, expected in paths:
                with self.subTest(path=path):
                    self.assertEqual(hk.long_path(path), expected)

    @unittest.skipIf(os.name == "nt", "POSIX directory permissions are not Windows read-only attributes")
    def test_failed_cross_drive_copy_cleans_read_only_directories_and_preserves_source_modes(self):
        source = self.temp / "cache"
        nested = source / "read-only" / "nested"
        nested.mkdir(parents=True)
        (nested / "kept.txt").write_bytes(b"source remains")
        outside = self.temp / "kept-outside"
        outside.mkdir()
        (outside / "kept.txt").write_bytes(b"outside remains")
        outside.chmod(0o555)
        (nested / "outside-link").symlink_to(outside, target_is_directory=True)
        for folder in (nested, nested.parent, source):
            folder.chmod(0o555)
        before = tree(source)
        modes = {p: stat.S_IMODE(p.stat().st_mode) for p in (source, nested.parent, nested)}
        real_copy = hk.copy_path

        def late_failure(src, dst, *args, **kwargs):
            result = real_copy(src, dst, *args, **kwargs)
            if Path(src) == source:
                raise OSError(errno.ENOSPC, "late copy failure", str(dst))
            return result

        with crossing_drives(), patch.object(hk, "copy_path", side_effect=late_failure), \
                self.assertRaises(OSError) as raised:
            hk.remove(source, self.quarantine)
        self.assertIn(str(source), str(raised.exception))
        self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])
        self.assertEqual(tree(source), before)
        self.assertEqual({p: stat.S_IMODE(p.stat().st_mode) for p in modes}, modes)
        self.assertEqual(stat.S_IMODE(outside.stat().st_mode), 0o555)
        self.assertEqual(tree(outside), {"kept.txt": b"outside remains"})

    @unittest.skipIf(os.name == "nt", "POSIX traversal permissions are not represented by Windows chmod")
    def test_failed_cross_drive_copy_cleans_directories_without_traversal_permissions(self):
        source = self.temp / "cache"
        (source / "nested").mkdir(parents=True)
        (source / "nested" / "kept.txt").write_bytes(b"source remains")
        before = tree(source)
        real_copy = hk.copy_path
        for mode in (0o400, 0):
            with self.subTest(mode=oct(mode)):
                def late_failure(src, dst, *args, **kwargs):
                    result = real_copy(src, dst, *args, **kwargs)
                    if Path(src) == source:
                        (Path(dst) / "nested").chmod(mode)
                        raise OSError(errno.EACCES, "late metadata failure", str(dst))
                    return result

                with crossing_drives(), patch.object(hk, "copy_path", side_effect=late_failure), \
                        self.assertRaises(OSError):
                    hk.remove(source, self.quarantine)
                self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])
                self.assertEqual(tree(source), before)

    def test_cross_drive_move_deletes_read_only_source_files_and_directories(self):
        for folder in (False, True):
            with self.subTest(folder=folder):
                source = self.temp / ("cache" if folder else "single.log")
                if folder:
                    (source / "nested").mkdir(parents=True)
                    item = source / "nested" / "kept.txt"
                else:
                    item = source
                item.write_bytes(b"whole copy")
                item.chmod(stat.S_IRUSR)
                if folder:
                    for directory in (item.parent, source):
                        directory.chmod(stat.S_IRUSR | stat.S_IXUSR)
                with crossing_drives():
                    moved = hk.remove(source, self.quarantine)
                self.assertFalse(source.exists())
                expected = {"nested/kept.txt" if folder else ".": b"whole copy"}
                self.assertEqual(tree(moved), expected)

    def test_failed_cross_drive_file_copy_cleans_read_only_output(self):
        source = self.temp / "single.log"
        source.write_bytes(b"source remains")
        source.chmod(stat.S_IRUSR)
        mode = stat.S_IMODE(source.stat().st_mode)
        unlink = os.unlink

        def refuse_read_only(path, *args, **kwargs):
            # Reproduce Windows' read-only-file refusal on POSIX too.
            if not os.stat(path).st_mode & stat.S_IWUSR:
                raise PermissionError(errno.EACCES, "read-only file", str(path))
            return unlink(path, *args, **kwargs)

        def late_failure(src, dst, **kwargs):
            Path(dst).write_bytes(b"part")
            Path(dst).chmod(stat.S_IRUSR)
            raise OSError(errno.ENOSPC, "late copy failure", str(dst))

        with crossing_drives(), patch.object(hk, "copy_path", side_effect=late_failure), \
                patch.object(os, "unlink", side_effect=refuse_read_only), self.assertRaises(OSError):
            hk.remove(source, self.quarantine)
        self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])
        self.assertEqual(source.read_bytes(), b"source remains")
        self.assertEqual(stat.S_IMODE(source.stat().st_mode), mode)

    @unittest.skipIf(os.name == "nt", "uses a POSIX symlink to simulate a Windows directory junction")
    def test_windows_cleanup_does_not_change_a_directory_junctions_target(self):
        source = self.temp / "cache"
        source.mkdir()
        outside = self.temp / "kept-outside"
        outside.mkdir()
        (outside / "kept.txt").write_bytes(b"outside remains")
        outside.chmod(0o555)
        (source / "junction").symlink_to(outside, target_is_directory=True)
        # Windows junctions look like directories rather than symlinks to os.path.islink. Let the real rmtree
        # remove the simulated link without following it, as Windows rmtree does for a junction.
        paths = SimpleNamespace(isdir=os.path.isdir, islink=lambda path: False, join=os.path.join)
        windows = SimpleNamespace(name="nt", path=paths, stat=os.stat, chmod=os.chmod, walk=os.walk)
        with patch.object(hk, "os", windows):
            hk.delete(str(source))
        self.assertFalse(source.exists())
        self.assertEqual(stat.S_IMODE(outside.stat().st_mode), 0o555)
        self.assertEqual(tree(outside), {"kept.txt": b"outside remains"})

    def test_quarantine_directory_itself_can_have_a_long_path(self):
        self.quarantine = self.quarantine / Path(*["q" * 40] * 8)
        files = self.deep_folder("npm-cache")
        with crossing_drives():
            hk.remove(self.temp / "npm-cache", self.quarantine)
        day = self.quarantine / date.today().isoformat()
        self.assertEqual(tree(day / "npm-cache"), files)
        self.assertFalse(os.path.exists(native(self.temp / "npm-cache")))
        with open(native(day / hk.MANIFEST), encoding="utf-8") as handle:
            self.assertEqual(json.loads(handle.readline())["to"], str(day / "npm-cache"))

    def test_a_dangling_quarantine_link_is_not_overwritten(self):
        day = self.quarantine / date.today().isoformat()
        day.mkdir(parents=True)
        earlier = day / "cache"
        try:
            earlier.symlink_to("missing-earlier-target")
        except (OSError, NotImplementedError) as exc:
            if getattr(exc, "winerror", None) == 1314:
                self.skipTest("Windows symlink privilege is unavailable (WinError 1314)")
            self.skipTest(f"this OS can't create a symlink: {exc}")
        source = self.temp / "cache"
        source.write_bytes(b"new contents")
        moved = hk.remove(source, self.quarantine)
        self.assertTrue(earlier.is_symlink())
        self.assertEqual(os.readlink(earlier), "missing-earlier-target")
        self.assertEqual(Path(moved), day / "cache.1")
        self.assertEqual(Path(moved).read_bytes(), b"new contents")

    def test_non_cross_drive_rename_error_is_reported_without_copying(self):
        source = self.temp / "cache"
        source.write_bytes(b"source remains")
        with patch.object(os, "rename", side_effect=PermissionError(errno.EACCES, "denied")), \
                patch.object(hk, "copy_path") as copy, self.assertRaises(OSError) as raised:
            hk.remove(source, self.quarantine)
        copy.assert_not_called()
        self.assertIn(str(source), str(raised.exception))
        self.assertEqual(source.read_bytes(), b"source remains")
        self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])

    def test_interrupted_copy_removes_partial_output_and_preserves_source(self):
        source = self.temp / "cache"
        source.write_bytes(b"source remains")

        def interrupt(src, dst, **kwargs):
            Path(dst).write_bytes(b"part")
            raise KeyboardInterrupt()

        with crossing_drives(), patch.object(hk, "copy_path", side_effect=interrupt), self.assertRaises(KeyboardInterrupt):
            hk.remove(source, self.quarantine)
        self.assertEqual(source.read_bytes(), b"source remains")
        self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])

    def test_cli_reports_a_failed_copy_and_returns_failure(self):
        source = self.temp / "cache"
        source.write_bytes(b"source remains")
        output, errors = io.StringIO(), io.StringIO()
        with patch.object(hk, "gather", return_value=self.stale("cache")), crossing_drives(), failing_copy(0), \
                redirect_stdout(output), redirect_stderr(errors):
            result = hk.main(["--root", str(self.root), "--quarantine", str(self.quarantine), "--apply", "temp", "--json"])
        self.assertEqual(result, 1)
        self.assertIn(str(source), errors.getvalue())
        self.assertIn("housekeeping:", errors.getvalue())
        self.assertEqual(source.read_bytes(), b"source remains")
        self.assertEqual(list((self.quarantine / date.today().isoformat()).iterdir()), [])


class ProcessTests(unittest.TestCase):
    ROOT = Path("D:/Projects/Capsuleer")

    def procs(self):
        return [
            {"ProcessId": 1, "ParentProcessId": 0, "Name": "explorer.exe", "CommandLine": "explorer"},
            {"ProcessId": 10, "ParentProcessId": 1, "Name": "python.exe",
             "CommandLine": r"python D:\Projects\Capsuleer\scripts\validate_traceability.py"},
            {"ProcessId": 11, "ParentProcessId": 999, "Name": "python.exe",
             "CommandLine": 'python -c "from multiprocessing.spawn import spawn_main; spawn_main(parent_pid=999, pipe_handle=4)"'},
            {"ProcessId": 12, "ParentProcessId": 998, "Name": "python3.exe",
             "CommandLine": r"C:\Users\x\AppData\Local\Microsoft\WindowsApps\python3.exe -"},
            {"ProcessId": 13, "ParentProcessId": 997, "Name": "pythonw.exe",
             "CommandLine": r"pythonw E:\Projects\InterChat\workers.py --base http://127.0.0.1:3212"},
            {"ProcessId": 14, "ParentProcessId": 1, "Name": "node.exe", "CommandLine": r"node D:\Projects\Other\serve.mjs"},
            {"ProcessId": 15, "ParentProcessId": 996, "Name": "python.exe",
             "CommandLine": r"python D:\Projects\Capsuleer\temp\hung.py -"},
            {"ProcessId": 16, "ParentProcessId": 1, "Name": "python.exe",
             "CommandLine": 'python -c "from multiprocessing.spawn import spawn_main; spawn_main(parent_pid=1, pipe_handle=4)"'},
        ]

    def test_separates_abandoned_ours_running_and_detached(self):
        rows, detached = hk.classify_processes(self.procs(), self.ROOT, skip={15})
        by_pid = {r["pid"]: r for r in rows}
        self.assertEqual(by_pid[10]["status"], "running")
        self.assertEqual(by_pid[11]["status"], "abandoned")
        self.assertEqual(by_pid[12]["status"], "abandoned")
        self.assertNotIn(13, by_pid)
        self.assertNotIn(14, by_pid)
        self.assertNotIn(15, by_pid)
        self.assertNotIn(16, by_pid)  # its parent is alive, so the worker is in use
        self.assertEqual(detached, {"InterChat": 1})

    def ours_abandoned(self):
        return self.procs() + [
            {"ProcessId": 20, "ParentProcessId": 995, "Name": "python.exe",
             "CommandLine": r'"D:\Projects\Capsuleer\temp\traceability-venv\Scripts\python.exe" -'},
            {"ProcessId": 23, "ParentProcessId": 990, "Name": "python.exe",
             "CommandLine": r'"D:\Projects\Capsuleer\temp\traceability-venv\Scripts\python.exe" -c '
                            r'"from multiprocessing.spawn import spawn_main; spawn_main(parent_pid=990, pipe_handle=4)"'}]

    def test_nothing_is_marked_for_stopping_automatically(self):
        # An orphaned worker or stdin interpreter may still be doing useful work, so both are only reported.
        by_pid = {r["pid"]: r for r in hk.classify_processes(self.ours_abandoned(), self.ROOT)[0]}
        self.assertEqual({(pid, r["status"], r["ours"]) for pid, r in by_pid.items() if pid in (20, 23)},
                         {(20, "abandoned", True), (23, "abandoned", True)})
        self.assertNotIn("processes", hk.CATEGORIES)

    def test_stop_refuses_anything_not_ours_and_abandoned(self):
        stopped = []
        original, hk.stop = hk.stop, lambda pid: stopped.append(pid) or True
        try:
            for pid in (10, 11, 999):  # ours but running; abandoned but unknown owner; not listed
                with self.assertRaises(SystemExit):
                    hk.stop_checked(self.ROOT, [23, pid], processes=self.ours_abandoned())
            self.assertEqual(stopped, [])  # a refusal stops nothing, not even the eligible pid
            lines = hk.stop_checked(self.ROOT, [20, 23], processes=self.ours_abandoned())
        finally:
            hk.stop = original
        self.assertEqual(stopped, [20, 23])
        self.assertTrue(all(line.startswith("processes: stopped pid") for line in lines), lines)

    def test_a_sibling_folder_with_the_same_prefix_is_not_ours(self):
        procs = self.procs() + [
            {"ProcessId": 21, "ParentProcessId": 994, "Name": "python.exe",
             "CommandLine": r'"D:\Projects\Capsuleer-Other\venv\Scripts\python.exe" -'},
            {"ProcessId": 22, "ParentProcessId": 993, "Name": "python.exe",
             "CommandLine": r"D:/Projects/Capsuleer/temp/venv/Scripts/python.exe -"}]
        by_pid = {r["pid"]: r for r in hk.classify_processes(procs, self.ROOT)[0]}
        self.assertEqual((by_pid[21]["status"], by_pid[21]["owner"]), ("abandoned", "Capsuleer-Other"))
        self.assertEqual((by_pid[21]["ours"], by_pid[22]["ours"]), (False, True))

    def test_reads_both_cim_date_formats(self):
        self.assertEqual(hk.parse_cim_date("/Date(1793000000000)/").year, 2026)
        self.assertEqual(hk.parse_cim_date("2026-10-26T12:41:27.3780000+00:00").hour, 12)
        self.assertIsNone(hk.parse_cim_date(None))

    def test_owner_comes_from_the_project_folder_named(self):
        self.assertEqual(hk.owner_of(r"pythonw E:\Projects\InterChat\workers.py"), "InterChat")
        self.assertEqual(hk.owner_of("node D:/Projects/weyaisoft-web/server/serve.mjs"), "weyaisoft-web")
        self.assertIsNone(hk.owner_of("python -c pass"))


if __name__ == "__main__":
    unittest.main(failfast=True)
