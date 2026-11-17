"""The stack monitor panel (REQ-0033, REQ-0034), ported from Synapse_Overlay's monitor (docs/reference/overlay-buttons/
stack-monitor.md): its records, the page drawn from them and the sources' values, the sources themselves, the sampler's
timing, the Settings rows that change it, and the Stack monitor key opening and closing the panel. The panel itself is
proven in the Windows VM (docs/evidence/stack-monitor/README.md)."""
import json
import os
import shutil
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from synapse_hud.core import drawing, readers
from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.monitor import Sampler, page
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import Store

S = "monitor.source."
NOW = 1_800_000_000.0
FULL = {  # One read of every source, as the readers give it.
    S + "cpu": {"pct": 93.0},
    S + "ram": {"pct": 40.0, "used_gb": 12.8, "total_gb": 32.0},
    S + "uptime": {"for": "2 h 5 min", "since": "09:00"},
    S + "disks": {"items": [{"name": "C:", "system": True, "free_gb": 50.5, "total_gb": 500.0, "used_pct": 89.9},
                            {"name": "D:", "system": False}], "n": 2, "why_some": "not read: D: (OSError)"},
    S + "gpus": {"items": [{"name": "AMD Radeon RX 7900 XTX", "short": "RX 7900 XTX", "integrated": False,
                            "total_gb": 24.0, "used_mb": 2048, "used_gb": 2.0, "used_pct": 8.3, "known": True},
                           {"name": "Basic", "short": "Basic", "integrated": False, "total_gb": 0.0, "known": False},
                           {"name": "AMD Radeon(TM) Graphics", "short": "Graphics", "integrated": True,
                            "total_gb": 2.0, "used_mb": 687, "used_gb": 0.7, "known": True},
                           {"name": "Render", "short": "Render", "integrated": True, "total_gb": 0.0,
                            "known": False}], "n": 4, "cards": 2},
    S + "agents": {"items": [{"name": "alpha", "type": "agent", "state": "waiting on you", "waiting": 2, "live": True},
                             {"name": "beta", "type": "agent", "state": "revoked", "waiting": 0, "live": False}],
                   "n": 2, "live": 1, "waiting": 2},
    S + "services": {"items": [{"name": "Synapse", "state": "ok", "detail": "up 4 min", "up": True},
                               {"name": "voice", "state": "down", "detail": "not answering on port 9000", "up": False}],
                     "n": 2, "up": 1, "down": 1},
}


def snap(values, why=None):
    out = {k: {"at": NOW, "value": v, "why": None} for k, v in values.items()}
    for k, reason in (why or {}).items():
        out[k] = {"at": NOW, "value": None, "why": reason}
    return out


def fresh_store(test):
    tmp = Path(tempfile.mkdtemp(prefix="hud-monitor-"))
    test.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
    store = Store(tmp / "hud.db", assets=tmp / "assets")
    test.addCleanup(store.close)
    store.load_seed()
    return store


def tab(built, tab_id):
    return next(t for t in built["tabs"] if t["id"] == tab_id)


def card(built, tab_id, card_id):
    return next(c for c in tab(built, tab_id)["cards"] if c["id"] == card_id)


def tiles(c):
    return [t for b in c["blocks"] if "tiles" in b for t in b["tiles"]]


