"""The stack monitor panel (REQ-0033, REQ-0034), ported from Synapse_Overlay's monitor (docs/reference/overlay-buttons/
stack-monitor.md): its records, the page drawn from them and the sources' values, the sources themselves, the sampler's
timing, the Settings rows that change it, and the Stack monitor key opening and closing the panel. The panel itself is
proven in the Windows VM (docs/evidence/stack-monitor/README.md)."""
import shutil
import tempfile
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
        self.assertTrue(named and set(named) <= sources, set(named) - sources)
        self.assertEqual([t["fields"]["label"] for t in self.store.children("store.monitor") if t["kind"] == "monitor_tab"],
                         ["Overview", "Agents", "Services", "Resources"])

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
        self.assertEqual(list(summary), ["Agents", "Services", "CPU", "RAM", "Disk C:", "RX 7900 XTX", "Basic"])
        self.assertEqual(summary["CPU"], {"label": "CPU", "value": "93%", "progress": 0.93, "tone": "warning"})
        self.assertEqual(summary["RAM"]["sub"], "12.8 of 32.0 GB")
        self.assertEqual((summary["Agents"]["value"], summary["Agents"]["tone"]), ("1 live", "warning"))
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
        self.assertEqual((tab(built, "monitor.tab.agents")["count"], tab(built, "monitor.tab.services")["count"]), (2, 2))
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
                          ("Tabs shown: Resources", "toggle"), ("Display for the monitor panel", "choice")])
        display = group["rows"][-1]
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
        self.assertEqual([t["label"] for t in page(self.store, view, {})["tabs"]], ["Overview", "Services", "Resources"])
        for key in ("overview", "services", "resources"):
            self.reg.apply(f"setting.monitor_tab_{key}", {"op": "set", "value": False})
        self.assertEqual(page(self.store, view, {}), {"updated": "No data yet", "tabs": [],
                                                      "all_off": "All tabs are off (Settings, Monitor)."})
        sampler = Sampler(self.store, readers.Context(self.store, started=NOW))
        self.assertEqual(sampler.interval(S + "cpu"), 5)
        self.reg.apply("setting.monitor_refresh", {"op": "set", "value": 12})
        self.assertEqual({sampler.interval(s["id"]) for s in sampler.sources()}, {12})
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
            self.assertEqual(sorted(calls), sorted(readers.READERS))
            self.assertEqual(wait, 5)
            self.assertEqual(s.snapshot()[S + "gpus"], {"at": NOW, "value": None,
                                                        "why": "it could not be read (RuntimeError)"})
            calls.clear()
            clock[0] = 2.0
            self.assertEqual((s.step(), calls), (3.0, []))  # Nothing is due yet.
            clock[0] = 5.0
            s.step()
            self.assertEqual(len(calls), len(readers.READERS))
            s.set_active(False)
            calls.clear()
            s.set_active(True)  # Opened again: every source at once.
            clock[0] = 6.0
            s.step()
            self.assertEqual(len(calls), len(readers.READERS))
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
            {"id": "service.voice", "restart": False, "unload": False, "name": "voice", "state": "down",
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
        self.assertEqual([t["label"] for t in model["monitor"]["tabs"]], ["Overview", "Agents", "Services", "Resources"])
        self.assertNotIn("monitor", model["view"])  # The values go into the page, not raw to the page.
        self.assertEqual(model["kinds"]["monitor_view"], {"render": "monitor"})
        settings = host.settings("hud.monitor")
        self.assertEqual((settings["show"]["when"], settings["placement"]["grid"], settings["frame"]["moves_any_time"]),
                         ("opened", {"at": 12, "row": 1}, True))
        self.assertEqual(drawing.model(self.store, "hud.monitor")["styles"]["monitor_view"]["options"]["window"],
                         {"width": 420, "height": 640, "inset": 12})


if __name__ == "__main__":
    unittest.main()
