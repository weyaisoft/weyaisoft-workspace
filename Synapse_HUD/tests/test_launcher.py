"""The launcher (REQ-0049, docs/reference/overlay-buttons/launcher.md; Synapse_Overlay programs.py, panel.html
buildLauncher, host.py open_launcher and dismiss): its groups from records, the hotkey opening and putting it away, the
keyboard taken and given back, Escape and another app putting it away, showing while Hide everything is on, a click
running any command and Enter only those that open or show something, and the page's search, arrows, Enter and Escape.

No test holds a real key or takes the real foreground: win32's foreground calls stand in (a list holds the window in
front), and the page runs in headless Edge, started hidden, its messages caught by a stand-in for WebView2's."""
import json
import queue
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from synapse_hud.core import drawing, launcher
from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.store import RecordInvalid, Store
from synapse_hud.core.themes import theme_in_use
from synapse_hud.host.win32 import VK_RETURN

ROOT = Path(__file__).resolve().parents[1]
LIST, DOCK = "hud.launcher.list", "hud.launcher"
NOTEPAD, OTHER = 0x111, 0x222


class FakeCameras:
    """cameras.Cameras as the launcher reads it: its listing."""

    def __init__(self, cameras):
        self.cameras = cameras

    def listing(self):
        return {"cameras": self.cameras, "pick": "auto", "shown": None}