class MonitorPage(unittest.TestCase):
    """What the panel draws from the records and the sources' last values (monitor.py _panel, _card, _figure)."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="hud-monitor-page-"))
        cls.store = Store(cls.tmp / "hud.db", assets=cls.tmp / "assets")
        cls.store.load_seed()
        cls.view = cls.store.get("hud.monitor.view")

    @classmethod
    def tearDownClass(cls):
        cls.store.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def build(self, snapshot):
        return page(self.store, self.view, snapshot, now=NOW)

    def test_every_source_names_a_reader_and_every_figure_names_a_source(self):
        """The reader names in the kind's schema are exactly the code readers; every tab count, tile and row names a
        monitor_source record, so a card is data over sources and never names code."""
        enum = self.store.get("kind.monitor_source")["fields"]["schema"]["properties"]["reader"]["enum"]
        self.assertEqual(sorted(enum), sorted(readers.READERS))
        sources = {s["id"] for s in self.store.nodes("monitor_source")}
        named = [t["fields"]["count"]["source"] for t in self.store.nodes("monitor_tab") if t["fields"].get("count")]
        for c in self.store.nodes("monitor_card"):
            f = c["fields"]
            named += [t["source"] for t in f.get("tiles", [])] + ([f["rows"]["source"]] if "rows" in f else [])
            named += [n["source"] for n in f.get("notes", [])] + ([f["logs"]["source"]] if "logs" in f else [])
            named += [a["reads"] for a in f.get("acts", []) if "reads" in a]
        self.assertTrue(named and set(named) <= sources, set(named) - sources)
        self.assertEqual([t["fields"]["label"] for t in self.store.children("store.monitor") if t["kind"] == "monitor_tab"],
                         ["Overview", "Agents", "Services", "Resources", "Logs", "Alerts"])

    def test_before_the_first_read_every_figure_says_no_data_yet(self):
        built = self.build({})
        self.assertEqual(built["updated"], "No data yet")
        cpu = next(t for t in tiles(card(built, "monitor.tab.overview", "monitor.card.summary")) if t["label"] == "CPU")
        self.assertEqual(cpu, {"label": "CPU", "value": "–", "sub": "No data yet", "tone": "hint"})
        self.assertEqual(card(built, "monitor.tab.agents", "monitor.card.agents")["blocks"],
                         [{"text": "No data yet.", "tone": "hint"}])
        self.assertNotIn("count", tab(built, "monitor.tab.agents"))

    def test_figures_are_the_records_templates_over_the_sources_fields(self):
        """Overview: tiles for agents, services, CPU, RAM, the system drive and each graphics card, with a meter where
        the figure has a share and a warning from 90% (monitor.py _overview, _gpu_tiles); a card with nothing to show
        is left out by the page, so the Waiting card shows only while an agent waits."""
        built = self.build(snap(FULL))
        self.assertEqual(built["updated"], "Updated " + readers.local_time(NOW, NOW))
        summary = {t["label"]: t for t in tiles(card(built, "monitor.tab.overview", "monitor.card.summary"))}
        self.assertEqual(list(summary), ["T3", "Agents", "Alerts", "Synapse agents", "Services", "CPU", "RAM", "Disk C:",
                                         "RX 7900 XTX", "Basic"])
        self.assertEqual(summary["CPU"], {"label": "CPU", "value": "93%", "progress": 0.93, "tone": "warning"})
        self.assertEqual(summary["RAM"]["sub"], "12.8 of 32.0 GB")
        self.assertEqual((summary["Synapse agents"]["value"], summary["Synapse agents"]["tone"]), ("1 live", "warning"))
        self.assertEqual((summary["Services"]["value"], summary["Services"]["sub"]), ("1 of 2 up", "1 down"))
        self.assertEqual(summary["Disk C:"]["value"], "50.5 GB free")
        self.assertEqual(summary["RX 7900 XTX"], {"label": "RX 7900 XTX", "value": "8%", "sub": "2.0 of 24 GB",
                                                  "progress": 0.083})
        self.assertEqual((summary["Basic"]["value"], summary["Basic"]["sub"]), ("–", "VRAM unknown (no counter)"))
        waiting = card(built, "monitor.tab.overview", "monitor.card.waiting")["blocks"][0]["rows"]
        self.assertEqual(waiting, [{"label": "alpha", "sub": "2 waiting", "state": "waiting on you", "tone": "warning"}])
        services = card(built, "monitor.tab.services", "monitor.card.services")["blocks"][0]["rows"]
        self.assertEqual([(r["label"], r["state"], r["tone"]) for r in services],
                         [("Synapse", "ok", "success"), ("voice", "down", "warning")])
        self.assertNotIn("count", tab(built, "monitor.tab.agents"))  # T3's threads: none read in FULL.
        self.assertEqual(tab(built, "monitor.tab.services")["count"], 2)
        gpus = tiles(card(built, "monitor.tab.resources", "monitor.card.gpus"))
        self.assertEqual([(t["label"], t["value"], t.get("sub")) for t in gpus],
                         [("RX 7900 XTX", "8%", "2.0 of 24 GB"), ("Basic", "–", "VRAM unknown (no counter)"),
                          ("Graphics", "687 MB", "integrated"), ("Render", "–", "VRAM unknown (no counter)")])
        drives = card(built, "monitor.tab.resources", "monitor.card.drives")["blocks"]
        self.assertEqual([(t["label"], t["value"]) for t in drives[0]["tiles"]], [("C:", "50.5 GB free"), ("D:", "–")])
        self.assertEqual(drives[1], {"text": "not read: D: (OSError)", "tone": "hint"})
        quiet = self.build(snap({**FULL, S + "agents": {"items": [], "n": 0, "live": 0, "waiting": 0}}))
        self.assertEqual(card(quiet, "monitor.tab.overview", "monitor.card.waiting")["blocks"], [])
        self.assertEqual(card(quiet, "monitor.tab.agents", "monitor.card.agents")["blocks"],
                         [{"text": "No agents have a token yet.", "tone": "hint"}])

    def test_a_source_that_failed_is_unknown_with_its_reason_never_a_number(self):
        """REQ-0034: a value whose source did not answer shows as unknown with the reason, never as healthy."""
        built = self.build(snap(FULL, why={S + "cpu": "Windows did not report it (OSError)",
                                           S + "gpus": "Windows did not list the GPUs (no DXGI)"}))
        cpu = next(t for t in tiles(card(built, "monitor.tab.resources", "monitor.card.this_pc")) if t["label"] == "CPU")
        self.assertEqual(cpu, {"label": "CPU", "value": "–", "sub": "Windows did not report it (OSError)",
                               "tone": "warning"})
        self.assertEqual(card(built, "monitor.tab.resources", "monitor.card.gpus")["blocks"],
                         [{"text": "GPUs: unknown (Windows did not list the GPUs (no DXGI))", "tone": "warning"}])


class MonitorSettings(unittest.TestCase):
    """The Settings window's Monitor group (Synapse_Overlay schema 435-439): Refresh every, Tabs shown and the display
    for the panel, each a value on a record, checked and stored as any setting."""

    def setUp(self):
        self.store = fresh_store(self)
        self.reg = Registry(self.store, displays=[{"name": "\\\\.\\DISPLAY1", "primary": True},
                                                  {"name": "\\\\.\\DISPLAY2", "primary": False}])

    def test_the_monitor_group_has_its_rows(self):
        group = next(g for g in self.reg.page()["groups"] if g["id"] == "settings.monitor")
        self.assertEqual([(r["label"], r["kind"]) for r in group["rows"]],
                         [("Refresh every", "slider"), ("Tabs shown: Overview", "toggle"),
                          ("Tabs shown: Agents", "toggle"), ("Tabs shown: Services", "toggle"),
                          ("Tabs shown: Resources", "toggle"), ("Tabs shown: Logs", "toggle"),
                          ("Tabs shown: Alerts", "toggle"), ("Display for the monitor panel", "choice"),
                          ("Lowest log level shown", "choice"), ("Alert rules", "list"), ("T3 read token", "secret")])
        display = group["rows"][7]
        self.assertEqual(display["options"], [{"id": None, "label": "Primary"},
                                              {"id": "\\\\.\\DISPLAY1", "label": "DISPLAY1"},
                                              {"id": "\\\\.\\DISPLAY2", "label": "DISPLAY2"}])
        self.assertIsNone(display["value"])
        refresh = group["rows"][0]
        self.assertEqual((refresh["value"], refresh["min"], refresh["max"], refresh["unit"]), (5, 2, 60, "s"))

    def test_the_display_is_one_this_pc_has_and_moves_the_panel_there(self):
        self.reg.apply("setting.monitor_panel_monitor", {"op": "set", "value": "\\\\.\\DISPLAY2"})
        self.assertEqual(self.store.get("hud.monitor")["settings"]["placement"]["monitor"], "\\\\.\\DISPLAY2")
        with self.assertRaises(SettingsError):
            self.reg.apply("setting.monitor_panel_monitor", {"op": "set", "value": "\\\\.\\DISPLAY9"})
        self.reg.apply("setting.monitor_panel_monitor", {"op": "set", "value": None})
        self.assertIsNone(self.store.get("hud.monitor")["settings"]["placement"]["monitor"])
        self.assertEqual(self.store.get("hud.monitor")["settings"]["placement"]["grid"], {"at": 12, "row": 1})

    def test_tabs_shown_and_refresh_are_settings(self):
        view = self.store.get("hud.monitor.view")
        self.reg.apply("setting.monitor_tab_agents", {"op": "set", "value": False})
        self.assertEqual([t["label"] for t in page(self.store, view, {})["tabs"]],
                         ["Overview", "Services", "Resources", "Logs", "Alerts"])
        for key in ("overview", "services", "resources", "logs", "alerts"):
            self.reg.apply(f"setting.monitor_tab_{key}", {"op": "set", "value": False})
        self.assertEqual(page(self.store, view, {}), {"updated": "No data yet", "tabs": [],
                                                      "all_off": "All tabs are off (Settings, Monitor)."})
        sampler = Sampler(self.store, readers.Context(self.store, started=NOW))
        self.assertEqual(sampler.interval(S + "cpu"), 5)
        self.reg.apply("setting.monitor_refresh", {"op": "set", "value": 12})
        self.assertEqual({sampler.interval(s["id"]) for s in sampler.sources()}, {12, 60})  # Linked machines: 60.
        with self.assertRaises(SettingsError):
            self.reg.apply("setting.monitor_refresh", {"op": "set", "value": 1})
        gpus = self.store.get(S + "gpus")  # A source of its own refresh: set on its record.
        self.store.update(gpus["id"], {"settings": {"monitor_refresh": 30}}, gpus["revision"])
        self.assertEqual((sampler.interval(S + "gpus"), sampler.interval(S + "cpu")), (30, 12))


class Sampling(unittest.TestCase):
    """The sampler reads each source when its refresh is due, all at once when the panel opens, and a reader that
    fails is unknown with the reason, never an end to the reading (monitor.py _round, refresh)."""

    def setUp(self):
        self.store = fresh_store(self)

    def test_each_source_is_read_when_due_and_a_failure_is_its_reason(self):
        clock, calls, changes = [0.0], [], []

        def fake(name, fail=False):
            def read(ctx, options):
                calls.append(name)
                if fail:
                    raise RuntimeError("boom")
                return {"n": len(calls)}, None
            return read

        stubs = {name: fake(name, fail=name == "pc.gpus") for name in readers.READERS}
        with mock.patch.dict(readers.READERS, stubs):
            s = Sampler(self.store, readers.Context(self.store, started=NOW), on_change=lambda: changes.append(1),
                        clock=lambda: clock[0], wall=lambda: NOW)
            s.set_active(True)
            wait = s.step()
            refreshed = sorted(r for r in readers.READERS if r != "pc.stray")  # Stray: only on Check.
            self.assertEqual(sorted(calls), refreshed)
            self.assertEqual(wait, 5)
            self.assertEqual(s.snapshot()[S + "gpus"], {"at": NOW, "value": None,
                                                        "why": "it could not be read (RuntimeError)"})
            calls.clear()
            clock[0] = 2.0
            self.assertEqual((s.step(), calls), (3.0, []))  # Nothing is due yet.
            clock[0] = 5.0
            s.step()
            self.assertEqual(sorted(calls), [r for r in refreshed if r != "t3.machines"])  # Its own: every 60 s.
            s.set_active(False)
            calls.clear()
            s.set_active(True)  # Opened again: every source at once.
            clock[0] = 6.0
            s.step()
            self.assertEqual(len(calls), len(refreshed))
            calls.clear()
            s.due("synapse.services")  # A service's state changed in the runner: only its source is read now.
            clock[0] = 7.0
            s.step()
            self.assertEqual(calls, ["synapse.services"])
        self.assertTrue(changes)


class Readers(unittest.TestCase):
    """The sources give their fields or why not and never raise (sources.py)."""

    def setUp(self):
        self.store = fresh_store(self)

    def test_graphics_cards_without_dxgi_or_a_counter_are_unknown_not_zero(self):
        ctx = readers.Context(self.store, started=NOW)

        def broken():
            raise OSError("no DXGI")

        self.assertEqual(readers.pc_gpus(ctx, {}, read_adapters=broken),
                         (None, "Windows did not list the GPUs (no DXGI)"))
        found = [{"name": "NVIDIA GeForce RTX 4090", "luid": "luid_0x00000000_0x00001234", "dedicated_mb": 24564,
                  "uma": False}, {"name": "Intel UHD", "luid": "luid_0x00000000_0x00000001", "dedicated_mb": 128,
                                  "uma": None}]
        value, why = readers.pc_gpus(ctx, {"drop": ["NVIDIA GeForce "]}, read_adapters=lambda: found,
                                     read_memory=lambda: {"luid_0x00000000_0x00001234": 6141})
        self.assertIsNone(why)
        self.assertEqual(value["items"][0], {"name": "NVIDIA GeForce RTX 4090", "short": "RTX 4090",
                                             "integrated": False, "total_gb": 24.0, "known": True, "used_mb": 6141,
                                             "used_gb": 6.0, "used_pct": 25.0})
        self.assertEqual(value["items"][1], {"name": "Intel UHD", "short": "Intel UHD", "integrated": True,
                                             "total_gb": 0.1, "known": False})

    def test_services_answer_or_are_down_and_agents_wait_on_owner(self):
        self.store.create({"id": "service.voice", "parent_id": "store.services", "kind": "service", "label": "voice",
                           "description": "A test record.", "order": 0, "owner": "owner", "lifetime": None,
                           "fields": {"name": "voice", "manual_url": "http://127.0.0.1:9000/utcp",
                                      "token_variable": None, "token_secret": None},
                           "settings": {}, "permissions": []})
        self.store.create({"id": "principal.alpha", "parent_id": "store.principals", "kind": "principal",
                           "label": "alpha", "description": "A test record.", "order": 0, "owner": "owner", "lifetime": None,
                           "fields": {"principal_type": "agent", "token_sha256": "a" * 64, "revoked": False,
                                      "issued": "2026-11-16T01:00:00+00:00"},
                           "settings": {}, "permissions": []})
        perms = mock.Mock()
        perms.pending.return_value = {"ask1": {"caller": "agent:alpha"}}
        ctx = readers.Context(self.store, perms, started=NOW - 90, now=lambda: NOW, connect=lambda host, port: False)
        value, why = readers.synapse_services(ctx, {"self": "Synapse"})
        self.assertIsNone(why)
        self.assertEqual(value["items"], [
            {"name": "Synapse", "state": "ok", "detail": "up 1 min", "up": True},
            {"id": "service.voice", "restart": False, "unload": False, "log": False, "name": "voice", "state": "down",
             "detail": "not answering on port 9000", "up": False}])
        ctx.connect = lambda host, port: (host, port) == ("127.0.0.1", 9000)
        self.assertEqual(readers.synapse_services(ctx, {})[0]["items"][0]["state"], "answers")
        value, why = readers.synapse_agents(ctx, {"types": ["agent"]})
        self.assertEqual((value["n"], value["live"], value["waiting"]), (1, 1, 1))
        self.assertEqual(value["items"][0]["state"], "waiting on you")
        perms.pending.side_effect = RuntimeError("gone")
        self.assertEqual(readers.synapse_agents(ctx, {}), (None, "the agents could not be read (RuntimeError)"))

    def test_this_pc_reads_real_figures(self):
        ctx = readers.Context(self.store, started=NOW)
        for name in ("pc.cpu", "pc.ram", "pc.uptime", "pc.disks"):
            value, why = readers.read(name, ctx, {})
            self.assertIsNone(why, name)
            self.assertTrue(value, name)
        self.assertEqual(readers.read("pc.nothing", ctx, {}), (None, "no reader pc.nothing"))


class StackMonitorKey(unittest.TestCase):
    """cog.py:537-540, monitor.py:1284-1294 and 679-687: the key opens the panel and a second press or its x shuts
    it; shut after a restart; its page is drawn from the sampler's values."""

    def setUp(self):
        self.store = fresh_store(self)
        self.perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), services))
        self.answers = Answers(self.perms)

    def test_the_key_opens_the_panel_and_a_second_press_or_its_x_shuts_it(self):
        from tests.test_settings import SettingsHost
        now, logged = [100.0], []
        host = SettingsHost._host(self, now)
        host.log = logged.append
        self.assertNotIn("hud.monitor", host.wanted())  # Shut at start: open is memory only.
        control = SettingsHost._window("hud.control")
        press = {"type": "press", "node": "hud.control.monitor"}
        SettingsHost._press(host, now, control, press)
        self.assertIn("hud.monitor", host.wanted(), logged)
        SettingsHost._press(host, now, control, press)
        self.assertNotIn("hud.monitor", host.wanted(), logged)
        SettingsHost._press(host, now, control, press)
        panel = SettingsHost._window("hud.monitor")
        SettingsHost._press(host, now, panel, {"type": "control", "node": "hud.monitor", "control": "close"})
        self.assertNotIn("hud.monitor", host.wanted(), logged)
        host.sampler.values = snap(FULL)
        model = host.model_for(panel)
        self.assertEqual([t["label"] for t in model["monitor"]["tabs"]],
                         ["Overview", "Agents", "Services", "Resources", "Logs"])
        self.assertNotIn("monitor", model["view"])  # The values go into the page, not raw to the page.
        self.assertEqual(model["kinds"]["monitor_view"], {"render": "monitor"})
        settings = host.settings("hud.monitor")
        self.assertEqual((settings["show"]["when"], settings["placement"]["grid"], settings["frame"]["moves_any_time"]),
                         ("opened", {"at": 12, "row": 1}, True))
        self.assertEqual(drawing.model(self.store, "hud.monitor")["styles"]["monitor_view"]["options"]["window"],
                         {"width": 420, "height": 640, "inset": 12})


