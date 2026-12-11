# trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 TST-0007 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 BRN-0022 BRN-0028 REQ-0007 REQ-0011 REQ-0012 REQ-0014
"""scripts/build_wasm.py runs the wasm release build with both path remaps, hidden, passing its arguments on."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_wasm  # noqa: E402


class BuildWasmTests(unittest.TestCase):
    def run_build(self, args, sysroot="/opt/toolchain dir"):
        calls = []

        def fake(command, **kwargs):
            calls.append((command, kwargs))
            out = sysroot + "\n" if command[0] == "rustc" else "built\n"
            return subprocess.CompletedProcess(command, 0, stdout=out, stderr="")

        with mock.patch.object(build_wasm.subprocess, "run", side_effect=fake), \
                mock.patch.dict(build_wasm.os.environ, {"RUSTFLAGS": "-C debuginfo=2"}), \
                mock.patch.object(build_wasm.sys, "stdout"), mock.patch.object(build_wasm.sys, "stderr"):
            code = build_wasm.build(args, root=Path("/checkout/a b"))
        return code, calls

    def test_builds_the_wasm_release_with_both_remaps_hidden(self):
        code, calls = self.run_build(["--target-dir", "out"])
        self.assertEqual(code, 0)
        (sysroot, probe), (cargo, run) = calls
        self.assertEqual(sysroot, ["rustc", "--print", "sysroot"])
        self.assertEqual(cargo, [*build_wasm.COMMAND, "--target-dir", "out"])
        # The module's symbol names (its name section) differ between checkouts, so this build alone strips them.
        self.assertEqual(cargo[:10], ["cargo", "build", "-p", "capsule-compiler-wasm", "--target", "wasm32-unknown-unknown",
                                      "--release", "--offline", "--config", 'profile.release.strip="symbols"'])
        self.assertEqual(run["env"]["CARGO_ENCODED_RUSTFLAGS"].split("\x1f"),
                         [f"--remap-path-prefix={Path('/checkout/a b')}=.", "--remap-path-prefix=/opt/toolchain dir=/rustc"])
        self.assertNotIn("RUSTFLAGS", run["env"])
        for kwargs in (probe, run):
            self.assertEqual(kwargs["creationflags"], build_wasm.HIDDEN)
            self.assertEqual(kwargs["cwd"], Path("/checkout/a b"))

    def test_refuses_with_2_when_the_toolchain_cannot_start(self):
        with mock.patch.object(build_wasm.subprocess, "run", side_effect=FileNotFoundError("rustc")), \
                mock.patch.object(build_wasm.sys, "stderr"):
            self.assertEqual(build_wasm.build([]), 2)


if __name__ == "__main__":
    unittest.main()
