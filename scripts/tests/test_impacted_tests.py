# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""scripts/impacted_tests.py: which tests a change reaches, the traced reads, the pass stamp and fail-fast runs."""
import io
import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import impacted_tests  # noqa: E402
from git_test_support import isolate_git_environment  # noqa: E402

MAIN, FORK = impacted_tests.WORKSPACES
PACKAGES = [
    {"name": "capsule-types", "dir": "crates/capsule-types/", "deps": set(), "workspace": MAIN},
    {"name": "capsule-compiler", "dir": "crates/capsule-compiler/", "deps": set(), "workspace": MAIN},
    {"name": "capsule-runtime", "dir": "crates/capsule-runtime/", "deps": {"crates/capsule-compiler/"},
     "workspace": MAIN},
    {"name": "capsule-runtime-wasm", "dir": "crates/capsule-runtime-wasm/",
     "deps": {"crates/capsule-runtime/", "crates/capsule-compiler/"}, "workspace": MAIN},
    {"name": "capsule-store", "dir": "fork/capsule-store/", "deps": {"crates/capsule-compiler/"},
     "workspace": FORK},
]


class RustSelection(unittest.TestCase):
    def chosen(self, *changed):
        return impacted_tests.rust_tests(list(changed), PACKAGES)

    def test_a_crate_change_reaches_it_and_what_depends_on_it_by_path(self):
        commands, crates = self.chosen("crates/capsule-runtime/src/lib.rs")
        self.assertEqual(crates, {"capsule-runtime", "capsule-runtime-wasm"})
        self.assertEqual([command["run"] for command in commands],
                         [["cargo", "test", "--offline", "--manifest-path", "Cargo.toml",
                           "-p", "capsule-runtime", "-p", "capsule-runtime-wasm"]])

    def test_each_workspace_runs_from_its_own_folder_so_cargo_reads_its_settings(self):
        commands, crates = self.chosen("capsuleer-schemas/catalogue/core.json")
        self.assertEqual([command["cwd"] for command in commands], [ROOT, ROOT / "fork/capsule-store"])

    def test_schema_package_image_and_worldgen_files_reach_the_compiler_and_every_crate_built_on_it(self):
        for path in ("capsuleer-schemas/catalogue/core.json", "packages/cas/frame/help.json", "app/cas-image.json",
                     "app/demo-image.json", "tools/worldgen/generate.mjs"):
            with self.subTest(path=path):
                self.assertEqual(self.chosen(path)[1], {"capsule-compiler", "capsule-runtime",
                                                        "capsule-runtime-wasm", "capsule-store"})

    def test_a_workspace_lock_settings_or_vendored_crates_reach_that_workspace_and_what_depends_on_it(self):
        # The store builds the compiler from its path, and cargo reads the root's settings from the fork's folder.
        everything = {p["name"] for p in PACKAGES}
        for path in ("Cargo.lock", "Cargo.toml", ".cargo/config.toml", "vendor/crates/anyhow/src/lib.rs"):
            with self.subTest(path=path):
                self.assertEqual(self.chosen(path)[1], everything)
        for path in ("fork/capsule-store/Cargo.lock", "fork/.cargo/config.toml", "fork/vendor/anyhow/src/lib.rs"):
            with self.subTest(path=path):
                self.assertEqual(self.chosen(path)[1], {"capsule-store"})

    def test_files_outside_the_crates_and_their_data_reach_no_crate(self):
        self.assertEqual(self.chosen("docs/delivery/README.md", "app/src/main.tsx", "vendor/npm/x.tgz"), ([], set()))


class Reached(unittest.TestCase):
    def test_exact_file_folder_prefix_and_top_level_listing(self):
        reads = {"scripts/cas.py", "packages/cas/frame/"}
        self.assertTrue(impacted_tests.reached(reads, ["scripts/cas.py"]))
        self.assertTrue(impacted_tests.reached(reads, ["packages/cas/frame/help.json"]))
        self.assertFalse(impacted_tests.reached(reads, ["packages/cas/emit.mjs", "scripts/cas_help.py"]))
        self.assertTrue(impacted_tests.reached({"/"}, ["anything.md"]))
        self.assertFalse(impacted_tests.reached({"/"}, []))


