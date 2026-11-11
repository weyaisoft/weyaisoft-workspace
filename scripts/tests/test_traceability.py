# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""Behavioral regression tests using isolated Git repositories under temp/."""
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
import validate_traceability as trace
import spec
import update_trace_hashes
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


class TraceabilityTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / "temp").mkdir(exist_ok=True)
        self.work = tempfile.TemporaryDirectory(prefix="trace-tests-", dir=ROOT / "temp")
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
        for index, ((path, (kind, _)), records) in enumerate(zip(trace.DOCUMENTS.items(), seeds), 1):
            self.docs[path] = {"schema_version": 1, "id": f"DOC-{index:04d}", "revision": 1,
                               "document": kind, "status": "draft", "title": kind, "items": records}
        self.files = []
        for path in self.docs:
            self.add_mapping(path, ["BRN-0001", "REQ-0001"], role="planning")
        self.add_mapping("PRD/traceability.yaml", ["BRN-0001", "REQ-0001"], role="planning")
        for name in ("planning", "traceability"):
            path = f"templates/schemas/{name}.schema.json"
            self.write(path, (ROOT / path).read_text(encoding="utf-8"))
            self.add_mapping(path, ["BRN-0001", "REQ-0001"], mode="manifest")
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 1\n")
        self.add_mapping("sample.py", ["BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001"], role="implementation")
        self.write("acceptance.py", "# trace: BRN-0001 REQ-0001 TST-0001\nassert True\n")
        self.add_mapping("acceptance.py", ["BRN-0001", "REQ-0001", "TST-0001"], role="test")
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Traceability tests")
        self.git("config", "user.email", "trace-tests@example.invalid")
        self.git("config", "core.autocrlf", "false")
        self.save()

    def git(self, *args):
        result = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True,
                                creationflags=trace.HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def write(self, relative, content):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8", newline="\n")

    def add_mapping(self, path, identities, role="support", mode="inline", **extra):
        self.files.append({"path": path, "role": role, "mode": mode,
                           "reason": "Fixture owned by the traceability requirement.",
                           "references": [{"id": identity, "reviewed_revision": 1,
                                           "review_note": "Reviewed the initial artifact."} for identity in identities],
                           **extra})

    def save(self):
        for path, doc in self.docs.items():
            self.write(path, "# trace: BRN-0001 REQ-0001\n" + yaml.safe_dump(doc, sort_keys=False))
        # The manifest has no self-hash. Every other fixture is reviewed after setup.
        for entry in self.files:
            if entry["path"] == "PRD/traceability.yaml":
                entry["reviewed_sha256"] = None
            elif entry["mode"] == "vendored":
                entry.setdefault("reviewed_sha256", None)  # Recorded by update_trace_hashes.refresh.
            else:
                path = self.root / entry["path"]
                if path.is_file():
                    entry["reviewed_sha256"] = trace.artifact_hash(path)
        self.write("PRD/traceability.yaml", "# trace: BRN-0001 REQ-0001\n" + yaml.safe_dump({"schema_version": 1, "files": self.files}, sort_keys=False))

    def add_vendored(self, path="vendor/crates", **extra):
        # Published files carry no trace comments, as vendored code must stay byte-for-byte unchanged.
        self.write(f"{path}/demo/Cargo.toml", '[package]\nname = "demo"\nversion = "1.0.0"\n')
        self.write(f"{path}/demo/src/lib.rs", "pub fn demo() {}\n")
        self.write(f"{path}/demo/LICENSE-MIT", "MIT licence text.\n")
        fields = {"provenance": {"source": "https://crates.io/crates/demo", "version": "1.0.0"},
                  "licence": f"{path}/demo/LICENSE-MIT", **extra}
        self.add_mapping(path, ["BRN-0001", "REQ-0001"], mode="vendored", **fields)
        return self.files[-1]

    def record(self, identity):
        return next(record for doc in self.docs.values() for record in doc["items"] if record["id"] == identity)

    def commit(self):
        self.save()
        self.git("add", ".")
        self.git("commit", "-qm", "Record fixture baseline")
        return self.git("rev-parse", "HEAD")

    def rejected(self, message, base=None):
        self.save()
        with self.assertRaisesRegex(trace.TraceError, message):
            trace.validate(self.root, base=base)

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
        for entry in self.files:
            for reference in entry["references"]:
                if reference["id"] == identity:
                    reference["reviewed_revision"] = record["revision"]

    def test_accepted_plan_with_delivery_chain_is_valid(self):
        result = trace.validate(self.root)
        self.assertEqual(result["items"], 5)
        self.assertEqual(result["files"], len(self.files))

    def test_schema_rejects_unknown_fields(self):
        self.record("REQ-0001")["unreviewed_extra_field"] = "unsupported"
        self.rejected("Additional properties")

    def test_duplicate_yaml_key_is_rejected(self):
        path = self.root / "PRD/prd.yaml"
        with path.open("a", encoding="utf-8") as output:
            output.write("revision: 9\n")
        with self.assertRaisesRegex(trace.TraceError, "Duplicate YAML key"):
            trace.validate(self.root)

    def test_invalid_tracking_record_yaml_is_rejected(self):
        self.write("patterns.yaml", '# trace: BRN-0001 REQ-0001\npatterns:\n  - context: a summary containing ": " breaks\n')
        self.add_mapping("patterns.yaml", ["BRN-0001", "REQ-0001"])
        self.rejected("patterns.yaml: invalid YAML")
        self.write("patterns.yaml", "# trace: BRN-0001 REQ-0001\npatterns:\n  - context: 'a summary containing a quoted colon: is fine'\n")
        self.save()
        trace.validate(self.root)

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
        with self.assertRaisesRegex(trace.TraceError, "stale review"):
            trace.validate(self.root)
        report = trace.validate(self.root, impact="BRN-0001")
        self.assertEqual(report["mode"], "impact_only")
        self.assertEqual(set(report["items"]), {"BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001", "TST-0001"})
        self.assertIn("sample.py", report["files"])

    def test_impact_reports_dependencies_before_content_hashes_are_refreshed(self):
        path = self.root / "PRD/brainstorm.yaml"
        original = path.read_text(encoding="utf-8")
        changed = original.replace("A concrete fixture contract.", "The user's original intent changed.")
        self.assertNotEqual(original, changed)
        path.write_text(changed, encoding="utf-8", newline="\n")
        report = trace.validate(self.root, impact="BRN-0001")
        self.assertEqual(set(report["items"]), {"BRN-0001", "REQ-0001", "ARC-0001", "IMP-0001", "TST-0001"})
        self.assertIn("PRD/brainstorm.yaml", report["unreviewed_files"])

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
        trace.validate(self.root)

    def test_unmapped_new_source_file_is_rejected(self):
        self.write("unmapped.py", "# trace: BRN-0001\n")
        self.rejected("unmapped.*unmapped.py")

    def test_ignored_scratch_file_does_not_need_mapping(self):
        self.write(".gitignore", "# trace: BRN-0001 REQ-0001\ntemp/\n")
        self.add_mapping(".gitignore", ["BRN-0001", "REQ-0001"])
        self.write("temp/scratch.py", "deliberately not a tracked artifact\n")
        self.save()
        trace.validate(self.root)

    def test_mapping_and_annotations_must_agree(self):
        self.write("sample.py", "# trace: BRN-0001\nVALUE = 1\n")
        self.rejected("inline IDs differ")

    def test_source_cannot_use_manifest_mode_to_skip_annotations(self):
        next(entry for entry in self.files if entry["path"] == "sample.py")["mode"] = "manifest"
        self.rejected("comment-capable files require inline")

    def test_unknown_artifact_id_is_rejected(self):
        self.files[0]["references"].append({"id": "REQ-9999", "reviewed_revision": 1, "review_note": "Unknown."})
        self.rejected("unknown ID REQ-9999")

    def test_duplicate_artifact_mapping_is_rejected(self):
        self.files.append(copy.deepcopy(self.files[0]))
        self.rejected("Duplicate artifact path")

    def test_source_edit_without_review_hash_fails(self):
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        with self.assertRaisesRegex(trace.TraceError, "(?i)(hash|content|review)"):
            trace.validate(self.root)

    def test_hash_refresh_preserves_annotations_and_revision_reviews(self):
        self.bump("REQ-0001")
        source = next(entry for entry in self.files if entry["path"] == "sample.py")
        next(ref for ref in source["references"] if ref["id"] == "REQ-0001")["reviewed_revision"] = 1
        self.save()
        manifest_path = self.root / "PRD/traceability.yaml"
        before_text = manifest_path.read_text(encoding="utf-8")
        before = trace.read_yaml(manifest_path)
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        changed = update_trace_hashes.refresh(self.root)
        after_text = manifest_path.read_text(encoding="utf-8")
        after = trace.read_yaml(manifest_path)
        self.assertEqual(changed, ["sample.py"])
        self.assertEqual(before_text.splitlines()[0], after_text.splitlines()[0])
        expected = copy.deepcopy(before)
        next(entry for entry in expected["files"] if entry["path"] == "sample.py")["reviewed_sha256"] = trace.artifact_hash(self.root / "sample.py")
        self.assertEqual(after, expected)
        with self.assertRaisesRegex(trace.TraceError, "sample.py: stale review of REQ-0001"):
            trace.validate(self.root)

    def test_text_hash_is_stable_across_windows_and_unix_line_endings(self):
        path = self.root / "sample.py"
        original = trace.artifact_hash(path)
        path.write_bytes(path.read_bytes().replace(b"\n", b"\r\n"))
        self.assertEqual(trace.artifact_hash(path), original)
        trace.validate(self.root)

    def test_stale_artifact_revision_is_rejected_after_item_reviews_are_current(self):
        self.bump("REQ-0001")
        source = next(entry for entry in self.files if entry["path"] == "sample.py")
        next(ref for ref in source["references"] if ref["id"] == "REQ-0001")["reviewed_revision"] = 1
        self.rejected("sample.py: stale review of REQ-0001")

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
        trace.validate(self.root, base)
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
        for path in ("sample.py", "acceptance.py"):
            (self.root / path).unlink()
        self.files = [entry for entry in self.files if entry["path"] not in {"sample.py", "acceptance.py"}]
        self.save()
        trace.validate(self.root)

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

    def test_implemented_requirement_needs_implementation_artifact(self):
        self.record("REQ-0001")["status"] = "implemented"
        next(entry for entry in self.files if entry["path"] == "sample.py")["role"] = "support"
        self.rejected("implementation has no mapped artifact")

    def test_artifact_cannot_credit_an_unrelated_requirement(self):
        self.docs["PRD/prd.yaml"]["items"].append(
            item("REQ-0002", [link("BRN-0001", "derives_from")]))
        for path in ("sample.py", "acceptance.py"):
            with self.subTest(path=path):
                entry = next(entry for entry in self.files if entry["path"] == path)
                reference = next(ref for ref in entry["references"] if ref["id"] == "REQ-0001")
                original = (self.root / path).read_text(encoding="utf-8")
                reference["id"] = "REQ-0002"
                self.write(path, original.replace("REQ-0001", "REQ-0002"))
                self.rejected("missing requirement reference REQ-0001")
                reference["id"] = "REQ-0001"
                self.write(path, original)

    def test_verified_requirement_needs_evidence(self):
        self.record("REQ-0001")["status"] = "verified"
        self.rejected("verified item needs evidence")

    def test_verified_evidence_must_be_a_mapped_artifact(self):
        self.write(".gitignore", "# trace: BRN-0001 REQ-0001\ntemp/\n")
        self.add_mapping(".gitignore", ["BRN-0001", "REQ-0001"])
        self.write("temp/unretained-result.txt", "Pass, but this result is ignored and untracked.\n")
        self.record("TST-0001")["status"] = "verified"
        self.record("TST-0001")["evidence"] = [
            {"path": "temp/unretained-result.txt", "check": "Run acceptance tests.", "result": "pass"}
        ]
        self.rejected("(?i)evidence.*(mapped|artifact|tracked)")

    def test_verified_requirement_needs_verified_acceptance_test(self):
        self.record("REQ-0001")["status"] = "verified"
        self.record("REQ-0001")["evidence"] = [{"path": "acceptance.py", "check": "Run acceptance tests.", "result": "pass"}]
        self.rejected("needs a verified acceptance test")

    def test_verified_chain_with_evidence_and_test_artifact_is_valid(self):
        for identity in ("REQ-0001", "TST-0001"):
            self.record(identity)["status"] = "verified"
            self.record(identity)["evidence"] = [{"path": "acceptance.py", "check": "Run acceptance tests.", "result": "pass"}]
        self.save()
        trace.validate(self.root)

    def test_evidence_cannot_escape_repository(self):
        self.record("TST-0001")["evidence"] = [{"path": "../outside.txt", "check": "Read external evidence.", "result": "pass"}]
        self.rejected("Unsafe repository path")

    def test_generated_artifact_requires_mapped_source(self):
        self.write("generated.bin", "generated fixture")
        self.add_mapping("generated.bin", ["BRN-0001", "REQ-0001"], mode="generated", generated_from=["missing-generator.py"])
        self.rejected("invalid generated source")

    def test_generated_artifact_cycle_is_rejected(self):
        self.write("first.bin", "first generated fixture")
        self.write("second.bin", "second generated fixture")
        self.add_mapping("first.bin", ["BRN-0001", "REQ-0001"], mode="generated", generated_from=["second.bin"])
        self.add_mapping("second.bin", ["BRN-0001", "REQ-0001"], mode="generated", generated_from=["first.bin"])
        self.rejected("Generated artifact cycle")

    def test_hash_refresh_can_be_limited_to_reviewed_paths(self):
        self.add_vendored()
        self.save()
        self.write("sample.py", "# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\nVALUE = 2\n")
        self.write("acceptance.py", "# trace: BRN-0001 REQ-0001 TST-0001\nassert 'user edit'\n")
        before = trace.read_yaml(self.root / "PRD/traceability.yaml")
        self.assertEqual(update_trace_hashes.refresh(self.root, ["./sample.py", "vendor/crates/demo/src/lib.rs"]),
                         ["sample.py", "vendor/crates"])
        after = {entry["path"]: entry["reviewed_sha256"] for entry in trace.read_yaml(self.root / "PRD/traceability.yaml")["files"]}
        unrelated = next(entry for entry in before["files"] if entry["path"] == "acceptance.py")
        self.assertEqual(after["acceptance.py"], unrelated["reviewed_sha256"])
        self.assertEqual(after["sample.py"], trace.artifact_hash(self.root / "sample.py"))
        self.assertEqual(update_trace_hashes.refresh(self.root, []), [])
        with self.assertRaisesRegex(ValueError, "Not mapped.*unmapped.py"):
            update_trace_hashes.refresh(self.root, ["unmapped.py"])
        self.write("list.txt", "acceptance.py\n")
        result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/update_trace_hashes.py"), "--root", str(self.root),
                                 "--paths-from", str(self.root / "list.txt")], capture_output=True, text=True,
                                creationflags=trace.HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "Recorded reviewed content: acceptance.py")

    def test_vendored_directory_is_covered_by_one_entry_and_hashed_as_a_whole(self):
        self.add_vendored()
        self.save()
        self.assertEqual(update_trace_hashes.refresh(self.root), ["vendor/crates"])
        self.assertEqual(trace.validate(self.root)["files"], len(self.files))
        for change in ("vendor/crates/demo/src/lib.rs", "vendor/crates/demo/README.md"):
            with self.subTest(change=change):
                self.write(change, "Changed after review.\n")
                with self.assertRaisesRegex(trace.TraceError, "vendor/crates: content changed since its recorded review"):
                    trace.validate(self.root)
                self.assertEqual(update_trace_hashes.refresh(self.root), ["vendor/crates"])
                trace.validate(self.root)

    def test_vendored_entry_needs_provenance_reason_and_licence(self):
        entry = self.add_vendored()
        for field in ("provenance", "reason", "licence"):
            with self.subTest(field=field):
                value = entry.pop(field)
                self.rejected(f"'{field}' is a required property")
                entry[field] = value
        entry["provenance"] = {"source": "https://crates.io/crates/demo"}
        self.rejected("provenance: .* is not valid under any of the given schemas")
        entry["provenance"] = {"source": "https://crates.io/crates/demo", "lock_file": "Cargo.lock"}
        self.rejected("vendor/crates: lock file Cargo.lock is not a tracked file")
        entry["provenance"]["version"] = "1.0.0"
        del entry["provenance"]["lock_file"]
        entry["licence"] = "vendor/crates/demo/LICENSE-APACHE"
        self.rejected("vendor/crates: licence file vendor/crates/demo/LICENSE-APACHE is not a tracked file")

    def test_only_vendored_entries_carry_provenance_and_licence(self):
        next(entry for entry in self.files if entry["path"] == "sample.py")["licence"] = "sample.py"
        self.rejected("sample.py: only vendored entries take provenance and licence")

    def test_nested_vendored_directory_is_rejected(self):
        self.add_vendored()
        self.add_mapping("vendor/crates/demo", ["BRN-0001", "REQ-0001"], mode="vendored",
                         provenance={"source": "https://crates.io/crates/demo", "version": "1.0.0"},
                         licence="vendor/crates/demo/LICENSE-MIT")
        self.rejected("vendor/crates/demo: vendored directory is nested inside vendored directory vendor/crates")

    def test_file_under_vendored_directory_cannot_be_mapped_on_its_own(self):
        self.add_vendored()
        self.add_mapping("vendor/crates/demo/LICENSE-MIT", ["BRN-0001", "REQ-0001"], mode="manifest")
        self.rejected("vendor/crates/demo/LICENSE-MIT: covered by vendored directory vendor/crates")

    def test_vendored_directory_without_tracked_files_is_rejected(self):
        (self.root / "vendor/empty").mkdir(parents=True)
        self.add_mapping("vendor/empty", ["BRN-0001", "REQ-0001"], mode="vendored",
                         provenance={"source": "https://crates.io/crates/demo", "version": "1.0.0"},
                         licence="vendor/empty/LICENSE-MIT")
        self.rejected("vendor/empty: vendored directory has no tracked files")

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
        for entry in self.files:
            if entry["path"] in {"sample.py", "acceptance.py"}:
                entry["references"].append({"id": "BRN-0002", "reviewed_revision": 1, "review_note": "Shared component also serves the second origin."})
                content = (self.root / entry["path"]).read_text(encoding="utf-8")
                header, body = content.split("\n", 1)
                self.write(entry["path"], header + " BRN-0002\n" + body)
        self.save()
        trace.validate(self.root)
        report = trace.validate(self.root, impact="BRN-0002")
        self.assertEqual(set(report["items"]), {"BRN-0002", "REQ-0002", "ARC-0001", "IMP-0001", "TST-0001"})

    def test_git_starts_without_a_console_window(self):
        calls = []
        real = subprocess.run

        def spy(*args, **kwargs):
            calls.append(kwargs)
            return real(*args, **kwargs)

        trace.subprocess.run = spy
        try:
            trace.git(self.root, "rev-parse", "--is-inside-work-tree")
        finally:
            trace.subprocess.run = real
        self.assertEqual(calls[0].get("creationflags"), getattr(subprocess, "CREATE_NO_WINDOW", 0))


    def test_accepted_standing_rule_must_reach_every_delivery_task(self):
        rule = dict(item("BRN-0002"), kind="standing_rule", origin_ids=["BRN-0002"], status="draft")
        task = item("IMP-0001", status="implemented")
        items = {"BRN-0002": rule, "IMP-0001": task}
        trace.validate_rules(items)  # A draft rule binds nothing yet.
        rule["status"] = "accepted"
        with self.assertRaisesRegex(trace.TraceError, "standing rule"):
            trace.validate_rules(items)
        task["origin_ids"] = ["BRN-0001", "BRN-0002"]
        trace.validate_rules(items)
        task["origin_ids"] = ["BRN-0001"]
        task["kind"] = "method"  # The planning-method starter is the kit itself, not delivery.
        trace.validate_rules(items)

    def add_mockup(self, name="REQ-0001", state="approved"):
        path = f"PRD/mockups/{name}.html"
        self.write(path, "<!-- trace: BRN-0001 REQ-0001 -->\n<p>Mock</p>\n")
        self.add_mapping(path, ["BRN-0001", "REQ-0001"], role="planning")
        approval = {"state": state} if state == "pending" else {"state": state, "date": "2026-11-11"}
        self.record("REQ-0001")["mockup"] = {"path": path, "approval": approval}

    def test_mockup_has_one_place_and_gates_acceptance(self):
        self.add_mockup()
        self.save()
        trace.validate(self.root)
        self.record("REQ-0001")["mockup"]["approval"] = {"state": "pending"}
        self.rejected("needs its mockup approved")
        self.record("REQ-0001")["status"] = "draft"
        self.record("ARC-0001")["status"] = "draft"
        self.record("IMP-0001")["status"] = "draft"
        self.record("TST-0001")["status"] = "draft"
        self.save()
        trace.validate(self.root)  # A draft requirement may wait on its mockup.

    def test_mockup_named_for_another_requirement_is_rejected(self):
        self.add_mockup()
        self.record("REQ-0001")["mockup"]["path"] = "PRD/mockups/REQ-0002.html"
        self.write("PRD/mockups/REQ-0002.html", "<!-- trace: BRN-0001 REQ-0001 -->\n")
        self.add_mapping("PRD/mockups/REQ-0002.html", ["BRN-0001", "REQ-0001"], role="planning")
        self.rejected("mockup must be PRD/mockups/REQ-0001.html")

    def test_mockup_file_without_a_requirement_is_rejected(self):
        self.add_mockup()
        del self.record("REQ-0001")["mockup"]
        self.rejected("no requirement names this mockup")

    def test_prd_holds_only_records_readme_and_mockups(self):
        self.write("PRD/notes.md", "<!-- trace: BRN-0001 REQ-0001 -->\nLoose notes.\n")
        self.add_mapping("PRD/notes.md", ["BRN-0001", "REQ-0001"], role="planning")
        self.rejected("PRD holds only the records")
        self.write("PRD/adoption.yaml", "# trace: BRN-0001 REQ-0001\nlegacy_files:\n- PRD/notes.md\n")
        self.add_mapping("PRD/adoption.yaml", ["BRN-0001", "REQ-0001"], role="planning")
        self.save()
        trace.validate(self.root)  # Listed at adoption, waiting to be rehomed.
        (self.root / "PRD/notes.md").unlink()
        self.files = [entry for entry in self.files if entry["path"] != "PRD/notes.md"]
        self.rejected("no longer exists; remove it from legacy_files")


    def test_records_reject_free_form_kinds_and_untyped_findings(self):
        self.record("REQ-0001")["kind"] = "product_requirement"
        self.rejected("is not one of")
        self.record("REQ-0001")["kind"] = "requirement"
        self.docs["PRD/brainstorm.yaml"]["items"].append(
            dict(item("BRN-0002"), kind="research_finding", origin_ids=["BRN-0002"]))
        self.rejected("brainstorm")
        self.record("BRN-0002")["sources"] = [{"ref": "https://example.invalid/guide", "checked": "2026-11-11"}]
        self.save()
        trace.validate(self.root)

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
        self.record("REQ-0001")["mockup"]["approval"] = {"state": "pending"}
        self.docs["PRD/brainstorm.yaml"]["items"].append(
            dict(item("BRN-0003"), kind="standing_rule", origin_ids=["BRN-0003"], title="Schema driven"))
        self.save()
        brief, gaps = spec.ticket(*[spec.load(self.root)[0], "IMP-0001"])
        self.assertTrue(gaps)
        self.assertIn("REQ-0001 mockup is pending", brief)
        self.assertIn("standing rule BRN-0003 (Schema driven)", brief)
        with self.assertRaisesRegex(trace.TraceError, "not a delivery task"):
            spec.ticket(items, "REQ-0001")


if __name__ == "__main__":
    unittest.main(failfast=True)
