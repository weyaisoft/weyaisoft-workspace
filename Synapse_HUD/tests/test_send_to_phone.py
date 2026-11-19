"""Send to phone over Tailscale (issue 335): an open needs_you or urgent item waiting past escalate_after goes once to
the screen escalation_route names (quiet hours: urgent only; 0: never; never the body), the HUD answers on this PC's
tailnet address only (never 0.0.0.0, loopback or the LAN), only a screen paired as Away from home gets in, with its own
device token kept only as a SHA-256, and the agents' tool routes stay on loopback. adb, the network interfaces and the
tailnet socket are stand-ins; the store, screens, attention and both HTTP handlers are the real ones."""
import hashlib
import http.client
import json
import shutil
import socket
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from synapse_hud.core.attention import Attention
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.screens.app import APK, INFO
from synapse_hud.core.store import Store
from synapse_hud.service import tokens
from synapse_hud.service.remote import RemoteServer, _Server, _Handler, tailnet_ip
from synapse_hud.service.server import ToolServer
from synapse_hud.service.tools import Tools
from tests.test_screens import PORT, ScreensBase

TAILNET = "100.101.1.2"
HOST = f"{TAILNET}:{PORT}"
PHONE, TABLET = "R3CT001", "G0W0001"
TOKEN = "ab" * 32


def seeded():
    """One seeded database for the whole module (the seed load is the slow part); each test works on a copy."""
    global SEEDED
    if SEEDED is None:
        SEEDED = Path(tempfile.mkdtemp(prefix="hud-phone-seed-"))
        unittest.addModuleCleanup(shutil.rmtree, SEEDED, ignore_errors=True)
        with Store(SEEDED / "hud.db", assets=SEEDED / "assets") as store:
            store.load_seed()
    return SEEDED


SEEDED = None


def addr(ip, family=socket.AF_INET):
    return SimpleNamespace(family=family, address=ip)


class Base(ScreensBase):
    @classmethod
    def setUpClass(cls):
        cls.seeded = seeded()

    @classmethod
    def tearDownClass(cls):
        pass

    def setUp(self):
        super().setUp()
        self.step()
        self.attention = Attention(self.store, clock=lambda: self.now[0])
        self.screens.attention = self.attention
        self.settings(escalate_after=5, escalation_route=PHONE)
        node = self.node()  # A notices ask held open 1 s, not the shipped 50.
        self.store.update(node["id"], {"settings": {**node["settings"], "screens_remote": {
            "interfaces": ["Tailscale"], "network": "100.64.0.0/10", "app_hosts": ["localhost"], "look_s": 5,
            "wait_s": 1, "retry_s": 30}}}, node["revision"])

    def settings(self, **values):
        node = self.store.get("store.settings")
        self.store.update(node["id"], {"settings": {**node["settings"], **values}}, node["revision"])

    def pair(self, serial=PHONE, token=TOKEN):
        """Away from home on, paired as _remote_due would leave it."""
        self.set(serial, "remote", True)
        self.screens._set_remote(serial, {"token_sha256": hashlib.sha256(token.encode()).hexdigest(), "host": HOST})

    def post(self, urgency="needs_you", title="Deploy?", body="SECRET BODY 42"):
        return self.attention.post("agent:alpha", {"kind": "notify", "title": title, "body": body,
                                                   "urgency": urgency})["id"]

    def remote(self):
        remote = RemoteServer(self.store, self.screens, self.attention, PORT)
        remote.ip = TAILNET  # As bind() leaves it; the socket is not opened here.
        return remote


