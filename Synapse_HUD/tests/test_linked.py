"""Linked hosts (docs/reference/overlay-buttons/linked-hosts.md), ported from Synapse_Overlay's host_agent: the Settings
rows with their sealed token, status and Set up; the worker's tunnel and its schema-checked reads; Set up's steps over
ssh; the stack monitor's Linked hosts card; a host's cameras in the cameras list and their stream; linked_host_set;
the agent's own checks. ssh, the network and DPAPI stand in (boundaries); the real ones are proven in the VMs
(docs/evidence/linked-hosts/README.md)."""
import http.client
import io
import json
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace

from synapse_hud.core import readers
from synapse_hud.core.behaviours import Behaviours, View
from synapse_hud.core.cameras.cameras import Cameras
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.linked import CREATE_NO_WINDOW, LinkedHosts, LinkedReader
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import Store
from synapse_hud.linked_host import agent as host_agent
from synapse_hud.service.tools import Tools

SETTING = "setting.linked_hosts"
AGENT = "agent:test"
STATUS = {"state": "ok", "version": "1.1.0", "uptime_s": 12, "detail": "synapse-host on linux-host",
          "resources": {"cpu_pct": 12.0, "ram": {"used_mb": 8192, "total_mb": 32768},
                        "disks": [{"mount": "/", "free_gb": 100.0, "total_gb": 500.0}],
                        "gpus": [{"name": "AMD Radeon RX 7900 XTX", "total_mb": 24576, "used_mb": 2048}],
                        "why": {"t3": "T3 is not set up here"}}}
CAMERAS = {"cameras": [{"id": "usb-1415-2000-3f2a9c1e", "name": "PS3 Eye", "kind": "ps3eye", "usb": "1415:2000"}]}


class FakeSecrets:
    """DPAPI stands in (a boundary)."""

    def __init__(self):
        self.held = {}

    def set(self, key, text):
        self.held[key] = text

    def get(self, key):
        return self.held.get(key)

    def has(self, key):
        return key in self.held

    def delete(self, key):
        self.held.pop(key, None)

    def move(self, old, new):
        if old in self.held:
            self.held[new] = self.held.pop(old)


class FakeProc:
    def __init__(self):
        self.stderr = io.BytesIO(b"")
        self.code = None

    def poll(self):
        return self.code

    def kill(self):
        self.code = -9

    def wait(self, timeout=None):
        return self.code


def fresh_store(test):
    tmp = Path(tempfile.mkdtemp(prefix="hud-linked-"))
    test.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
    store = Store(tmp / "hud.db", assets=tmp / "assets")
    test.addCleanup(store.close)
    store.load_seed()
    return store


class Base(unittest.TestCase):
    def setUp(self):
        self.store = fresh_store(self)
        self.secrets = FakeSecrets()
        self.reg = Registry(self.store, self.secrets)
        self.started, self.ran = [], []
        self.replies = {"/status": (STATUS, None), "/cameras": (CAMERAS, None)}

        def popen(argv, **kw):
            self.started.append((argv, kw))
            return FakeProc()

        def run(argv, **kw):
            self.ran.append((argv, kw))
            return SimpleNamespace(returncode=0, stdout=b"active\n", stderr=b"")

        self.linked = LinkedHosts(self.store, self.reg, popen=popen, run=run,
                                  fetch=lambda port, path, headers, timeout: self.replies[path],
                                  connect=lambda host, port: True)

    def add(self, name="linux-host", target="owner@linux-host", port=8851, token=None):
        fields = {"name": name, "ssh_target": target, "agent_port": port}
        if token is not None:
            fields["token"] = token
        self.reg.apply(SETTING, {"op": "add", "fields": fields})

    def group(self):
        return next(g for g in self.reg.page()["groups"] if g["id"] == "settings.linked_hosts")


