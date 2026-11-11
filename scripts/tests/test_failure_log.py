# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0027 ARC-0009 TST-0010
"""scripts/failure_log.py: the schema, unique ids, real dates and closed entries' tests."""
import io
import json
import subprocess
from contextlib import redirect_stdout
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import failure_log
from validate_traceability import TraceError

THIS = "scripts/tests/test_failure_log.py"
OPEN = """\
- id: FAIL-0001
  date: '2026-10-28'
  kind: schema_gap
  what_failed: The bar schema has no slot for a header's trailing actions.
  concerns: {schema: capsuleer-schemas/schemas/capsule.schema.json}
  status: open
"""
CLOSED = f"""\
- id: FAIL-0002
  date: 2026-10-29
  kind: compiler_fault
  what_failed: capc accepted a page homed in a dock tab.
  concerns: {{capsule: cas.rooms}}
  status: closed
  fix: PR 123
  test: {{file: {THIS}, name: test_a_valid_log_passes}}
"""


PY_FIXTURE = '''\
# test_in_comment
"""test_in_docstring"""
import unittest
import unittest as unit
from unittest import TestCase as BaseCase
NAME = "test_in_string"
def test_module_level(): pass
class Helper:
    def test_not_registered(self): pass
class Cases(unittest.TestCase):
    def test_real(self): pass
    async def test_async(self): pass
    def helper(self): pass
class Alias(unit.TestCase):
    def test_alias(self): pass
class Imported(BaseCase):
    def test_imported(self): pass
class Child(Imported):
    def test_child(self): pass
class NotACase(Helper):
    def test_still_not_registered(self): pass
'''
RS_FIXTURE = '''\
// #[test] fn in_comment() {}
/* #[test]
fn in_block() {} */
/* outer /* inner */ #[test] fn in_nested_block() {} */
/* outer /* inner */ still outer */
#[test] fn after_nested_block() {}
const MARKER: &str = "/*";
#[test] fn after_string_marker() {}
const S: &str = "#[test] fn in_string() {}";
const R: &str = r#"#[test] fn in_raw_string() {}"#;
const Q: char = '"';
#[test]
#[ignore]
fn ignored_test() {}
/// Proves the fix.
#[test]
fn real_test() {}
#[cfg(test)]
#[test]
fn generic_test<'a>() {}
fn not_a_test() {}
'''
JS_FIXTURE = '''\
// test('in a comment', () => {})
/* it('in a comment', () => {}) */
const s = "test('in a string', () => {})"
pattern.test('called on a value')
test.skip('skipped', () => {})
test(`built ${name}`, () => {})
test('a real test', () => {})
it("another real one", () => {})
test('quote\\'s here', () => {})
'''


def log(*entries):
    return "schema_version: 1\nfailures:\n" + "".join(entries) if entries else "schema_version: 1\nfailures: []\n"


