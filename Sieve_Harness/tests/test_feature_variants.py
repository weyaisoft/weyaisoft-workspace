import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "feature_variants.py"
SOURCE = Path(__file__).resolve().parents[1]
RECORD_FILES = ("PRD/brainstorm.json", "PRD/prd.json", "PRD/architecture.json", "PRD/implementation.json")


class FeatureVariantTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in RECORD_FILES:
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(SOURCE / name, target)
        self.record = self.root / "feature-variants.json"
        shutil.copyfile(SOURCE / "templates/feature-variants.example.json", self.record)
        self.input_temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.input_temp.cleanup)
        self.inputs = Path(self.input_temp.name)

    def run_cli(self, *args, expect=0):
        result = subprocess.run(
            [sys.executable, "-B", str(SCRIPT), "--root", str(self.root), *args],
            capture_output=True, text=True)
        self.assertEqual(result.returncode, expect, result.stderr)
        return result

    def append_input(self, name, record):
        path = self.inputs / name
        path.write_text(json.dumps(record))
        return path

    def document(self):
        return json.loads(self.record.read_text())

    def variant(self, identity, revision, feature_id="FTR-0001"):
        return {
            "id": identity, "revision": revision, "feature_id": feature_id,
            "name": f"Synthetic {identity}",
            "proposed_by": {"kind": "agent", "id": "test-agent"},
            "source_refs": [{"id": "BRN-0076", "revision": 1}],
            "method": "Synthetic test method.",
            "implementation": {"state": "proposed", "git_revision": None, "paths": []},
            "hypotheses": {"advantages": [], "disadvantages": []},
        }

    def test_valid_template_validates(self):
        result = self.run_cli("validate")
        self.assertEqual(result.stdout.strip(), "valid")

    def test_owner_approval_preserves_agent_maker(self):
        before = self.document()["decisions"]
        approval = {
            "id": "APR-0002", "revision": 1,
            "approved_by": {"kind": "owner", "id": "Owner"},
            "decision_ref": {"id": "DEC-0001", "revision": 1},
            "scope": "experiment", "state": "approved",
            "source_ref": {"id": "BRN-0081", "revision": 1},
        }
        self.run_cli("append", "--collection", "approvals",
                     "--input", str(self.append_input("approval.json", approval)))
        self.assertEqual(self.document()["decisions"], before)
        shown = json.loads(self.run_cli("show").stdout)
        self.assertEqual(shown["approvals"][-1]["approved_by"], {"kind": "owner", "id": "Owner"})
        self.assertEqual(shown["decisions"][0]["decided_by"], {"kind": "agent", "id": "example-agent"})

    def test_approval_pins_earlier_decision_revision(self):
        revision_two = {
            "id": "DEC-0001", "revision": 2,
            "decided_by": {"kind": "agent", "id": "example-agent"},
            "kind": "experiment_selection",
            "variant_refs": [{"id": "VAR-0001", "revision": 1}],
            "source_refs": [{"id": "BRN-0076", "revision": 1}],
            "rationale": "Synthetic second revision by the same maker.",
            "evidence_refs": [],
        }
        self.run_cli("append", "--collection", "decisions",
                     "--input", str(self.append_input("decision2.json", revision_two)))
        approval = {
            "id": "APR-0002", "revision": 1,
            "approved_by": {"kind": "owner", "id": "Owner"},
            "decision_ref": {"id": "DEC-0001", "revision": 1},
            "scope": "experiment", "state": "approved",
            "source_ref": {"id": "BRN-0081", "revision": 1},
        }
        self.run_cli("append", "--collection", "approvals",
                     "--input", str(self.append_input("approval.json", approval)))
        shown = json.loads(self.run_cli("show", "--feature", "FTR-0001").stdout)
        self.assertEqual([item["revision"] for item in shown["decisions"]], [1, 2])
        self.assertEqual(shown["approvals"][-1]["decision_ref"], {"id": "DEC-0001", "revision": 1})
        other_maker = {**revision_two, "revision": 3,
                       "decided_by": {"kind": "owner", "id": "Owner"}}
        self.run_cli("append", "--collection", "decisions",
                     "--input", str(self.append_input("decision3.json", other_maker)), expect=2)

    def test_dangling_references_are_rejected(self):
        cases = (
            ("variant", self.variant("VAR-0002", 1, feature_id="FTR-9999")),
            ("features", {"id": "FTR-0002", "title": "Dangling requirement",
                          "requirement_refs": [{"id": "REQ-9999", "revision": 1}]}),
            ("features", {"id": "FTR-0003", "title": "Future revision",
                          "requirement_refs": [{"id": "REQ-0018", "revision": 99}]}),
        )
        for index, (collection, record) in enumerate(cases):
            self.run_cli("append", "--collection", collection,
                         "--input", str(self.append_input(f"bad{index}.json", record)), expect=2)
        decision = {
            "id": "DEC-0002", "revision": 1,
            "decided_by": {"kind": "agent", "id": "test-agent"},
            "kind": "proposal", "variant_refs": [{"id": "VAR-9999", "revision": 1}],
            "source_refs": [], "rationale": "Synthetic dangling variant reference.",
            "evidence_refs": [],
        }
        self.run_cli("append", "--collection", "decisions",
                     "--input", str(self.append_input("dangling.json", decision)), expect=2)
        evidence = {
            "id": "DEC-0003", "revision": 1,
            "decided_by": {"kind": "agent", "id": "test-agent"},
            "kind": "proposal", "variant_refs": [{"id": "VAR-0001", "revision": 1}],
            "source_refs": [], "rationale": "Synthetic outside evidence path.",
            "evidence_refs": [{"kind": "fixture", "path": "../outside.json",
                               "git_revision": None, "claim": "Synthetic claim."}],
        }
        self.run_cli("append", "--collection", "decisions",
                     "--input", str(self.append_input("evidence.json", evidence)), expect=2)
        missing = {**evidence, "id": "DEC-0004",
                   "evidence_refs": [{"kind": "fixture", "path": "docs/missing.json",
                                      "git_revision": None, "claim": "Synthetic claim."}]}
        self.run_cli("append", "--collection", "decisions",
                     "--input", str(self.append_input("missing.json", missing)), expect=2)
        self.assertEqual(len(self.document()["decisions"]), 1)

    def test_duplicate_and_rewrite_rejected_without_changes(self):
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("variant.json", self.variant("VAR-0002", 1))))
        before = self.record.read_bytes()
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("variant.json", self.variant("VAR-0002", 1))),
                     expect=2)
        self.assertEqual(self.record.read_bytes(), before)
        rewrite = {**self.variant("VAR-0002", 1), "name": "Rewritten name"}
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("rewrite.json", rewrite)), expect=2)
        self.assertEqual(self.record.read_bytes(), before)
        skip = self.variant("VAR-0002", 3)
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("skip.json", skip)), expect=2)
        self.assertEqual(self.record.read_bytes(), before)
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("next.json", self.variant("VAR-0002", 2))),
                     expect=0)
        self.assertEqual([item["revision"] for item in self.document()["variants"]
                          if item["id"] == "VAR-0002"], [1, 2])

    def test_historical_planning_references_are_valid(self):
        feature = {"id": "FTR-0002", "title": "Historical reference feature",
                   "requirement_refs": [{"id": "REQ-0018", "revision": 1}]}
        self.run_cli("append", "--collection", "features",
                     "--input", str(self.append_input("historical.json", feature)))
        self.run_cli("validate")
        shown = json.loads(self.run_cli("show", "--feature", "FTR-0002").stdout)
        self.assertEqual(shown["features"][0]["requirement_refs"], [{"id": "REQ-0018", "revision": 1}])

    def test_comparison_arms_and_selection(self):
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("variant.json", self.variant("VAR-0002", 1))))
        comparison = {
            "id": "CMP-0001", "revision": 1,
            "designed_by": {"kind": "agent", "id": "test-agent"},
            "feature_id": "FTR-0001",
            "arms": [{"label": "a", "variant_ref": {"id": "VAR-0001", "revision": 1}},
                     {"label": "b", "variant_ref": {"id": "VAR-0002", "revision": 1}}],
            "status": "planned", "controlled_factors": [], "varied_factors": ["variant"],
            "measures": ["correctness"], "evidence_refs": [],
            "findings": {"advantages": [], "disadvantages": [], "unknowns": []},
            "selection_ref": {"id": "DEC-0001", "revision": 1},
            "source_refs": [{"id": "BRN-0076", "revision": 1}],
        }
        self.run_cli("append", "--collection", "comparisons",
                     "--input", str(self.append_input("comparison.json", comparison)))
        unsupported = {**comparison, "id": "CMP-0005", "status": "completed"}
        before = self.record.read_bytes()
        self.run_cli("append", "--collection", "comparisons",
                     "--input", str(self.append_input("unsupported-result.json", unsupported)), expect=2)
        self.assertEqual(before, self.record.read_bytes())
        duplicate = {**comparison, "arms": [comparison["arms"][0], comparison["arms"][0]]}
        self.run_cli("append", "--collection", "comparisons",
                     "--input", str(self.append_input("duplicate.json", duplicate)), expect=2)
        single = {**comparison, "id": "CMP-0002", "arms": comparison["arms"][:1]}
        self.run_cli("append", "--collection", "comparisons",
                     "--input", str(self.append_input("single.json", single)), expect=2)
        other_feature = {**comparison, "id": "CMP-0003",
                         "arms": [{"label": "a", "variant_ref": {"id": "VAR-0001", "revision": 1}},
                                  {"label": "b", "variant_ref": {"id": "VAR-0002", "revision": 1}}],
                         "feature_id": "FTR-0002"}
        self.run_cli("append", "--collection", "comparisons",
                     "--input", str(self.append_input("other.json", other_feature)), expect=2)
        dangling = {**comparison, "id": "CMP-0004",
                    "selection_ref": {"id": "DEC-9999", "revision": 1}}
        self.run_cli("append", "--collection", "comparisons",
                     "--input", str(self.append_input("dangling.json", dangling)), expect=2)
        shown = json.loads(self.run_cli("show", "--feature", "FTR-0001").stdout)
        self.assertEqual([item["id"] for item in shown["comparisons"]], ["CMP-0001"])
        self.assertEqual(shown["comparisons"][0]["selection_ref"], {"id": "DEC-0001", "revision": 1})

    def test_show_filter_and_boundaries(self):
        full = json.loads(self.run_cli("show").stdout)
        self.assertEqual(full["features"][0]["id"], "FTR-0001")
        filtered = json.loads(self.run_cli("show", "--feature", "FTR-0001").stdout)
        self.assertEqual(filtered["decisions"], full["decisions"])
        self.assertEqual(filtered["approvals"], full["approvals"])
        empty = json.loads(self.run_cli("show", "--feature", "FTR-9999").stdout)
        self.assertEqual(empty["features"], [])
        self.assertEqual(empty["decisions"], [])
        self.assertEqual(empty["approvals"], [])
        self.run_cli("validate", "--file", "../escape.json", expect=2)
        broken = self.inputs / "broken.json"
        broken.write_text('{"schema_version": 1, "secret": "PRIVATE-MARKER"')
        result = self.run_cli("append", "--collection", "variants", "--input", str(broken), expect=2)
        self.assertNotIn("PRIVATE-MARKER", result.stdout + result.stderr)
        self.run_cli("validate")

    def test_filtered_view_preserves_cross_feature_decision_references(self):
        feature = {"id": "FTR-0002", "title": "Related feature",
                   "requirement_refs": [{"id": "REQ-0018", "revision": 1}]}
        self.run_cli("append", "--collection", "features",
                     "--input", str(self.append_input("related-feature.json", feature)))
        self.run_cli("append", "--collection", "variants",
                     "--input", str(self.append_input("related-variant.json",
                         self.variant("VAR-0002", 1, "FTR-0002"))))
        decision = dict(self.document()["decisions"][0], id="DEC-0002",
                        variant_refs=[{"id": "VAR-0001", "revision": 1},
                                      {"id": "VAR-0002", "revision": 1}])
        self.run_cli("append", "--collection", "decisions",
                     "--input", str(self.append_input("related-decision.json", decision)))
        shown = json.loads(self.run_cli("show", "--feature", "FTR-0001").stdout)
        self.assertEqual({item["id"] for item in shown["variants"]}, {"VAR-0001", "VAR-0002"})
        self.assertEqual({item["id"] for item in shown["features"]}, {"FTR-0001", "FTR-0002"})
        selected = self.root / "filtered.json"
        selected.write_text(json.dumps(shown))
        self.run_cli("validate", "--file", str(selected))


if __name__ == "__main__":
    unittest.main()
