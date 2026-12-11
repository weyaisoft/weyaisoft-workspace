# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0027 ARC-0009 TST-0010
"""scripts/cas_pipeline.py on throwaway trees under temp/, with a stand-in capc."""
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import cas_pipeline

# Prints the documents it was given, then refuses when one of them is named bad.json.
STUB = [sys.executable, "-B", "-c", "import json, sys; files = sys.argv[1:]; print(json.dumps(files)); "
        "bad = any(f.endswith('bad.json') for f in files); print('R_UNKNOWN_HOME cas.app: no such home' if bad else ''); "
        "sys.exit(1 if bad else 0)"]


class PipelineTests(unittest.TestCase):
    def setUp(self):
        (ROOT / "temp").mkdir(exist_ok=True)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="cas-pipeline-", dir=ROOT / "temp")))

    def write(self, name, text="{}\n"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def check(self, capc=STUB):
        out = io.StringIO()
        with redirect_stdout(out):
            code = cas_pipeline.check(self.root, capc)
        return code, out.getvalue()

    def test_no_packages_folder_or_only_the_failure_log_checks_nothing_and_says_so(self):
        never = [sys.executable, "-B", "-c", "raise SystemExit(9)"]
        self.assertEqual(self.check(never), (0, "cas_pipeline: no CAS documents under packages/cas/, so nothing was checked\n"))
        self.write("packages/cas/failures.yaml", "schema_version: 1\nfailures: []\n")
        self.assertEqual(self.check(never)[0], 0)

    def test_every_document_goes_to_one_capc_check_in_path_order(self):
        for name in ("packages/cas/pages/rooms.json", "packages/cas/app.json", "packages/cas/notes.md", "elsewhere/x.json"):
            self.write(name)
        code, out = self.check()
        self.assertEqual(code, 0, out)
        self.assertEqual(out, "cas_pipeline: capc accepted 2 CAS documents\n")
        self.assertEqual(cas_pipeline.documents(self.root), ["packages/cas/app.json", "packages/cas/pages/rooms.json"])

    def test_a_refusal_stops_with_capc_diagnostics_and_its_exit_code(self):
        self.write("packages/cas/app.json")
        self.write("packages/cas/bad.json")
        code, out = self.check()
        self.assertEqual(code, 1)
        self.assertIn("capc refused CAS (2 documents, exit 1)", out)
        self.assertIn("R_UNKNOWN_HOME cas.app: no such home", out)
        self.assertIn(json.dumps(["packages/cas/app.json", "packages/cas/bad.json"]), out)

    def test_capc_that_cannot_start_fails_closed(self):
        self.write("packages/cas/app.json")
        code, out = self.check([str(self.root / "no-such-capc")])
        self.assertEqual(code, 1)
        self.assertIn("couldn't start capc", out)

    def test_capc_runs_offline_through_cargo_hidden_without_the_examples(self):
        self.write("packages/cas/app.json")
        with patch.object(cas_pipeline.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
            self.check(cas_pipeline.CAPC)
        args = run.call_args.args[0]
        self.assertEqual(args[:3], ["cargo", "run", "--offline"])
        self.assertEqual(args[-2:], ["check", "packages/cas/app.json"])
        self.assertFalse(any("examples" in arg for arg in args))
        self.assertEqual(run.call_args.kwargs["creationflags"], getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(run.call_args.kwargs["cwd"], self.root)


if __name__ == "__main__":
    unittest.main(failfast=True)
