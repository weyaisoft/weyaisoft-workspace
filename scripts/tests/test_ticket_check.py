# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
"""Acceptance tests for scripts/ticket_check.py, the lead's check of a draft ticket before `ticket add` (ticket 1070).

The interface these tests expect:
- ticket_check.GENERATED: one table, a sequence of rows, each a mapping with "step" (the exact name of a freshness
  step in .github/workflows/traceability.yml), "inputs" (glob patterns of the files that can make it stale) and
  "outputs" (the generated files that step checks).
- ticket_check.check(text, impact=None) -> list of findings, each a mapping with "kind" ("stale", "size" or
  "linked") and a human-readable "message" naming the file or planning ID it is about. `impact` is a callable from a
  planning ID to the IDs linked to it; None means the validator's --impact.
- The draft's first non-empty line is its title (a leading Markdown "#" is ignored); then the lead skill's sections.
- Run as `python -B scripts/ticket_check.py DRAFT.md`: prints its findings and exits non-zero if there are any.
"""
import importlib
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "scripts/tests"))
from git_test_support import isolate_git_environment
from unittest.mock import patch

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def checker():
    # Imported per test, so each test fails on its own until the script exists.
    return importlib.import_module("ticket_check")


def draft(title="Store: one change", planning="BRN-0007, REQ-0024", done="1. It works.",
          scope="scripts/example.py, PRD/traceability.yaml. Out of scope: everything else.", tests="python -B -m unittest"):
    return (f"{title}\n\nGoal: a change.\nPlanning IDs: {planning}\nDone when: {done}\nScope: {scope}\n"
            f"Tests: {tests}\nTraceability: map every changed file, refresh hashes, the validator passes.\n")


def no_links(_id):
    return []


def found(findings, kind):
    return [f["message"] for f in findings if f["kind"] == kind]


def freshness_steps():
    workflow = yaml.safe_load((ROOT / ".github/workflows/traceability.yml").read_text(encoding="utf-8"))
    names = [step.get("name", "") for job in workflow["jobs"].values() for step in job["steps"]]
    return {name for name in names if re.search(r"\b(is|are) current$", name)}


class GeneratedTableTests(unittest.TestCase):
    def test_every_freshness_step_has_a_row_and_every_row_a_step(self):
        # Done 2: the table and the workflow can't drift. Fails today: no module ticket_check.
        steps = freshness_steps()
        self.assertTrue(steps, "the workflow has freshness steps")
        rows = {row["step"] for row in checker().GENERATED}
        self.assertEqual(rows, steps)

    def test_each_row_names_real_generated_files_and_inputs(self):
        # Done 1a: rows name files that exist, so a typo can't hide a stale file. Fails today: no module.
        for row in checker().GENERATED:
            with self.subTest(step=row["step"]):
                self.assertTrue(row["inputs"])
                self.assertTrue(row["outputs"])
                for output in row["outputs"]:
                    self.assertTrue((ROOT / output).exists(), output)


