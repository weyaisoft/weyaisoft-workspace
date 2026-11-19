"""Synapse's own hotkeys (REQ-0032), ported from Synapse_Overlay's hotkeys.py, its host's hotkey thread and its cog's
Hotkeys group (docs/reference/overlay-buttons/hotkeys.md; the overlay's TST-0028): the key format and its order, every
refusal with its reason, a change held without a restart, a key another program holds leaving the action on its old
one (said once, tried again), the keys let go while a keycap waits and while Synapse_Overlay holds its mutex, Reset,
tooltips naming the owner's keys and what each press runs.

No test holds a real global key: RegisterHotKey and UnregisterHotKey stand in (FakeWindows, a boundary), as the
overlay's TST-0028 faked them, and a typed character comes from the test, never this PC's keyboard. The real
registration is proven in the Windows VM."""
import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from synapse_hud.core import drawing, hotkeys
from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import Store

ROOT = Path(__file__).resolve().parents[1]
DEFAULTS = {"hide": "Ctrl+Alt+Backspace", "edit": "Ctrl+Alt+Enter", "launcher": "Ctrl+Alt+L", "themes": "Ctrl+Alt+T"}


class FakeWindows:
    """RegisterHotKey and UnregisterHotKey standing in: one key on one id, an id used once, and keys another program
    holds (others) refused, as Windows does."""

    def __init__(self, others=()):
        self.held, self.others, self.calls = {}, set(others), []

    def register(self, ident, bits, vk):
        self.calls.append(("register", ident, bits, vk))
        if (bits, vk) in self.others or (bits, vk) in self.held.values() or ident in self.held:
            return False
        self.held[ident] = (bits, vk)
        return True

    def unregister(self, ident):
        self.calls.append(("unregister", ident))
        self.held.pop(ident, None)


class SyncHotkeys:
    """win32.Hotkeys without its thread: each change applied at once, on the test's thread."""

    def __init__(self, holder):
        self.holder = holder

    def want(self, keys):
        if self.holder.set_want(keys):
            self.holder.apply()

    def want_docks(self, names):
        if self.holder.set_dock_want(names):
            self.holder.apply()

    def pause(self, owner, on):
        if self.holder.pause(owner, on):
            self.holder.apply()


def no_char(name):
    return None


class Base(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-hotkeys-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.rules = hotkeys.Rules.load(self.store)
        self.reg = Registry(self.store)
        self.reg.typed = no_char

    def keys(self):
        return hotkeys.keys_now(self.store, self.rules)[0]

    def holder(self, windows, blocked=None, logged=None):
        blocked = blocked if blocked is not None else [False]
        return hotkeys.Holder(self.rules, windows.register, windows.unregister, blocked=lambda: blocked[0],
                              log=(logged if logged is not None else []).append)

    def host(self):
        """A window host on this store, its raw input fed by the test (tests/test_host.py AsksAndEdit._host)."""
        from tests.test_host import AsksAndEdit
        self.perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), services))
        self.answers = Answers(self.perms)
        return AsksAndEdit._host(self, [100.0], [500, 300, 386, 120])


