# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
"""Acceptance tests for scripts/ticket_check.py, the lead's check of a draft ticket before `ticket add` (ticket 1070).

The interface these tests expect:
- ticket_check.GENERATED: one table, a sequence of rows, each a mapping with "step" (the exact name of a freshness
  step in .github/workflows/traceability.yml), "inputs" (glob patterns of the files that can make it stale) and
  "outputs" (the generated files that step checks).
- ticket_check.check(text, impact=None, git=None) -> list of findings, each a mapping with "kind" ("stale", "size",
  "linked", "output", "outside", "host", "depends", "consumer", "overlap", or "note" for how the check ran) and a
  human-readable "message" naming the file or planning ID it is about. `impact` is a callable from a planning ID to
  the IDs linked to it; None means the validator's --impact. `git` is a callable taking git's arguments and returning
  its output (raising ValueError on failure); None runs git hidden in the repository.
- The draft's first non-empty line is its title (a leading Markdown "#" is ignored); then the lead skill's sections.
- Run as `python -B scripts/ticket_check.py DRAFT.md`: prints its findings and exits non-zero if there are any.
"""
import importlib
import json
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
          scope="scripts/example.py, PRD/traceability.yaml. Out of scope: everything else.", tests="python -B -m unittest",
          goal="a change.", extra="", advances="REQ-0024: the compiler checks a world and explains every refusal.",
          critical="", probe=None):
    probe = PROBE_LINE if probe is None else probe
    head = (f"Advances: {advances}\n" if advances else "") + (f"Critical: {critical}\n" if critical else "")
    return (f"{title}\n\nGoal: {goal}\n{head}Planning IDs: {planning}\nDone when: {done}\nScope: {scope}\n"
            f"Tests: {tests}\nTraceability: map every changed file, refresh hashes, the validator passes.\n"
            + (f"Probe: {probe}\n" if probe else "") + extra)


# A probe that touched and broke nothing, on a base FakeGit treats as on origin/main.
PROBE_LINE = "abc1234 temp/probes/test.json"
PROBE_RECORD = {"commit": "abc1234def5678", "base": "b50610f", "touched": [], "failing": []}


def setUpModule():
    # Unit tests read this record instead of temp/probes; ProbeTests pass their own.
    patcher = patch.object(checker(), "read_probe", lambda _path: dict(PROBE_RECORD))
    patcher.start()
    unittest.addModuleCleanup(patcher.stop)


def no_links(_id):
    return []


def no_git(*_args):
    return ""


class FakeGit:
    """Answers the checker's git calls from fixed data: merged ticket numbers and unmerged seat branches' files."""

    def __init__(self, merged=(), branches=None, offline=False, no_main=False):
        self.merged, self.branches, self.offline, self.calls = set(merged), branches or {}, offline, []
        self.no_main = no_main

    def __call__(self, *args):
        self.calls.append(args)
        if args[0] == "fetch":
            if self.offline:
                raise ValueError("git fetch origin failed: could not resolve host")
            return ""
        if args[0] == "rev-parse":
            if self.no_main:
                raise ValueError("git rev-parse --verify --quiet origin/main failed: ")
            return "b50610f\n"
        if args[0] == "log":
            grep = args[args.index("--grep") + 1]
            return "b50610f\n" if any(grep == f"/ticket-{n}$" for n in self.merged) else ""
        if args[0] == "for-each-ref":
            return "".join(f"{branch}\n" for branch in self.branches)
        if args[0] == "merge-base":
            return ""
        if args[0] == "diff" and "..." not in args[-1]:
            return ""
        if args[0] == "diff":
            return "".join(f"{path}\n" for path in self.branches[args[-1].split("...", 1)[1]])
        raise AssertionError(f"unexpected git call {args}")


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
        return checker().check(draft(scope=scope), impact=no_links, git=no_git)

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
        return found(checker().check(draft(title=title, planning=planning), impact=no_links, git=no_git), "size")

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

    def scoped(self, scope, done="1. It works.", advances=""):
        text = draft(scope=scope, done=done, advances=advances, critical="" if advances else "breaks main: the suite fails.")
        return found(checker().check(text, impact=no_links, git=no_git), "size")

    def test_a_scope_spanning_the_schema_set_and_the_app_is_too_big(self):
        # Tickets 2248, 2250 and 2259 bundled a catalogue setting with the app behaviour that reads it, and kept
        # running past a seat's hour.
        for schema in ("capsuleer-schemas/catalogue/settings.json", "capsuleer-schemas/schemas/capsule.schema.json",
                       "crates/capsule-compiler/src/types.rs"):
            with self.subTest(schema=schema):
                self.assertTrue(self.scoped(f"{schema}, app/src/App.tsx, PRD/traceability.yaml"))

    def test_a_feature_slice_may_run_from_the_schema_through_the_app(self):
        # owner, 2026-11-04: features land end to end; the split rule is for everything else.
        self.assertEqual(self.scoped("capsuleer-schemas/catalogue/settings.json, app/src/App.tsx, PRD/traceability.yaml",
                                     advances="REQ-0033: switching theme restyles every capsule with no reload."), [])

    def test_one_layer_or_a_rebuilt_image_is_not_too_big(self):
        # The app's images are rebuilt outputs, not app behaviour; a schema change may rebuild them.
        self.assertEqual(self.scoped("capsuleer-schemas/catalogue/settings.json, app/cas-image.json, PRD/traceability.yaml"), [])
        self.assertEqual(self.scoped("app/src/App.tsx, app/src/style.css, PRD/traceability.yaml"), [])
        # Another open ticket's files, named so the seat leaves them alone, are not this ticket's layer.
        self.assertEqual(self.scoped("capsuleer-schemas/schemas/capsule.schema.json, PRD/traceability.yaml. Tickets 2220"
                                     " (app tests) and 2224 (the cog, app/src/menu.tsx) are open; don't edit their files."), [])

    def test_more_than_five_done_lines_is_too_big(self):
        six = "\n".join(f"{n}. Part {n} works." for n in range(1, 7))
        five = "\n".join(f"{n}. Part {n} works." for n in range(1, 6))
        self.assertTrue(self.scoped("app/src/App.tsx", done=six))
        self.assertEqual(self.scoped("app/src/App.tsx", done=five), [])


