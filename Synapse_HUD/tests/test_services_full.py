"""Services, the rest of Synapse_Overlay's (docs/reference/overlay-buttons/services.md, settings-services.md): a token
sealed in Settings reaches its service; Settings adds, edits and removes service records with the token sealed under
the row and never shown; a service's own status from its status tool or path; the stack monitor's Restart and Unload,
asked first; and agents' services_list and service_request, always asked. Real loopback HTTP (the VM proof's own test
service, tests/vm_host/services/statussvc.py), real DPAPI secrets in a temp folder, temp databases."""
import secrets
import shutil
import socket
import sys
import tempfile
import time
import unittest
from pathlib import Path

from synapse_hud.core import drawing, monitor, readers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.services import Services
from synapse_hud.core.services_run import Runner
from synapse_hud.core.settings import Registry, Secrets, SettingsError
from synapse_hud.core.store import Store
from synapse_hud.service import tokens
from synapse_hud.service.tools import Tools

sys.path.insert(0, str(Path(__file__).resolve().parent / "vm_host" / "services"))
from statussvc import StatusService  # noqa: E402

TOKEN = secrets.token_urlsafe(24)  # A test token made for each run.
SETTING = "setting.services"


def listener():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen()
    return s


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="hud-services-full-"))
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.secrets = Secrets(self.dir / "secrets")
        self.services = Services(self.store, secret=self.secrets.get)
        self.addCleanup(self.services.close)
        self.runner = Runner(self.store, self.services, watch_s=0.05)
        self.addCleanup(self.runner.close, 15)
        self.registry = Registry(self.store, secrets=self.secrets)
        self.registry.extras[SETTING] = self.runner.row_status
        self.registry.row_checks[SETTING] = self.runner.row_check
        self.svc = StatusService(TOKEN).serve()
        self.addCleanup(self.svc.close)

    def add(self, name, token=TOKEN, **fields):
        row = {"name": name, "manual_url": f"{self.svc.url}/utcp", "token_variable": "SVC_TOKEN", **fields}
        if token:
            row["token"] = token
        self.registry.apply(SETTING, {"op": "add", "fields": row})
        return next(r for r in self.store.nodes("service") if r["fields"]["name"] == name)

    def rows(self):
        group = next(g for g in self.registry.page()["groups"] if g["id"] == "settings.services")
        return group["rows"][0]["rows"]


class TokenReader(Base):
    def test_a_token_sealed_in_settings_reaches_its_service(self):
        """Regression: build() made Services with no secret reader, so every service with a token failed "its token
        is not set". The service's own tool now answers, which it does only with the right bearer token."""
        from synapse_hud.service import build
        store, services, server, parts = build(self.dir / "runtime", port=0)
        self.addCleanup(store.close)
        self.addCleanup(services.close)
        Registry(store).apply(SETTING, {"op": "add", "fields": {
            "name": "svc", "manual_url": f"{self.svc.url}/utcp", "token_variable": "SVC_TOKEN", "token": TOKEN}})
        self.assertEqual(services.setup("svc", OWNER)[2], TOKEN)
        self.assertEqual(services.call("svc", "status", {}, owner=OWNER)["state"], "ok")


class CameraGateWired(Base):
    def test_build_gives_the_cameras_the_active_modes_camera_capture(self):
        """Regression: build() gave Cameras no gate, so a screen's camera stayed shut whatever the mode."""
        from synapse_hud.service import build
        store, services, server, parts = build(self.dir / "runtime", port=0)
        self.addCleanup(store.close)
        self.addCleanup(services.close)
        cameras, modes = parts["cameras"], parts["modes"]
        self.assertEqual(cameras.capture(), "camera")  # From the camera list's kind, not code.
        self.assertFalse(cameras.allowed())  # Off.
        mode = store.get("mode.note-taker")
        store.update("mode.note-taker", {"fields": {**mode["fields"], "captures": [*mode["fields"]["captures"],
                                                                                    "camera"]}}, mode["revision"])
        modes.switch("mode.note-taker")
        self.assertTrue(cameras.allowed())


