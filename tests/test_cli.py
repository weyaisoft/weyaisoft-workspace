import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tools" / "eprofiles.py"

def run(*args):
    proc = subprocess.run([sys.executable, str(CLI), *args],
                          capture_output=True, text=True, cwd=ROOT, check=True)
    return json.loads(proc.stdout)

class BootstrapTest(unittest.TestCase):
    def test_roster(self):
        result = run("list")
        self.assertEqual(len(result["data"]), 15)
        self.assertTrue(any(x["id"] == "theo" for x in result["data"]))

    def test_sources_seed_status(self):
        result = run("sources", "poteto")
        self.assertGreaterEqual(len(result["data"]["sources"]), 4)
        self.assertTrue(all(s["status"] == "candidate" for s in result["data"]["sources"]))

    def test_context_never_fabricates_recommendations(self):
        result = run("context", "TypeScript app architecture", "--engineer", "theo")
        self.assertEqual(result["data"]["matches"], [])
        self.assertEqual(result["data"]["engineers"][0]["profile"]["status"], "unresearched")

    def test_validate(self):
        result = run("validate")
        self.assertTrue(result["ok"], result["data"]["problems"])
        self.assertEqual(result["data"]["engineers_checked"], 15)

if __name__ == "__main__":
    unittest.main()