class StaleTests(unittest.TestCase):
    def check(self, scope):
        return checker().check(draft(scope=scope), impact=no_links)

    def test_an_example_without_the_matrix_report_is_reported(self):
        # Ticket 852's miss: an example changed, the matrix report wasn't in scope. Fails today: no module.
        findings = self.check("capsuleer-schemas/examples/valid/contrast-edges.json, crates/capsule-compiler/src/contrast.rs,"
                              " app/demo-image.json, PRD/traceability.yaml. Out of scope: app/src/**.")
        stale = found(findings, "stale")
        self.assertTrue(any("capsuleer-schemas/matrix/report.json" in m for m in stale), findings)
        self.assertFalse(any("app/demo-image.json" in m for m in stale), "the demo image is in scope")

    def test_a_schema_without_the_generated_bindings_reports_each_one(self):
        # Ticket 906's miss: a schema changed, the generated bindings weren't in scope. Fails today: no module.
        stale = found(self.check("capsuleer-schemas/schemas/app-image.schema.json, crates/capsule-runtime/src/lib.rs."), "stale")
        for output in ("crates/capsule-types/src/generated.rs", "crates/capsule-types/ts/capsuleer-types.ts"):
            self.assertTrue(any(output in m for m in stale), (output, stale))

    def test_directory_scope_covers_inputs_and_generated_outputs(self):
        stale = found(self.check("capsuleer-schemas/schemas/, PRD/traceability.yaml."), "stale")
        for output in ("crates/capsule-types/src/generated.rs", "crates/capsule-types/ts/capsuleer-types.ts"):
            self.assertTrue(any(output in m for m in stale), (output, stale))
        self.assertEqual(found(self.check("capsuleer-schemas/schemas/, crates/capsule-types/."), "stale"), [])
        self.assertEqual(found(self.check("capsuleer-schemas/schemas-other/."), "stale"), [])

    def test_existing_directories_without_trailing_slashes(self):
        stale = found(self.check("capsuleer-schemas/schemas, PRD/traceability.yaml."), "stale")
        for output in ("crates/capsule-types/src/generated.rs", "crates/capsule-types/ts/capsuleer-types.ts"):
            self.assertTrue(any(output in m for m in stale), (output, stale))
        self.assertEqual(found(self.check("capsuleer-schemas/schemas, crates/capsule-types."), "stale"), [])

    def test_emit_without_the_demo_image_and_the_frame_without_the_manual(self):
        # The other two freshness steps. Fails today: no module.
        cases = (("crates/capsule-compiler/src/emit.rs", "app/demo-image.json"),
                 ("packages/cas/frame/app.json", "packages/cas/manual.md"))
        for scope, output in cases:
            with self.subTest(scope=scope):
                self.assertTrue(any(output in m for m in found(self.check(scope + "."), "stale")))

    def test_generated_files_named_directly_or_by_a_folder_glob_are_not_reported(self):
        # Fails today: no module.
        findings = self.check("capsuleer-schemas/schemas/**, crates/capsule-types/**, capsuleer-schemas/examples/valid/x.json,"
                              " capsuleer-schemas/matrix/report.json, app/demo-image.json.")
        self.assertEqual(found(findings, "stale"), [])

    def test_inputs_named_only_as_out_of_scope_are_not_reported(self):
        # Fails today: no module.
        findings = self.check("scripts/example.py. Out of scope: capsuleer-schemas/schemas/**, crates/capsule-compiler/src/emit.rs.")
        self.assertEqual(found(findings, "stale"), [])

    def test_a_draft_touching_no_input_has_no_findings(self):
        # Fails today: no module.
        self.assertEqual(self.check("scripts/example.py, PRD/traceability.yaml."), [])


class SizeTests(unittest.TestCase):
    def size(self, title, planning):
        return found(checker().check(draft(title=title, planning=planning), impact=no_links), "size")

    def test_an_audit_of_more_than_two_items_is_too_big(self):
        # Ticket 1059's miss: a six-item audit. Fails today: no module.
        planning = "BRN-0025, REQ-0024, IMP-0007, IMP-0008, IMP-0009, TST-0007, TST-0008, TST-0009"
        for title in ("Records: check the compiler items against the code", "# Records: check the compiler items"):
            with self.subTest(title=title):
                self.assertTrue(self.size(title, planning))

    def test_two_items_or_a_non_audit_title_is_not_too_big(self):
        # Exactly two IMP/TST IDs is the limit; BRN/REQ/ARC don't count; only "Records:" titles. Fails today: no module.
        self.assertEqual(self.size("Records: check two items", "BRN-0025, REQ-0024, REQ-0007, ARC-0011, IMP-0009, TST-0007"), [])
        self.assertEqual(self.size("Store: a change", "IMP-0007, IMP-0008, TST-0007"), [])


