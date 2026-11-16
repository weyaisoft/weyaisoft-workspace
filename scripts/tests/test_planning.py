"""Planning-record checks, run against isolated Git repositories under temp/."""
from __future__ import annotations

import copy
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))  # git_test_support, beside this file.
import validate_planning as plan
import spec
from git_test_support import isolate_git_environment


def link(identity, relation):
    return {"id": identity, "relation": relation, "reviewed_revision": 1,
            "review_note": "Reviewed the initial contract."}


def item(identity, links=(), status="accepted"):
    kind = {"BRN": "idea", "REQ": "requirement", "ARC": "component", "IMP": "task", "TST": "automated_test"}[identity[:3]]
    return {"id": identity, "revision": 1, "kind": kind,
            "title": f"Contract for {identity}", "description": "A concrete fixture contract.",
            "status": status, "origin_ids": ["BRN-0001"], "links": list(links),
            "history": [{"revision": 1, "summary": "Initial contract."}], "evidence": []}


class PlanningTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / "temp").mkdir(exist_ok=True)
        self.work = tempfile.TemporaryDirectory(prefix="planning-tests-", dir=ROOT / "temp")
        self.addCleanup(self.work.cleanup)
        self.root = Path(self.work.name)
        self.docs = {}
        seeds = [
            [item("BRN-0001")],
            [item("REQ-0001", [link("BRN-0001", "derives_from")])],
            [item("ARC-0001", [link("REQ-0001", "implements")])],
            [item("IMP-0001", [link("REQ-0001", "implements"), link("ARC-0001", "implements")], "implemented"),
             item("TST-0001", [link("REQ-0001", "verifies"), link("IMP-0001", "depends_on")])],
        ]
        for index, ((path, (kind, _)), records) in enumerate(zip(plan.DOCUMENTS.items(), seeds), 1):
            self.docs[path] = {"schema_version": 1, "id": f"DOC-{index:04d}", "revision": 1,
                               "document": kind, "status": "draft", "title": kind, "items": records}
        self.write("templates/schemas/planning.schema.json",
                   (ROOT / "templates/schemas/planning.schema.json").read_text(encoding="utf-8"))
        self.write("acceptance.py", "assert True\n")
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Planning tests")
        self.git("config", "user.email", "planning-tests@example.invalid")
        self.git("config", "core.autocrlf", "false")
        self.save()

    def git(self, *args):
        result = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True,
                                creationflags=plan.HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def write(self, relative, content):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8", newline="\n")

    def save(self):
        for path, doc in self.docs.items():
            self.write(path, yaml.safe_dump(doc, sort_keys=False))

    def record(self, identity):
        return next(record for doc in self.docs.values() for record in doc["items"] if record["id"] == identity)

    def commit(self):
        self.save()
        self.git("add", ".")
        self.git("commit", "-qm", "Record fixture baseline")
        return self.git("rev-parse", "HEAD")

    def rejected(self, message, base=None):
        self.save()
        with self.assertRaisesRegex(plan.RecordError, message):
            plan.validate(self.root, base=base)

    def bump(self, identity):
        record = self.record(identity)
        record["revision"] += 1
        record["history"].append({"revision": record["revision"], "summary": "Change the contract."})
        for doc in self.docs.values():
            for other in doc["items"]:
                for reference in other["links"]:
                    if reference["id"] == identity:
                        reference["reviewed_revision"] = record["revision"]
                        reference["review_note"] = "Reviewed the changed contract; no further change needed."

    def test_accepted_plan_with_delivery_chain_is_valid(self):
        result = plan.validate(self.root)
        self.assertEqual(result["items"], 5)

    def test_schema_rejects_unknown_fields(self):
        self.record("REQ-0001")["unreviewed_extra_field"] = "unsupported"
        self.rejected("Additional properties")

    def test_duplicate_yaml_key_is_rejected(self):
        path = self.root / "PRD/prd.yaml"
        with path.open("a", encoding="utf-8") as output:
            output.write("revision: 9\n")
        with self.assertRaisesRegex(plan.RecordError, "Duplicate YAML key"):
            plan.validate(self.root)

    def test_duplicate_item_id_is_rejected(self):
        self.docs["PRD/prd.yaml"]["items"].append(copy.deepcopy(self.record("REQ-0001")))
        self.rejected("Duplicate ID")

    def test_item_in_wrong_document_is_rejected(self):
        moved = self.docs["PRD/prd.yaml"]["items"].pop()
        self.docs["PRD/brainstorm.yaml"]["items"].append(moved)
        self.rejected("misplaced item")

    def test_dangling_dependency_is_rejected(self):
        self.record("ARC-0001")["links"][0]["id"] = "REQ-9999"
        self.rejected("unknown linked item REQ-9999")

    def test_invalid_relation_type_is_rejected(self):
        self.record("ARC-0001")["links"][0]["relation"] = "verifies"
        self.rejected("invalid verifies link")

    def test_dependency_cycle_is_rejected(self):
        second = item("REQ-0002", [link("BRN-0001", "derives_from"), link("REQ-0001", "depends_on")])
        self.docs["PRD/prd.yaml"]["items"].append(second)
        self.record("REQ-0001")["links"].append(link("REQ-0002", "depends_on"))
        self.rejected("Dependency cycle")

    def test_origin_must_follow_actual_lineage(self):
        second = item("BRN-0002")
        second["origin_ids"] = ["BRN-0002"]
        self.docs["PRD/brainstorm.yaml"]["items"].append(second)
        self.record("REQ-0001")["origin_ids"] = ["BRN-0002"]
        self.rejected("origin_ids must match reachable brainstorm")

    def test_stale_review_fails_but_impact_lists_transitive_dependents(self):
        root_item = self.record("BRN-0001")
        root_item["revision"] = 2
        root_item["history"].append({"revision": 2, "summary": "Change the original intent."})
        self.save()
        with self.assertRaisesRegex(plan.RecordError, "stale review"):
            plan.validate(self.root)
        report = plan.validate(self.root, impact="BRN-0001")
        self.assertEqual(report["mode"], "impact_only")
        self.assertEqual(set(report["items"]), {"BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001", "TST-0001"})

    def test_future_review_revision_is_rejected(self):
        self.record("ARC-0001")["links"][0]["reviewed_revision"] = 2
        self.rejected("future revision")

    def test_retired_item_cannot_claim_future_review(self):
        retired = item("REQ-0002", [link("BRN-0001", "derives_from")], "retired")
        retired["links"][0]["reviewed_revision"] = 999
        self.docs["PRD/prd.yaml"]["items"].append(retired)
        self.rejected("future revision")

    def test_retired_item_preserves_a_stale_historical_review(self):
        retired = item("REQ-0002", [link("BRN-0001", "derives_from")], "retired")
        self.bump("BRN-0001")
        self.docs["PRD/prd.yaml"]["items"].append(retired)
        self.save()
        plan.validate(self.root)

    def test_document_change_requires_document_revision_bump(self):
        base = self.commit()
        self.docs["PRD/prd.yaml"]["title"] = "Changed document title"
        self.rejected("document changed without a revision bump", base)

    def test_item_change_requires_item_revision_bump(self):
        base = self.commit()
        self.docs["PRD/prd.yaml"]["revision"] = 2
        self.record("REQ-0001")["description"] = "Changed behavior without a new revision."
        self.rejected("content changed without a revision bump", base)

    def test_review_acknowledgement_does_not_bump_dependent_item_revision(self):
        base = self.commit()
        self.record("REQ-0001")["description"] = "Changed behavior and reviewed all affected dependencies."
        self.bump("REQ-0001")
        for path in ("PRD/prd.yaml", "PRD/architecture.yaml", "PRD/implementation.yaml"):
            self.docs[path]["revision"] = 2
        self.save()
        plan.validate(self.root, base)
        self.assertEqual(self.record("ARC-0001")["revision"], 1)
        self.assertEqual(self.record("IMP-0001")["revision"], 1)

    def test_removed_unused_id_is_rejected_against_baseline(self):
        second = item("BRN-0002")
        second["origin_ids"] = ["BRN-0002"]
        self.docs["PRD/brainstorm.yaml"]["items"].append(second)
        base = self.commit()
        self.docs["PRD/brainstorm.yaml"]["items"].pop()
        self.docs["PRD/brainstorm.yaml"]["revision"] = 2
        self.rejected("ID removed", base)

    def test_revision_history_cannot_be_rewritten(self):
        base = self.commit()
        self.docs["PRD/prd.yaml"]["revision"] = 2
        self.record("REQ-0001")["history"][0]["summary"] = "Rewrite the previous historical account."
        self.rejected("history was rewritten", base)

    def test_retired_id_cannot_be_reused(self):
        second = item("BRN-0002", status="retired")
        second["origin_ids"] = ["BRN-0002"]
        self.docs["PRD/brainstorm.yaml"]["items"].append(second)
        base = self.commit()
        second["status"] = "accepted"
        self.bump("BRN-0002")
        self.docs["PRD/brainstorm.yaml"]["revision"] = 2
        self.rejected("retired IDs cannot be reused", base)

    def test_live_dependency_cannot_reference_retired_item(self):
        self.record("REQ-0001")["status"] = "retired"
        self.rejected("active dependency REQ-0001 is retired")

    def test_draft_requirement_does_not_need_implementation(self):
        self.record("REQ-0001")["status"] = "draft"
        self.docs["PRD/architecture.yaml"]["items"] = []
        self.docs["PRD/implementation.yaml"]["items"] = []
        self.save()
        plan.validate(self.root)

    def test_implemented_requirement_needs_completed_implementation(self):
        self.record("REQ-0001")["status"] = "implemented"
        self.record("IMP-0001")["status"] = "accepted"
        self.rejected("needs architecture and completed implementation")

    def test_implementation_architecture_must_support_its_requirement(self):
        unrelated = item("REQ-0002", [link("BRN-0001", "derives_from")])
        self.docs["PRD/prd.yaml"]["items"].append(unrelated)
        self.record("ARC-0001")["links"] = [link("REQ-0002", "implements")]
        # Both requirements descend from the same brainstorm item. Valid origins
        # alone must not conceal the mismatched requirement/architecture chain.
        self.rejected("(?i)(architecture|ARC-0001).*(support|requirement|REQ-0001)")

    def test_verified_requirement_needs_evidence(self):
        self.record("REQ-0001")["status"] = "verified"
        self.rejected("verified item needs evidence")

    def test_verified_evidence_must_be_a_file_kept_in_git(self):
        self.write(".gitignore", "temp/\n")
        self.write("temp/unretained-result.txt", "Pass, but this result is ignored and untracked.\n")
        self.record("TST-0001")["status"] = "verified"
        self.record("TST-0001")["evidence"] = [
            {"path": "temp/unretained-result.txt", "check": "Run acceptance tests.", "result": "pass"}
        ]
        self.rejected("evidence must be a file kept in Git")

    def test_verified_requirement_needs_verified_acceptance_test(self):
        self.record("REQ-0001")["status"] = "verified"
        self.record("REQ-0001")["evidence"] = [{"path": "acceptance.py", "check": "Run acceptance tests.", "result": "pass"}]
        self.rejected("needs a verified acceptance test")

    def test_verified_chain_with_evidence_and_test_artifact_is_valid(self):
        for identity in ("REQ-0001", "TST-0001"):
            self.record(identity)["status"] = "verified"
            self.record(identity)["evidence"] = [{"path": "acceptance.py", "check": "Run acceptance tests.", "result": "pass"}]
        self.save()
        plan.validate(self.root)

    def test_evidence_cannot_escape_repository(self):
        self.record("TST-0001")["evidence"] = [{"path": "../outside.txt", "check": "Read external evidence.", "result": "pass"}]
        self.rejected("Unsafe repository path")

    def test_additional_brainstorm_origin_can_feed_a_shared_component(self):
        second = item("BRN-0002")
        second["origin_ids"] = ["BRN-0002"]
        requirement = item("REQ-0002", [link("BRN-0002", "derives_from")])
        requirement["origin_ids"] = ["BRN-0002"]
        self.docs["PRD/brainstorm.yaml"]["items"].append(second)
        self.docs["PRD/prd.yaml"]["items"].append(requirement)
        self.record("ARC-0001")["links"].append(link("REQ-0002", "implements"))
        for identity in ("ARC-0001", "IMP-0001", "TST-0001"):
            self.record(identity)["origin_ids"].append("BRN-0002")
        self.save()
        plan.validate(self.root)
        report = plan.validate(self.root, impact="BRN-0002")
        self.assertEqual(set(report["items"]), {"BRN-0002", "REQ-0002", "ARC-0001", "IMP-0001", "TST-0001"})

    def test_git_starts_without_a_console_window(self):
        calls = []
        real = subprocess.run

        def spy(*args, **kwargs):
            calls.append(kwargs)
            return real(*args, **kwargs)

        plan.subprocess.run = spy
        try:
            plan.git(self.root, "rev-parse", "--is-inside-work-tree")
        finally:
            plan.subprocess.run = real
        self.assertEqual(calls[0].get("creationflags"), getattr(subprocess, "CREATE_NO_WINDOW", 0))


    def add_mockup(self, name="REQ-0001", state="approved"):
        path = f"PRD/mockups/{name}.html"
        self.write(path, "<p>Mock</p>\n")
        approval = {"state": state} if state == "pending" else {"state": state, "date": "2026-11-11"}
        self.record("REQ-0001")["mockup"] = {"path": path, "approval": approval}

    def test_mockup_has_one_place_and_gates_acceptance(self):
        self.add_mockup()
        self.save()
        plan.validate(self.root)
        self.record("REQ-0001")["mockup"]["approval"] = {"state": "pending"}
        self.rejected("needs its mockup approved")
        self.record("REQ-0001")["status"] = "draft"
        self.record("ARC-0001")["status"] = "draft"
        self.record("IMP-0001")["status"] = "draft"
        self.record("TST-0001")["status"] = "draft"
        self.save()
        plan.validate(self.root)  # A draft requirement may wait on its mockup.

    def test_mockup_named_for_another_requirement_is_rejected(self):
        self.add_mockup()
        self.record("REQ-0001")["mockup"]["path"] = "PRD/mockups/REQ-0002.html"
        self.write("PRD/mockups/REQ-0002.html", "<p>Other mock</p>\n")
        self.rejected("mockup must be PRD/mockups/REQ-0001.html")

    def test_mockup_file_without_a_requirement_is_rejected(self):
        self.add_mockup()
        del self.record("REQ-0001")["mockup"]
        self.rejected("no requirement names this mockup")

    def test_prd_holds_only_records_readme_and_mockups(self):
        self.write("PRD/notes.md", "Loose notes.\n")
        self.rejected("PRD holds only the records")
        self.write("PRD/adoption.yaml", "legacy_files:\n- PRD/notes.md\n")
        self.save()
        plan.validate(self.root)  # Listed at adoption, waiting to be rehomed.
        (self.root / "PRD/notes.md").unlink()
        self.rejected("no longer exists; remove it from legacy_files")


    def test_retired_trace_record_left_by_an_older_project_is_ignored(self):
        self.write("PRD/traceability.json", '{"schema_version": 1, "files": []}\n')
        plan.validate(self.root)

    def test_records_reject_free_form_kinds_and_untyped_findings(self):
        self.record("REQ-0001")["kind"] = "product_requirement"
        self.rejected("is not one of")
        self.record("REQ-0001")["kind"] = "requirement"
        self.docs["PRD/brainstorm.yaml"]["items"].append(
            dict(item("BRN-0002"), kind="research_finding", origin_ids=["BRN-0002"]))
        self.rejected("brainstorm")
        self.record("BRN-0002")["sources"] = [{"ref": "https://example.invalid/guide", "checked": "2026-11-11"}]
        self.save()
        plan.validate(self.root)

    def test_spec_renders_from_records_and_ticket_reads_back_gaps(self):
        self.add_mockup(state="approved")
        self.record("TST-0001").update(kind="user_check", steps=["Open the app", "See the mock's layout"])
        self.docs["PRD/brainstorm.yaml"]["items"].append(
            dict(item("BRN-0002", status="draft"), kind="open_question", origin_ids=["BRN-0002"],
                 title="Which theme ships first?"))
        self.save()
        items, name = spec.load(self.root)
        text = spec.render(items, name)
        for expected in ("## Requirements and their checks", "`PRD/mockups/REQ-0001.html` (approved on 2026-11-11)",
                         "2. See the mock's layout", "## Build order", "1. **IMP-0001**", "Which theme ships first?"):
            self.assertIn(expected, text)
        brief, gaps = spec.ticket(items, "IMP-0001")
        self.assertFalse(gaps, brief)
        self.docs["PRD/brainstorm.yaml"]["items"].append(
            dict(item("BRN-0003"), kind="standing_rule", origin_ids=["BRN-0003"], title="Schema driven"))
        self.record("TST-0001")["status"] = "retired"
        self.save()
        brief, gaps = spec.ticket(*[spec.load(self.root)[0], "IMP-0001"])
        self.assertTrue(gaps)
        self.assertIn("REQ-0001 has no test or user check", brief)
        self.assertIn("**BRN-0003** Schema driven", brief)  # Standing rules are listed for the task to follow.
        with self.assertRaisesRegex(plan.RecordError, "not a delivery task"):
            spec.ticket(items, "REQ-0001")


if __name__ == "__main__":
    unittest.main(failfast=True)