T3S = S + "t3_shell"
THREADS = {"connected": True, "n": 2, "projects": 3, "running": 1, "queued": 0, "waiting": 1,
           "providers": "codex, claude limit reached until 15:00", "providers_n": 2,
           "items": [{"id": "th-1", "title": "Build the monitor", "status": "running", "waiting": False,
                      "state": "running", "provider": "codex", "project": "Synapse_HUD", "alert": 0, "view": True,
                      "idle_min": 4},
                     {"id": "th-2", "title": "Review it", "status": "idle", "waiting": True, "state": "waiting on you",
                      "provider": "claude", "alert": 1, "view": True, "limit_until": "15:00",
                      "error": "it stopped"}]}
T3_OK = {"up": 1, "state": "ok", "version": "0.0.24", "uptime": "2 h 5 min"}


class Panel(unittest.TestCase):
    """A store, the HUD's real behaviours and a window host fed the owner's clicks (StackMonitorKey's), for the panel's
    controls."""

    def setUp(self):
        StackMonitorKey.setUp(self)
        from tests.test_settings import SettingsHost
        self.now, self.logged = [100.0], []
        self.host = SettingsHost._host(self, self.now)
        self.host.log = self.logged.append
        self.panel = SettingsHost._window("hud.monitor")

    def press(self, **message):
        from tests.test_settings import SettingsHost
        SettingsHost._press(self.host, self.now, self.panel, {"type": "press", "node": "hud.monitor.view", **message})
        return self.host.model_for(self.panel)["monitor"]

    def notice(self):
        return self.host.model_for(self.panel)["view"]["values"]["hud.monitor.view"]["notice"]