class LinkedTests(unittest.TestCase):
    def linked(self, planning, done, links):
        calls = []

        def impact(item):
            calls.append(item)
            return links.get(item, [])

        findings = checker().check(draft(planning=planning, done=done), impact=impact, git=no_git)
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
                                                       impact=lambda _: links, git=no_git), "linked"), [])
        findings = found(checker().check(draft(planning="IMP-0011", done="Mark IMP-0012 implemented."),
                                         impact=lambda _: links, git=no_git), "linked")
        self.assertTrue(any("IMP-0012" in message for message in findings), findings)
        for done in ("Mark IMP-0012 and TST-0010 implemented.",
                     "Update evidence for IMP-0012 and TST-0010."):
            with self.subTest(done=done):
                findings = found(checker().check(draft(planning="IMP-0011", done=done),
                                                 impact=lambda _: links, git=no_git), "linked")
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


def kinds(text, kind, git=no_git):
    return found(checker().check(text, impact=no_links, git=git), kind)


class OutputTests(unittest.TestCase):
    # Failure type 3: a check-only turn that changes no file fails and loses its findings.
    def test_a_check_only_title_without_a_tracked_output_is_reported(self):
        for title, extra in (("Records: check IMP-0022", ""), ("Compiler: audit the emitter", ""),
                             ("Runtime: measure the call time", "Output: temp/timings.md\n")):
            with self.subTest(title=title):
                messages = kinds(draft(title=title, extra=extra), "output")
                self.assertEqual(len(messages), 1, messages)
                self.assertIn("check_only_ticket_writes_a_file", messages[0])

    def test_a_tracked_output_or_a_change_title_is_not_reported(self):
        self.assertEqual(kinds(draft(title="Records: check IMP-0022", extra="Output: PRD/research/imp-0022-audit.md\n"),
                               "output"), [])
        self.assertEqual(kinds(draft(title="Store: one change"), "output"), [])
        # The change-set draft's title: a code change whose title only mentions checkers.
        self.assertEqual(kinds(draft(title="Change sets: carry setting values, checked by both checkers"), "output"), [])


class OutsideTests(unittest.TestCase):
    # Failure type 6: stages see only the ticket, never the mail, Lobby or the lead's temp/.
    def test_references_outside_the_ticket_are_reported(self):
        for field, value in (("goal", "do what owner asked, see the thread."), ("done", "1. Per the mail, it works."),
                             ("tests", "the cases in temp/cases.md"), ("goal", "as message #6282 says."),
                             ("done", "1. As Lobby 6288 agreed.")):
            with self.subTest(value=value):
                messages = kinds(draft(**{field: value}), "outside")
                self.assertEqual(len(messages), 1, messages)
                self.assertIn("paste what it needs into the ticket", messages[0])

    def test_a_self_contained_ticket_is_not_reported(self):
        self.assertEqual(kinds(draft(goal="see the schema in capsuleer-schemas/README.md.",
                                     done="1. The message names its entry.", tests="python -B -m unittest"), "outside"), [])
        # Scope and Notes may mention temp/ (the lead's own drafts), only Goal, Done when and Tests reach the seat's work.
        self.assertEqual(kinds(draft(scope="scripts/example.py. Out of scope: temp/x.md."), "outside"), [])