class Keys(Base):
    def test_a_key_is_its_modifiers_in_order_then_one_key_and_needs_ctrl_alt_or_win(self):
        """hotkeys.py:28-40: modifiers in the order Ctrl, Alt, Shift, Win, then one key, joined by +; Ctrl, Alt or Win
        needed. The bits and codes are RegisterHotKey's, from the record."""
        parse = self.rules.parse
        self.assertEqual(parse("Ctrl+Alt+Backspace"), (0x3, 0x08))
        self.assertEqual(parse("Ctrl+Alt+Shift+Win+F24"), (0xF, 0x87))
        self.assertEqual(parse("Win+L"), (0x8, ord("L")))
        self.assertEqual(parse("Alt+7"), (0x1, ord("7")))
        for bad in ("Alt+Ctrl+K", "Ctrl+Win+Alt+K", "K", "Shift+K", "Ctrl+Ctrl+K", "Ctrl+Alt+Escape", "Ctrl+Alt+k",
                    "Ctrl+Alt+", "", "Ctrl+Alt+" + "K" * 40, None, 7, "Ctrl+Alt+K+L"):
            self.assertIsNone(parse(bad), bad)
        # The store's own check (the setting's pattern) allows these shapes too: a refused shape is never stored.
        for name, ok in (("Ctrl+Shift+Win+PageDown", True), ("Alt+Ctrl+K", False), ("Shift+K", False)):
            self.assertEqual(self.rules.parse(name) is not None, ok, name)
            node = self.store.get("store.settings")
            settings = {**node["settings"], "hotkeys": {**DEFAULTS, "launcher": name}}
            if ok:
                self.store.update("store.settings", {"settings": settings}, node["revision"])
            else:
                with self.assertRaises(Exception):
                    self.store.update("store.settings", {"settings": settings}, node["revision"])

    def test_the_keycap_names_a_key_pressed_as_the_record_does(self):
        """panel.html:1938-1952: the page names a key from KeyboardEvent.code with the record's table and modifiers;
        "" without Ctrl, Alt or Win; null for a key a hotkey cannot end in."""
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        table = self.reg.page()["hotkeys"]
        events = [{"code": "KeyK", "ctrlKey": True, "altKey": True}, {"code": "NumpadEnter", "ctrlKey": True},
                  {"code": "F5", "shiftKey": True, "metaKey": True, "altKey": True}, {"code": "KeyK", "shiftKey": True},
                  {"code": "Escape", "ctrlKey": True}, {"code": "ArrowLeft", "metaKey": True}]
        script = """
globalThis.window = {}; globalThis.document = {};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const k = JSON.parse(process.argv[2]), evs = JSON.parse(process.argv[3]);
console.log(JSON.stringify(evs.map((e) => window.SynapseDraw.keyName(e, k))));
"""
        out = subprocess.run([node, "-e", script, str(ROOT / "synapse_hud" / "pages" / "draw.js"), json.dumps(table),
                              json.dumps(events)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(json.loads(out.stdout),
                         ["Ctrl+Alt+K", "Ctrl+Enter", "Alt+Shift+Win+F5", "", None, "Win+Left"])


class Refusals(Base):
    """hotkeys.py:79-103: the first reason, in the overlay's order, said at the top of Settings as '<title>: <reason>'
    and nothing stored."""

    def refused(self, field, value, typed=no_char):
        self.reg.typed = typed
        with self.assertRaises(SettingsError) as said:
            self.reg.apply("setting.hotkeys", {"op": "set", "field": field, "value": value})
        self.assertEqual(self.keys(), DEFAULTS)
        return str(said.exception)

    def test_not_every_action(self):
        self.assertEqual(self.rules.problem({"hide": "Ctrl+Alt+H"}, typed=no_char),
                         "the hotkeys are hide, edit, launcher, themes")

    def test_a_key_the_hud_cannot_hold(self):
        self.assertEqual(self.refused("hide", "Ctrl+Alt+Escape"),
                         "Hotkeys: Ctrl+Alt+Escape is not a key the HUD can hold (Ctrl, Alt or Win and one key)")
        self.assertEqual(self.rules.problem({**DEFAULTS, "edit": "K"}, typed=no_char),
                         "K is not a key the HUD can hold (Ctrl, Alt or Win and one key)")

    def test_a_key_windows_or_every_program_needs(self):
        for name in ("Ctrl+Alt+Delete", "Win+L", "Alt+F4", "Alt+Tab", "Alt+Space", "Ctrl+C", "Ctrl+V"):
            self.assertEqual(self.refused("launcher", name), f"Hotkeys: {name} is a key Windows or every program needs")

    def test_a_ctrl_alt_key_that_types_a_character(self):
        typed = {"Ctrl+Alt+E": "é", "Ctrl+Alt+Shift+4": "€"}.get  # A UK keyboard's AltGr keys.
        self.assertEqual(self.refused("edit", "Ctrl+Alt+E", typed), "Hotkeys: Ctrl+Alt+E types é on this keyboard")
        self.assertEqual(self.refused("edit", "Ctrl+Alt+Shift+4", typed),
                         "Hotkeys: Ctrl+Alt+Shift+4 types € on this keyboard")
        asked = []
        self.rules.problem({**DEFAULTS, "edit": "Ctrl+Win+E"}, typed=lambda n: asked.append(n))
        self.assertNotIn("Ctrl+Win+E", asked)  # Only AltGr keys can type: Win with them is not AltGr.

    def test_two_actions_on_one_key(self):
        self.assertEqual(self.refused("edit", "Ctrl+Alt+T"),
                         "Hotkeys: Ctrl+Alt+T would do both edit mode and settings and themes")

    def test_a_key_a_dock_show_rule_already_has(self):
        """A dock's own Ctrl+Alt+<letter> (Synapse_Overlay layout.LAYOUT.keys: a HUD layout holds no show rule, so the
        dock's record is where one is), written as one letter."""
        node = self.store.get("hud.programs")
        settings = {**node["settings"], "show": {**(node["settings"].get("show") or {}), "when": "hotkey",
                                                 "hotkey": "P"}}
        self.store.update("hud.programs", {"settings": settings}, node["revision"])
        self.assertEqual(self.refused("launcher", "Ctrl+Alt+P"), "Hotkeys: Ctrl+Alt+P already shows Programs")


class Holding(Base):
    def test_the_defaults_are_held_and_a_change_is_held_without_a_restart(self):
        """host.py:2060-2091 through the window host: the owner's change in Settings goes to the hotkey thread at the next
        tick and is held at once; the old key is let go first."""
        host = self.host()
        windows = FakeWindows()
        host.holder = self.holder(windows)
        host.hotkeys = SyncHotkeys(host.holder)
        host.watch_hotkeys()
        codes = {a: self.rules.parse(k) for a, k in DEFAULTS.items()}
        self.assertEqual(windows.held, {host.holder.ident(a): codes[a] for a in self.rules.order})
        self.assertEqual(host.holder.ident("hide"), 1)  # Ids in the record's action order, as the overlay's 1-4.
        host.registry.typed = no_char
        host.registry.apply("setting.hotkeys", {"op": "set", "field": "launcher", "value": "Ctrl+Alt+K"})
        host.watch_hotkeys()  # The loop's next tick after the store changed.
        self.assertEqual(windows.held[3], self.rules.parse("Ctrl+Alt+K"))
        self.assertLess(windows.calls.index(("unregister", 3)), windows.calls.index(("register", 3, 0x3, ord("K"))))
        self.assertEqual(host.hotkey_notes(), {})

    def test_two_actions_swap_keys(self):
        """host.py:2074: every new key is tried after every changed one is let go (one is another's old key)."""
        windows = FakeWindows()
        holder = self.holder(windows)
        holder.set_want(DEFAULTS)
        holder.apply()
        holder.set_want({**DEFAULTS, "hide": "Ctrl+Alt+Enter", "edit": "Ctrl+Alt+Backspace"})
        self.assertEqual(holder.apply(), [])
        self.assertEqual((windows.held[1], windows.held[2]), (self.rules.parse("Ctrl+Alt+Enter"),
                                                              self.rules.parse("Ctrl+Alt+Backspace")))

    def test_a_key_another_program_holds_keeps_the_old_one_said_once_and_tried_again(self):
        """host.py:2080-2101, hotkeys.py:113-124: the action stays on its old key; the log says it once, not at every
        try; Settings says it under Hotkeys once the keys set have been tried; closing the other program is enough."""
        windows, logged = FakeWindows(others={self.rules.parse("Ctrl+Alt+K")}), []
        holder = self.holder(windows, logged=logged)
        holder.set_want(DEFAULTS)
        holder.apply()
        holder.set_want({**DEFAULTS, "launcher": "Ctrl+Alt+K"})
        self.assertIsNone(self.rules.note(holder.state()))  # Not yet tried: nothing said.
        self.assertEqual(holder.apply(), ["launcher"])
        self.assertEqual(windows.held[3], self.rules.parse("Ctrl+Alt+L"))
        self.assertEqual(holder.state()["held"]["launcher"], "Ctrl+Alt+L")
        self.assertEqual(self.rules.note(holder.state()),
                         "Another program holds Ctrl+Alt+K, so Launcher is still on Ctrl+Alt+L. Close that program or "
                         "pick another key.")
        self.assertTrue(holder.retry())
        self.assertEqual(logged, ["hotkeys taken by another program: Ctrl+Alt+K"])  # Once.
        windows.others.clear()  # The other program let go.
        self.assertTrue(holder.retry())
        self.assertEqual(windows.held[3], self.rules.parse("Ctrl+Alt+K"))
        self.assertIsNone(self.rules.note(holder.state()))
        self.assertFalse(holder.retry())  # Every key held: nothing to try.

    def test_an_old_key_another_action_now_holds_is_not_held_again(self):
        """host.py:2080-2083 (one key on two ids refused, as Windows does): edit moves onto launcher's key while
        launcher's new key is refused; launcher is left with no key rather than taking edit's."""
        windows = FakeWindows(others={self.rules.parse("Ctrl+Alt+K")})
        holder = self.holder(windows)
        holder.set_want(DEFAULTS)
        holder.apply()
        holder.set_want({**DEFAULTS, "edit": "Ctrl+Alt+L", "launcher": "Ctrl+Alt+K"})
        holder.apply()
        self.assertEqual(windows.held[2], self.rules.parse("Ctrl+Alt+L"))
        self.assertNotIn(3, windows.held)
        self.assertIn("Launcher has no key", self.rules.note(holder.state()))

    def test_a_waiting_keycap_lets_go_of_every_key_and_they_are_held_again(self):
        """host.py:2036-2046, 1293-1298: only a window that drew a hotkey row lets go of the keys; they come back when it
        stops waiting, and nothing is said meanwhile."""
        host = self.host()
        windows, logged = FakeWindows(), []
        host.log = logged.append
        host.holder = self.holder(windows)
        host.hotkeys = SyncHotkeys(host.holder)
        host.watch_hotkeys()
        from tests.test_settings import SettingsHost
        control = SettingsHost._window("hud.control")
        control.model = host.model_for(control)
        host.on_message(control, {"type": "keys", "on": True})
        self.assertEqual(len(windows.held), 4, logged)  # Control draws no keycap.
        self.assertIn("hud.control: keys ignored: it draws no hotkey row", logged)
        self.hud.view.open("hud.settings", beside="hud.control.settings")
        settings = SettingsHost._window("hud.settings")
        settings.model = host.model_for(settings)
        host.on_message(settings, {"type": "keys", "on": True})
        self.assertEqual((windows.held, host.hotkey_notes()), ({}, {}))
        self.assertFalse(host.holder.retry())  # Nothing tried while it waits.
        host.on_message(control, {"type": "keys", "on": False})  # Only the window that paused it ends it.
        self.assertEqual(windows.held, {})
        host.on_message(settings, {"type": "keys", "on": False})
        self.assertEqual(len(windows.held), 4)
        host.on_message(settings, {"type": "keys", "on": True})
        host.watch_hotkeys()  # Still open: still waiting.
        self.assertEqual(windows.held, {})
        self.hud.view.close("hud.settings")  # Shut while it waited (its window is kept, hidden): held again.
        host.watch_hotkeys()
        self.assertEqual(len(windows.held), 4)
        host.on_message(settings, {"type": "keys", "on": True})
        host.on_message(settings, {"type": "ready"})  # Its page loaded afresh: it waits on nothing.
        self.assertEqual(len(windows.held), 4)

    def test_no_key_is_held_while_synapse_overlay_holds_its_mutex(self):
        """ARC-0011, ARC-0015: the overlay's keys are never taken. Its mutex looked at on every try; once free, the owner's
        keys are held; held again by the overlay, every key is let go."""
        windows, blocked, logged = FakeWindows(), [True], []
        holder = self.holder(windows, blocked, logged)
        holder.set_want(DEFAULTS)
        holder.apply()
        self.assertEqual(windows.held, {})
        self.assertEqual(self.rules.note(holder.state()),
                         "Synapse_Overlay is running and holds these keys, so the HUD holds none until it stops.")
        blocked[0] = False
        self.assertTrue(holder.retry())
        self.assertEqual(len(windows.held), 4)
        blocked[0] = True
        self.assertTrue(holder.retry())
        self.assertEqual(windows.held, {})
        self.assertEqual(self.rules.overlay_mutex, "Local\\SynapseOverlay.Service")  # Overlay main.py:94.

    def test_a_key_is_held_with_no_repeat_and_the_thread_hands_a_press_to_its_action(self):
        """win32.register_hotkey adds MOD_NOREPEAT (RegisterHotKey stands in); the hotkey thread runs its holder's keys
        through the calls it was given, hands WM_HOTKEY's id to the action, and lets every key go when it stops.
        WM_HOTKEY is posted to the thread's own queue: no key is pressed or held."""
        from synapse_hud.host import win32
        with mock.patch.object(win32.user32, "RegisterHotKey", return_value=1) as register:
            self.assertTrue(win32.register_hotkey(1, 0x3, 0x08))
        register.assert_called_once_with(None, 1, 0x3 | 0x4000, 0x08)
        windows, pressed, got, watched = FakeWindows(), [], threading.Event(), []
        holder = self.holder(windows)
        thread = win32.Hotkeys(holder, lambda action: (pressed.append(action), got.set()), retry_s=5,
                               watch=lambda hwnd, on: watched.append(on) or True,
                               read={1: (0x11, True, False), 2: (0x12, True, False)}.get,
                               desktops=lambda on_switch: lambda: None)
        thread.want(DEFAULTS)
        self.assertTrue(thread.start())
        self.addCleanup(thread.stop)
        self.assertEqual(len(windows.held), 4)
        bits, vk = windows.held[4]
        for handle in (1, 2):  # Ctrl and Alt down on a keyboard.
            win32.user32.PostThreadMessageW(thread.thread_id, win32.WM_INPUT, 0, handle)
        win32.user32.PostThreadMessageW(thread.thread_id, win32.WM_HOTKEY, 4, vk << 16 | bits)
        self.assertTrue(got.wait(5))
        self.assertEqual(pressed, ["themes"])
        thread.stop()
        self.assertEqual(windows.held, {})
        self.assertEqual(watched, [True, False])  # The keyboard watched while it runs, and let go.


class RealKeys(Base):
    """A press counts only while every modifier its key needs is held on a keyboard device (PR 249 review A): Windows
    sends WM_HOTKEY for keys SendInput makes up too, the action runs as the owner, and Windows sends no Raw Input report
    for the key-down that makes a hotkey (docs/evidence/hotkeys/raw-input-probe.md). Raw Input stands in (watch and
    read, a boundary): a report is (virtual key, down, injected), posted to the thread's own queue as WM_INPUT; no key
    is pressed or held and this PC's keyboard is not watched."""

    CTRL, ALT = (0x11, True, False), (0x12, True, False)  # Down on a keyboard.
    REPORTS = {1: CTRL, 2: ALT, 3: (0x11, True, True), 4: (0x12, True, True), 5: (0x08, False, True),
               6: (0x12, False, True), 7: (0x11, False, True)}  # 3-7: SendInput's, with no device.

    def thread(self, desktops=None):
        """The hotkey thread with Raw Input and the desktop switch hook standing in: desktops(on_switch) gives the call
        that unhooks it, or None (refused); by default a hook that never fires."""
        from synapse_hud.host import win32
        self.win32, windows, self.pressed = win32, FakeWindows(), []
        self.got, told = threading.Semaphore(0), threading.Semaphore(0)
        self.told = told

        class Said(list):  # The log, telling the test each line as it is written.
            def append(self, line):
                super().append(line)
                told.release()

        self.logged = Said()
        thread = win32.Hotkeys(self.holder(windows, logged=self.logged),
                               lambda action: (self.pressed.append(action), self.got.release()), retry_s=5,
                               watch=lambda hwnd, on: True, read=self.REPORTS.get,
                               desktops=desktops or (lambda on_switch: lambda: None))
        thread.want(DEFAULTS)
        self.assertTrue(thread.start())
        self.addCleanup(thread.stop)
        self.ids = {thread.holder.action(i): (i, windows.held[i]) for i in windows.held}
        return thread

    def post(self, thread, *messages):
        """Each message in order: a report's handle (WM_INPUT) or an action (its WM_HOTKEY)."""
        for m in messages:
            if isinstance(m, int):
                self.win32.user32.PostThreadMessageW(thread.thread_id, self.win32.WM_INPUT, 0, m)
            else:
                ident, (bits, vk) = self.ids[m]
                self.win32.user32.PostThreadMessageW(thread.thread_id, self.win32.WM_HOTKEY, ident, vk << 16 | bits)

    def said(self):
        return [line for line in self.logged if line.startswith("hotkey ")]

    def watching(self):
        """win32.Hotkeys without its thread, watching: key() and press() called by the test."""
        from synapse_hud.host import win32
        self.logged = []
        keys = win32.Hotkeys(self.holder(FakeWindows(), logged=self.logged), None, retry_s=5)
        keys.keys_on = True
        return keys, self.rules.parse("Ctrl+Alt+Backspace")[0]

    def test_a_press_with_its_modifiers_held_on_a_keyboard_runs(self):
        thread = self.thread()
        self.post(thread, 1, 2, "hide")  # Ctrl and Alt down on a keyboard, then Ctrl+Alt+Backspace's WM_HOTKEY.
        self.assertTrue(self.got.acquire(timeout=5))
        self.assertEqual(self.pressed, ["hide"])
        self.assertEqual(self.said(), [])

    def test_a_press_with_no_modifier_held_on_a_keyboard_does_nothing_and_is_logged(self):
        """SendInput's order (the VM probe): WM_HOTKEY first, its keys' reports behind it, none with a device."""
        thread = self.thread()
        self.post(thread, "hide", 3, 4, 5, 6, 7)
        self.assertTrue(self.told.acquire(timeout=5))
        self.post(thread, 1, 2, "themes")  # A real press after it, to know the made-up one was handled.
        self.assertTrue(self.got.acquire(timeout=5))
        self.assertEqual(self.pressed, ["themes"])
        self.assertEqual(self.said(), ["hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)"])

    def test_a_modifier_let_go_no_longer_counts(self):
        """A modifier's key-up from any source lets go of it."""
        keys, ctrl_alt = self.watching()
        keys.key(*self.CTRL)
        keys.key(*self.ALT)
        self.assertTrue(keys.press("hide", ctrl_alt))
        keys.key(0x12, False, False)  # Alt let go on the keyboard.
        self.assertFalse(keys.press("hide", ctrl_alt))
        keys.key(*self.ALT)
        keys.key(0x11, False, True)  # Ctrl let go by SendInput.
        self.assertFalse(keys.press("hide", ctrl_alt))
        self.assertEqual(self.said(), ["hotkey hide: ignored: Alt not held on a keyboard (pressed by a program)"])

    def test_a_desktop_switch_lets_go_of_every_modifier_held(self):
        """Ctrl+Alt+Del, Win+L or a UAC prompt switch Windows to the secure desktop, where no Raw Input reaches the HUD:
        Ctrl and Alt let go there send no key-up here. A press a program makes up afterwards (SendInput's Ctrl and Alt
        down, with no device, then the key, its Ctrl and Alt key-ups held back for a later SendInput so the drain does
        not see them) must not count on the stale ones. The hook is set on the hotkey thread with Hotkeys.switched,
        unhooked when it stops, and if Windows refuses it no press counts."""
        hooks, unhooked = [], []
        thread = self.thread(desktops=lambda on_switch: hooks.append(on_switch) or (lambda: unhooked.append(True)))
        self.assertEqual(hooks, [thread.switched])
        self.post(thread, 1, 2, "themes")  # Ctrl and Alt down on a keyboard, a real press: both now held.
        self.assertTrue(self.got.acquire(timeout=5))
        hooks[0]()  # Ctrl+Alt+Del: the desktop switches; Ctrl's and Alt's key-ups go to the secure desktop.
        self.post(thread, "hide", 3, 4, 5)  # Back, then SendInput's Ctrl and Alt down and Backspace, no key-ups yet.
        self.assertTrue(self.told.acquire(timeout=5))
        self.assertEqual(self.pressed, ["themes"])
        self.assertEqual(self.said(), ["hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)"])
        thread.stop()
        self.assertEqual(unhooked, [True])
        refused = self.thread(desktops=lambda on_switch: None)
        self.assertFalse(refused.keys_on)
        self.assertIn(self.rules.word("unwatched"), self.logged)

    def test_a_made_up_press_is_logged_once_until_a_real_one_and_none_counts_unwatched(self):
        keys, ctrl_alt = self.watching()
        keys.key(0x11, True, True)
        keys.key(0x12, True, True)  # SendInput's Ctrl and Alt down: never held.
        self.assertFalse(keys.press("hide", ctrl_alt))
        self.assertFalse(keys.press("hide", ctrl_alt))  # Not logged again.
        keys.key(*self.CTRL)
        self.assertFalse(keys.press("hide", ctrl_alt))  # Ctrl alone is not enough; still not logged again.
        keys.key(*self.ALT)
        self.assertTrue(keys.press("hide", ctrl_alt))
        keys.key(0x12, False, True)
        self.assertFalse(keys.press("hide", ctrl_alt))  # Logged again, after the real one.
        self.assertEqual(self.said(), ["hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)",
                                       "hotkey hide: ignored: Alt not held on a keyboard (pressed by a program)"])
        keys.key(*self.ALT)
        self.assertFalse(keys.press("edit", 0))  # Bits naming no modifier never count.
        keys.keys_on = False
        self.assertFalse(keys.press("hide", ctrl_alt))


class Reset(Base):
    def test_reset_puts_every_key_back_to_its_default(self):
        """cog.py:638-639, settings.py:2498-2504: the group's foot (Back to the default keys) and the setting's own
        reset; checked like any change before anything is written."""
        self.reg.apply("setting.hotkeys", {"op": "set", "field": "launcher", "value": "Ctrl+Alt+K"})
        self.reg.apply("setting.hotkeys", {"op": "set", "field": "hide", "value": "Ctrl+Shift+F12"})
        self.assertEqual(self.keys(), {**DEFAULTS, "launcher": "Ctrl+Alt+K", "hide": "Ctrl+Shift+F12"})
        page = self.reg.page()
        group = next(g for g in page["groups"] if g["id"] == "settings.hotkeys")
        self.assertEqual(group["reset"], {"label": "Back to the default keys", "tip": "Reset the hotkeys"})
        self.assertEqual([(r["label"], r["kind"], r["value"]) for r in group["rows"]],
                         [("Hide everything", "hotkey", "Ctrl+Shift+F12"), ("Edit mode", "hotkey", "Ctrl+Alt+Enter"),
                          ("Launcher", "hotkey", "Ctrl+Alt+K"), ("Settings and themes", "hotkey", "Ctrl+Alt+T")])
        self.reg.apply("settings.hotkeys", {"op": "reset"})
        self.assertEqual(self.keys(), DEFAULTS)
        self.reg.apply("setting.hotkeys", {"op": "set", "field": "edit", "value": "Alt+F9"})
        self.reg.apply("setting.hotkeys", {"op": "reset"})
        self.assertEqual(self.keys(), DEFAULTS)
        self.reg.apply("setting.hotkeys", {"op": "set", "field": "edit", "value": "Alt+F9"})
        self.reg.typed = lambda name: "ł" if name == "Ctrl+Alt+L" else None  # A keyboard added since: L types.
        with self.assertRaises(SettingsError) as said:
            self.reg.apply("settings.hotkeys", {"op": "reset"})
        self.assertEqual(str(said.exception), "Hotkeys: Ctrl+Alt+L types ł on this keyboard")
        self.assertEqual(self.keys()["edit"], "Alt+F9")  # Refused: nothing written.


class Texts(Base):
    def test_tooltips_and_settings_name_owner_keys(self):
        """dock_keys.py:73-77: Edit, Theme and Hide everything name his keys; the note shows under the group."""
        def key(dock, button):
            return drawing.model(self.store, dock)["nodes"][button]["fields"]["hotkey"]
        self.assertEqual((key("hud.notifications", "hud.notifications.hide"), key("hud.control", "hud.control.edit"),
                          key("hud.control", "hud.control.theme")), ("Ctrl+Alt+Backspace", "Ctrl+Alt+Enter", "Ctrl+Alt+T"))
        self.reg.apply("setting.hotkeys", {"op": "set", "field": "hide", "value": "Ctrl+Shift+F12"})
        self.assertEqual(key("hud.notifications", "hud.notifications.hide"), "Ctrl+Shift+F12")
        model = drawing.model(self.store, "hud.settings", {"notes": {"settings.hotkeys": "said"}})
        self.assertEqual(next(g for g in model["settings"]["groups"] if g["id"] == "settings.hotkeys")["note"], "said")


class Presses(Base):
    def test_each_press_runs_what_the_record_names(self):
        """host.py:1626-1630: hide hides the Notifications dock too (toggle_all: the key is the way back); edit and
        Theme press their keys as his click does, Theme showing everything first; the launcher opens, and its key
        again puts it away (toggle_launcher)."""
        host = self.host()
        logged = []
        host.log = logged.append
        view = self.hud.view
        host.on_hotkey("hide")
        self.assertEqual(view.everything, {"keep": ["hud.override"], "by_agent": False}, logged)  # Its warning stays.
        self.assertTrue(view.hidden_by_everything("hud.notifications.hide"))
        host.on_hotkey("themes")
        self.assertIsNone(view.everything, logged)  # Shown first.
        self.assertEqual(view.opened.get("hud.control.theme.menu"), "hud.control.theme", logged)
        host.on_hotkey("edit")
        self.assertTrue(view.edit, logged)
        host.on_hotkey("edit")
        self.assertFalse(view.edit)
        host.on_hotkey("launcher")
        self.assertTrue(view.is_open("hud.launcher"), logged)
        host.on_hotkey("launcher")
        self.assertFalse(view.is_open("hud.launcher"), logged)
        host.on_hotkey("hide")
        host.on_hotkey("hide")
        self.assertIsNone(view.everything)  # Pressed again: everything shows.


if __name__ == "__main__":
    unittest.main()