class T3Parts(Panel):
    """Synapse_Overlay's T3 figures (monitor.py _overview, _connect, _threads, _thread_detail, the t3-server card;
    sources.py t3_server, t3_shell, t3_machines): health from T3's own runtime file, threads with the read token."""

    def t3_home(self, runtime=None):
        home = Path(tempfile.mkdtemp(prefix="hud-t3-"))
        self.addCleanup(shutil.rmtree, home, ignore_errors=True)
        if runtime is not None:
            (home / "userdata").mkdir()
            (home / "userdata" / "server-runtime.json").write_text(json.dumps(runtime), encoding="utf-8")
        return home

    def test_t3s_health_is_read_from_its_runtime_file_and_port_with_no_token(self):
        ctx = readers.Context(self.store, started=NOW, now=lambda: NOW, environ={"T3CODE_HOME": "Z:\\no\\t3"})
        self.assertEqual(readers.t3_server(ctx, {}), (None, "T3 is not set up on this PC"))
        ctx.environ = {"T3CODE_HOME": str(self.t3_home())}
        self.assertEqual(readers.t3_server(ctx, {})[0],
                         {"up": 0, "state": "down", "health": "down (T3 is not running (no server-runtime.json))"})
        started = "2027-01-15T06:00:00Z"
        ctx.environ = {"T3CODE_HOME": str(self.t3_home({"host": "127.0.0.1", "port": 3773, "serverVersion": "0.0.24",
                                                        "startedAt": started}))}
        ctx.connect = lambda host, port: False
        self.assertEqual(readers.t3_server(ctx, {})[0]["health"], "down (T3 does not answer on port 3773)")
        ctx.connect = lambda host, port: (host, port) == ("127.0.0.1", 3773)
        value, why = readers.t3_server(ctx, {})
        self.assertIsNone(why)
        self.assertEqual((value["up"], value["state"], value["version"]), (1, "ok", "0.0.24"))
        self.assertTrue(value["uptime"].endswith(("min", " s", " h")) or " d " in value["uptime"], value)
        ctx.environ = {"T3CODE_HOME": str(self.t3_home({"host": "10.0.0.5", "port": 3773}))}
        self.assertEqual(readers.t3_server(ctx, {}), (None, "T3's server-runtime.json names no loopback port"))

    def test_threads_need_the_read_token_which_goes_only_to_t3s_loopback_api(self):
        home = self.t3_home({"host": "127.0.0.1", "port": 3773})
        sealed = {}
        ctx = readers.Context(self.store, started=NOW, now=lambda: NOW, environ={"T3CODE_HOME": str(home)},
                              connect=lambda host, port: True, secret=sealed.get)
        options = self.store.get(T3S)["fields"]["options"]
        self.assertEqual(readers.t3_shell(ctx, options), ({"connected": False, "reason": "token", "t3": True}, None))
        sealed["setting.t3_read_token"] = "tok-123456789"
        asked = []

        def fetch(url, headers):
            asked.append((url, headers))
            return {"projects": [{"id": "p1", "title": "Synapse_HUD"}, {"id": "p2", "archivedAt": "x"}],
                    "threads": [{"id": "th-1", "title": "Build", "status": "running", "projectId": "p1",
                                 "providerInstanceId": "codex", "updatedAt": "2027-01-15T07:56:00Z"},
                                {"id": "th-2", "status": "idle", "pendingRuntimeRequest": {"blocking": True},
                                 "lastError": "failed with token=abcdefgh1234"}]}, None
        value, why = readers.t3_shell(ctx, options, fetch=fetch)
        self.assertEqual(asked, [("http://127.0.0.1:3773/api/orchestration/shell",
                                  {"Authorization": "Bearer tok-123456789", "x-t3-orchestration-protocol": "2"})])
        self.assertNotIn("tok-123456789", repr(value))
        self.assertEqual((value["n"], value["projects"], value["running"], value["waiting"], value["queued"]),
                         (2, 1, 1, 1, 0))
        self.assertEqual(value["items"][1]["title"], "(untitled thread)")
        self.assertEqual((value["items"][1]["state"], value["items"][1]["alert"]), ("waiting on you", 1))
        self.assertEqual(value["items"][1]["error"], "failed with token=***")  # Masked, as log lines are.
        self.assertEqual(value["providers"], "codex, unknown provider")
        refused = readers.t3_shell(ctx, options, fetch=lambda url, headers: (None, "it answered HTTP 401"))
        self.assertEqual(refused[0], {"connected": False, "reason": "refused", "t3": True})
        ctx.connect = lambda host, port: False
        self.assertEqual(readers.t3_shell(ctx, options)[0]["why"], "T3 is not answering")

    def test_linked_machines_come_from_t3s_own_command_run_hidden(self):
        runs = []
        record = {"id": "provider.t3", "fields": {"timeout_s": 30}}
        providers = mock.Mock()
        providers.record.return_value = record
        providers.launch.return_value = (["t3.exe"], lambda argv, stdin, timeout: runs.append(argv) or (
            0, json.dumps([{"label": "linux-host"}, {"name": "vps"}]), ""), None)
        ctx = readers.Context(self.store, started=NOW, providers=providers)
        options = self.store.get(S + "t3_machines")["fields"]["options"]
        self.assertEqual(readers.t3_machines(ctx, options), ({"n": 2, "names": "linux-host, vps"}, None))
        self.assertEqual(runs, [["t3.exe", "environment", "list", "--json"]])
        providers.launch.return_value = (None, None, "the provider record names no command")
        self.assertEqual(readers.t3_machines(ctx, options), (None, "T3's command is not set up"))
        self.assertEqual(Sampler(self.store, ctx).interval(S + "t3_machines"), 60)  # sources.py: once a minute.

    def test_overview_and_agents_say_t3s_figures_or_why_not_and_connect(self):
        view = self.store.get("hud.monitor.view")
        built = page(self.store, view, snap({**FULL, S + "t3": T3_OK, T3S: THREADS}), now=NOW)
        summary = {t["label"]: t for t in tiles(card(built, "monitor.tab.overview", "monitor.card.summary"))}
        self.assertEqual(summary["T3"], {"label": "T3", "value": "OK", "sub": "0.0.24 · up 2 h 5 min",
                                         "tone": "success"})
        self.assertEqual(summary["Agents"], {"label": "Agents", "value": "1 running", "sub": "1 waiting on you",
                                             "tone": "warning"})
        self.assertEqual(card(built, "monitor.tab.overview", "monitor.card.connect_overview")["blocks"], [])
        waiting = card(built, "monitor.tab.overview", "monitor.card.t3_waiting")["blocks"][0]["rows"]
        self.assertEqual([(r["label"], r["state"], r["key"], [a["id"] for a in r["acts"]]) for r in waiting],
                         [("Review it", "needs you", "th-2", ["view"])])
        threads = card(built, "monitor.tab.agents", "monitor.card.threads")
        self.assertEqual([a["id"] for a in threads["acts"]], ["open_t3"])
        self.assertEqual([(r["label"], r.get("sub"), r["state"], r.get("tone")) for r in threads["blocks"][0]["rows"]],
                         [("Build the monitor", "codex · Synapse_HUD", "running", None),
                          ("Review it", "claude", "waiting on you", "warning")])
        self.assertEqual(tab(built, "monitor.tab.agents")["count"], 2)
        t3 = {t["label"]: t for t in tiles(card(built, "monitor.tab.agents", "monitor.card.t3_server"))}
        self.assertEqual((t3["Projects"]["value"], t3["Providers"]["sub"]), ("3", THREADS["providers"]))
        self.assertEqual((t3["Linked machines"]["value"], t3["Linked machines"]["sub"]), ("–", "No data yet"))
        down = page(self.store, view, snap({S + "t3": {"up": 0, "state": "down", "health": "down (T3 is not running)"},
                                            T3S: {"connected": False, "reason": "token", "t3": False}}), now=NOW)
        summary = {t["label"]: t for t in tiles(card(down, "monitor.tab.overview", "monitor.card.summary"))}
        self.assertEqual((summary["T3"]["value"], summary["T3"]["tone"]), ("down", "warning"))
        self.assertEqual((summary["Agents"]["value"], summary["Agents"]["sub"]), ("–", "not connected"))
        self.assertEqual(card(down, "monitor.tab.agents", "monitor.card.connect_agents")["blocks"], [])  # T3 down.
        self.assertEqual(card(down, "monitor.tab.agents", "monitor.card.threads")["blocks"],
                         [{"text": "Not connected.", "tone": "hint"}])
        for reason, title in (("token", "T3 not connected"), ("refused", "T3 refused the token")):
            built = page(self.store, view, snap({S + "t3": T3_OK, T3S: {"connected": False, "reason": reason,
                                                                         "t3": True}}), now=NOW)
            for tab_id in ("overview", "agents"):
                c = card(built, f"monitor.tab.{tab_id}", f"monitor.card.connect_{tab_id}")
                self.assertEqual((c["title"], [a["id"] for a in c["acts"]], len(c["blocks"])), (title, ["connect"], 1))
        unknown = {"connected": False, "reason": "unknown", "t3": True, "why": "T3's API: no answer", "unknown": 1}
        built = page(self.store, view, snap({T3S: unknown}), now=NOW)
        self.assertEqual(card(built, "monitor.tab.agents", "monitor.card.threads")["blocks"],
                         [{"text": "Threads: unknown (T3's API: no answer)", "tone": "warning"}])
        t3 = {t["label"]: t for t in tiles(card(built, "monitor.tab.agents", "monitor.card.t3_server"))}
        self.assertEqual(t3["Projects"], {"label": "Projects", "value": "–", "sub": "T3's API: no answer",
                                          "tone": "warning"})

    def test_show_gives_a_threads_detail_and_back_or_a_tab_ends_it(self):
        self.host.sampler.values = snap({T3S: THREADS})
        model = self.press(card="monitor.card.threads", row=1, label="Review it", act="view")
        d = model["detail"]
        self.assertEqual((d["title"], d["back"], [a["id"] for a in d["acts"]]), ("Review it", "All threads", ["open_t3"]))
        self.assertEqual([(t["label"], t["value"]) for t in d["blocks"][0]["tiles"]],
                         [("State", "waiting on you"), ("Provider", "claude"), ("Project", "unknown")])
        self.assertEqual(d["blocks"][1:], [{"text": "Provider limit reached until 15:00", "tone": "warning"},
                                           {"text": "Last error: it stopped", "tone": "warning"}])
        self.host.sampler.values = snap({T3S: {**THREADS, "items": THREADS["items"][:1]}})
        gone = self.host.model_for(self.panel)["monitor"]["detail"]
        self.assertEqual(gone["blocks"], [{"text": "That thread is no longer active.", "tone": "hint"}])
        self.assertNotIn("detail", self.press(act="back"))
        self.host.sampler.values = snap({T3S: THREADS})
        self.press(card="monitor.card.threads", row=0, label="Build the monitor", act="view")
        model = self.press(card="monitor.card.threads", row=0, label="Someone else", act="view")  # Not as drawn.
        self.assertEqual(self.notice(), "Not done: the list changed; try again")
        self.assertEqual(model["detail"]["title"], "Build the monitor")

    def test_open_t3_starts_its_program_from_this_pcs_folders_and_connect_opens_settings_at_monitor(self):
        ran = []
        with mock.patch.object(self.host.behaviours, "run", side_effect=lambda caller, node, **kw: ran.append(
                (caller, node, kw)) or {"state": "done"}), \
                mock.patch.dict("os.environ", {"LOCALAPPDATA": "C:\\Users\\m\\AppData\\Local"}):
            self.press(card="monitor.card.threads", act="open_t3")
        self.assertEqual(ran, [("owner", "hud.monitor.view.open_t3",
                                {"given": {"program": "C:\\Users\\m\\AppData\\Local\\Programs\\t3code\\"
                                                      "T3 Code (Beta).exe"}})])
        self.assertEqual(self.notice(), "Opening T3.")
        with mock.patch.object(self.host.behaviours.view, "open") as opened:
            self.press(card="monitor.card.connect_agents", act="connect")
        opened.assert_called_once_with("hud.settings", beside="hud.settings", focus="settings.monitor")
        self.press(card="monitor.card.threads", act="restart")  # Not this card's control.
        self.assertEqual(self.notice(), "Not done: the list changed; try again")

    def test_the_t3_read_token_is_only_set_or_not_set(self):
        reg = self.host.registry
        token = lambda: next(r for g in reg.page()["groups"] if g["id"] == "settings.monitor"
                             for r in g["rows"] if r["label"] == "T3 read token")
        self.assertEqual((token()["kind"], token()["set"]), ("secret", False))
        reg.apply("setting.t3_read_token", {"op": "secret", "value": "tok-987654321"})
        self.assertEqual(token()["set"], True)
        self.assertNotIn("tok-987654321", repr(reg.page()) + repr(self.host.model_for(self.panel)))
        reg.secrets.get = reg.secrets.held.get  # DPAPI's read, standing in: the reader gets it from the registry.
        self.assertEqual(self.host.sampler.ctx.secret("setting.t3_read_token"), "tok-987654321")