class HostTests(unittest.TestCase):
    # Failure type 7: seats have network but no host access (memory.yaml interchat.seat_network).
    def test_host_work_in_done_or_tests_is_reported(self):
        for field, value in (("done", "1. Best of two on linux-host under 50 s."), ("tests", "a live probe of the Fork host"),
                             ("done", "1. Time it on the booked card.")):
            with self.subTest(value=value):
                messages = kinds(draft(**{field: value}), "host")
                self.assertEqual(len(messages), 1, messages)
                self.assertIn("interchat.seat_network", messages[0])

    def test_seat_work_is_not_reported(self):
        self.assertEqual(kinds(draft(done="1. cargo test passes.", tests="cargo test -p capsule-runtime",
                                     goal="the lead times it on linux-host at sign-off."), "host"), [])


class DependsTests(unittest.TestCase):
    # Failure type 10: a ticket built on work that hasn't merged.
    def test_an_unmerged_ticket_it_builds_on_is_reported(self):
        git = FakeGit(merged={"1156"})
        messages = kinds(draft(extra="Builds on: ticket 1156, ticket 1211\n"), "depends", git)
        self.assertEqual(messages, ["ticket 1211 isn't merged on origin/main"])
        self.assertIn(("log", "origin/main", "--merges", "-E", "--grep", "/ticket-1211$", "--format=%h"), git.calls)
        self.assertEqual(git.calls[0], ("fetch", "origin"))

    def test_merged_tickets_or_none_are_not_reported(self):
        self.assertEqual(kinds(draft(extra="Builds on: ticket 1156\n"), "depends", FakeGit(merged={"1156"})), [])
        self.assertEqual(kinds(draft(extra="Builds on: none\n"), "depends", FakeGit()), [])

    def test_an_offline_fetch_is_said_and_the_check_still_runs(self):
        findings = checker().check(draft(extra="Builds on: ticket 1211\n"), impact=no_links, git=FakeGit(offline=True))
        self.assertTrue(any("fetch" in m for m in found(findings, "note")), findings)
        self.assertEqual(found(findings, "depends"), ["ticket 1211 isn't merged on origin/main"])

    def test_a_checkout_without_origin_main_skips_the_git_checks_with_a_note(self):
        # A test's linked worktree or a scratch clone has no origin/main; the checker must not crash there.
        findings = checker().check(draft(extra="Builds on: ticket 1211\n"), impact=no_links, git=FakeGit(no_main=True))
        self.assertTrue(any("no origin/main" in m for m in found(findings, "note")), findings)
        self.assertEqual(found(findings, "depends") + found(findings, "overlap"), [])

    def test_the_real_merge_subject_matches_and_a_prefix_does_not(self):
        # Merge subjects read "Merge pull request #191 from weyaisoft/seat/cap-dev/ticket-1156" (b50610f on main).
        isolate_git_environment(self)
        self.enterContext(patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory",
                                                  "GIT_CONFIG_VALUE_0": ROOT.as_posix()}))
        log = checker().run_git
        self.assertTrue(log("log", "origin/main", "--merges", "-E", "--grep", "/ticket-1156$", "--format=%h").strip())
        self.assertFalse(log("log", "origin/main", "--merges", "-E", "--grep", "/ticket-115$", "--format=%h").strip())


class ConsumerTests(unittest.TestCase):
    # Failure type 14: a consumer of the app image changed without the emitter that produces it.
    DONE = "1. The runtime reads the new image field."

    def test_a_consumer_without_its_producer_is_reported(self):
        for scope in ("crates/capsule-runtime/src/lib.rs, PRD/traceability.yaml.",
                      "app/src/image.ts, crates/capsule-compiler/src/emit.rs."):
            with self.subTest(scope=scope):
                self.assertEqual(kinds(draft(done=self.DONE, scope=scope), "consumer"),
                                 ["the image's producer is out of scope"])

    def test_the_producer_in_scope_or_ruled_out_is_not_reported(self):
        both = "crates/capsule-compiler/src/emit.rs, capsuleer-schemas/schemas/app-image.schema.json"
        for scope in (f"crates/capsule-runtime/src/lib.rs, {both}.",
                      "app/src/image.ts. Out of scope: emit (the image already carries the field)."):
            with self.subTest(scope=scope):
                self.assertEqual(kinds(draft(done=self.DONE, scope=scope), "consumer"), [])
        self.assertEqual(kinds(draft(done="1. Calls return their error code.",
                                     scope="crates/capsule-runtime/src/lib.rs."), "consumer"), [])