class SettingsRows(Base):
    def test_a_rows_token_is_sealed_under_its_name_never_in_the_row_and_follows_rename_and_remove(self):
        self.add(token="t" * 40)
        self.assertEqual(self.reg.value(self.store.get(SETTING)),
                         [{"name": "linux-host", "ssh_target": "owner@linux-host", "agent_port": 8851}])
        self.assertEqual(self.secrets.held, {f"{SETTING}/linux-host/token": "t" * 40})
        row = self.group()["rows"][0]["rows"][0]
        self.assertEqual(row["text"], "SSH target: owner@linux-host, Agent port: 8851, Token: set")
        self.assertNotIn("t" * 40, json.dumps(self.reg.page()))
        self.reg.apply(SETTING, {"op": "edit", "row": 0, "label": "linux-host",  # Renamed, token left empty: kept.
                                 "fields": {"name": "ubuntu", "token": ""}})
        self.assertEqual(self.secrets.held, {f"{SETTING}/ubuntu/token": "t" * 40})
        self.reg.apply(SETTING, {"op": "clear", "row": 0, "label": "ubuntu", "field": "token"})
        self.assertEqual(self.secrets.held, {})
        self.reg.apply(SETTING, {"op": "edit", "row": 0, "label": "ubuntu", "fields": {"token": "u" * 40}})
        self.reg.apply(SETTING, {"op": "remove", "row": 0, "label": "ubuntu"})
        self.assertEqual((self.reg.value(self.store.get(SETTING)), self.secrets.held), ([], {}))
        self.add(name="other")  # A new row holds only the secrets typed into it.
        self.assertEqual(self.group()["rows"][0]["rows"][0]["text"],
                         "SSH target: owner@linux-host, Agent port: 8851, Token: not set")
        with self.assertRaisesRegex(SettingsError, "Linked hosts: ssh_target|does not match"):
            self.add(name="bad", target="-oProxyCommand=x")

    def test_a_row_shows_its_status_and_set_up_and_set_up_runs_only_on_that_row(self):
        self.add()
        self.reg.extras[SETTING], self.reg.acts[SETTING] = self.linked.row_view, self.linked.act
        row = self.group()["rows"][0]["rows"][0]
        self.assertEqual(row["status"], {"state": "stopped", "text": "Not connected"})
        self.assertEqual(row["acts"], [{"id": "setup", "label": "Set up", "icon": "icon.setup"}])
        with self.assertRaisesRegex(SettingsError, "row 1 is not other now"):
            self.reg.apply(SETTING, {"op": "run", "row": 0, "label": "other", "act": "setup"})
        with self.assertRaisesRegex(SettingsError, "is not offered"):
            self.reg.apply(SETTING, {"op": "run", "row": 0, "label": "linux-host", "act": "remove"})
        self.assertEqual(self.reg.apply(SETTING, {"op": "run", "row": 0, "label": "linux-host", "act": "setup"}),
                         "setting up")
        deadline = time.monotonic() + 5
        while self.linked.setup_said("linux-host") == "Setting up" and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertEqual(self.linked.setup_said("linux-host"), "Set up; synapse-host is running")