class SettingsServices(Base):
    def test_add_edit_and_remove_a_service_with_its_token_sealed_never_shown(self):
        rec = self.add("svc", status_tool="status", run_args='-m svc "a b"')
        f = rec["fields"]
        self.assertEqual((rec["owner"], f["token_secret"], f["run_args"]), (OWNER, f"{SETTING}/svc/token",
                                                                         ["-m", "svc", "a b"]))
        self.assertEqual(self.secrets.get(f"{SETTING}/svc/token"), TOKEN)
        self.assertNotIn(TOKEN, repr(self.store.get(rec["id"])) + repr(self.registry.page()))
        row = self.rows()[0]
        self.assertIn("Token: set", row["text"])
        self.assertIn('Arguments: -m svc "a b"', row["text"])
        self.assertNotIn("token_secret", [x["name"] for x in row["fields"]])  # hidden
        self.assertNotIn("enabled", [x["name"] for x in row["fields"]])  # read_only: its own controls only

        self.registry.apply(SETTING, {"op": "edit", "row": 0, "label": "svc", "fields": {"name": "svc2", "token": ""}})
        f = self.store.get(rec["id"])["fields"]
        self.assertEqual((f["name"], f["token_secret"]), ("svc2", f"{SETTING}/svc2/token"))
        self.assertEqual(self.secrets.get(f"{SETTING}/svc2/token"), TOKEN)  # Kept across the rename.
        self.assertFalse(self.secrets.has(f"{SETTING}/svc/token"))
        self.assertEqual(self.services.call("svc2", "status", {}, owner=OWNER)["state"], "ok")

        for fields, why in [({"enabled": True}, "Enabled is changed only by its own controls"),
                            ({"token_secret": "x"}, "no field token_secret"),
                            ({"manual_url": "ftp://x"}, "Manual URL:")]:
            with self.assertRaises(SettingsError) as e:
                self.registry.apply(SETTING, {"op": "edit", "row": 0, "label": "svc2", "fields": fields})
            self.assertIn(why, str(e.exception))
        self.registry.apply(SETTING, {"op": "remove", "row": 0, "label": "svc2"})
        self.assertIsNone(self.store.get(rec["id"]))
        self.assertFalse(self.secrets.has(f"{SETTING}/svc2/token"))

    def test_an_agents_service_gets_no_token_and_one_synapse_runs_is_not_renamed(self):
        self.store.create({"id": "service.theirs", "parent_id": "store.services", "kind": "service",
                           "label": "theirs", "description": "An agent's.", "owner": "agent:alpha",
                           "fields": {"name": "theirs", "manual_url": "http://127.0.0.1:9/utcp",
                                      "token_variable": None, "token_secret": None}, "settings": {}, "permissions": []})
        with self.assertRaises(SettingsError) as e:
            self.registry.apply(SETTING, {"op": "edit", "row": 0, "label": "theirs", "fields": {"token": TOKEN}})
        self.assertIn("no secret is kept", str(e.exception))
        self.assertFalse(self.secrets.has(f"{SETTING}/theirs/token"))

        port = listener()
        self.addCleanup(port.close)
        rec = self.add("ran", token=None, manual_url=f"http://127.0.0.1:{port.getsockname()[1]}/utcp",
                       run_exe=sys.executable, run_args='-c "import time; time.sleep(60)"')
        self.runner.held[rec["id"]] = {"proc": None, "stopping": False, "since": 0}  # As if Synapse holds it.
        self.addCleanup(self.runner.held.pop, rec["id"], None)
        with self.assertRaises(SettingsError) as e:
            self.registry.apply(SETTING, {"op": "remove", "row": 1, "label": "ran"})
        self.assertIn("Synapse is running ran: disable it first", str(e.exception))
        self.assertIsNotNone(self.store.get(rec["id"]))