class EscalationTests(Base):
    def setUp(self):
        super().setUp()
        self.pair()

    def test_an_item_waiting_past_escalate_after_goes_once_and_never_its_body(self):
        item, fyi = self.post(), self.post(urgency="fyi")
        self.now[0] += 5 * 60 - 1
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [])  # Not yet waited long enough.
        self.now[0] += 1
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [item])  # Never the FYI.
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [])  # Once.
        notices = self.attention.notices(PHONE)
        self.assertEqual(notices, [{"id": item, "from": "alpha", "title": "Deploy?", "urgency": "needs_you"}])
        self.assertEqual(self.attention.notices(TABLET), [])
        status, raw, _ = self.remote().handle("GET", f"/phone/notices?s={PHONE}&t={TOKEN}", {"Host": HOST}, None)
        self.assertEqual(status, 200)
        self.assertNotIn(b"SECRET BODY", raw)
        reply = json.loads(raw)
        self.assertEqual([set(n) for n in reply["notices"]], [{"id", "from", "title", "urgency", "text"}])
        self.assertEqual((reply["notices"][0]["text"], reply["words"]["channel"]), ("alpha · Needs you", "Attention"))
        self.assertEqual(self.attention.notices_taken(PHONE, [item, fyi]), 1)
        self.assertEqual(self.attention.notices(PHONE), [])  # Taken: not given again.
        self.now[0] += 3600
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [])
        self.assertEqual(self.attention.item(item)["fields"]["escalated"]["state"], "sent")

    def test_during_quiet_hours_only_an_urgent_item_goes(self):
        self.settings(quiet_hours="00:00-23:59")
        needs, urgent = self.post(), self.post(urgency="urgent")
        self.now[0] += 600
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [urgent])
        self.settings(quiet_hours="")  # Quiet hours over: the one held back goes then.
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [needs])

    def test_zero_is_never_and_a_route_not_paired_waits(self):
        self.settings(escalate_after=0)
        item = self.post(urgency="urgent")
        self.now[0] += 240 * 60
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [])
        self.settings(escalate_after=5, escalation_route=TABLET)  # Listed, but not Away from home.
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [])
        self.assertIsNone(self.attention.item(item)["fields"].get("escalated"))
        self.settings(escalation_route="")
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [])
        self.settings(escalation_route=PHONE)
        self.assertEqual(self.attention.escalate(paired=self.screens.paired), [item])


class BindTests(Base):
    def test_the_hud_answers_only_on_tailscales_tailnet_address(self):
        up = {n: SimpleNamespace(isup=True) for n in ("Ethernet", "Tailscale", "vEthernet")}
        rules = self.remote().rules()
        found = {"Ethernet": [addr("192.0.2.5"), addr("100.70.0.9")],  # A CGNAT address on the LAN card: not it.
                 "vEthernet": [addr("0.0.0.0")],
                 "Tailscale": [addr("fd7a:115c::1", socket.AF_INET6), addr(TAILNET)]}
        self.assertEqual(tailnet_ip(rules, lambda: found, lambda: up), TAILNET)
        self.assertIsNone(tailnet_ip(rules, lambda: found, lambda: {**up, "Tailscale": SimpleNamespace(isup=False)}))
        for wrong in ("192.0.2.9", "0.0.0.0", "127.0.0.1", "100.63.255.255", "100.128.0.1"):
            self.assertIsNone(tailnet_ip(rules, lambda: {"Tailscale": [addr(wrong)]}, lambda: up), wrong)

        bound = []

        class Socket:
            def serve_forever(self):
                pass

            def shutdown(self):
                bound.append("shut")

            def server_close(self):
                pass

        def listen(address):
            bound.append(address)
            return Socket()

        where = [TAILNET]
        remote = RemoteServer(self.store, self.screens, self.attention, PORT, find=lambda r: where[0], listen=listen)
        remote.step()
        self.assertEqual((bound, remote.host()), ([(TAILNET, PORT)], HOST))
        for wrong in ("0.0.0.0", "127.0.0.1", "192.0.2.5", "10.0.0.2", "8.8.8.8", "::"):
            with self.assertRaises(ValueError):
                remote.bind(wrong)
        self.assertEqual((bound, remote.host()), ([(TAILNET, PORT)], HOST))  # Refused before any socket.
        where[0] = None  # Tailscale stopped.
        remote.step()
        self.assertEqual((bound[1:], remote.host()), (["shut"], None))