class Worker(Base):
    def test_set_up_writes_token_port_agent_and_unit_over_hidden_batch_ssh_and_keeps_the_token_it_made(self):
        self.add()
        self.linked.setup(self.reg.value(self.store.get(SETTING))[0])
        self.assertEqual([a[-1].split(" ")[0] for a, _ in self.ran], ["umask", "umask", "mkdir", "mkdir", "systemctl"])
        for argv, kw in self.ran:
            self.assertIn("BatchMode=yes", argv)
            self.assertEqual(argv[argv.index("--") + 1], "owner@linux-host")
            self.assertEqual((kw["creationflags"], kw["shell"]), (CREATE_NO_WINDOW, False))
        token = self.secrets.held[f"{SETTING}/linux-host/token"]
        self.assertGreaterEqual(len(token), 32)
        self.assertEqual(self.ran[0][1]["input"], (token + "\n").encode())
        self.assertEqual(self.ran[1][1]["input"], b"SYNAPSE_HOST_PORT=8851\n")
        self.assertNotIn(b"\r\n", self.ran[2][1]["input"] + self.ran[3][1]["input"])
        self.linked.run = lambda argv, **kw: SimpleNamespace(returncode=1, stdout=b"", stderr=b"Permission denied\n")
        with self.assertRaises(ValueError) as e:
            self.linked.setup(self.reg.value(self.store.get(SETTING))[0])
        self.assertEqual(str(e.exception), "token: Permission denied")

    def test_each_round_keeps_the_tunnel_and_reads_status_and_cameras_checked_by_their_schemas(self):
        self.add()
        self.linked.refresh()
        self.assertEqual(self.linked.hosts(), [("linux-host", None, "no token yet (Set up, or enter the host's token)")])
        self.secrets.set(f"{SETTING}/linux-host/token", "t" * 40)
        self.linked.refresh()
        argv, kw = self.started[0]
        self.assertEqual(argv[argv.index("-L") + 1].split(":")[2:], ["127.0.0.1", "8851"])
        self.assertTrue(argv[argv.index("-L") + 1].startswith("127.0.0.1:"))
        self.assertEqual((kw["creationflags"], argv[-2:]), (CREATE_NO_WINDOW, ["--", "owner@linux-host"]))
        self.assertEqual(self.linked.hosts(), [("linux-host", STATUS, None)])
        self.assertEqual(self.linked.cameras_found(), [
            {"row": {"id": "linux-host.usb-1415-2000-3f2a9c1e", "device": "PS3 Eye on linux-host", "position": "usb",
                     "kind": "ps3eye", "available": True},
             "open": {"linked": "linux-host", "camera": "usb-1415-2000-3f2a9c1e"}}])
        self.assertEqual(self.linked.row_view({"name": "linux-host"})["status"],
                         {"state": "running", "text": "Connected (ok)"})
        self.replies["/status"] = ({"state": "fine"}, None)  # Fails host-status.v2: refused with the reason.
        self.linked.refresh()
        name, status, why = self.linked.hosts()[0]
        self.assertIsNone(status)
        self.assertTrue(why.startswith("its /status does not fit host-status.v2 (state: 'fine' is not one of"), why)
        self.assertEqual(len(self.started), 1)  # The tunnel was kept.
        self.reg.apply(SETTING, {"op": "remove", "row": 0, "label": "linux-host"})
        self.linked.refresh()
        self.assertEqual(self.linked.hosts(), [])

    def test_the_monitor_card_says_each_hosts_state_and_resources_or_why_not(self):
        self.add()
        self.add(name="nas", target="nas")
        self.secrets.set(f"{SETTING}/linux-host/token", "t" * 40)
        self.linked.refresh()
        source = self.store.get("monitor.source.linked_hosts")["fields"]
        value, why = readers.read(source["reader"], readers.Context(self.store, linked=self.linked), source["options"])
        self.assertIsNone(why)
        self.assertEqual(value["items"], [
            {"name": "linux-host", "state": "ok", "sub": "CPU 12% · RAM 8.0 of 32.0 GB · / 100 of 500 GB free · "
                                                         "AMD Radeon RX 7900 XTX: 2.0 of 24.0 GB VRAM · "
                                                         "t3 unknown (T3 is not set up here)"},
            {"name": "nas", "state": "unknown", "sub": "no token yet (Set up, or enter the host's token)"}])
        empty, _ = readers.read(source["reader"], readers.Context(self.store), source["options"])
        self.assertEqual(empty["items"], [])
        card = self.store.get("monitor.card.linked_hosts")
        self.assertEqual((card["parent_id"], card["fields"]["empty"]),
                         ("monitor.tab.resources", "No linked hosts. Add one in Settings, Linked hosts."))