class StatusAndMonitor(Base):
    def test_status_from_its_status_tool_and_path_with_its_token(self):
        self.add("bytool", status_tool="status", restart_tool="restart", unload_tool="unload")
        self.add("bypath", status_path="/status")
        self.add("wrong", token=TOKEN[::-1], status_path="/status")
        ctx = readers.Context(self.store, runner=self.runner, connect=lambda host, port: True)
        items = {i["name"]: i for i in readers.synapse_services(ctx, {"status_wait_s": 5})[0]["items"]}
        self.assertEqual((items["bytool"]["state"], items["bypath"]["state"]), ("ok", "ok"))
        self.assertIn("1.0.0 · up 0 s · serving · tiny-model on Test GPU", items["bytool"]["detail"])
        self.assertEqual((items["wrong"]["state"], items["wrong"]["detail"]),
                         ("unknown", "its status path answered HTTP 401"))
        self.assertEqual((items["bytool"]["restart"], items["bytool"]["unload"], items["bypath"]["restart"]),
                         (True, True, False))
        self.assertNotIn(TOKEN, repr(items))

    def test_a_status_that_does_not_fit_is_unknown_with_the_rule_it_broke(self):
        rec = self.add("odd", status_path="/status")
        self.svc.status = lambda: {"state": "fine"}
        self.assertEqual(self.runner.status(self.store.get(rec["id"])),
                         (None, "its status does not fit host-status.v2 (state: enum)"))

    def test_restart_and_unload_on_the_monitor_ask_first_then_call_its_own_tool(self):
        rec = self.add("svc", status_tool="status", restart_tool="restart", unload_tool="unload")
        perms = Permissions(self.store)
        hud = Behaviours(self.store, perms, framework_registry(runner=self.runner))
        snapshot = {"monitor.source.services": {"at": 1, "why": None, "value": readers.synapse_services(
            readers.Context(self.store, runner=self.runner, connect=lambda h, p: True), {"status_wait_s": 5})[0]}}
        page = monitor.page(self.store, self.store.get("hud.monitor.view"), snapshot)
        card = next(c for t in page["tabs"] for c in t["cards"] if c["id"] == "monitor.card.services")
        row = next(r for b in card["blocks"] for r in b.get("rows", []) if r["label"] == "svc")
        self.assertEqual(([a["id"] for a in row["acts"]], row["key"]), (["restart", "unload"], rec["id"]))
        # Regression (seen in the VM): the controls' icons go to the page with the panel, else they draw as words.
        assets = drawing.model(self.store, "hud.monitor", {"monitor": snapshot})["assets"]
        self.assertTrue({"icon.restart", "icon.unload"} <= set(assets))

        run = hud.run(OWNER, "hud.monitor.view.unload", choice=rec["id"])
        self.assertEqual(run["state"], "waiting")  # The monitor's rule asks the owner first.
        self.assertEqual(perms.pending()[run["ask_id"]]["words"]["where"],
                         "Unload svc: Synapse calls its own unload tool unload, which unloads what it has loaded "
                         "(tiny-model on Test GPU).")
        self.assertNotIn("unload", self.svc.calls)
        self.assertEqual(hud.resume(run["ask_id"], perms.approve(run["ask_id"], by=OWNER))["state"], "done")
        self.until(lambda: self.runner.requested.get(rec["id"]) == "Unload svc: done.")
        self.assertEqual(self.svc.loaded, [])

    def until(self, done, seconds=10):
        end = time.monotonic() + seconds
        while not done():
            if time.monotonic() > end:
                self.fail("never happened")
            time.sleep(0.05)


class AgentTools(Base):
    def setUp(self):
        super().setUp()
        self.perms = Permissions(self.store)
        hud = Behaviours(self.store, self.perms, framework_registry(runner=self.runner))
        self.tools = Tools(self.store, self.perms, hud, runner=self.runner)
        tokens.issue(self.store, "alpha", "agent")

    def call(self, name, args):
        return self.tools.call("agent:alpha", name, args)

    def test_services_list_and_a_request_asked_first_even_for_enable(self):
        port = listener()
        self.addCleanup(port.close)
        rec = self.add("svc", token=None, manual_url=f"http://127.0.0.1:{port.getsockname()[1]}/utcp",
                       run_exe=sys.executable, run_args='-c "import time; time.sleep(60)"', restart_tool="restart")
        listed = self.call("services_list", {})["services"]
        self.assertEqual(listed, [{"name": "svc", "runs": True, "enabled": False, "state": "stopped", "reason": None,
                                   "doing": None, "offers": ["enable", "restart"], "last_request": None}])
        asked = self.call("service_request", {"name": "svc", "act": "enable"})
        self.assertEqual(asked["answer"], "ask")
        self.assertEqual(self.perms.pending()[asked["ask_id"]]["words"]["where"],
                         "Enable svc: Synapse starts it now and again whenever Synapse starts.")
        self.assertIsNot(self.store.get(rec["id"])["fields"].get("enabled"), True)  # Nothing until his Approve.
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        done = self.call("service_request", {"name": "svc", "act": "enable", "grant": grant})
        self.assertEqual((done["status"], done["act"]), ("done", "enable"))
        self.assertIs(self.store.get(rec["id"])["fields"]["enabled"], True)
        self.assertEqual(self.call("service_request", {"name": "svc", "act": "enable"})["status"], "unchanged")
        with self.assertRaises(Exception) as e:
            self.call("service_request", {"name": "svc", "act": "unload"})
        self.assertIn("svc: unload is not offered now (offers: ", str(e.exception))

    def test_an_agent_adding_a_service_asks_owner_first(self):
        record = {"id": "service.mine", "parent_id": "store.services", "kind": "service", "label": "mine",
                  "description": "An agent's service.", "fields": {"name": "mine", "manual_url": "http://127.0.0.1:9/u",
                                                                   "token_variable": None, "token_secret": None},
                  "settings": {}, "permissions": []}
        self.assertEqual(self.call("create", {"record": record})["answer"], "ask")
        self.assertIsNone(self.store.get("service.mine"))


if __name__ == "__main__":
    unittest.main()