class PairingTests(Base):
    def setUp(self):
        super().setUp()
        tools = self.dir / "tools"
        tools.mkdir(exist_ok=True)
        (tools / APK).write_bytes(b"apk")
        (tools / INFO).write_text(json.dumps({"package": "com.synapse.screen", "port": PORT, "version_name": "1.0 x",
                                              "sha256": hashlib.sha256(b"apk").hexdigest()}), encoding="utf-8")
        self.fake.version = "1.0 x"
        self.screens.remote_host = lambda: HOST

    def paired_token(self):
        calls = self.fake.of("-s", PHONE, "shell", "am", "start-foreground-service", "-n",
                             "com.synapse.screen/.NoticeService")
        return calls, (calls[-1][calls[-1].index("t") + 1] if calls else None)

    def test_away_from_home_gives_a_token_kept_only_as_its_hash_once_a_run(self):
        self.step()
        self.assertEqual(self.paired_token()[0], [])  # Off: never paired.
        self.set(PHONE, "remote", True)
        self.step()
        calls, token = self.paired_token()
        self.assertEqual(len(calls), 1)
        self.assertIn(f"'http://{HOST}/'", calls[0])
        self.assertIn(["-s", PHONE, "shell", "pm", "grant", "com.synapse.screen",
                       "android.permission.POST_NOTIFICATIONS"], self.fake.calls)
        kept = self.screens.known()[PHONE]["remote"]
        self.assertEqual(kept, {"token_sha256": hashlib.sha256(token.encode()).hexdigest(), "host": HOST})
        self.assertNotIn(token, json.dumps(self.node()["settings"]))  # Only its SHA-256 at rest.
        self.assertEqual(self.screens.check_remote(PHONE, token), PHONE)
        self.assertIsNone(self.screens.check(PHONE, token))  # Not a loopback page token,
        self.assertIsNone(self.screens.check_remote(PHONE, self.screens.token(PHONE)))  # nor the other way round.
        self.step(2)
        self.assertEqual(len(self.paired_token()[0]), 1)  # Once a run.
        self.screens = self.make()  # The next run: a new token; the old one is refused from then on.
        self.screens.remote_host = lambda: HOST
        self.step()
        calls, again = self.paired_token()
        self.assertEqual((len(calls), again != token), (2, True))
        self.assertIsNone(self.screens.check_remote(PHONE, token))
        self.assertEqual(self.screens.check_remote(PHONE, again), PHONE)

    def test_unpaired_devices_other_tokens_and_tool_routes_are_refused(self):
        self.pair()
        remote = self.remote()

        def get(path, host=HOST, **headers):
            status, raw, _ = remote.handle("GET", path, {"Host": host, **headers}, None)
            return status

        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={TOKEN}"), 200)
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={'cd' * 32}"), 403)  # Another token.
        self.assertEqual(get(f"/phone/notices?s={TABLET}&t={TOKEN}"), 403)  # A listed screen not paired.
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={self.screens.token(PHONE)}"), 403)  # Its loopback token.
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={TOKEN}", host=f"127.0.0.1:{PORT}"), 403)
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={TOKEN}", host=f"evil.example:{PORT}"), 403)
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={TOKEN}", Origin=f"http://{HOST}"), 403)
        for path in ("/utcp", "/tools/describe", "/camera/stream?c=a&k=b&n=1", "/attention/mock?i=x"):
            self.assertEqual(get(path), 404, path)  # Served only on loopback.
        status, raw, _ = remote.pages.handle("GET", f"/screen/state?s={PHONE}&t={TOKEN}", {"Host": HOST}, None)
        state = json.loads(raw)
        self.assertEqual((status, state["tabs"]), (200, ["attention"]))
        status, _, _ = remote.pages.handle("GET", f"/screen/state?s={PHONE}&t={self.screens.token(PHONE)}",
                                           {"Host": HOST}, None)
        self.assertEqual(status, 403)
        status, _, _ = remote.pages.handle("GET", f"/screen/state?s={PHONE}&t={TOKEN}",
                                           {"Host": f"localhost:{PORT}"}, None)
        self.assertEqual(status, 403)
        self.set(PHONE, "remote", False)  # Switched off: refused at once, the pairing gone at the next step.
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={TOKEN}"), 403)
        self.step()
        self.assertIsNone(self.screens.known()[PHONE]["remote"])
        self.set(PHONE, "remote", True)
        self.assertEqual(get(f"/phone/notices?s={PHONE}&t={TOKEN}"), 403)  # Not given back by turning it on.


