import copy
import json
from pathlib import Path
import tempfile
import unittest

from sieve_harness.contracts import Contracts
from sieve_harness.journal import Journal
from sieve_harness.privacy import Redactor


ROOT = Path(__file__).resolve().parents[1]
DEVELOPMENT = "urn:sieve-harness:development:1#/$defs/"


class MilestoneContractTests(unittest.TestCase):
    def test_all_maintained_packet_and_configuration_examples_validate(self):
        contracts = Contracts()
        for kind in ("task", "handoff", "evaluation", "baseline"):
            contracts.validate(DEVELOPMENT + kind, json.loads((ROOT / ("templates/development-" + kind + ".example.json")).read_text()))
        contracts.validate("urn:sieve-harness:runtime:5#/$defs/config", json.loads((ROOT / "templates/runtime-v5.example.json").read_text()))
        contracts.validate("urn:sieve-harness:metrics-report:2", json.loads((ROOT / "templates/metrics-report-v2.example.json").read_text()))

    def test_invalid_acceptance_raw_fields_and_retention_are_rejected(self):
        contracts = Contracts()
        value = json.loads((ROOT / "templates/development-evaluation.example.json").read_text())
        for assertions in ([], [{**value["assertions"][0], "outcome": "unknown"}]):
            with self.assertRaises(ValueError):
                contracts.validate(DEVELOPMENT + "evaluation", {**value, "assertions": assertions})
        with self.assertRaises(ValueError):
            contracts.validate(DEVELOPMENT + "evaluation", {**value, "raw_output": "private sentinel"})
        config = json.loads((ROOT / "templates/runtime-v5.example.json").read_text())
        config["context"]["recent_exchanges"] = 0
        with self.assertRaises(ValueError):
            contracts.validate("urn:sieve-harness:runtime:5#/$defs/config", config)

    def test_structural_observations_use_the_actual_journal_contract_boundary(self):
        contracts = Contracts()
        with tempfile.TemporaryDirectory() as root:
            journal = Journal(Path(root) / "state", "synthetic-contract", contracts, Redactor())
            self.addCleanup(journal.close)
            payload = {"request_id": "r", "purpose": "turn", "status": "failed",
                       "phase": "dispatched", "error_code": "request_failed"}
            reference = "urn:sieve-harness:observations:1#/$defs/request_finished"
            journal.append("runtime.request.finished", payload, reference)
            with self.assertRaises(ValueError):
                journal.append("runtime.request.finished", {**payload, "error_code": "private free text"}, reference)


if __name__ == "__main__":
    unittest.main()