class OverlapTests(unittest.TestCase):
    # Failure type 10: two tickets in flight on the same files, neither knowing of the other.
    BRANCHES = {"origin/seat/cap-dev-2/ticket-379": ["PRD/traceability.yaml", "crates/capsule-runtime/src/lib.rs",
                                                     "crates/capsule-runtime/tests/corpus.rs"]}

    def test_an_unnamed_seat_branch_touching_the_scope_is_reported(self):
        messages = kinds(draft(scope="crates/capsule-runtime/, PRD/traceability.yaml."), "overlap",
                         FakeGit(branches=self.BRANCHES))
        self.assertEqual(messages, ["ticket 379 touches crates/capsule-runtime/src/lib.rs, "
                                    "crates/capsule-runtime/tests/corpus.rs; name it in Scope with what it adds"])

    def test_a_named_or_disjoint_branch_is_not_reported(self):
        git = FakeGit(branches=self.BRANCHES)
        self.assertEqual(kinds(draft(scope="crates/capsule-runtime/src/lib.rs (ticket 379 adds digest; keep it)."),
                               "overlap", git), [])
        self.assertEqual(kinds(draft(scope="scripts/example.py, PRD/traceability.yaml."), "overlap", git), [])
        self.assertEqual(kinds(draft(scope="crates/capsule-runtime/src/lib.rs (ticket 3790)."), "overlap", git)[:1],
                         ["ticket 379 touches crates/capsule-runtime/src/lib.rs; name it in Scope with what it adds"])


class MoreSizeTests(unittest.TestCase):
    def test_an_audit_title_counts_as_a_records_audit(self):
        planning = "IMP-0007, IMP-0008, TST-0007"
        self.assertTrue(kinds(draft(title="Compiler: audit the emitter items", planning=planning), "size"))
        self.assertEqual(kinds(draft(title="Compiler: auditing helper", planning=planning), "size"), [])

    def test_more_than_one_measurement_is_too_big(self):
        done = "1. Measure the call time, best of two.\n2. The median frame time is under 16 ms.\n3. Tests pass."
        self.assertEqual(kinds(draft(done=done), "size"), ["more than one measurement in one ticket; split it"])
        self.assertEqual(kinds(draft(done="1. Measure the call time, best of two.\n2. Tests pass."), "size"), [])


class PriorityTests(unittest.TestCase):
    """owner, 2026-11-04: land features first; a ticket advances a requirement or fixes something critical."""

    def priority(self, text):
        return found(checker().check(text, impact=no_links, git=no_git), "priority")

    def test_a_ticket_that_says_neither_what_it_advances_nor_why_it_is_critical_is_refused(self):
        self.assertEqual(len(self.priority(draft(advances=""))), 1)

    def test_advances_must_name_a_requirement(self):
        self.assertEqual(self.priority(draft(advances="the frame looks better.")), ["Advances names no REQ item"])

    def test_critical_must_say_what_it_blocks_breaks_or_loses(self):
        self.assertEqual(len(self.priority(draft(advances="", critical="a flaky test is annoying."))), 1)
        for reason in ("blocks REQ-0030: layouts can't be applied.", "breaks main: the app suite fails.",
                       "loses data: a save drops stored values."):
            self.assertEqual(self.priority(draft(advances="", critical=reason)), [], reason)

    def test_planning_ids_must_name_items(self):
        self.assertEqual(self.priority(draft(planning="the IDs app/src/App.tsx already cites")),
                         ["Planning IDs must name items, not the IDs a file already cites"])

    def test_an_audit_waits_on_the_triage_board_unless_critical(self):
        title = "Records: re-check IMP-0017 against the code"
        self.assertEqual(len(self.priority(draft(title=title))), 1)
        self.assertEqual(self.priority(draft(title=title, critical="blocks REQ-0030: its status is wrong.")), [])

    def test_a_feature_ticket_passes(self):
        self.assertEqual(self.priority(draft()), [])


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
        # A real probe record on origin/main, so the command line checks it as the lead's draft would be checked.
        isolate_git_environment(self)
        self.enterContext(patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory",
                                                  "GIT_CONFIG_VALUE_0": ROOT.as_posix()}))
        main = subprocess.run(["git", "rev-parse", "origin/main"], capture_output=True, text=True, cwd=ROOT,
                              creationflags=HIDDEN)
        if main.returncode:
            self.skipTest("no origin/main in this checkout")
        record = ROOT / "temp/probes/ticket-check-clean.json"
        record.parent.mkdir(parents=True, exist_ok=True)
        record.write_text(json.dumps({"commit": "abc1234def", "base": main.stdout.strip(),
                                      "touched": ["scripts/example.py"], "failing": []}), encoding="utf-8")
        self.addCleanup(record.unlink)
        result = self.run_checker(draft(probe="abc1234 temp/probes/ticket-check-clean.json"))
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
3. Run the evidence commands you cite (capc corpus, the cargo tests you name) and record their results in the audit. Don't rely on old results.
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