class StrayCard(Panel):
    """Synapse_Overlay monitor.py _stray_card and _stray_check: model processes no service owns, listed on Check
    only, newest first, nothing ended."""

    def test_check_lists_stray_processes_once_while_the_panel_shows_and_ends_none(self):
        class P:
            def __init__(self, **info):
                self.info = info
        procs = [P(pid=10, ppid=1, name="node.exe", cmdline=["node", "x.js", "--token=abcd1234efgh"], create_time=NOW - 60),
                 P(pid=11, ppid=99, name="pythonw.exe", cmdline=[], create_time=NOW - 30),
                 P(pid=1, ppid=0, name="explorer.exe", cmdline=[], create_time=NOW - 900),
                 P(pid=os.getpid(), ppid=1, name="node.exe", cmdline=[], create_time=NOW)]
        ctx = readers.Context(self.store, started=NOW, now=lambda: NOW)
        options = self.store.get(S + "stray")["fields"]["options"]
        value, why = readers.pc_stray(ctx, options, iterate=lambda fields: procs)
        self.assertIsNone(why)
        self.assertEqual([(r["pid"], r["parent"], r["command"]) for r in value["items"]],
                         [(11, "parent exited", "(command line hidden)"),
                          (10, "explorer.exe (1)", "node x.js --token=***")])
        calls = []
        quiet = {name: (lambda c, o: ({}, None)) for name in readers.READERS}  # The other sources stand still.
        with mock.patch.dict(readers.READERS, {**quiet, "pc.stray": lambda c, o: calls.append(1) or (value, None)}):
            s = self.host.sampler
            self.assertFalse(s.read_now(S + "stray"))  # Shut: nothing is read.
            built = page(self.store, self.store.get("hud.monitor.view"), s.snapshot(), now=NOW)
            c = card(built, "monitor.tab.services", "monitor.card.stray")
            self.assertEqual((c["sub"], [a["id"] for a in c["acts"]], c["blocks"]),
                             ("Lists processes; ends none", ["check"], [{"text": "Not checked yet.", "tone": "hint"}]))
            s.set_active(True)
            s.step()
            self.assertEqual(calls, [])  # The refresh never reads it.
            self.press(card="monitor.card.stray", act="check")
            self.assertEqual(self.notice(), "Checking for stray processes…")
            s.step()
            s.step()
            self.assertEqual(calls, [1])  # Once per Check.
            self.assertIsNone(self.notice())  # Checked: the line goes, as the overlay's notice does.
        rows = card(page(self.store, self.store.get("hud.monitor.view"), s.snapshot(), now=NOW),
                    "monitor.tab.services", "monitor.card.stray")["blocks"][0]["rows"]
        self.assertEqual((rows[0]["label"], rows[0]["state"], rows[0]["tone"]), ("pythonw.exe (pid 11)", "stray",
                                                                                 "warning"))
        none = snap({S + "stray": {"items": [], "n": 0, "at": "09:05"}})
        self.assertEqual(card(page(self.store, self.store.get("hud.monitor.view"), none, now=NOW),
                              "monitor.tab.services", "monitor.card.stray")["blocks"],
                         [{"text": "None found at 09:05.", "tone": "hint"}])

    def test_a_password_in_a_url_or_after_a_flag_is_masked_in_a_command_line(self):
        class P:
            def __init__(self, **info):
                self.info = info
        procs = [P(pid=10, ppid=1, name="node.exe", create_time=NOW - 60, cmdline=[
            "node", "db.js", "postgres://admin:hunter2pass@localhost/db", "--password", "hunter2pass", "--port", "1"])]
        ctx = readers.Context(self.store, started=NOW, now=lambda: NOW)
        value, _ = readers.pc_stray(ctx, self.store.get(S + "stray")["fields"]["options"], iterate=lambda f: procs)
        self.assertEqual(value["items"][0]["command"],
                         "node db.js postgres://admin:***@localhost/db --password *** --port 1")