class LinkedTests(unittest.TestCase):
    def linked(self, planning, done, links):
        calls = []

        def impact(item):
            calls.append(item)
            return links.get(item, [])

        findings = checker().check(draft(planning=planning, done=done), impact=impact)
        return found(findings, "linked"), calls

    def test_a_linked_item_the_done_line_changes_must_be_a_planning_id(self):
        # Fails today: no module.
        links = {"IMP-0009": ["REQ-0024", "TST-0007"]}
        for done in ("1. TST-0007's status becomes verified.", "1. TST-0007 moves to revision 6."):
            with self.subTest(done=done):
                linked, _ = self.linked("BRN-0025, REQ-0024, IMP-0009", done, links)
                self.assertTrue(any("TST-0007" in m for m in linked), linked)
                self.assertFalse(any("REQ-0024" in m for m in linked), "REQ-0024 is already a planning ID")

    def test_no_finding_when_the_item_is_listed_or_the_done_line_leaves_it_alone(self):
        # Fails today: no module.
        links = {"IMP-0009": ["TST-0007"]}
        listed, _ = self.linked("IMP-0009, TST-0007", "1. TST-0007's status becomes verified.", links)
        untouched, _ = self.linked("IMP-0009", "1. The emitter carries the units.", links)
        self.assertEqual((listed, untouched), ([], []))

    def test_implemented_status_change_requires_linked_item(self):
        linked, _ = self.linked("IMP-0011", "Mark IMP-0012 implemented.", {"IMP-0011": ["IMP-0012"]})
        self.assertTrue(any("IMP-0012" in m for m in linked), linked)

    def test_evidence_change_requires_linked_item(self):
        links = {"IMP-0011": ["IMP-0012"]}
        changed, _ = self.linked("IMP-0011", "Update IMP-0012 evidence.", links)
        self.assertTrue(any("IMP-0012" in m for m in changed), changed)

    def test_preserved_status_with_real_impact(self):
        isolate_git_environment(self)
        self.enterContext(patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory",
                                                  "GIT_CONFIG_VALUE_0": ROOT.as_posix()}))
        links = checker().validator_impact("IMP-0011")
        self.assertIn("IMP-0012", links)
        self.assertIn("TST-0010", links)
        for done in ("Leave IMP-0012's status unchanged.", "TST-0007 remains accepted.",
                     "TST-0007 stays accepted.", "TST-0010 remains accepted.",
                     "Record that IMP-0012 remains accepted."):
            with self.subTest(done=done):
                self.assertEqual(found(checker().check(draft(planning="IMP-0011", done=done),
                                                       impact=lambda _: links), "linked"), [])
        findings = found(checker().check(draft(planning="IMP-0011", done="Mark IMP-0012 implemented."),
                                         impact=lambda _: links), "linked")
        self.assertTrue(any("IMP-0012" in message for message in findings), findings)
        for done in ("Mark IMP-0012 and TST-0010 implemented.",
                     "Update evidence for IMP-0012 and TST-0010."):
            with self.subTest(done=done):
                findings = found(checker().check(draft(planning="IMP-0011", done=done),
                                                 impact=lambda _: links), "linked")
                for item in ("IMP-0012", "TST-0010"):
                    self.assertTrue(any(item in message for message in findings), findings)

    def test_sentence_boundaries_and_preservation_words(self):
        links = {"IMP-0011": ["IMP-0012", "TST-0010"]}
        for separator in (". ", ";", "\n"):
            for word in ("unchanged", "remains", "stays", "leave", "keep"):
                with self.subTest(separator=separator, word=word):
                    findings, _ = self.linked("IMP-0011", f"IMP-0012 implemented {word}{separator}TST-0010 revision.", links)
                    self.assertEqual(len(findings), 1, findings)
                    self.assertIn("TST-0010", findings[0])

    def test_only_imp_and_tst_ids_are_looked_up(self):
        # Fails today: no module.
        _, calls = self.linked("BRN-0025, REQ-0024, ARC-0011, IMP-0009, TST-0007", "1. It works.", {})
        self.assertEqual(sorted(set(calls)), ["IMP-0009", "TST-0007"])