class LinkedCameras(Base):
    def test_a_hosts_cameras_join_the_list_and_its_stream_is_read_through_the_tunnel(self):
        self.add()
        self.secrets.set(f"{SETTING}/linux-host/token", "t" * 40)
        self.linked.refresh()
        cams = Cameras(self.store, View(), find_usb=lambda: [], linked=self.linked)
        cams.refresh()
        rows, _ = cams.values()
        self.assertEqual([(r["name"], r["kind"], r["available"]) for r in rows],
                         [("PS3 Eye on linux-host", "ps3eye", True)])
        reader = cams._reader(cams.found[rows[0]["id"]], sink=None)
        self.assertIsInstance(reader, LinkedReader)
        port, path, headers = reader.open_stream()
        self.assertEqual((path, headers), ("/camera/usb-1415-2000-3f2a9c1e.mjpg", {"Authorization": "Bearer " + "t" * 40}))

    def test_the_reader_hands_on_each_jpeg_part_and_refuses_a_part_without_a_length(self):
        body = (b"--ffmpeg\r\nContent-Type: image/jpeg\r\nContent-length: 3\r\n\r\nabc\r\n"
                b"--ffmpeg\r\nContent-Type: image/jpeg\r\nContent-length: 2\r\n\r\nde\r\n")
        got = []

        class Sink:
            def publish(self, frame):
                got.append(frame)
                return True

            def fail(self, why):
                got.append(("failed", why))

        class Reply:
            status = 200
            fp = io.BytesIO(body)

            def getheader(self, name):
                return "multipart/x-mixed-replace; boundary=ffmpeg"

        class Conn:
            sock = None

            def __init__(self, *a, **k):
                pass

            def request(self, *a, **k):
                pass

            def getresponse(self):
                return Reply()

            def close(self):
                pass

        LinkedReader(Sink(), lambda: (1, "/camera/x.mjpg", {}), make_connection=Conn).run()
        self.assertEqual(got, [b"abc", b"de"])
        Reply.fp = io.BytesIO(b"--ffmpeg\r\nContent-Type: image/jpeg\r\n\r\nabc")
        with self.assertRaisesRegex(Exception, "without a usable Content-length"):
            LinkedReader(Sink(), lambda: (1, "/camera/x.mjpg", {}), make_connection=Conn).run()


class Tool(Base):
    def test_linked_host_set_asks_then_adds_the_row_and_runs_its_set_up(self):
        permissions = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        behaviours = Behaviours(self.store, permissions, framework_registry(System(), services), view=View())
        tools = Tools(self.store, permissions, behaviours, linked=self.linked)
        args = {"name": "linux-host", "ssh_target": "owner@linux-host", "agent_port": 8851}
        asked = tools.call(AGENT, "linked_host_set", args)
        self.assertEqual((asked["answer"], asked["action"], asked["node"]),
                         ("ask", "action:linked_host_set", "config.linked_hosts"))
        self.assertEqual(permissions.pending()[asked["ask_id"]]["words"]["where"],
                         "Link linux-host (owner@linux-host, port 8851)? Set up installs synapse-host there over your "
                         "SSH config and starts it as your user service.")
        self.assertEqual(self.linked.rows(), [])
        grant = permissions.approve(asked["ask_id"], by="owner")
        done = tools.call(AGENT, "linked_host_set", {**args, "grant": grant})
        self.assertEqual((done["row"], done["outcome"]), ("added", "setting up"))
        self.assertEqual(self.linked.rows(), [args])
        deadline = time.monotonic() + 5
        while self.linked.setup_said("linux-host") == "Setting up" and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertEqual(self.linked.setup_said("linux-host"), "Set up; synapse-host is running")


class Agent(unittest.TestCase):
    def test_the_agent_answers_only_a_loopback_host_with_its_token_and_lists_cameras_without_opening_them(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-agent-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        node = tmp / "sys/class/video4linux/video0"
        node.mkdir(parents=True)
        (node / "index").write_text("0")
        (node / "name").write_text("Dummy video device")
        server = host_agent.Agent(0, "k" * 40, host_agent.Host(str(tmp), hostname="vm"))
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        port = server.server_address[1]

        def get(path, headers):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", path, headers=headers)
            reply = conn.getresponse()
            out = reply.status, json.loads(reply.read())
            conn.close()
            return out

        self.assertEqual(get("/cameras", {"Authorization": "Bearer wrong"}), (401, {"error": "refused"}))
        self.assertEqual(get("/cameras", {"Authorization": "Bearer " + "k" * 40, "Host": "evil.example"}),
                         (403, {"error": "refused"}))
        code, doc = get("/cameras", {"Authorization": "Bearer " + "k" * 40})
        self.assertEqual(code, 200)
        self.assertEqual([(c["name"], c["kind"]) for c in doc["cameras"]], [("Dummy video device", "webcam")])
        self.assertRegex(doc["cameras"][0]["id"], r"^v4l-[0-9a-f]{8}$")


if __name__ == "__main__":
    unittest.main()