class Base(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-launcher-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()

    def host(self, now=None):
        """A window host on this store, its raw input fed by the test (tests/test_host.py AsksAndEdit._host)."""
        from tests.test_host import AsksAndEdit
        self.perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), services))
        self.answers = Answers(self.perms)
        self.now = now or [100.0]
        return AsksAndEdit._host(self, self.now, [500, 300, 768, 416])

    def window(self, host, hwnd=0x500):
        """The launcher's window as the host sees it: shown, its model drawn with its commands."""
        w = SimpleNamespace(hwnd=hwnd, node_id=DOCK, visible=True, want=True, leaving=None, lock=threading.RLock(),
                            hover=False, over=False, focused=False, prev=0, blur_seq=0, jobs=queue.Queue(), press=None,
                            mark=None, turns=threading.Condition(), turn=0, ask=False, focus_page=mock.Mock())
        host.windows[DOCK] = w
        self.drawn(host, w)
        return w

    def drawn(self, host, w):
        page = launcher.shown(host.launcher_page(self.store.get(LIST)))
        w.model = {"nodes": {DOCK: {}, LIST: {}}, "view": {"values": {LIST: page}}}

    def foreground(self, front):
        """win32's foreground calls standing in: front[0] is the window in front; SetForegroundWindow moves it."""
        def give(hwnd):
            front[0] = hwnd
            return True
        self.ex = []
        for target, value in (("foreground", lambda: front[0]), ("give_foreground", give),
                              ("set_ex", lambda hwnd, add=0, remove=0: self.ex.append((hwnd, add, remove)))):
            patcher = mock.patch(f"synapse_hud.host.host.win32.{target}", side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    @staticmethod
    def launch(host, w, entry, key="real"):
        """Enter in the launcher's search: the page's launch message, after Enter is pressed and let go on a keyboard
        device (real), as a program's made-up key (injected: no device) or not at all (None), as the hotkey thread reads
        it."""
        if key is not None:
            host.hotkeys.keys_on = True
            host.hotkeys.key(VK_RETURN, True, key == "injected")
            host.hotkeys.key(VK_RETURN, False, key == "injected")
        host.on_message(w, {"type": "launch", "node": LIST, "entry": entry})


class Commands(Base):
    def test_the_groups_come_from_the_records_in_order_with_the_theme_in_use_marked_and_cameras_here(self):
        """programs.py groups: Docks (docks.py), Themes (main.py, ● for the one in use), Cameras (one per camera here
        now), then Overlay's Edit overlays (naming the owner's edit key), Attention and Stack monitor."""
        cams = FakeCameras([{"id": "usb-1", "name": "Logitech C920", "here": True},
                            {"id": "usb-2", "name": "Old cam", "here": False}])
        page = launcher.page(self.store, self.store.get(LIST), cams, {"edit": "Ctrl+Alt+Enter"})
        self.assertEqual([g["label"] for g in page["groups"]], ["Docks", "Themes", "Cameras", "Overlay"])
        groups = {g["id"]: g["entries"] for g in page["groups"]}
        self.assertEqual([e["label"] for e in groups["docks"]],
                         ["New empty dock", "New dock of most used apps", "New scripts dock"])
        themes = [t for t in self.store.children("store.themes") if t["kind"] == "theme"]
        self.assertEqual([e["label"] for e in groups["themes"]], [t["label"] for t in themes])
        current = [e for e in groups["themes"] if e["current"]]
        self.assertEqual([e["id"] for e in current], ["themes." + theme_in_use(self.store)["id"]])
        self.assertEqual((current[0]["icon"], current[0]["runs"]), ("icon.check", "In use"))
        other = next(e for e in groups["themes"] if not e["current"])
        self.assertEqual((other["icon"], other["runs"]), ("icon.theme", f"Switches every part to {other['label']}"))
        self.assertEqual([(e["id"], e["runs"]) for e in groups["cameras"]],
                         [("cameras.usb-1", "Opens Logitech C920 in its own window")])
        self.assertEqual([(e["label"], e["runs"]) for e in groups["overlay"]],
                         [("Edit overlays", "Move, resize and set opacity (Ctrl+Alt+Enter)"),
                          ("Attention", "Open or close the attention panel"),
                          ("Stack monitor", "Open or close the stack monitor")])
        self.assertFalse(any("run" in e for g in launcher.shown(page)["groups"] for e in g["entries"]))  # Never sent.
        no_cams = launcher.page(self.store, self.store.get(LIST), FakeCameras([]), {})
        self.assertEqual([g["id"] for g in no_cams["groups"]], ["docks", "themes", "overlay"])  # None here: left out.

    def test_no_agent_reaches_it(self):
        """programs.py: no tool reaches the launcher (clients cannot use ids starting programs-): agents are refused
        on its dock and everything under it."""
        from synapse_hud.service.tools import Refused, Tools
        host = self.host()
        tools = Tools(self.store, self.perms, self.hud, self.answers)
        for name, args in (("describe", {"node": LIST}), ("act", {"node": DOCK, "action": "show"}),
                           ("act", {"node": "hud.launcher.list.theme", "action": "run"}),
                           ("act", {"node": "config.hotkeys.launcher", "action": "run"})):
            with self.assertRaises(Refused, msg=name):
                tools.call("agent:alpha", name, args)
        self.assertFalse(host.view.is_open(DOCK))

    def test_each_layout_places_the_launcher_as_the_overlays_and_the_page_draws_it_that_size(self):
        """layouts/*.json launcher: Desk, Gaming and Quiet centre at 0.4 of the screen, Wide left at 0.25; the host
        tells the page the box (frame.size) so it fills it."""
        centre = {"x": 0.3, "y": 0.3, "width": 0.4, "height": 0.4}
        for name, region in (("desk", centre), ("gaming", centre), ("quiet", centre),
                             ("wide", {"x": 0, "y": 0, "width": 0.25, "height": 1})):
            place = self.store.get(f"layout.{name}")["fields"]["docks"][DOCK]["placement"]
            self.assertEqual((place["anchor"], place["region"]), ("full", region), name)
        host = self.host()
        w = self.window(host)
        monitors = [{"name": "\\\\.\\DISPLAY1", "rect": [0, 0, 1920, 1080], "work": [0, 0, 1920, 1040],
                     "primary": True}]
        with mock.patch("synapse_hud.host.host.win32.monitors", return_value=monitors):
            lay = host._lay(w, {"dock_width": 300, "dock_height": 100})
        self.assertEqual(lay["dock"], [576, 312, 768, 416])
        self.assertEqual((lay["frame"]["x"], lay["frame"]["y"], lay["frame"]["size"]),
                         (576, 312, {"width": 768, "height": 416}))


class Opening(Base):
    def test_the_hotkey_opens_it_with_the_keyboard_and_again_puts_it_away_giving_the_keyboard_back(self):
        """open_launcher: the window in front remembered, the launcher activatable, given the foreground and its search
        the keyboard; toggle_launcher again: dismissed, the foreground back to that window."""
        host = self.host()
        front = [NOTEPAD]
        self.foreground(front)
        w = self.window(host)
        host.on_hotkey("launcher")
        self.assertTrue(self.hud.view.is_open(DOCK))
        host.watch_launcher()  # The sync after it: the window shows.
        self.assertEqual(front[0], w.hwnd)
        self.assertIn((w.hwnd, 0, 0x08000000), self.ex)  # WS_EX_NOACTIVATE off: it may activate.
        w.focus_page.assert_called_once()
        self.assertIn("launcherOpen()", w.jobs.get_nowait()[1])
        self.assertTrue(host.launcher_took)
        host.watch_launcher()
        self.assertTrue(w.jobs.empty())  # Taken once per opening.
        host.on_hotkey("launcher")
        self.assertFalse(self.hud.view.is_open(DOCK))
        host.watch_launcher()
        self.assertEqual(front[0], NOTEPAD)
        self.assertEqual(self.ex[-1], (w.hwnd, 0x08000000, 0))

    def test_escape_and_another_app_put_it_away_but_focus_moving_inside_the_hud_does_not(self):
        """Escape -> dismiss; the page's blur -> dismissed only if the launcher had the foreground and another app has
        it now (dismiss_on_blur)."""
        host = self.host()
        front = [NOTEPAD]
        self.foreground(front)
        w = self.window(host)
        host.on_hotkey("launcher")
        host.watch_launcher()
        host.on_message(w, {"type": "launcher", "node": LIST, "act": "blur"})
        self.assertTrue(self.hud.view.is_open(DOCK))  # Still in front: WebView2 moved focus inside it.
        front[0] = OTHER
        host.on_message(w, {"type": "launcher", "node": LIST, "act": "blur"})
        self.assertFalse(self.hud.view.is_open(DOCK))
        host.watch_launcher()
        self.assertEqual(front[0], OTHER)  # Another app has it: not taken back from it.
        host.on_hotkey("launcher")
        host.watch_launcher()
        host.on_message(w, {"type": "launcher", "node": LIST, "act": "dismiss"})
        self.assertFalse(self.hud.view.is_open(DOCK))
        host.watch_launcher()
        self.assertEqual(front[0], OTHER)

    def test_it_shows_while_hide_everything_is_on_and_only_while_open(self):
        """hidden_why: the launcher shows exactly while its hotkey has it open, whatever Hide everything says, held
        back only while the overlay is switched off; drawn whole (nothing left out)."""
        host = self.host()
        self.assertEqual(host.why_not(DOCK), "opened")
        host.on_hotkey("hide")
        host.on_hotkey("launcher")
        self.assertIsNone(host.why_not(DOCK))
        self.assertIn(DOCK, host.wanted())
        self.assertEqual(host.hidden_keys(DOCK), [])
        self.assertEqual(host.why_not("hud.control"), "everything")
        with mock.patch.object(host, "_overlay_off", return_value={"hud.control"}):
            self.assertEqual(host.why_not(DOCK, host._overlay_off()), "overlay_off")


class Running(Base):
    def test_a_click_runs_any_command_and_puts_it_away(self):
        """A click runs any entry (switching the theme here), as the owner's own click (by_owner), then dismisses."""
        from tests.test_host import AsksAndEdit
        host = self.host()
        front = [NOTEPAD]
        self.foreground(front)
        w = self.window(host, hwnd=1)
        host.on_hotkey("launcher")
        host.watch_launcher()
        target = next(t["id"] for t in self.store.children("store.themes")
                      if t["kind"] == "theme" and t["id"] != theme_in_use(self.store)["id"])
        press = {"type": "press", "node": LIST, "entry": f"themes.{target}", "pointer": True, "x": 100, "y": 50}
        AsksAndEdit._click(host, self.now, 101.0, w, injected=True)
        host.on_message(w, press)
        self.assertNotEqual(theme_in_use(self.store)["id"], target)  # A made-up click runs nothing.
        AsksAndEdit._click(host, self.now, 102.0, w)
        host.on_message(w, press)
        self.assertEqual(theme_in_use(self.store)["id"], target)
        self.assertFalse(self.hud.view.is_open(DOCK))
        host.watch_launcher()
        self.assertEqual(front[0], NOTEPAD)

    def test_enter_runs_a_theme_switch_and_puts_it_away(self):
        """the owner, 19 November 2026: Enter runs every launcher entry, as Synapse_Overlay's (its highlighted row), here
        switching the theme; then the launcher is put away."""
        host = self.host()
        self.foreground([NOTEPAD])
        w = self.window(host)
        host.on_hotkey("launcher")
        host.watch_launcher()
        target = next(t["id"] for t in self.store.children("store.themes")
                      if t["kind"] == "theme" and t["id"] != theme_in_use(self.store)["id"])
        self.launch(host, w, f"themes.{target}")
        self.assertEqual(theme_in_use(self.store)["id"], target)
        self.assertFalse(self.hud.view.is_open(DOCK))

    def test_only_owner_own_enter_with_the_launcher_in_front_runs_an_entry(self):
        """Enter is an exception to keys acting as nobody only as the owner's own key in the launcher: a page message with
        no Enter behind it, a program's made-up Enter (no device), an Enter from before, or the launcher not in front
        runs nothing; his Enter runs one entry (Attention, with the bell's dock closed too)."""
        host = self.host()
        front = [NOTEPAD]
        self.foreground(front)
        w = self.window(host)
        notifications = self.store.get("hud.notifications")
        show = {**notifications["settings"]["show"], "held_hidden": True}  # The bell's dock closed (its x).
        self.store.update("hud.notifications", {"settings": {**notifications["settings"], "show": show}},
                          notifications["revision"])
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.launch(host, w, "overlay.attention", key=None)  # The page's word alone.
        self.launch(host, w, "overlay.attention", key="injected")
        host.hotkeys.keys_on = True
        host.hotkeys.key(VK_RETURN, True, False)  # His Enter, then a while before the page says it.
        host.hotkeys.key(VK_RETURN, False, False)
        with mock.patch.object(host.hotkeys, "clock", return_value=host.hotkeys.enter_at + 5):
            self.launch(host, w, "overlay.attention", key=None)
        front[0] = OTHER
        self.launch(host, w, "overlay.attention")  # Another app has the keyboard.
        self.assertFalse(self.hud.view.is_open("hud.attention"))
        self.assertTrue(self.hud.view.is_open(DOCK))
        front[0] = w.hwnd
        self.launch(host, w, "overlay.attention")
        self.assertTrue(self.hud.view.is_open("hud.attention"))
        self.assertFalse(self.hud.view.is_open(DOCK))

    def test_an_enter_pressed_in_another_app_is_not_the_launchers(self):
        """Review B: an Enter the owner pressed in another app just before the launcher opened (or with another window in
        front) never counts for the launcher's Enter, so a program's made-up Enter in the launcher cannot ride on
        it; and one Enter is used once, even when the entry it ran on was refused."""
        host = self.host()
        front = [NOTEPAD]
        self.foreground(front)
        w = self.window(host)
        host.hotkeys.keys_on = True
        host.hotkeys.key(VK_RETURN, True, False)  # His Enter in Notepad.
        host.hotkeys.key(VK_RETURN, False, False)
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.assertEqual(front[0], w.hwnd)
        self.launch(host, w, "overlay.attention", key="injected")
        self.assertFalse(self.hud.view.is_open("hud.attention"))
        self.launch(host, w, "cameras.usb-1")  # His Enter in the launcher, on an entry no longer listed: refused.
        self.launch(host, w, "overlay.attention", key="injected")  # That Enter is used.
        self.assertFalse(self.hud.view.is_open("hud.attention"))
        self.launch(host, w, "overlay.attention")
        self.assertTrue(self.hud.view.is_open("hud.attention"))

    def test_a_held_enter_from_another_app_runs_nothing_in_the_launcher(self):
        """Review A: the key repeats of an Enter held down since another app had the keyboard are not new presses, so
        the launcher opening under it runs nothing on them, nor after a program's made-up key-up; his next press after
        letting go does."""
        host = self.host()
        front = [NOTEPAD]
        self.foreground(front)
        w = self.window(host)
        host.hotkeys.keys_on = True
        host.hotkeys.key(VK_RETURN, True, False)  # Held down in Notepad.
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.assertEqual(front[0], w.hwnd)
        host.hotkeys.key(VK_RETURN, False, True)  # A program's key-up: no device.
        host.hotkeys.key(VK_RETURN, True, False)  # A repeat of the held key, the launcher in front.
        self.launch(host, w, "overlay.attention", key=None)
        self.assertFalse(self.hud.view.is_open("hud.attention"))
        host.hotkeys.key(VK_RETURN, False, False)  # He lets go.
        self.launch(host, w, "overlay.attention")
        self.assertTrue(self.hud.view.is_open("hud.attention"))

    def test_the_enter_timing_comes_from_the_launchers_record(self):
        """Review B: how fresh the owner's Enter must be and how long the page's Enter waits for it are the launcher
        record's enter.fresh_s and enter.catch_up_s (kind.launcher), not the host's code; past the schema's bound,
        refused."""
        node = self.store.get(LIST)
        fields = json.loads(json.dumps(node["fields"]))
        with self.assertRaises(RecordInvalid):
            self.store.update(LIST, {"fields": {**fields, "enter": {"fresh_s": 5, "catch_up_s": 0.5}}},
                              node["revision"])
        self.store.update(LIST, {"fields": {**fields, "enter": {"fresh_s": 0.5, "catch_up_s": 0.5}}}, node["revision"])
        host = self.host()
        self.foreground([0x500])
        w = self.window(host)
        takes = mock.Mock(return_value=False)
        host.hotkeys = SimpleNamespace(take_enter=takes)
        ticks = iter([100.0, 100.3, 100.6])
        with mock.patch("synapse_hud.host.host.time.monotonic", side_effect=lambda: next(ticks)), \
                mock.patch("synapse_hud.host.host.time.sleep"):
            self.assertFalse(host.real_enter(w, self.store.get(LIST)))
        self.assertEqual(takes.call_args_list, [mock.call(0.5, w.hwnd)] * 2)  # Still waiting at 0.3, past 0.25.

    def test_enter_on_an_entry_set_to_click_only_says_so_and_runs_nothing(self):
        """by_key stays a data choice: an entry set false runs on a click only, and Enter on it says so at the top."""
        node = self.store.get(LIST)
        fields = json.loads(json.dumps(node["fields"]))
        fields["groups"][0]["entries"][0]["by_key"] = False
        self.store.update(LIST, {"fields": fields}, node["revision"])
        host = self.host()
        self.foreground([NOTEPAD])
        w = self.window(host)
        host.on_hotkey("launcher")
        host.watch_launcher()
        docks = len(self.store.nodes("dock"))
        self.launch(host, w, "docks.empty")
        self.assertEqual(len(self.store.nodes("dock")), docks)
        self.assertTrue(self.hud.view.is_open(DOCK))
        self.assertEqual(host.current_view()["values"][LIST]["notice"], "Not done: New empty dock runs on a click only")

    def test_a_command_gone_or_needing_a_dock_not_shown_is_refused(self):
        """An entry no longer listed (or not drawn) runs nothing; Stack monitor needs the control dock up
        (host.py PRESSES: "the control dock is not shown")."""
        host = self.host()
        self.foreground([NOTEPAD])
        w = self.window(host)
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.launch(host, w, "cameras.usb-1")
        self.assertEqual(host.notices[LIST], "Not done: that command is no longer in the list")
        self.hud.view.show(["hud.control"], "hide")
        self.launch(host, w, "overlay.monitor")
        self.assertEqual(host.notices[LIST], "Not done: the control dock is not shown")
        self.assertFalse(self.hud.view.is_open("hud.monitor"))
        self.hud.view.show(["hud.control"], "show")
        self.launch(host, w, "overlay.monitor")
        self.assertTrue(self.hud.view.is_open("hud.monitor"))
        self.assertNotIn(LIST, host.notices)

    def test_a_second_enter_or_click_after_it_went_runs_nothing(self):
        """dismiss clears the part, so a click on it after that is refused (Synapse_Overlay programs.click: "no part
        programs-launcher"): Enter held, or a double click, runs the command once."""
        host = self.host()
        self.foreground([NOTEPAD])
        w = self.window(host)
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.launch(host, w, "overlay.attention")
        self.assertTrue(self.hud.view.is_open("hud.attention"))
        self.assertFalse(self.hud.view.is_open(DOCK))
        self.launch(host, w, "overlay.attention")  # Its key's repeat: a real Enter again.
        self.assertTrue(self.hud.view.is_open("hud.attention"))  # Not shut again by the second Enter.

    def test_a_refusal_is_not_said_again_when_it_opens_next(self):
        """A refusal is said while the launcher is open; put away and opened again, it starts clean."""
        host = self.host()
        self.foreground([NOTEPAD])
        w = self.window(host)
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.launch(host, w, "cameras.usb-1")
        self.assertTrue(host.current_view()["values"][LIST]["notice"])
        host.on_message(w, {"type": "launcher", "node": LIST, "act": "dismiss"})
        host.watch_launcher()
        host.on_hotkey("launcher")
        host.watch_launcher()
        self.assertIsNone(host.current_view()["values"][LIST]["notice"])


class Page(Base):
    """The launcher's page (hud.js, draw.js) in headless Edge, started hidden; its messages caught by a stand-in for
    WebView2's postMessage."""

    STEPS = """
var posted = [];
function rows() { return Array.prototype.map.call(document.querySelectorAll(".ln-row"), function (r) {
  return r.dataset.llabel; }); }
function sel() { var r = document.querySelector(".ln-row.sel"); return r ? r.dataset.lentry : null; }
var s = document.querySelector("[data-lsearch]");
function key(k) { s.dispatchEvent(new KeyboardEvent("keydown", {key: k, bubbles: true, cancelable: true})); }
function type(t) { s.value = t; s.dispatchEvent(new Event("input", {bubbles: true})); }
var out = {open: window.synapseHud.launcherOpen(), focused: document.activeElement === s, all: rows().length};
type("THEME"); out.themes = rows().length; out.first = sel();
key("ArrowDown"); key("ArrowDown"); key("ArrowUp"); out.second = sel();
key("Enter");
type("atten"); out.attention = rows(); out.reset = sel(); key("Enter");
type("zzz"); out.none = document.querySelector(".ln-none").textContent;
key("Escape");
type(""); document.querySelectorAll(".ln-row")[1].click();
out.posted = window.__posted.filter(function (m) { return m.type === "launch" || m.type === "launcher" ||
  m.type === "press"; });
document.getElementById("out").textContent = JSON.stringify(out);
"""

    def page(self, steps):
        """The steps' outcome in headless Edge, started hidden."""
        edge = next((p for p in (Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"),
                                 Path("C:/Program Files/Microsoft/Edge/Application/msedge.exe")) if p.exists()), None)
        if edge is None:
            self.skipTest("Microsoft Edge is not installed")
        out_dir = Path(tempfile.mkdtemp(prefix="hud-launcher-page-"))
        self.addCleanup(shutil.rmtree, out_dir, ignore_errors=True)
        page = harness(self.store, out_dir, steps)
        got = subprocess.run([str(edge), "--headless=new", "--disable-gpu", "--no-first-run",
                              f"--user-data-dir={out_dir / 'profile'}", "--allow-file-access-from-files",
                              "--virtual-time-budget=3000", "--dump-dom", page.as_uri()],
                             capture_output=True, text=True, timeout=120,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        dom = got.stdout
        start = dom.index('<pre id="out">') + len('<pre id="out">')
        return json.loads(dom[start:dom.index("</pre>", start)].replace("&quot;", '"').replace("&amp;", "&"))

    def test_a_press_anywhere_in_it_but_the_search_leaves_the_keyboard_in_the_search(self):
        """A press on a group heading, the list's space or the refusal line would blur the search, and the field's
        blur gives the foreground back, which puts the launcher away: only the search field itself takes a press."""
        out = self.page("""
function down(node) { return !node.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true})); }
var s = document.querySelector("[data-lsearch]");
document.getElementById("out").textContent = JSON.stringify({heading: down(document.querySelector(".ln-grp")),
  list: down(document.querySelector(".ln-list")), row: down(document.querySelector(".ln-row")), search: down(s)});
""")
        self.assertEqual(out, {"heading": True, "list": True, "row": True, "search": False})

    def test_a_held_enters_repeats_post_nothing(self):
        """Review A: an Enter key-down that is a repeat (the key held, perhaps since another app had the keyboard)
        sends no launch; a fresh one does."""
        out = self.page("""
var s = document.querySelector("[data-lsearch]");
function enter(repeat) { s.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", repeat: repeat, bubbles: true,
  cancelable: true})); return window.__posted.filter(function (m) { return m.type === "launch"; }).length; }
document.getElementById("out").textContent = JSON.stringify({repeat: enter(true), fresh: enter(false)});
""")
        self.assertEqual(out, {"repeat": 0, "fresh": 1})

    def test_group_headings_and_what_each_runs_take_the_themes_label_style(self):
        """Synapse_Overlay panel.html: .grp and .runs take the theme's label style; the HUD's label style is
        data-t-label (plain in the theme in use here), not capitals of its own."""
        out = self.page("""
var g = getComputedStyle(document.querySelector(".ln-grp")), r = getComputedStyle(document.querySelector(".ln-runs"));
document.getElementById("out").textContent = JSON.stringify({grp: g.textTransform, runs: r.textTransform,
  label: document.querySelector("[data-t-label]") ? document.querySelector("[data-t-label]").dataset.tLabel : null});
""")
        self.assertEqual(out, {"grp": "none", "runs": "none", "label": "plain"})

    def test_typing_narrows_by_name_or_group_arrows_move_enter_runs_the_highlighted_and_escape_dismisses(self):
        out = self.page(self.STEPS)
        themes = [t["id"] for t in self.store.children("store.themes") if t["kind"] == "theme"]
        self.assertTrue(out["open"] and out["focused"], out)
        self.assertEqual(out["all"], 3 + len(themes) + 1 + 3)  # Docks, Themes, the one camera here, Overlay.
        self.assertEqual((out["themes"], out["first"], out["second"]),
                         (len(themes), f"themes.{themes[0]}", f"themes.{themes[1]}"))
        self.assertEqual((out["attention"], out["reset"]), (["Attention"], "overlay.attention"))
        self.assertEqual(out["none"], "No command matches")
        self.assertEqual(out["posted"], [
            {"type": "launch", "node": LIST, "entry": f"themes.{themes[1]}", "label": out["posted"][0]["label"]},
            {"type": "launch", "node": LIST, "entry": "overlay.attention", "label": "Attention"},
            {"type": "launcher", "node": LIST, "act": "dismiss"},
            {"type": "press", "node": LIST, "entry": "docks.most_used", "label": "New dock of most used apps",
             "pointer": False, "x": 0, "y": 0}])


def harness(store, out_dir, steps="", frame=None, query=None):
    """A page in out_dir that draws the launcher from store as the window host hands it (its commands, a frame on a
    1920 x 1040 work area at 100%), with WebView2's postMessage standing in; steps then run, and their outcome goes
    in <pre id="out">. query: typed into the search field (for a picture)."""
    from synapse_hud.pages import PAGES
    page = launcher.shown(launcher.page(store, store.get(LIST), FakeCameras(
        [{"id": "usb-1", "name": "Logitech C920", "here": True}]), {"edit": "Ctrl+Alt+Enter"}))
    frame = frame or {"width": 1920, "height": 1040, "x": 576, "y": 312, "size": {"width": 768, "height": 416}}
    model = drawing.model(store, DOCK, {"values": {LIST: {**page, "notice": None}}, "frame": frame})
    model = json.loads(json.dumps({k: v for k, v in model.items() if k != "problems"}, default=str))
    typed = "" if query is None else f"""
var q = document.querySelector("[data-lsearch]"); q.value = {json.dumps(query)};
q.dispatchEvent(new Event("input", {{bubbles: true}}));"""
    html = f"""<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<link rel="stylesheet" href="{(PAGES / 'draw.css').as_uri()}">
<link rel="stylesheet" href="{(PAGES / 'hud.css').as_uri()}">
</head><body>
<main id="hud"></main><pre id="out"></pre>
<script>window.__posted = []; window.chrome = window.chrome || {{}};
window.chrome.webview = {{postMessage: function (m) {{ window.__posted.push(JSON.parse(m[1])[0]); }}}};</script>
<script src="{(PAGES / 'draw.js').as_uri()}"></script>
<script src="{(PAGES / 'hud.js').as_uri()}"></script>
<script>window.synapseHud.draw({{full: {json.dumps(model)}}}, 1); window.synapseHud.launcherOpen();{typed}
{steps}</script>
</body></html>"""
    path = out_dir / "launcher.html"
    path.write_text(html, encoding="utf-8")
    return path


if __name__ == "__main__":
    unittest.main()