class ScriptsSelection(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Path(folder.name) / "reads"
        patcher = mock.patch.object(impacted_tests, "reads_dir", return_value=self.store)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.names = sorted(path.name for path in (ROOT / "scripts/tests").glob("test_*.py"))

    def record(self, name, reads):
        self.store.mkdir(exist_ok=True)
        (self.store / f"{name}.json").write_text(json.dumps(reads), encoding="utf-8")

    def selected(self, changed):
        return [step["traced"] for step in impacted_tests.scripts_tests(changed)]

    def saved(self, reads):
        path = self.store.parent / "reads.json"
        path.write_text(json.dumps(reads), encoding="utf-8")
        return path

    def test_runs_files_whose_reads_a_change_reaches_and_files_with_no_record(self):
        for name in self.names:
            if name != "test_ci.py":
                self.record(name, ["docs/unrelated.md"])
        self.record("test_cas_help.py", ["packages/cas/frame/", "scripts/cas_help.py"])
        self.assertEqual(self.selected(["packages/cas/frame/help.json"]), ["test_cas_help.py", "test_ci.py"])
        self.assertEqual(self.selected(["memory.yaml"]), ["test_ci.py"])

    def test_without_records_every_file_runs(self):
        self.assertEqual(self.selected(["memory.yaml"]), self.names)

    def test_an_unreadable_record_counts_as_none(self):
        for name in self.names:
            self.record(name, ["docs/unrelated.md"])
        (self.store / "test_ci.py.json").write_text("{half", encoding="utf-8")
        self.assertEqual(self.selected(["memory.yaml"]), ["test_ci.py"])

    def test_a_record_only_grows_and_a_failure_makes_any_change_reach_it_until_the_next_pass(self):
        impacted_tests.save_reads("test_a.py", self.saved(["scripts/cas.py"]))
        impacted_tests.save_reads("test_a.py", self.saved(["docs/x.md"]))
        self.assertEqual(impacted_tests.recorded("test_a.py"), {"scripts/cas.py", "docs/x.md"})
        self.assertEqual([path.name for path in self.store.iterdir()], ["test_a.py.json"])
        # Another worktree's failing run keeps what this branch's pass recorded.
        impacted_tests.save_reads("test_a.py", self.saved(["docs/partial.md"]), passed=False)
        self.assertEqual(impacted_tests.recorded("test_a.py"),
                         {"scripts/cas.py", "docs/x.md", "docs/partial.md", impacted_tests.FAILED})
        self.assertTrue(impacted_tests.reached(impacted_tests.recorded("test_a.py"), ["anything.md"]))
        impacted_tests.save_reads("test_a.py", self.saved(["docs/x.md"]))
        self.assertEqual(impacted_tests.recorded("test_a.py"), {"scripts/cas.py", "docs/x.md", "docs/partial.md"})

    def test_a_pass_keeps_a_top_level_listing_another_branch_recorded(self):
        impacted_tests.save_reads("test_a.py", self.saved(["/", "docs/x.md"]))
        impacted_tests.save_reads("test_a.py", self.saved(["docs/x.md"]))
        self.assertEqual(impacted_tests.recorded("test_a.py"), {"/", "docs/x.md"})

    def test_a_failed_traced_file_is_reached_by_any_change_so_it_runs_next_time(self):
        self.record("test_x.py", ["docs/x.md"])
        step = {"name": "scripts test test_x.py", "traced": "test_x.py", "cwd": ROOT,
                "run": [sys.executable, "-c", "import json, sys; json.dump([], open(sys.argv[1], 'w')); sys.exit(1)"]}
        with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(impacted_tests.run([step]), 1)
        self.assertEqual(impacted_tests.recorded("test_x.py"), {"docs/x.md", impacted_tests.FAILED})

    def test_saving_waits_while_a_reader_has_the_record_open(self):
        real, calls = os.replace, []

        def busy(source, target):
            calls.append(target)
            if len(calls) < 3:
                raise PermissionError(13, "in use")
            real(source, target)

        with mock.patch.object(impacted_tests.os, "replace", busy), mock.patch.object(impacted_tests.time, "sleep"):
            impacted_tests.save_reads("test_a.py", self.saved(["docs/x.md"]))
        self.assertEqual(len(calls), 3)
        self.assertEqual(impacted_tests.recorded("test_a.py"), {"docs/x.md"})
        with mock.patch.object(impacted_tests.os, "replace", side_effect=PermissionError(13, "in use")), \
                mock.patch.object(impacted_tests.time, "sleep"), self.assertRaises(PermissionError):
            impacted_tests.save_reads("test_a.py", self.saved(["docs/y.md"]))
        self.assertEqual([path.name for path in self.store.iterdir()], ["test_a.py.json"])


class AppSelection(unittest.TestCase):
    def setUp(self):
        # A stand-in app with its test runner installed, so selection doesn't depend on this checkout's node_modules
        # (GitHub's runner installs none).
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        runner = Path(folder.name) / "node_modules/vitest/vitest.mjs"
        runner.parent.mkdir(parents=True)
        runner.write_text("", encoding="utf-8")
        patch = mock.patch.object(impacted_tests, "APP", Path(folder.name))
        patch.start()
        self.addCleanup(patch.stop)

    def test_runtime_crates_add_the_files_that_load_the_runtime(self):
        with mock.patch.object(impacted_tests, "runtime_loaders", return_value=["app/src/bar-runtime.ts"]):
            steps = impacted_tests.app_tests(["crates/capsule-runtime/src/lib.rs"], {"capsule-runtime-wasm"})
        self.assertEqual(steps[0]["run"][:2], ["cargo", "build"])
        self.assertEqual(steps[1]["run"][-1], str(ROOT / "app/src/bar-runtime.ts"))
        self.assertIn("--bail", steps[1]["run"])

    def test_compiler_crates_add_the_files_that_load_the_compiler(self):
        with mock.patch.object(impacted_tests, "compiler_loaders", return_value=["app/src/precheck.ts"]):
            steps = impacted_tests.app_tests(["crates/capsule-compiler/src/lib.rs"], {"capsule-compiler-wasm"})
        self.assertIn("capsule-compiler-wasm", steps[0]["run"])
        self.assertEqual(steps[1]["run"][-1], str(ROOT / "app/src/precheck.ts"))

    def test_a_deleted_app_file_is_stood_in_for_by_the_files_that_still_name_it(self):
        with mock.patch.object(impacted_tests, "app_code_naming", return_value=["app/src/uses-gone.ts"]) as naming:
            steps = impacted_tests.app_tests(["app/src/gone-for-good.ts"], set())
        naming.assert_called_once_with(["/gone-for-good"])
        self.assertEqual(steps[1]["run"][-1], str(ROOT / "app/src/uses-gone.ts"))

    def test_no_app_input_means_no_app_step(self):
        self.assertEqual(impacted_tests.app_tests(["memory.yaml", "scripts/cas.py"], set()), [])

    def test_missing_app_dependencies_are_refused_with_the_install_command(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(impacted_tests, "APP", Path(folder)):
            with self.assertRaisesRegex(impacted_tests.Refused, "npm ci --offline"):
                impacted_tests.app_tests(["app/src/main.tsx"], set())


class WorkingTree(unittest.TestCase):
    """changed_paths and stamp_key on a real repository."""

    def setUp(self):
        isolate_git_environment(self)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        patcher = mock.patch.object(impacted_tests, "ROOT", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)
        for command in (["init", "-q", "-b", "main"], ["config", "user.name", "Test"],
                        ["config", "user.email", "test@example.invalid"], ["config", "core.autocrlf", "false"]):
            self.git(*command)
        (self.root / "kept.txt").write_text("a", encoding="utf-8")
        (self.root / "edited.txt").write_text("a", encoding="utf-8")
        self.git("add", ".")
        self.git("commit", "-q", "-m", "base")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True,
                       creationflags=impacted_tests.HIDDEN)

    def test_committed_uncommitted_and_untracked_changes_all_count(self):
        self.git("switch", "-q", "-c", "topic")
        (self.root / "committed.txt").write_text("b", encoding="utf-8")
        self.git("add", ".")
        self.git("commit", "-q", "-m", "topic")
        self.assertEqual(impacted_tests.changed_paths("main"), ["committed.txt"])
        self.assertIsNotNone(impacted_tests.stamp_key("main"))
        (self.root / "edited.txt").write_text("changed", encoding="utf-8")
        (self.root / "new file.txt").write_text("c", encoding="utf-8")
        self.assertEqual(impacted_tests.changed_paths("main"), ["committed.txt", "edited.txt", "new file.txt"])
        self.assertIsNone(impacted_tests.stamp_key("main"))

    def test_an_untracked_file_alone_stops_the_pass_being_remembered_even_if_git_status_hides_them(self):
        self.git("config", "status.showUntrackedFiles", "no")
        (self.root / "new.txt").write_text("c", encoding="utf-8")
        self.assertIsNone(impacted_tests.stamp_key("main"))

    def test_a_deleted_index_or_data_file_is_stood_in_for_by_the_files_naming_its_folder(self):
        src = self.root / "app/src"
        (src / "bindings").mkdir(parents=True)
        files = {"uses-index.ts": "import { x } from './bindings'\n",
                 "globs-frame.ts": "const f = import.meta.glob('../../packages/cas/frame/*.json')\n",
                 "uses-helper.ts": "import { y } from './helper'\n",
                 "unrelated.ts": "export const z = 1\n"}
        for name, text in files.items():
            (src / name).write_text(text, encoding="utf-8")
        self.git("add", ".")
        self.assertEqual(impacted_tests.importers(["app/src/bindings/index.ts"]), ["app/src/uses-index.ts"])
        self.assertEqual(impacted_tests.importers(["packages/cas/frame/gone.json"]), ["app/src/globs-frame.ts"])
        self.assertEqual(impacted_tests.importers(["app/src/helper.ts"]), ["app/src/uses-helper.ts"])


class TracedReads(unittest.TestCase):
    """The audit-hook bootstrap, run for real on a small repository."""

    def run_traced(self, body):
        with tempfile.TemporaryDirectory() as folder, tempfile.TemporaryDirectory() as scratch:
            root = Path(folder)
            (root / "scripts/tests").mkdir(parents=True)
            (root / "data/frames").mkdir(parents=True)
            (root / "data/note.txt").write_text("x", encoding="utf-8")
            (root / "data/frames/a.json").write_text("{}", encoding="utf-8")
            (root / "scripts/helper.py").write_text("VALUE = 1\n", encoding="utf-8")
            (root / "scripts/only_child.py").write_text("VALUE = 2\n", encoding="utf-8")
            (root / "scripts/child.py").write_text("import sys\nsys.path.insert(0, 'scripts')\nimport only_child\n"
                                                   "open('data/child.txt').read()\n", encoding="utf-8")
            (root / "data/child.txt").write_text("y", encoding="utf-8")
            (root / "scripts/tests/test_tiny.py").write_text(body, encoding="utf-8")
            out = Path(scratch) / "reads.json"
            result = subprocess.run([sys.executable, "-B", "-c", impacted_tests.TRACED, str(root), "test_tiny.py",
                                     str(out)], cwd=root, capture_output=True, text=True,
                                    creationflags=impacted_tests.HIDDEN)
            return result.returncode, json.loads(out.read_text(encoding="utf-8")), result.stderr

    def test_notes_opened_files_listed_folders_imports_and_child_paths_but_not_import_or_discover_listings(self):
        code, reads, err = self.run_traced(
            "import os, subprocess, sys, unittest\n"
            "sys.path.insert(0, 'scripts')\n"
            "import helper\n"
            "class T(unittest.TestCase):\n"
            "    def test_it(self):\n"
            "        open('data/note.txt').read()\n"
            "        os.listdir('data/frames')\n"
            "        open(os.devnull, 'w').close()\n"
            "        subprocess.run([sys.executable, '-c', 'pass', 'scripts/tests'], check=True,\n"
            "                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))\n")
        self.assertEqual(code, 0, err)
        self.assertIn("data/note.txt", reads)
        self.assertIn("data/frames/", reads)
        self.assertIn("scripts/helper.py", reads)
        self.assertIn("scripts/tests/test_tiny.py", reads)
        self.assertIn("scripts/tests/", reads)   # from the child started on it
        self.assertNotIn("scripts/", reads)
        self.assertNotIn("/", reads)

    def test_python_children_add_their_own_reads_and_imports(self):
        code, reads, err = self.run_traced(
            "import subprocess, sys, unittest\n"
            "class T(unittest.TestCase):\n"
            "    def test_it(self):\n"
            "        subprocess.run([sys.executable, '-B', 'scripts/child.py'], check=True,\n"
            "                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))\n")
        self.assertEqual(code, 0, err)
        self.assertIn("scripts/child.py", reads)
        self.assertIn("scripts/only_child.py", reads)
        self.assertIn("data/child.txt", reads)

    def test_a_folder_the_test_module_lists_as_it_loads_is_noted(self):
        code, reads, err = self.run_traced(
            "import os, unittest\n"
            "FRAMES = os.listdir('data/frames')\n"
            "class T(unittest.TestCase):\n"
            "    def test_it(self):\n"
            "        self.assertEqual(FRAMES, ['a.json'])\n")
        self.assertEqual(code, 0, err)
        self.assertIn("data/frames/", reads)

    def test_listing_the_test_folder_itself_and_failing_are_reported(self):
        code, reads, err = self.run_traced(
            "import unittest\n"
            "class T(unittest.TestCase):\n"
            "    def test_it(self):\n"
            "        self.fail('stale')\n")
        self.assertEqual(code, 1)
        self.assertNotIn("scripts/tests/", reads)
        self.assertIn("stale", err)


class Stamp(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.stamp = Path(folder.name) / "impacted-tests.json"
        for name, value in (("STAMP", self.stamp), ("PROGRESS", Path(folder.name) / "progress.json")):
            patcher = mock.patch.object(impacted_tests, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def main(self, key, plan_steps=()):
        out = io.StringIO()
        with mock.patch.object(impacted_tests, "stamp_key", return_value=key), \
                mock.patch.object(impacted_tests, "plan", return_value=list(plan_steps)) as plan, \
                contextlib.redirect_stdout(out):
            code = impacted_tests.main(["--base", "base"])
        return code, plan, out.getvalue()

    def test_a_pass_on_a_clean_tree_is_remembered_and_the_same_tree_and_base_skip(self):
        key = {"tree": "t1", "base": "b1"}
        code, plan, out = self.main(key)
        self.assertEqual(code, 0)
        plan.assert_called_once()
        self.assertEqual(json.loads(self.stamp.read_text(encoding="utf-8")), key)
        code, plan, out = self.main(key)
        self.assertEqual(code, 0)
        plan.assert_not_called()
        self.assertIn("already passed", out)
        code, plan, out = self.main({"tree": "t2", "base": "b1"})
        plan.assert_called_once()

    def test_a_tree_with_uncommitted_changes_always_runs_and_is_never_remembered(self):
        code, plan, out = self.main(None)
        self.assertEqual(code, 0)
        plan.assert_called_once()
        self.assertFalse(self.stamp.exists())

    def test_a_failure_is_not_remembered(self):
        step = {"name": "fails", "cwd": ROOT, "run": [sys.executable, "-c", "import sys; sys.exit(3)"]}
        with contextlib.redirect_stderr(io.StringIO()):
            code, plan, out = self.main({"tree": "t1", "base": "b1"}, [step])
        self.assertEqual(code, 1)
        self.assertFalse(self.stamp.exists())


def step(name, code=0):
    return {"name": name, "cwd": ROOT, "run": [sys.executable, "-c", f"raise SystemExit({code})"]}


class Progress(unittest.TestCase):
    """A clean run remembers HEAD and what it left; a run from a commit built on it carries on from there."""
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for name, value in (("STAMP", Path(folder.name) / "stamp.json"), ("PROGRESS", Path(folder.name) / "progress.json")):
            patcher = mock.patch.object(impacted_tests, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.progress = impacted_tests.PROGRESS

    def main(self, head, planned, ancestor=True, clean=True, base="b"):
        ran = []
        real = impacted_tests.run

        def run(steps, left=None):
            ran.extend(s["name"] for s in steps)
            return real(steps, left)
        key = {"tree": f"tree-{head}", "base": base} if clean else None
        with mock.patch.object(impacted_tests, "stamp_key", return_value=key), \
                mock.patch.object(impacted_tests, "git", return_value=head), \
                mock.patch.object(impacted_tests, "is_ancestor", return_value=ancestor), \
                mock.patch.object(impacted_tests, "plan", side_effect=lambda base: list(planned)) as plan, \
                mock.patch.object(impacted_tests, "run", run), \
                contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()):
            code = impacted_tests.main(["--base", "origin/main"])
        return code, plan, ran, out.getvalue()

    def test_a_failed_run_is_carried_on_from_its_head_with_only_what_it_left_and_the_change_since(self):
        fixed = self.progress.with_name("fixed")
        fails = {"name": "fails", "cwd": ROOT, "run": [sys.executable, "-c",
                                                         f"import os; raise SystemExit(0 if os.path.exists({str(fixed)!r}) else 3)"]}
        code, plan, ran, out = self.main("h1", [step("passes"), fails, step("after")])
        self.assertEqual(code, 1)
        saved = json.loads(self.progress.read_text(encoding="utf-8"))
        self.assertEqual((saved["head"], [s["name"] for s in saved["left"]]), ("h1", ["fails", "after"]))
        self.assertEqual(saved["left"][0]["cwd"], ".")
        # The fix: what failed now passes; the commit since reaches one new step.
        fixed.write_text("", encoding="utf-8")
        code, plan, ran, out = self.main("h2", [step("new")])
        plan.assert_called_once_with("h1")
        self.assertEqual(ran, ["fails", "after", "new"])
        self.assertIn("since h1", out)
        self.assertEqual(json.loads(self.progress.read_text(encoding="utf-8")), {"head": "h2", "base": "b", "left": []})

    def test_a_head_not_built_on_the_remembered_one_runs_everything_against_the_base(self):
        self.main("h1", [step("fails", 3)])
        code, plan, ran, out = self.main("other", [step("all")], ancestor=False)
        plan.assert_called_once_with("origin/main")
        self.assertEqual(ran, ["all"])

    def test_a_record_from_a_run_against_another_base_is_not_carried(self):
        # A narrow run (--base <last gated head>) passing proves nothing before that base, so the landing gate against
        # origin/main plans from origin/main.
        self.main("h1", [step("narrow")], base="narrow-base")
        code, plan, ran, out = self.main("h2", [step("all")])
        plan.assert_called_once_with("origin/main")
        self.assertEqual(ran, ["all"])

    def test_a_tree_with_changes_neither_uses_nor_keeps_progress(self):
        self.main("h1", [step("fails", 3)])
        before = self.progress.read_text(encoding="utf-8")
        code, plan, ran, out = self.main("h2", [step("all")], clean=False)
        plan.assert_called_once_with("origin/main")
        self.assertEqual(self.progress.read_text(encoding="utf-8"), before)

    def test_an_unreadable_record_counts_as_none(self):
        self.progress.write_text("{not json", encoding="utf-8")
        code, plan, ran, out = self.main("h1", [step("all")])
        plan.assert_called_once_with("origin/main")

    def test_a_failed_vitest_step_leaves_a_run_of_only_its_unproven_files_after_the_other_steps(self):
        app = impacted_tests.APP
        report = {"testResults": [
            {"name": str(app / "src" / "a.test.ts"), "status": "passed", "assertionResults": [{"status": "passed"}]},
            {"name": str(app / "b-browser.test.mjs"), "status": "failed",
             "assertionResults": [{"status": "passed"}, {"status": "failed"}]},
            # --bail 1: a queued file cancelled (no assertions) and one stopped mid-run (skipped) are reported as passed.
            {"name": str(app / "src" / "c.test.tsx"), "status": "passed", "assertionResults": []},
            {"name": str(app / "src" / "d.test.tsx"), "status": "passed",
             "assertionResults": [{"status": "passed"}, {"status": "skipped"}]},
            # An afterAll failure fails the file while every test passed.
            {"name": str(app / "src" / "e.test.tsx"), "status": "failed", "assertionResults": [{"status": "passed"}]}]}
        writer = ("import json, sys; path = sys.argv[1].split('=', 1)[1]; "
                  f"open(path, 'w', encoding='utf-8').write(json.dumps({report!r})); raise SystemExit(1)")
        vitest = {"name": "vitest related (2 changed files)", "cwd": ROOT, "report": True,
                  "run": [sys.executable, "-c", writer]}
        left = []
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(impacted_tests.run([vitest, step("after")], left), 1)
        self.assertEqual([s["name"] for s in left], ["vitest run (4 test files left)", "after"])
        self.assertEqual(left[0]["run"][:3], ["node", "node_modules/vitest/vitest.mjs", "run"])
        self.assertEqual(left[0]["run"][-4:], [str(app / p) for p in
                                               ("b-browser.test.mjs", "src/c.test.tsx", "src/d.test.tsx", "src/e.test.tsx")])
        self.assertNotIn("--exclude", left[0]["run"])
        self.assertTrue(left[0]["report"])
        self.assertEqual([s["name"] for s in impacted_tests.merged([left[0], step("x")], [step("x"), step("y")])],
                         ["x", "y", left[0]["name"]])

    def test_a_report_naming_no_failed_file_or_unreadable_leaves_the_whole_step(self):
        with tempfile.TemporaryDirectory() as folder:
            report = Path(folder) / "report.json"
            report.write_text(json.dumps({"testResults": [
                {"name": str(impacted_tests.APP / "src" / "a.test.ts"), "status": "passed", "assertionResults": []}]}),
                encoding="utf-8")
            self.assertEqual(impacted_tests.unproven(report), set())
            self.assertEqual(impacted_tests.unproven(Path(folder) / "missing.json"), set())
        vitest = {"name": "vitest related (1 changed files)", "cwd": ROOT, "report": True, "run": ["node", "x"]}
        self.assertIs(impacted_tests.narrowed(vitest, set()), vitest)


class Run(unittest.TestCase):
    def test_stops_at_the_first_failure_shows_the_rerun_command_and_starts_children_hidden(self):
        steps = [{"name": "first", "cwd": ROOT, "run": [sys.executable, "-c", "print('boom'); raise SystemExit(4)"]},
                 {"name": "second", "cwd": ROOT, "run": [sys.executable, "-c", "pass"]}]
        real = subprocess.run
        calls = []

        def record(command, **kwargs):
            calls.append(kwargs)
            return real(command, **kwargs)

        err = io.StringIO()
        with mock.patch.object(subprocess, "run", record), contextlib.redirect_stderr(err), \
                contextlib.redirect_stdout(io.StringIO()):
            code = impacted_tests.run(steps)
        self.assertEqual(code, 1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]["creationflags"], impacted_tests.HIDDEN)
        self.assertIn("FAILED first", err.getvalue())
        self.assertIn("boom", err.getvalue())

    def test_each_step_says_when_it_starts_and_when_it_passes(self):
        steps = [{"name": "first", "cwd": ROOT, "run": [sys.executable, "-c", "pass"]},
                 {"name": "second", "cwd": ROOT, "run": [sys.executable, "-c", "pass"]}]
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(impacted_tests.run(steps), 0)
        lines = out.getvalue().splitlines()
        self.assertEqual([line.split()[0] + " " + line.split()[-1] for line in lines[:4]],
                         ["run first", "ok first", "run second", "ok second"])
        self.assertTrue(lines[-1].startswith("impacted tests: 2 steps passed"))

    def test_a_traced_step_is_shown_as_the_plain_unittest_run(self):
        step = {"name": "scripts test test_x.py", "traced": "test_x.py", "run": ["python", "-c", "long"]}
        self.assertEqual(impacted_tests.shown(step),
                         "python -B -m unittest discover -s scripts/tests -p test_x.py -f")


if __name__ == "__main__":
    unittest.main()