class CommandTests(unittest.TestCase):
    def run_checker(self, text):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "DRAFT.md"
            path.write_text(text, encoding="utf-8")
            return subprocess.run([sys.executable, "-B", str(ROOT / "scripts/ticket_check.py"), str(path)],
                                  capture_output=True, text=True, cwd=ROOT, creationflags=HIDDEN, timeout=120)

    def test_findings_are_printed_and_exit_non_zero(self):
        # Fails today: the script doesn't exist (exit 2, nothing printed about the report).
        result = self.run_checker(draft(scope="capsuleer-schemas/examples/valid/x.json."))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("capsuleer-schemas/matrix/report.json", result.stdout)

    def test_a_clean_draft_exits_zero(self):
        # Fails today: the script doesn't exist (exit 2).
        result = self.run_checker(draft())
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_a_draft_without_a_scope_section_is_refused_by_name(self):
        # Bad input is refused, never guessed at. Fails today: the script doesn't exist.
        result = self.run_checker(draft().replace("Scope:", "Notes:"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Scope", result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_ignored_draft_with_real_impact_reports_linked_item(self):
        isolate_git_environment(self)
        self.enterContext(patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory",
                                                  "GIT_CONFIG_VALUE_0": ROOT.as_posix()}))
        with tempfile.TemporaryDirectory(dir=ROOT / "temp") as folder:
            path = Path(folder) / "ticket-draft.md"
            path.write_text(draft(planning="IMP-0011", done="Mark IMP-0012 implemented."), encoding="utf-8")
            result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/ticket_check.py"), str(path)],
                                    capture_output=True, text=True, cwd=ROOT, creationflags=HIDDEN, timeout=120)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("linked:", result.stdout)
        self.assertIn("IMP-0012", result.stdout)
        self.assertNotIn("Impact check", result.stderr)

    def test_ticket_1059_without_tests_section_reports_size(self):
        text = '''Records: check IMP-0022 (the schema revision) and its tests against the code

Goal: IMP-0022 (revise the schema set: experiment fixes and the scripting model) is still "accepted" in PRD/implementation.yaml, though every step has landed (memory.yaml cas_schema_revision: steps 1A to 8 and the secret type, tickets 1 to 282). Its tests TST-0022, TST-0023, TST-0024, TST-0025 and TST-0026 are also still "accepted". This ticket checks each against the code and moves a status only where the evidence meets the validator's rules, as tickets 740, 809 and 823 did for theirs.

Planning IDs: IMP-0022, TST-0022, TST-0023, TST-0024, TST-0025, TST-0026 (and the REQ and ARC items they link to; run `validate_traceability.py --impact IMP-0022` first and keep every linked item it lists in view)

Done when:
1. A new PRD/research/imp-0022-audit.md takes each item's description, clause by clause, and records for each clause: met (with file:line, test name or example file as evidence), partly met, or not met (what's missing). Follow PRD/research/compiler-audit.md's format. The schema-level parts of TST-0022, TST-0023, TST-0025 and TST-0026 are judged separately from their runtime parts.
2. Statuses move only where every clause is met and the validator's stage rules for that status are satisfied (implemented needs its artifacts mapped; verified needs evidence). Bump revisions, add history and acknowledge dependants exactly as PRD/README.md says. Leave items with gaps "accepted", and list their gaps in the audit.
3. Run the evidence commands you cite (node capsuleer-schemas/validate.mjs, the cargo tests you name) and record their results in the audit. Don't rely on old results.
4. validate_traceability.py --base origin/main passes, and so does `--impact` for every item you changed.

Scope: PRD/research/imp-0022-audit.md (new), PRD/implementation.yaml (only these items' status, revision, history and evidence), the review acknowledgements the impact check requires, PRD/traceability.yaml. Out of scope: any code, schema or example change. Report a gap; don't fix it.

Notes: This is a records ticket; the audit file is its deliverable (pattern check_only_ticket_writes_a_file). PRD/implementation.yaml is shared with every records ticket, so if main moves, merge it in and bump the document revision past main's.
'''
        isolate_git_environment(self)
        self.enterContext(patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory",
                                                  "GIT_CONFIG_VALUE_0": ROOT.as_posix()}))
        with tempfile.TemporaryDirectory(dir=ROOT / "temp") as folder:
            path = Path(folder) / "ticket-draft.md"
            path.write_text(text, encoding="utf-8")
            result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/ticket_check.py"), str(path)],
                                    capture_output=True, text=True, cwd=ROOT, creationflags=HIDDEN, timeout=300)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("size:", result.stdout)
        self.assertNotIn("Ticket check failed", result.stderr)


class SkillTests(unittest.TestCase):
    def test_opening_a_ticket_says_to_run_the_checker_before_ticket_add(self):
        # Done 3. Fails today: the section doesn't mention the checker.
        text = (ROOT / ".claude/skills/capsuleer-lead/SKILL.md").read_text(encoding="utf-8")
        section = text.split("## Opening a ticket", 1)[1].split("\n## ", 1)[0]
        self.assertIn("scripts/ticket_check.py", section)
        self.assertIn("ticket add", section)
        self.assertIn("traceability-venv", section, "the validation venv's Python by its full path")


if __name__ == "__main__":
    unittest.main()