class ProbeTests(unittest.TestCase):
    """A brief must rest on a spike of the change on main (pattern probe_the_brief_on_main, 2026-11-05)."""

    def run_check(self, text, record=None, git=None):
        record = dict(PROBE_RECORD, **(record or {}))
        return found(checker().check(text, no_links, git or FakeGit(), load_probe=lambda _path: record), "probe")

    def test_a_draft_without_a_probe_is_refused(self):
        self.assertTrue(any("no Probe line" in m for m in self.run_check(draft(probe=""))))

    def test_a_malformed_probe_line_is_refused(self):
        self.assertTrue(any("Probe must read" in m for m in self.run_check(draft(probe="I checked it"))))

    def test_a_record_for_another_commit_is_refused(self):
        messages = self.run_check(draft(), {"commit": "fff0000aaa"})
        self.assertTrue(any("records commit fff0000aaa" in m for m in messages))

    def test_a_probe_off_main_is_refused(self):
        class OffMain(FakeGit):
            def __call__(self, *args):
                if args[0] == "merge-base":
                    raise ValueError("not an ancestor")
                return super().__call__(*args)
        self.assertTrue(any("isn't on origin/main" in m for m in self.run_check(draft(), git=OffMain())))

    def test_main_moving_over_a_probed_file_asks_for_a_new_probe(self):
        class Moved(FakeGit):
            def __call__(self, *args):
                if args[0] == "diff" and "..." not in args[-1]:
                    return "scripts/example.py\nPRD/traceability.yaml\n"
                return super().__call__(*args)
        messages = self.run_check(draft(), {"touched": ["scripts/example.py", "PRD/traceability.yaml"]}, git=Moved())
        self.assertEqual(messages, ["main has changed scripts/example.py since the probe; re-probe"])

    def test_every_touched_or_failing_file_must_be_named(self):
        # 2697: the version bump broke tests and the runtime the brief left out; 2707: the type the renderer needed.
        messages = self.run_check(draft(), {"touched": ["scripts/example.py", "capsuleer-schemas/catalogue/core.json"],
                                            "failing": ["crates/capsule-runtime/tests/test_recordings.rs"]})
        self.assertEqual(len(messages), 2, messages)
        self.assertTrue(any("capsuleer-schemas/catalogue/core.json" in m for m in messages))
        self.assertTrue(any("crates/capsule-runtime/tests/test_recordings.rs" in m for m in messages))

    def test_out_of_scope_and_folders_count_as_named(self):
        scope = "scripts/, PRD/traceability.yaml. Out of scope: crates/capsule-runtime/tests/test_recordings.rs."
        messages = self.run_check(draft(scope=scope), {"touched": ["scripts/example.py"],
                                                       "failing": ["crates/capsule-runtime/tests/test_recordings.rs"]})
        self.assertEqual(messages, [])

    def test_a_check_only_ticket_may_say_none(self):
        text = draft(title="Records: audit IMP-0011", probe="none: no code change", critical="breaks main",
                     extra="Output: PRD/research/imp-0011-audit.md\n")
        self.assertEqual(self.run_check(text), [])

    def test_a_change_ticket_may_not_say_none(self):
        self.assertTrue(self.run_check(draft(probe="none")))

    def test_an_amendment_is_checked_on_its_scope_and_probe(self):
        text = "Scope: scripts/example.py.\nProbe: abc1234 temp/probes/test.json\n"
        record = dict(PROBE_RECORD, touched=["scripts/example.py", "fork/capsule-store/src/lib.rs"])
        messages = checker().check_probe(checker().sections_of(text), FakeGit(), lambda _path: record)
        self.assertEqual([m["message"] for m in messages],
                         ["the probe touched or broke fork/capsule-store/src/lib.rs; name it in Scope or Out of scope,"
                          " with what the seat does about it"])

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
