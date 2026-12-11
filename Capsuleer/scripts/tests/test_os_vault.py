# trace: REQ-0013 BRN-0138
"""REQ-0013: a secret's value is kept by the operating system's own key store (scripts/os_vault.py): DPAPI on Windows,
the Secret Service on Linux, run as the local handler runs it, hidden, the value only on standard input and output. Each
case runs against the real key store of the machine it runs on, with a made-up value."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
VAULT = ROOT / "scripts/os_vault.py"
# The Python the handler runs it with (app/outside-calls.ts): on Linux the system one, which has libsecret's binding.
PYTHON = sys.executable if sys.platform == "win32" or not Path("/usr/bin/python3").exists() else "/usr/bin/python3"
VALUE = b"made-up-value-7f3c1a9e"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def vault(*args, value=None):
    return subprocess.run([PYTHON, "-I", str(VAULT), *args], input=value or b"", capture_output=True, timeout=60, creationflags=HIDDEN)


def reachable():
    if sys.platform == "win32":
        return True
    probe = subprocess.run([PYTHON, "-I", "-c", "import gi; gi.require_version('Secret', '1'); from gi.repository import Secret"],
                           capture_output=True, timeout=60)
    return probe.returncode == 0 and bool(os.environ.get("DBUS_SESSION_BUS_ADDRESS"))


@unittest.skipUnless(reachable(), "no OS key store reachable from this process")
class OsVaultTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="capsuleer-vault-test-"))
        self.handle = f"qa.vault.key-{os.getpid()}"

    def tearDown(self):
        vault("clear", str(self.folder), self.handle)
        shutil.rmtree(self.folder, ignore_errors=True)

    def files(self):
        return b"".join(p.read_bytes() for p in self.folder.rglob("*") if p.is_file())

    def test_a_value_set_is_unwrapped_only_for_its_revision_and_never_kept_in_clear(self):
        self.assertEqual(json.loads(vault("has", str(self.folder), self.handle).stdout), {"revision": None})
        self.assertEqual(vault("get", str(self.folder), self.handle, "1").returncode, 3, "nothing kept yet")
        kept = vault("set", str(self.folder), self.handle, "1", value=VALUE)
        self.assertEqual(kept.returncode, 0, kept.stderr)
        self.assertNotIn(VALUE, kept.stdout + kept.stderr)
        self.assertEqual(json.loads(vault("has", str(self.folder), self.handle).stdout), {"revision": 1})
        self.assertEqual(vault("get", str(self.folder), self.handle, "1").stdout, VALUE)
        # Leak path: the folder holds no value in clear, nor its base64 (only DPAPI's ciphertext, or nothing on Linux).
        held = self.files()
        self.assertTrue(held, "the folder records which revision is set")
        self.assertNotIn(VALUE, held)
        self.assertNotIn(__import__("base64").b64encode(VALUE), held)

    def test_rotation_is_a_new_revision_and_the_old_value_goes(self):
        vault("set", str(self.folder), self.handle, "1", value=VALUE)
        rotated = b"made-up-value-rotated-2b8d"
        self.assertEqual(vault("set", str(self.folder), self.handle, "2", value=rotated).returncode, 0)
        self.assertEqual(vault("get", str(self.folder), self.handle, "1").returncode, 3, "the old revision is gone")
        self.assertEqual(vault("get", str(self.folder), self.handle, "2").stdout, rotated)
        self.assertEqual(vault("clear", str(self.folder), self.handle).returncode, 0)
        self.assertEqual(vault("get", str(self.folder), self.handle, "2").returncode, 3)

    def test_bad_requests_say_what_failed_and_never_echo_the_value(self):
        for args in (("set", str(self.folder), self.handle, "0"), ("set", str(self.folder), self.handle, "x"), ("nope",)):
            ran = vault(*args, value=VALUE)
            self.assertNotEqual(ran.returncode, 0)
            self.assertNotIn(VALUE, ran.stdout + ran.stderr)
        self.assertNotEqual(vault("set", str(self.folder), self.handle, "1").returncode, 0, "an empty value is refused")

    @unittest.skipUnless(sys.platform == "win32", "DPAPI is Windows' key store")
    def test_windows_keeps_dpapi_ciphertext_that_another_handle_cannot_unwrap(self):
        vault("set", str(self.folder), self.handle, "1", value=VALUE)
        entry = json.loads(next(self.folder.glob("*.json")).read_text(encoding="utf-8"))
        self.assertEqual(set(entry), {"handle", "revision", "set_ms", "dpapi"})
        # The handle is the entropy: the same ciphertext under another handle's name doesn't unwrap.
        other = f"{self.handle}-other"
        moved = dict(entry, handle=other)
        target = self.folder / f"{__import__('hashlib').sha256(other.encode()).hexdigest()}.json"
        target.write_text(json.dumps(moved), encoding="utf-8")
        ran = vault("get", str(self.folder), other, "1")
        self.assertNotEqual(ran.returncode, 0)
        self.assertNotIn(VALUE, ran.stdout)
        vault("clear", str(self.folder), other)


if __name__ == "__main__":
    unittest.main()