class FailureLogTests(unittest.TestCase):
    def test_release_refuses_a_generator_with_an_unconditional_failure(self):
        file = "scripts/tests/fixtures/release_deferred_fixture.py"
        for name in ("test_generator", "test_yield_from", "test_async_generator"):
            entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", f"DeferredFixture.{name}")
            with self.subTest(name=name), redirect_stdout(io.StringIO()) as out:
                with self.assertRaisesRegex(TraceError, "FAIL-0002: .*declares no test"):
                    failure_log.release(ROOT, log(entry))
                self.assertNotIn("PASS", out.getvalue())

    def test_python_deferred_aliases_inheritance_and_overrides_are_not_available(self):
        file = "scripts/tests/fixtures/release_deferred_fixture.py"
        names = ["ModuleAliasFixture.test_generator", "ImportedAliasFixture.test_yield_from"]
        names += [f"{cls}.{method}" for cls in ("InheritedFixture", "DeferredOverrideFixture")
                  for method in ("test_generator", "test_yield_from", "test_async_generator")]
        for name in names:
            with self.subTest(name=name):
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                with self.assertRaisesRegex(TraceError, "FAIL-0002: .*declares no test"):
                    failure_log.check(ROOT, log(entry))
                with self.assertRaisesRegex(TraceError, "must identify one TestCase method"):
                    failure_log.test_command(ROOT, {"file": file, "name": name})
        for name in ("SyncFixture.test_generator", "SyncOverrideFixture.test_generator",
                     "InnerHelpersFixture.test_inner_helpers"):
            with self.subTest(name=name), redirect_stdout(io.StringIO()) as out:
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                failure_log.release(ROOT, log(entry))
                self.assertIn("FAIL-0002: PASS", out.getvalue())

    def test_release_refuses_a_runner_reporting_a_returned_generator(self):
        entry = CLOSED.replace(THIS, "scripts/tests/fixtures/release_deferred_fixture.py").replace(
            "test_a_valid_log_passes", "ReturnedGeneratorFixture.test_returns_generator")
        with redirect_stdout(io.StringIO()) as out:
            with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                failure_log.release(ROOT, log(entry))
        self.assertIn("DeprecationWarning", out.getvalue())
        self.assertNotIn("PASS", out.getvalue())

    def test_release_ignores_parent_warning_suppression(self):
        entries = (
            ("scripts/tests/fixtures/release_deferred_fixture.py", "ReturnedGeneratorFixture.test_returns_generator", False),
            ("scripts/tests/fixtures/release_fixture.py", "ReleaseFixture.test_passes", True),
        )
        with patch.dict("os.environ", {"PYTHONWARNINGS": "ignore"}):
            for file, name, should_pass in entries:
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                with self.subTest(name=name), redirect_stdout(io.StringIO()) as out:
                    if should_pass:
                        failure_log.release(ROOT, log(entry))
                        self.assertIn("FAIL-0002: PASS", out.getvalue())
                    else:
                        with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                            failure_log.release(ROOT, log(entry))
                        self.assertNotIn("PASS", out.getvalue())

    def test_release_refuses_a_coroutine_with_an_unconditional_failure(self):
        """Ticket 1348/970: an unawaited async TestCase body cannot certify a closed entry."""
        entry = CLOSED.replace(THIS, "scripts/tests/fixtures/release_coroutine_fixture.py").replace(
            "test_a_valid_log_passes", "CoroutineFixture.test_must_fail")
        with patch.object(failure_log.subprocess, "run") as runner, redirect_stdout(io.StringIO()) as out:
            with self.assertRaisesRegex(TraceError, "FAIL-0002: .*declares no test"):
                failure_log.release(ROOT, log(entry))
            runner.assert_not_called()
        self.assertNotIn("PASS", out.getvalue())

    def test_python_coroutine_aliases_inheritance_and_overrides_are_not_available(self):
        file = "scripts/tests/fixtures/release_coroutine_fixture.py"
        for name in ("CoroutineFixture.test_must_fail", "ModuleAliasFixture.test_must_fail",
                     "ImportedAliasFixture.test_must_fail", "InheritedCoroutineFixture.test_must_fail",
                     "AsyncOverrideFixture.test_override"):
            with self.subTest(name=name):
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                with self.assertRaisesRegex(TraceError, "FAIL-0002: .*declares no test"):
                    failure_log.check(ROOT, log(entry))
        for name in ("SyncBaseFixture.test_override", "SyncOverrideFixture.test_must_fail"):
            with self.subTest(name=name), redirect_stdout(io.StringIO()) as out:
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                failure_log.release(ROOT, log(entry))
                self.assertIn("FAIL-0002: PASS", out.getvalue())

    def test_release_refuses_a_runner_reporting_an_unawaited_coroutine(self):
        entry = CLOSED.replace(THIS, "scripts/tests/fixtures/release_coroutine_fixture.py").replace(
            "test_a_valid_log_passes", "ReturnedCoroutineFixture.test_returns_coroutine")
        with redirect_stdout(io.StringIO()) as out:
            with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                failure_log.release(ROOT, log(entry))
        self.assertIn("was never awaited", out.getvalue())
        self.assertNotIn("PASS", out.getvalue())

    def test_release_refuses_open_entries(self):
        with self.assertRaisesRegex(TraceError, "FAIL-0001: entry is still open"):
            failure_log.release(ROOT, log(OPEN))

    def test_plain_check_does_not_start_tests_and_release_flag_dispatches(self):
        with patch.object(failure_log.subprocess, "run") as run:
            failure_log.check(ROOT, log(CLOSED))
            run.assert_not_called()
        with patch.object(failure_log, "release") as release:
            self.assertEqual(failure_log.main(["--release"]), 0)
            release.assert_called_once()

    def test_release_refuses_zero_test_success_and_hides_child(self):
        result = subprocess.CompletedProcess([], 0, "", "Ran 0 tests\nOK\n")
        with patch.object(failure_log.subprocess, "run", return_value=result) as run, redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                failure_log.release(ROOT, log(CLOSED))
        self.assertEqual(run.call_args.kwargs["creationflags"], failure_log.HIDDEN)

    def test_release_runs_passing_and_failing_python_tests(self):
        fixture = "scripts/tests/fixtures/release_fixture.py"
        for name, expected in (("ReleaseFixture.test_passes", True), ("ReleaseFixture.test_fails", False)):
            with self.subTest(name=name), redirect_stdout(io.StringIO()) as out:
                entry = CLOSED.replace(THIS, fixture).replace("test_a_valid_log_passes", name)
                if expected:
                    failure_log.release(ROOT, log(entry))
                    self.assertIn("FAIL-0002: PASS", out.getvalue())
                else:
                    with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                        failure_log.release(ROOT, log(entry))
        failed = CLOSED.replace(THIS, fixture).replace("test_a_valid_log_passes", "ReleaseFixture.test_fails")
        passed = failed.replace("FAIL-0002", "FAIL-0003").replace("test_fails", "test_passes")
        with redirect_stdout(io.StringIO()) as out, self.assertRaises(TraceError):
            failure_log.release(ROOT, log(failed, passed))
        self.assertNotIn("FAIL-0003: running", out.getvalue())

    def test_release_runner_commands_are_file_scoped_and_offline(self):
        rust, cwd, kind = failure_log.test_command(ROOT, {"file": "crates/capsule-compiler/tests/app_image.rs", "name": "example"})
        self.assertEqual(kind, "rust")
        self.assertEqual(cwd, ROOT / "crates" / "capsule-compiler")
        # The store crate runs from its own directory, so cargo reads fork/.cargo's vendored sources.
        self.assertEqual(failure_log.test_command(ROOT, {"file": "fork/capsule-store/tests/rebuilt_session.rs", "name": "x"})[1],
                         ROOT / "fork" / "capsule-store")
        self.assertEqual(rust[:3], ["cargo", "test", "--offline"])
        self.assertEqual(rust[-5:], ["--test", "app_image", "example", "--", "--exact"])
        name = "the_image_schema_carries_every_capsule_field"
        test = {"file": "crates/capsule-compiler/tests/app_image.rs", "name": name}
        self.assertEqual(failure_log.rust_test_name(ROOT, test, rust, name + ": test\nother: test\n"), name)
        with self.assertRaisesRegex(TraceError, "exactly one Rust test"):
            failure_log.rust_test_name(ROOT, test, rust, "other::" + name + ": test\n")
        js, cwd, kind = failure_log.test_command(ROOT, {"file": "app/src/App.test.tsx", "name": "a (title)"})
        self.assertEqual(kind, "vitest")
        self.assertEqual(cwd, ROOT / "app")
        self.assertIn("--no-install", js)
        self.assertIn("vitest", js)
        self.assertEqual(js[-3:], ["src/App.test.tsx", "-t", r"(?:^| )a\ \(title\)$"])

    def test_rust_identity_follows_the_existing_path_modules(self):
        """Ticket 1348/972: #[path] identity reaches the exact release invocation (already fixed on main)."""
        test = {"file": "crates/capsule-compiler/src/types.rs", "name": "cached_format_compile_errors_are_preserved"}
        command, _, _ = failure_log.test_command(ROOT, test)
        name = "resolve::types::tests::cached_format_compile_errors_are_preserved"
        self.assertEqual(failure_log.rust_test_name(ROOT, test, command, name + ": test\n"), name)
        entry = CLOSED.replace(THIS, test["file"]).replace("test_a_valid_log_passes", test["name"])
        self.assertEqual(failure_log.check(ROOT, log(entry)), (1, 1))
        listing = subprocess.CompletedProcess([], 0, name + ": test\n", "")
        result = subprocess.CompletedProcess([], 0,
            f"test {name} ... ok\ntest result: ok. 1 passed; 0 failed; 0 ignored;\n", "")
        with patch.object(failure_log.subprocess, "run", side_effect=[listing, result]) as runner, \
             redirect_stdout(io.StringIO()) as out:
            failure_log.release(ROOT, log(entry))
        self.assertEqual(runner.call_count, 2)
        self.assertEqual(runner.call_args_list[0].args[0][-2:], ["--", "--list"])
        self.assertEqual(runner.call_args_list[1].args[0][-3:], [name, "--", "--exact"])
        self.assertIn("FAIL-0002: PASS", out.getvalue())

    def test_rust_identity_is_bound_to_source_declarations(self):
        (ROOT / "temp").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="failure-log-rust-", dir=ROOT / "temp") as folder:
            crate = Path(folder)
            sources = {
                "Cargo.toml": '[package]\nname = "fixture"\nversion = "0.1.0"\n',
                "src/lib.rs": '#[cfg(test)] /* #[path = "policy.rs"] */ mod normal; '
                              '#[path = "policy.rs"] mod access; mod other; '
                              'mod nested { #[path = "renamed.rs"] mod alias; } '
                              '// #[path = "policy.rs"] mod invented;\n'
                              'const FAKE: &str = "mod invented;"; ',
                "src/normal.rs": '#[cfg(test)] mod tests { #[test] fn target() {} }',
                "src/policy.rs": '#[cfg(test)] mod tests { #[test] fn target() {} }',
                "src/other.rs": '#[test] fn target() {}',
                "src/nested/renamed.rs": '#[test] fn target() {}',
                "tests/direct.rs": '#[test] fn target() {} mod nested { #[test] fn target() {} }',
                "src/bin/helper.rs": '#[test] fn target() {}',
            }
            for file, text in sources.items():
                path = crate / file
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text, encoding="utf-8")
            for file, name in (("src/normal.rs", "normal::tests::target"),
                               ("src/policy.rs", "access::tests::target"),
                               ("src/nested/renamed.rs", "nested::alias::target"),
                               ("src/bin/helper.rs", "target")):
                with self.subTest(file=file):
                    test = {"file": (crate / file).relative_to(ROOT).as_posix(), "name": "target"}
                    command, _, _ = failure_log.test_command(ROOT, test)
                    listing = name + ": test\nother::target: test\n"
                    self.assertEqual(failure_log.rust_test_name(ROOT, test, command, listing), name)
                    for wrong in ("other::target: test\n", "invented::tests::target: test\n", ""):
                        with self.assertRaisesRegex(TraceError, "exactly one Rust test"):
                            failure_log.rust_test_name(ROOT, test, command, wrong)
            test = {"file": (crate / "tests/direct.rs").relative_to(ROOT).as_posix(), "name": "target"}
            command, _, _ = failure_log.test_command(ROOT, test)
            self.assertIn("--test", command)
            self.assertEqual(failure_log.rust_test_name(ROOT, test, command, "target: test\n"), "target")
            with self.assertRaisesRegex(TraceError, "exactly one Rust test"):
                failure_log.rust_test_name(ROOT, test, command, "target: test\nnested::target: test\n")

    def test_release_requires_the_named_vitest_assertion_to_pass(self):
        file = "app/src/App.test.tsx"
        entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", "target")
        target = {"title": "target", "fullName": "target", "status": "passed"}
        suite = {"name": str(ROOT / file), "assertionResults": [target]}
        report = {"numPassedTests": 1, "numFailedTests": 0, "testResults": [suite]}
        cases = [
            (report, True),
            ({**report, "testResults": [{**suite, "assertionResults": [
                {"title": "target", "fullName": "target", "status": "pending"},
                {"title": "other target", "fullName": "other target", "status": "passed"}]}]}, False),
            ({**report, "testResults": [{**suite, "name": str(ROOT / "app/src/other.test.tsx")}]}, False),
            ({**report, "testResults": [{**suite, "assertionResults": [target, target]}]}, False),
            ({**report, "testResults": [{**suite, "assertionResults": [target,
                {"title": "another", "fullName": "another", "status": "passed"}]}]}, False),
            ({**report, "testResults": [{**suite, "assertionResults": [
                {"title": "target", "fullName": "suite target", "status": "passed"}]}]}, True),
            ({**report, "testResults": [{**suite, "assertionResults": [
                {"title": "target", "fullName": "suite target", "status": "passed"},
                {"title": "target", "fullName": "other target", "status": "pending"}]}]}, False),
            ({**report, "testResults": []}, False),
        ]
        for result, expected in cases:
            with self.subTest(result=result), patch.object(failure_log, "check", return_value=(1, 1)), \
                 patch.object(failure_log, "test_command", return_value=(["vitest"], ROOT / "app", "vitest")), \
                 patch.object(Path, "is_file", return_value=True), \
                 patch.object(failure_log.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, json.dumps(result), "")), \
                 redirect_stdout(io.StringIO()):
                if expected:
                    failure_log.release(ROOT, log(entry))
                else:
                    with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                        failure_log.release(ROOT, log(entry))

    def test_release_accepts_unique_nested_vitest_titles_and_refuses_duplicates(self):
        """Ticket 1348/968: a unique title passes inside nested suites; ambiguous titles refuse."""
        (ROOT / "temp").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="failure-log-nested-", dir=ROOT / "temp") as folder:
            path = Path(folder) / "nested.test.ts"
            file = path.relative_to(ROOT).as_posix()
            entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", "target")
            suite = {"name": str(path), "assertionResults": [
                {"title": "target", "fullName": "suite target", "status": "passed"}]}
            for source, full_name in (("describe('suite', () => { test('target', () => {}) })", "suite target"),
                                      ("describe('outer', () => { describe('inner', () => { it('target', () => {}) }) })",
                                       "outer inner target")):
                with self.subTest(full_name=full_name):
                    path.write_text(source, encoding="utf-8")
                    suite["assertionResults"][0]["fullName"] = full_name
                    result = subprocess.CompletedProcess([], 0, json.dumps({"testResults": [suite]}), "")
                    self.assertEqual(failure_log.check(ROOT, log(entry)), (1, 1))
                    original_is_file = Path.is_file
                    with patch.object(failure_log, "test_command", return_value=(["vitest"], ROOT / "app", "vitest")), \
                         patch.object(Path, "is_file", lambda p: True if p == ROOT / "app/node_modules/vitest/vitest.mjs" else original_is_file(p)), \
                         patch.object(failure_log.subprocess, "run", return_value=result), redirect_stdout(io.StringIO()):
                        failure_log.release(ROOT, log(entry))
            path.write_text("describe('one', () => { test('target', () => {}) }); "
                            "describe('two', () => { test('target', () => {}) })", encoding="utf-8")
            with self.assertRaisesRegex(TraceError, "FAIL-0002: .*multiple tests target"):
                failure_log.check(ROOT, log(entry))

    def test_release_checks_rust_and_python_runner_results(self):
        rust = CLOSED.replace(THIS, "crates/capsule-compiler/tests/app_image.rs").replace("test_a_valid_log_passes", "example")
        python = CLOSED
        cases = [
            (rust, "rust", "test example ... ok\ntest result: ok. 1 passed; 0 failed; 0 ignored;", True),
            (rust, "rust", "test result: ok. 0 passed; 0 failed; 0 ignored;", False),
            (rust, "rust", "test example ... ignored\ntest result: ok. 0 passed; 0 failed; 1 ignored;", False),
            (rust, "rust", "test other ... ok\ntest result: ok. 1 passed; 0 failed; 0 ignored;", False),
            (python, "python", "Ran 1 test in 0.001s\n\nOK", True),
            (python, "python", "Ran 1 test in 0.001s\n\nOK (skipped=1)", False),
            (python, "python", "Ran 0 tests in 0.001s\n\nOK", False),
            (python, "python", "RuntimeWarning: coroutine 'Case.test_target' was never awaited\nRan 1 test in 0.001s\n\nOK", False),
        ]
        for entry, runner, output, expected in cases:
            command = ["cargo", "example", "--", "--exact"] if runner == "rust" else ["python"]
            result = subprocess.CompletedProcess(command, 0, output, "")
            listing = subprocess.CompletedProcess(command, 0, "example: test\n", "")
            with self.subTest(runner=runner, output=output), \
                 patch.object(failure_log, "check", return_value=(1, 1)), \
                 patch.object(failure_log, "test_command", return_value=(command, ROOT, runner)), \
                 patch.object(failure_log, "rust_test_name", return_value="example"), \
                 patch.object(failure_log.subprocess, "run", side_effect=[listing, result] if runner == "rust" else [result]), \
                 redirect_stdout(io.StringIO()):
                if expected:
                    failure_log.release(ROOT, log(entry))
                else:
                    with self.assertRaisesRegex(TraceError, "FAIL-0002: test failed"):
                        failure_log.release(ROOT, log(entry))

    def test_rust_byte_strings_and_chars_do_not_hide_or_invent_tests(self):
        source = r'''\
const A: &[u8] = br"ends with a backslash \";
#[test] fn after_raw_byte_string() {}
const B: &[u8] = br#"#[test] fn inside_raw_byte_string() {}"#;
const C: &[u8] = br###"#[test] fn inside_multi_hash_raw_byte_string() {}"###;
const D: &str = r"ends with a backslash \";
const E: &str = r##"#[test] fn inside_multi_hash_raw_string() {}"##;
const F: &[u8] = b"#[test] fn inside_byte_string() {}";
const G: u8 = b'"';
#[test] fn after_byte_char() {}
const H: &[u8] = br##"/* #[test] fn inside_raw_comment_markers() {} */"##;
/* outer /* inner */ #[test] fn inside_nested_comment() {} */
#[test] fn after_combined_cases() {}
'''
        self.assertEqual(failure_log.rust_tests(source), {"after_raw_byte_string", "after_byte_char", "after_combined_cases"})

    def test_a_valid_log_passes(self):
        self.assertEqual(failure_log.check(ROOT, log()), (0, 0))
        self.assertEqual(failure_log.check(ROOT, log(OPEN, CLOSED)), (2, 1))
        self.assertEqual(failure_log.check(ROOT, log(CLOSED.replace("PR 123", "a" * 40))), (1, 1))

    def test_the_repository_log_passes(self):
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(failure_log.main([]), 0)
        self.assertIn("closed, each closed one naming an existing test", out.getvalue())

    def test_a_closed_entry_naming_a_missing_test_is_refused(self):
        # test_x appears in this file only inside strings, which must not count as a test.
        for file, name, message in (("scripts/tests/test_no_such_file.py", "test_a_valid_log_passes", "isn't in the repository"),
                                    (THIS, "test_" + "that_was_never_written", THIS + " declares no test"),
                                    (THIS, "test_x", THIS + " declares no test"),
                                    ("../outside.py", "test_x", "isn't in the repository")):
            with self.subTest(file=file, name=name):
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                with self.assertRaisesRegex(TraceError, "FAIL-0002: .*" + message):
                    failure_log.check(ROOT, log(entry))

    def test_only_declared_tests_count_in_each_supported_language(self):
        (ROOT / "temp").mkdir(exist_ok=True)
        folder = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="failure-log-", dir=ROOT / "temp")))
        fixtures = {
            "case.py": PY_FIXTURE, "case.rs": RS_FIXTURE, "case.test.ts": JS_FIXTURE, "notes.md": "test_real\n",
            "broken.py": "class Broken(:\n",
        }
        for name, text in fixtures.items():
            (folder / name).write_text(text, encoding="utf-8")
        cases = {
            "case.py": (["test_real", "Cases.test_real", "Alias.test_alias",
                         "Imported.test_imported", "Child.test_imported", "Child.test_child"],
                        ["test_in_comment", "test_in_string", "test_in_docstring", "test_module_level", "helper",
                         "Other.test_real", "test_not_registered", "Helper.test_not_registered",
                         "NotACase.test_still_not_registered", "test_async", "Cases.test_async"]),
            "case.rs": (["real_test", "generic_test", "after_nested_block", "after_string_marker"],
                        ["in_comment", "in_block", "in_nested_block", "in_string", "in_raw_string", "ignored_test", "not_a_test"]),
            "case.test.ts": (["a real test", "another real one", "quote's here"],
                             ["in a comment", "in a string", "called on a value", "skipped", "built ${name}"]),
        }
        for file, (declared, absent) in cases.items():
            path = (folder / file).relative_to(ROOT).as_posix()
            for name in declared + absent:
                with self.subTest(file=file, name=name):
                    entry = CLOSED.replace(THIS, path).replace("name: test_a_valid_log_passes", f"name: {json.dumps(name)}")
                    if name in declared:
                        self.assertEqual(failure_log.check(ROOT, log(entry)), (1, 1))
                    else:
                        with self.assertRaisesRegex(TraceError, "declares no test"):
                            failure_log.check(ROOT, log(entry))
        for file, message in (("notes.md", "isn't a test file this check can read"), ("broken.py", "can't read the tests")):
            with self.subTest(file=file):
                entry = CLOSED.replace(THIS, (folder / file).relative_to(ROOT).as_posix())
                with self.assertRaisesRegex(TraceError, message):
                    failure_log.check(ROOT, log(entry))

    def test_undiscoverable_python_classes_cannot_close_an_entry(self):
        """Ticket 1348/922: helper and unexported nested classes discover zero tests and cannot close a fault."""
        source = '''\
import unittest
class Helper:
    def test_helper(self):
        raise AssertionError("a helper is not a regression test")
def uncalled_factory():
    class FactoryCase(unittest.TestCase):
        def test_factory(self):
            self.fail("the factory was never called")
    return FactoryCase
class Container:
    class NestedCase(unittest.TestCase):
        def test_nested(self):
            self.fail("the nested class is not exported")
'''
        module = types.ModuleType("undiscovered_failure_log_fixture")
        exec(compile(source, "<undiscovered fixture>", "exec"), module.__dict__)
        self.assertEqual(unittest.defaultTestLoader.loadTestsFromModule(module).countTestCases(), 0)
        with tempfile.TemporaryDirectory(prefix="failure-log-discovery-") as folder:
            root = Path(folder)
            schema = root / "templates/schemas/failure-log.schema.json"
            schema.parent.mkdir(parents=True)
            schema.write_bytes((ROOT / "templates/schemas/failure-log.schema.json").read_bytes())
            file = "undiscovered.py"
            (root / file).write_text(source, encoding="utf-8")
            for name in ("test_helper", "Helper.test_helper", "test_factory", "FactoryCase.test_factory",
                         "test_nested", "NestedCase.test_nested", "Container.NestedCase.test_nested"):
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                with self.subTest(name=name):
                    with self.assertRaisesRegex(TraceError, "FAIL-0002: .*declares no test"):
                        failure_log.check(root, log(entry))
                    with self.assertRaisesRegex(TraceError, "must identify one TestCase method"):
                        failure_log.test_command(root, {"file": file, "name": name})
                    with patch.object(failure_log.subprocess, "run") as runner, redirect_stdout(io.StringIO()):
                        with self.assertRaisesRegex(TraceError, "FAIL-0002: .*declares no test"):
                            failure_log.release(root, log(entry))
                        runner.assert_not_called()

    def test_malformed_entries_are_refused(self):
        cases = {
            "closed without a fix": (CLOSED.replace("  fix: PR 123\n", ""), "'fix' is a required property"),
            "bad fix": (CLOSED.replace("PR 123", "abcdef"), "does not match"),
            "open with a fix": (OPEN + "  fix: PR 123\n", "failures.0"),
            "closed without a test": (CLOSED.replace(f"  test: {{file: {THIS}, name: test_a_valid_log_passes}}\n", ""), "'test' is a required property"),
            "open with a test": (OPEN + f"  test: {{file: {THIS}, name: test_a_valid_log_passes}}\n", "failures.0"),
            "unknown kind": (OPEN.replace("schema_gap", "flaky"), "'flaky' is not one of"),
            "unknown status": (OPEN.replace("status: open", "status: fixed"), "'fixed' is not one of"),
            "missing what failed": (OPEN.replace("  what_failed: The bar schema has no slot for a header's trailing actions.\n", ""), "'what_failed' is a required property"),
            "both capsule and schema": (OPEN.replace("{schema:", "{capsule: cas.app, schema:"), "failures.0.concerns"),
            "bad id": (OPEN.replace("FAIL-0001", "F1"), "does not match"),
            "unreal date": (OPEN.replace("'2026-10-28'", "'2026-02-30'"), "FAIL-0001: 2026-02-30 is not a real date"),
            "duplicate id": (OPEN + OPEN, "FAIL-0001: duplicate id"),
            "duplicate key": (OPEN.replace("  status: open\n", "  status: open\n  status: closed\n"), "Duplicate YAML key"),
            "unknown field": (OPEN + "  unrelated: something\n", "Additional properties"),
        }
        for name, (entry, message) in cases.items():
            with self.subTest(name):
                with self.assertRaisesRegex(TraceError, message):
                    failure_log.check(ROOT, log(entry))
        for text in ("failures: []\n", "schema_version: 1\nfailures: {}\n", "- not a log\n"):
            with self.subTest(text=text):
                with self.assertRaises(TraceError):
                    failure_log.check(ROOT, text)


if __name__ == "__main__":
    unittest.main(failfast=True)
