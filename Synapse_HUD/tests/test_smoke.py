"""Smoke test: the package imports and the installed pins match requirements.txt."""
import re
import unittest
from importlib import metadata
from pathlib import Path

import synapse_hud.core
import synapse_hud.host
import synapse_hud.pages
import synapse_hud.service

REQUIREMENTS = Path(__file__).resolve().parents[1] / "requirements.txt"


class Smoke(unittest.TestCase):
    def test_installed_pins_match_requirements(self):
        pins = [line.split("==") for line in REQUIREMENTS.read_text(encoding="utf-8").splitlines()
                if line.strip() and not line.startswith("#")]
        self.assertGreaterEqual(len(pins), 9)
        for name, version in pins:
            self.assertEqual(metadata.version(re.sub(r"[-_.]+", "-", name)), version, name)


if __name__ == "__main__":
    unittest.main()