class OverHttpTests(Base):
    def test_a_sent_item_reaches_the_paired_app_over_the_tailnet_listener_and_is_taken(self):
        self.pair()
        servers = []

        def listen(address):  # The real handler, on loopback here: a test cannot hold a tailnet address.
            servers.append(_Server(("127.0.0.1", 0), _Handler))
            servers[-1].daemon_threads = True
            return servers[-1]

        remote = RemoteServer(self.store, self.screens, self.attention, PORT, find=lambda r: TAILNET, listen=listen)
        self.addCleanup(remote.close)
        item = self.post(urgency="urgent")
        self.now[0] += 301
        remote.step()
        port = servers[0].server_address[1]

        def call(method, path, body=None, host=HOST):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            data = None if body is None else json.dumps(body).encode()
            conn.request(method, path, body=data, headers={"Host": host, **({"Content-Type": "application/json"}
                                                                           if data else {})})
            reply = conn.getresponse()
            out = reply.status, reply.read()
            conn.close()
            return out

        status, raw = call("GET", f"/phone/notices?s={PHONE}&t={TOKEN}")
        self.assertEqual((status, [n["id"] for n in json.loads(raw)["notices"]]), (200, [item]))
        self.assertNotIn(b"SECRET BODY", raw)
        self.assertEqual(call("GET", "/utcp")[0], 404)
        self.assertEqual(call("GET", f"/phone/notices?s={PHONE}&t={TOKEN}", host=f"127.0.0.1:{PORT}")[0], 403)
        self.assertEqual(call("POST", "/phone/taken", {"s": PHONE, "t": TOKEN, "ids": [item]}),
                         (200, b'{"taken": 1}'))
        status, raw = call("GET", f"/phone/notices?s={PHONE}&t={TOKEN}")  # Held open wait_s (1 s), then empty.
        self.assertEqual((status, json.loads(raw)["notices"]), (200, []))


class ToolHostTests(unittest.TestCase):
    def test_the_tool_routes_refuse_the_tailnet_host(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-phone-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        shutil.copytree(seeded(), tmp, dirs_exist_ok=True)
        store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(store.close)
        perms = Permissions(store)
        server = ToolServer(store, Tools(store, perms, Behaviours(store, perms, framework_registry())), port=0).start()
        self.addCleanup(server.close)
        token = tokens.issue(store, "alpha", "agent")
        for method, path in (("GET", "/utcp"), ("POST", "/tools/describe")):
            for host, status in ((f"{TAILNET}:{server.port}", 403), (f"localhost:{server.port}", 200)):
                conn = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
                body = json.dumps({"node": "store.settings"}).encode() if method == "POST" else None
                conn.request(method, path, body=body, headers={"Host": host, "Authorization": f"Bearer {token}",
                                                               "Content-Type": "application/json"})
                reply = conn.getresponse()
                raw = reply.read()
                conn.close()
                self.assertEqual(reply.status, status, (path, host, raw[:200]))
                if status == 403:
                    self.assertEqual(json.loads(raw)["error"].split(":")[0], "host_refused")