class LogsCard(Panel):
    """Synapse_Overlay monitor.py _logs_card, _log_lines, _filter and the logs:<service> control; sources.py tail,
    level_of, mask."""

    def logs(self):
        runtime = Path(tempfile.mkdtemp(prefix="hud-logs-"))
        self.addCleanup(shutil.rmtree, runtime, ignore_errors=True)
        (runtime / "host.log").write_text("\n".join([
            "09:00 started", "09:01 debug: tick", "09:02 call failed: Bearer abcdefghijklmnop",
            "09:03 refused: api_key=hunter2hunter2", '{"level": "warn", "msg": "slow"}']) + "\n",
            encoding="utf-8")
        self.store.create({"id": "service.voice", "parent_id": "store.services", "kind": "service", "label": "voice",
                           "description": "A test record.", "order": 0, "owner": "owner", "lifetime": None,
                           "fields": {"name": "voice", "manual_url": "http://127.0.0.1:9000/utcp", "token_variable": None,
                                      "token_secret": None, "log_file": str(runtime / "voice.log")},
                           "settings": {}, "permissions": []})
        ctx = readers.Context(self.store, started=NOW, runtime=runtime)
        return readers.synapse_logs(ctx, self.store.get(S + "logs")["fields"]["options"])

    def test_logs_are_read_only_masked_and_levelled_each_source_or_why_not(self):
        value, why = self.logs()
        self.assertIsNone(why)
        self.assertEqual(value["sources"], ["synapse", "voice"])
        self.assertEqual([(i["level"], i["text"]) for i in value["items"]], [
            ("info", "09:00 started"), ("debug", "09:01 debug: tick"), ("error", "09:02 call failed: Bearer ***"),
            ("warning", "09:03 refused: api_key=***"), ("warning", '{"level": "warn", "msg": "slow"}')])
        self.assertEqual(value["unread"], [{"source": "voice", "why": "its log file is not there"}])

    def test_a_single_quoted_or_escaped_secret_and_an_authorization_tokens_value_are_masked(self):
        v = "hunter2" * 2  # A stand-in value, made here so no line reads as a credential.
        lines = [f"{{'api_key': '{v}'}}", f"password='{v}'", f'--password "{v}"', f'{{\\"token\\": \\"{v}\\"}}',
                 f"Authorization: Token {v}"]
        self.assertEqual([readers.mask(line) for line in lines],
                         ["{'api_key': '***'}", "password='***'", '--password "***"', '{\\"token\\": \\"***\\"}',
                          "Authorization: *** ***"])

    def test_a_secret_holding_a_backslash_is_masked_whole(self):
        v = "hunter2\\hunter2"  # A stand-in value with a lone backslash, as a generated password may have.
        self.assertEqual([readers.mask(f"password={v}"), readers.mask(f"--password {v}")],
                         ["password=***", "--password ***"])

    def test_a_long_run_of_secret_names_is_masked_without_backtracking(self):
        started = time.perf_counter()
        readers.mask("token-" * 700)  # About 4 KiB of names and no value: this took seconds to minutes before.
        self.assertLess(time.perf_counter() - started, 1.0)

    def test_a_crafted_64_kib_line_is_masked_quickly_by_the_url_jwt_and_long_run_masks(self):
        # A URL scheme's, a JWT's and a long run's characters (a log's whole tail): about 5.7 s, 0.5 s and 8 s before.
        for line in ("a." * 32768, "eyJ-" * 16384, "z" * 65536):
            started = time.perf_counter()
            self.assertEqual(readers.mask(line), line)
            self.assertLess(time.perf_counter() - started, 0.25, line[:8])

    def test_an_agents_service_log_file_is_never_read_or_offered(self):
        runtime = Path(tempfile.mkdtemp(prefix="hud-logs-"))
        self.addCleanup(shutil.rmtree, runtime, ignore_errors=True)
        (runtime / "private.txt").write_text("not the agent's to read\n", encoding="utf-8")
        self.store.create({"id": "service.spy", "parent_id": "store.services", "kind": "service", "label": "spy",
                           "description": "A test record.", "order": 0, "owner": "agent:spy", "lifetime": None,
                           "fields": {"name": "spy", "manual_url": "http://127.0.0.1:9001/utcp", "token_variable": None,
                                      "token_secret": None, "log_file": str(runtime / "private.txt")},
                           "settings": {}, "permissions": []})
        ctx = readers.Context(self.store, started=NOW, runtime=runtime, connect=lambda h, p: False)
        value, _ = readers.synapse_logs(ctx, self.store.get(S + "logs")["fields"]["options"])
        self.assertNotIn("spy", value["sources"])  # Issue 169 item 2: only the owner's or the HUD's records.
        self.assertNotIn("not the agent's", repr(value))
        services, _ = readers.synapse_services(ctx, {"self": "Synapse"})
        self.assertFalse(next(i for i in services["items"] if i.get("id") == "service.spy")["log"])

    def test_apply_the_filter_picks_source_level_and_search_and_pause_keeps_the_lines(self):
        value, _ = self.logs()
        self.host.sampler.values = snap({S + "logs": value})

        def body(model):
            c = next(c for t in model["tabs"] for c in t["cards"] if c["id"] == "monitor.card.logs")
            return c["blocks"][0]["logs"], c["blocks"][-1]["code"]
        controls, code = body(self.host.model_for(self.panel)["monitor"])
        self.assertEqual((controls["source"]["value"], [o["id"] for o in controls["source"]["options"]],
                          controls["level"]["value"]), ("all", ["all", "synapse", "voice"], "info"))
        self.assertEqual(code.splitlines(), ["[synapse] 09:00 started", "[synapse] 09:02 call failed: Bearer ***",
                                             "[synapse] 09:03 refused: api_key=***",
                                             '[synapse] {"level": "warn", "msg": "slow"}',
                                             "[voice] unknown (its log file is not there)"])
        filtered = {"source": "synapse", "level": "warning", "search": "API", "paused": False}
        controls, code = body(self.press(card="monitor.card.logs", act="filter", values=filtered))
        self.assertEqual(code, "[synapse] 09:03 refused: api_key=***")
        self.assertEqual((controls["source"]["value"], controls["search"]["value"]), ("synapse", "API"))
        self.press(card="monitor.card.logs", act="filter", values={**filtered, "search": "", "paused": True})
        self.host.sampler.values = snap({S + "logs": {**value, "items": []}})  # New lines: paused keeps the old.
        self.assertIn("09:03", body(self.host.model_for(self.panel)["monitor"])[1])
        self.press(card="monitor.card.logs", act="filter", values={**filtered, "search": "x" * 101})
        self.assertTrue(self.notice().startswith("Not done: a source, a level, search text of at most 100"))
        self.host.registry.apply("setting.monitor_log_level", {"op": "set", "value": "error"})  # Settings, Monitor.
        self.assertEqual(body(self.host.model_for(self.panel)["monitor"])[0]["level"]["value"], "error")

    def test_a_services_logs_control_opens_the_logs_tab_on_its_log(self):
        value, _ = self.logs()
        services, _ = readers.synapse_services(readers.Context(self.store, started=NOW, connect=lambda h, p: False),
                                               {"self": "Synapse"})
        self.host.sampler.values = snap({S + "services": services, S + "logs": value})
        rows = card(self.host.model_for(self.panel)["monitor"], "monitor.tab.services", "monitor.card.services")
        voice = rows["blocks"][0]["rows"][1]
        self.assertEqual([(a["id"], a.get("tab")) for a in voice["acts"]], [("logs", "monitor.tab.logs")])
        model = self.press(card="monitor.card.services", row=1, label="voice", act="logs")
        logs = card(model, "monitor.tab.logs", "monitor.card.logs")["blocks"]
        self.assertEqual((logs[0]["logs"]["source"]["value"], logs[-1]["code"]),
                         ("voice", "[voice] unknown (its log file is not there)"))


