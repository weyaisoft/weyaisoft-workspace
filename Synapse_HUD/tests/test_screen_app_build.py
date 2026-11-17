"""scripts/build_screen_app.py: the port it builds for is the tool server's, and the APK it built in runtime/tools is one
the screens service (core/screens/app.py) installs."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_screen_app as build  # noqa: E402

from synapse_hud.core.screens.app import APK, INFO, AppMissing, apk  # noqa: E402
from synapse_hud.core.store import Store  # noqa: E402
from synapse_hud.service.server import CONFIG  # noqa: E402

TOOLS = ROOT / "runtime" / "tools"


class PortTests(unittest.TestCase):
    def test_the_port_is_the_seed_records_until_the_store_holds_owner(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp)
            seed = json.loads((ROOT / "data" / "seed" / "config" / "service.json").read_text(encoding="utf-8"))
            self.assertEqual(build.service_port(runtime), seed["fields"]["port"])
            self.assertFalse((runtime / "hud.db").exists())  # Reading the port makes no store.
            with Store(runtime / "hud.db", assets=runtime / "assets") as store:
                store.load_seed()
                record = store.get(CONFIG)
                store.update(CONFIG, {"fields": {**record["fields"], "port": 8851}}, record["revision"])
            self.assertEqual(build.service_port(runtime), 8851)


class SigningKeyTests(unittest.TestCase):
    def test_a_key_folder_beside_synapse_hud_in_the_monorepo_is_refused(self):
        self.assertTrue((ROOT.parent / ".git").exists(), "this checkout is not the monorepo's Synapse_HUD/")
        key_dir = ROOT.parent / "screen-key-review-test"  # In the git repository, outside Synapse_HUD/ and runtime/.
        self.assertFalse(key_dir.exists())
        self.addCleanup(lambda: key_dir.rmdir() if key_dir.is_dir() else None)

        def keytool(argv, env=None):
            raise AssertionError("a key was made in the repository")

        with self.assertRaisesRegex(build.BuildError, "kept in runtime/"):
            build.signing_key(key_dir, "keytool", run=keytool)
        self.assertFalse(key_dir.exists())


@unittest.skipUnless((TOOLS / APK).is_file() and (TOOLS / INFO).is_file(),
                     "Synapse Screen is not built in runtime/tools (python scripts/build_screen_app.py)")
class BuiltTests(unittest.TestCase):
    def test_the_built_apk_is_installed_by_the_service_for_its_port_and_refused_for_another(self):
        port = build.service_port(ROOT / "runtime")
        record = json.loads((TOOLS / INFO).read_text(encoding="utf-8"))
        path, version = apk(TOOLS, port)
        self.assertEqual((path, version), (TOOLS / APK, record["version_name"]))
        self.assertEqual(version, build.version_name(port))  # Built from these sources for this port.
        with self.assertRaisesRegex(AppMissing, f"built for port {port}, not this service's 8840"):
            apk(TOOLS, 8840)  # The retired overlay's port.


if __name__ == "__main__":
    unittest.main()
