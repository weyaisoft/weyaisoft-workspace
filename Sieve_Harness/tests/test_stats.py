import copy
import json
from pathlib import Path
import unittest

from sieve_harness.contracts import Contracts


ROOT = Path(__file__).resolve().parents[1]
REPORT = "urn:sieve-harness:metrics-report:1"


class StatsContractTests(unittest.TestCase):
    def test_template_uses_the_owned_report_contract(self):
        report = json.loads((ROOT / "templates/metrics-report.example.json").read_text())
        Contracts().validate(REPORT, report)
        self.assertIsNone(report["usage"]["input_tokens"]["total"])

    def test_invalid_units_counts_and_raw_payload_fields_are_rejected(self):
        template = json.loads((ROOT / "templates/metrics-report.example.json").read_text())
        cases = [
            ("unit", lambda x: x["request_bytes"].update(unit="tokens")),
            ("count", lambda x: x["turns"].update(started=-1)),
            ("missing", lambda x: x["usage"]["input_tokens"].update(total=0)),
            ("content", lambda x: x.update(prompt="synthetic-private-content")),
        ]
        contracts = Contracts()
        for label, change in cases:
            with self.subTest(label=label):
                report = copy.deepcopy(template)
                change(report)
                with self.assertRaises(ValueError):
                    contracts.validate(REPORT, report)


if __name__ == "__main__":
    unittest.main()