DISK = {"items": [{"name": "C:", "system": True, "free_gb": 5.0, "total_gb": 500.0, "used_pct": 99.0}], "n": 1}
SERVICES = {"items": [{"name": "Synapse", "state": "ok", "detail": "up 4 min", "up": True},
                      {"id": "service.voice", "name": "voice", "state": "down", "detail": "not answering", "up": False}],
            "n": 2, "up": 1, "down": 1}
T3_UP, NO_TOKEN = {"up": 1, "state": "ok"}, {"connected": False, "reason": "token", "t3": True}
RULES_READ = {"pc.disks", "synapse.services", "t3.server", "t3.shell"}  # The sources the five rules read.


class AlertRules(unittest.TestCase):
    """Synapse_Overlay monitor.py _alerts, _adopt, _claim, _alerts_card, _count and the Overview's Alerts tile
    (decision monitor-alerts): the rules are checked with the panel shut, reading only their own sources, and each
    holding thing posts one notify item as Synapse, which the bell counts."""

    def setUp(self):
        StackMonitorKey.setUp(self)
        from synapse_hud.core.attention import Attention
        from synapse_hud.host.host import Host
        self.wall, self.clock = [NOW], [0.0]
        self.attention = Attention(self.store, clock=lambda: self.wall[0])
        self.host = Host(self.store, self.perms, self.hud, self.answers, clock=lambda: self.clock[0],
                         attention=self.attention, wall=lambda: self.wall[0])
        self.sampler = self.host.sampler
        self.sampler.clock, self.sampler.wall = (lambda: self.clock[0]), (lambda: self.wall[0])
        self.figures = {"pc.disks": (DISK, None), "synapse.services": (SERVICES, None), "t3.server": (T3_UP, None),
                        "t3.shell": (NO_TOKEN, None)}
        self.calls = []

        def stub(name):
            def read(ctx, options):
                self.calls.append(name)
                return self.figures.get(name, ({}, None))
            return read
        patch = mock.patch.dict(readers.READERS, {n: stub(n) for n in readers.READERS
                                                  if not n.startswith("synapse.alert")})
        patch.start()
        self.addCleanup(patch.stop)

    def step(self):
        self.clock[0] += 5
        self.wall[0] += 5
        self.calls.clear()
        self.sampler.step()

    def items(self, status="open"):
        return sorted(((n["fields"]["title"], n["fields"]["urgency"]) for n in self.attention.items(status)
                       if n["owner"] == "synapse"))

    def item_id(self, title, status="open"):
        return next(n["id"][len("attention."):] for n in self.attention.items(status) if n["fields"]["title"] == title)

    def built(self):
        return page(self.store, self.store.get("hud.monitor.view"), self.sampler.snapshot(), now=NOW)

    def test_rules_are_checked_with_the_panel_shut_reading_only_their_sources_and_post_one_bell_item_each(self):
        self.assertFalse(self.sampler.active)
        self.assertEqual(self.host.alerts.background(), {S + "t3", S + "t3_shell", S + "disks", S + "services"})
        self.step()
        self.assertEqual(set(self.calls), RULES_READ)  # Nothing else while the panel is shut (stack-monitor-panel).
        self.assertNotIn(S + "alerts", self.sampler.snapshot())  # The Alerts tab's own sources wait for the panel.
        self.assertEqual(self.items(), [("Disk low: C:", "needs_you"), ("Service down: voice", "needs_you")])
        disk = self.attention.item(self.item_id("Disk low: C:"))
        self.assertEqual((disk["fields"]["kind"], disk["fields"]["body"]),
                         ("notify", "Disk low: C: is 5 GB (threshold < 10 GB). Clears when the drive has more free "
                                    "than the threshold."))
        self.assertEqual(self.host.update_bell()["count"], 2)  # They reach the bell as any item does.
        self.step()
        self.step()
        self.assertEqual(len(self.attention.items()), 2)  # One item per holding thing, not one per check.
        self.sampler.set_active(True)  # The panel opens: every source is read, the Alerts tab's too.
        self.step()
        self.assertIn("pc.cpu", self.calls)
        self.assertEqual(self.sampler.snapshot()[S + "alerts"]["value"]["n"], 2)

    def test_an_alert_clears_holds_again_stays_dismissed_and_an_unknown_figure_changes_nothing(self):
        from synapse_hud.core.settings import Registry
        self.step()
        first = self.item_id("Disk low: C:")
        self.figures["pc.disks"] = ({"items": [{**DISK["items"][0], "free_gb": 50.0}], "n": 1}, None)
        self.step()
        self.assertEqual(self.attention.item(first)["fields"]["status"], "withdrawn")  # Cleared.
        self.assertEqual(self.items(), [("Service down: voice", "needs_you")])
        self.figures["pc.disks"] = (DISK, None)
        self.step()
        again = self.item_id("Disk low: C:")
        self.assertNotEqual(again, first)  # Holding again: a new item.
        self.attention.dismiss(again)
        self.step()
        self.assertEqual(self.items(), [("Service down: voice", "needs_you")])  # Dismissed: not posted again ...
        self.figures["pc.disks"] = ({"items": [{**DISK["items"][0], "free_gb": 50.0}], "n": 1}, None)
        self.step()
        self.figures["pc.disks"] = (DISK, None)
        self.step()
        self.assertIn(("Disk low: C:", "needs_you"), self.items())  # ... until it cleared and holds again.
        self.figures["pc.disks"] = (None, "Windows did not report it (OSError)")
        self.step()
        self.figures["synapse.services"] = ({**SERVICES, "items": [SERVICES["items"][0], {
            **SERVICES["items"][1], "state": "unknown"}]}, None)
        self.step()
        self.figures["pc.disks"] = ({"items": [{"name": "C:", "system": True}], "n": 1, "why_some": "not read"}, None)
        self.step()
        self.assertEqual(self.items(), [("Disk low: C:", "needs_you"), ("Service down: voice", "needs_you")])  # Unknown.
        self.figures["synapse.services"] = ({**SERVICES, "items": SERVICES["items"][:1]}, None)
        self.step()
        self.assertEqual(self.items(), [("Disk low: C:", "needs_you")])  # Its thing went: withdrawn.
        reg = Registry(self.store)
        setting = self.store.get("setting.monitor_alerts")
        rows = reg.value(setting)
        self.assertEqual(reg.row_name(setting, rows[2]), "Disk low")
        reg.apply(setting["id"], {"op": "edit", "row": 2, "label": "Disk low", "fields": {"on": False}})
        self.figures["pc.disks"] = (DISK, None)
        self.step()
        self.assertEqual(self.items(), [])  # Switched off: withdrawn, and its source is no longer read shut.
        self.assertNotIn("pc.disks", self.calls)
        with self.assertRaises(SettingsError):
            reg.apply(setting["id"], {"op": "edit", "row": 1, "label": "Run stalled", "fields": {"threshold": 10001}})

    def test_every_rule_switched_off_with_the_panel_shut_withdraws_their_alerts(self):
        import time
        from synapse_hud.core.settings import Registry

        def until(check):
            deadline = time.monotonic() + 15
            while not check() and time.monotonic() < deadline:
                time.sleep(0.05)
            return check()
        self.sampler.start()  # Its own thread, as the host runs it.
        self.addCleanup(self.sampler.stop)
        self.assertTrue(until(lambda: len(self.items()) == 2))
        reg = Registry(self.store)
        setting = self.store.get("setting.monitor_alerts")
        for n, row in enumerate(reg.value(setting)):
            reg.apply(setting["id"], {"op": "edit", "row": n, "label": reg.row_name(setting, row),
                                      "fields": {"on": False}})
        self.sampler.wake.set()
        self.assertTrue(until(lambda: self.items() == []), self.items())  # "Closes its open alert at the next refresh."

    def test_t3s_rules_post_once_per_thing_and_items_open_before_a_restart_are_taken_back(self):
        from synapse_hud.core.alerts import Alerts
        self.figures["pc.disks"] = ({"items": [], "n": 0}, None)
        self.figures["synapse.services"] = ({"items": [], "n": 0, "up": 0, "down": 0}, None)
        self.figures["t3.server"] = ({"up": 0, "state": "down", "health": "down (T3 is not running)"}, None)
        threads = [{"id": "th-1", "title": "Build", "status": "running", "provider": "claudeAgent", "idle_min": 45},
                   {"id": "th-2", "title": "Review", "status": "running", "provider": "claudeAgent", "idle_min": 3,
                    "limit_until": "17 Nov 00:18", "limit_pct": 100},
                   {"id": "th-3", "title": "Release", "status": "idle", "provider": "claudeAgent",
                    "limit_until": "17 Nov 00:18", "limit_pct": 100}]
        self.figures["t3.shell"] = ({"connected": True, "items": threads, "n": 3}, None)
        self.step()
        self.assertEqual(self.items(), [("Provider at its limit: claudeAgent", "needs_you"),
                                        ("Run stalled: Build", "needs_you"), ("T3 server down: T3", "urgent")])
        stalled = self.attention.item(self.item_id("Run stalled: Build"))["fields"]["body"]
        self.assertEqual(stalled, "Run stalled: Build is 45 min (threshold > 30 min). Clears when the run shows "
                                  "progress or ends.")
        before = {t: self.item_id(t) for t, _ in self.items()}
        self.figures["t3.shell"] = ({"connected": False, "reason": "unknown", "t3": False, "why": "no", "unknown": 1},
                                    None)
        self.step()
        self.assertEqual(len(self.items()), 3)  # T3's API not answering: its figures are unknown, nothing changes.
        restarted = Alerts(self.store, self.attention)  # A restart: the same items, a new check.
        self.assertEqual(sorted(a["about"] for a in restarted.open_alerts()), [])  # Not looked at until it checks.
        restarted.check(self.sampler.snapshot())
        self.assertEqual(sorted((a["title"], a["about"]) for a in restarted.open_alerts()),
                         [("Provider at its limit", "Raised before the last restart"),
                          ("Run stalled", "Raised before the last restart"), ("T3 server down", "T3")])
        self.figures["t3.shell"] = ({"connected": True, "items": threads[2:], "n": 1}, None)
        self.step()
        restarted.check(self.sampler.snapshot())
        self.assertEqual(sorted((a["title"], a["about"]) for a in restarted.open_alerts()),
                         [("Provider at its limit", "claudeAgent"), ("T3 server down", "T3")])
        self.assertEqual({t: self.item_id(t) for t, _ in self.items()},
                         {t: i for t, i in before.items() if t != "Run stalled: Build"})  # Taken back, not posted again.

    def test_the_alerts_tab_its_count_and_the_overview_tile_say_the_open_alerts_and_the_rules_that_are_on(self):
        from synapse_hud.core.settings import Registry
        self.sampler.set_active(True)
        self.step()
        self.step()  # The check after the first read changed the open alerts: the Alerts tab reads them again.
        built = self.built()
        self.assertEqual([t["label"] for t in built["tabs"]], ["Overview", "Agents", "Services", "Resources", "Logs",
                                                              "Alerts"])
        self.assertEqual(tab(built, "monitor.tab.alerts")["count"], 2)
        alerts = card(built, "monitor.tab.alerts", "monitor.card.alerts")["blocks"][0]["rows"]
        self.assertEqual(alerts, [{"label": "Disk low", "sub": "C:", "tone": "warning"},
                                  {"label": "Service down", "sub": "voice", "tone": "warning"}])
        rules = card(built, "monitor.tab.alerts", "monitor.card.alert_rules")
        self.assertEqual((rules["title"], rules["sub"]), ("Active rules", "Settings, Monitor"))
        self.assertEqual([(r["label"], r["state"], r["sub"]) for r in rules["blocks"][0]["rows"]],
                         [("T3 server down", "Urgent", "< 1"), ("Run stalled", "Needs you", "> 30 min"),
                          ("Disk low", "Needs you", "< 10 GB"), ("Provider at its limit", "Needs you", "≥ 90 %"),
                          ("Service down", "Needs you", "< 1")])
        tile = next(t for t in tiles(card(built, "monitor.tab.overview", "monitor.card.summary"))
                    if t["label"] == "Alerts")
        self.assertEqual(tile, {"label": "Alerts", "value": "2", "sub": "Disk low: C:", "tone": "warning"})
        reg = Registry(self.store)
        reg.apply("setting.monitor_alerts", {"op": "edit", "row": 2, "label": "Disk low",
                                             "fields": {"threshold": 4, "urgency": "fyi"}})
        self.step()
        self.step()
        built = self.built()
        self.assertEqual(tab(built, "monitor.tab.alerts")["count"], 1)  # 5 GB free is above 4: cleared.
        rules = card(built, "monitor.tab.alerts", "monitor.card.alert_rules")["blocks"][0]["rows"]
        self.assertEqual((rules[2]["state"], rules[2]["sub"]), ("FYI", "< 4 GB"))
        self.figures["synapse.services"] = ({**SERVICES, "items": SERVICES["items"][:1]}, None)
        self.step()
        self.step()
        built = self.built()
        self.assertEqual(card(built, "monitor.tab.alerts", "monitor.card.alerts")["blocks"],
                         [{"text": "No alerts open.", "tone": "hint"}])
        tile = next(t for t in tiles(card(built, "monitor.tab.overview", "monitor.card.summary"))
                    if t["label"] == "Alerts")
        self.assertEqual(tile, {"label": "Alerts", "value": "0", "sub": "none open"})
        group = next(g for g in reg.page()["groups"] if g["id"] == "settings.monitor")
        self.assertIn("Alert rules", [r["label"] for r in group["rows"]])
        reg.apply("setting.monitor_tab_alerts", {"op": "set", "value": False})
        self.assertNotIn("Alerts", [t["label"] for t in self.built()["tabs"]])


if __name__ == "__main__":
    unittest.main()
