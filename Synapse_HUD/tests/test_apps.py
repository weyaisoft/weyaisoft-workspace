"""The Programs dock fills itself with the apps used most (REQ-0025): UserAssist values parsed and ranked as
Synapse_Overlay ranks them, the fill run once at the first start, and a removed app kept removed on later starts. Temp
databases and fixture UserAssist values; the stand-ins are Windows' boundaries only (the registry's and the shell's
answers, the icon picture, the process and window calls)."""
import codecs
import shutil
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from synapse_hud.core import apps
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.store import Store

T3 = "\\".join(["C:", "Users", "owner", "AppData", "Local", "Programs", "t3code", "T3 Code (Beta).exe"])
WINDIR = "C:\\Windows"
PROGRAMS_X86 = "C:\\Program Files (x86)"
FOLDERS = {apps.FOLDERID_Windows: WINDIR, "7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E": PROGRAMS_X86}


def value(runs, focus_count, focus_ms, last=0):
    """A UserAssist count value as Windows writes it (72 bytes)."""
    data = bytearray(72)
    struct.pack_into("<4I", data, 0, 0, runs, focus_count, focus_ms)
    struct.pack_into("<Q", data, 60, last)
    return bytes(data)


def entry(name, runs, focus_count, focus_ms, last=0):
    return apps.parse_count(codecs.encode(name, "rot13"), value(runs, focus_count, focus_ms, last))


def exe_app(name, path, args=()):
    return {"id": path, "name": name, "program": path, "args": list(args), "folder": path.rsplit("\\", 1)[0],
            "start": True}


CALC = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"


class RankingTests(unittest.TestCase):
    def rank(self, entries, start, limit=10, on_disk=()):
        return apps.most_used(entries, start, limit, folder=FOLDERS.get, link=lambda p: (None, None, None),
                              exists=lambda p: p in on_disk,
                              record=lambda i, n, t, a, u: exe_app(n, t))

    def test_value_is_parsed_from_rot13_name_and_counts(self):
        self.assertEqual(apps.parse_count(codecs.encode("C:\\X\\a.exe", "rot13"), value(3, 4, 5000, 77)),
                         ("C:\\X\\a.exe", 3, 4, 5000, 77))
        self.assertIsNone(apps.parse_count("short", b"\0" * 16))  # Not a count (the version value, say).

    def test_ranked_by_focus_time_then_focus_count_then_runs_one_entry_per_app(self):
        notepad = exe_app("Notepad", WINDIR + "\\System32\\notepad.exe")
        game = exe_app("Game", PROGRAMS_X86 + "\\Game\\game.exe")
        calc = {"id": CALC, "name": "Calculator", "app_id": CALC, "start": True}
        tie_a, tie_b = exe_app("Alpha", "D:\\Alpha\\a.exe"), exe_app("Beta", "D:\\Beta\\b.exe")
        entries = [
            entry("UEME_CTLSESSION", 99, 99, 9_999_999),  # Windows' own counter.
            entry("{F38BF404-1D43-42F2-9305-67DE0B28FC23}\\System32\\notepad.exe", 2, 3, 60_000),
            entry("{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}\\Game\\game.exe", 1, 1, 50_000),
            entry(CALC, 5, 1, 20_000),
            entry("C:\\Program Files\\WindowsApps\\Microsoft.WindowsCalculator_11.2_x64__8wekyb3d8bbwe\\Calc.exe",
                  0, 1, 45_000),  # Same app by its versioned package folder: 65 s in all.
            entry("D:\\Alpha\\a.exe", 1, 2, 1000), entry("D:\\Beta\\b.exe", 9, 2, 1000),  # Tie on time and focus.
            entry(WINDIR + "\\System32\\PickerHost.exe", 1, 9, 999_000),  # A part of Windows, on no Start entry.
            entry("D:\\Gone\\gone.exe", 1, 9, 999_000),  # No longer installed.
        ]
        ranked = self.rank(entries, [notepad, game, calc, tie_a, tie_b])
        self.assertEqual([a["name"] for a in ranked], ["Calculator", "Notepad", "Game", "Beta", "Alpha"])
        self.assertEqual([a["name"] for a in self.rank(entries, [notepad, game, calc, tie_a, tie_b], limit=2)],
                         ["Calculator", "Notepad"])

    def test_exe_on_no_start_entry_counts_while_it_is_installed(self):
        ranked = self.rank([entry("E:\\Tools\\tool.exe", 1, 1, 10)], [], on_disk={"E:\\Tools\\tool.exe"})
        self.assertEqual([a["name"] for a in ranked], ["tool"])


class FakeWindows:
    """Windows' answers for the fill: the ranked apps and a one-pixel icon."""

    def __init__(self, ranked):
        self.ranked, self.asked = ranked, []

    def most_used(self, limit):
        self.asked.append(limit)
        return self.ranked[:limit]

    def icon(self, app):
        return None if app["name"] == "No Icon" else apps._png(1, 1, b"\x10\x20\x30\xff")


class FillTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        ranked = [exe_app(f"App {n}", f"D:\\Apps\\app{n}.exe") for n in range(1, 10)]
        ranked.insert(2, exe_app("T3 Code", T3))  # Already on the dock: not added twice.
        ranked.insert(4, {"id": CALC, "name": "Calculator", "app_id": CALC})
        ranked.append(exe_app("No Icon", "D:\\Apps\\noicon.exe"))
        self.windows = FakeWindows(ranked)
        self.open()

    def open(self):
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.store.load_seed()
        self.behaviours = Behaviours(self.store, Permissions(self.store),
                                     framework_registry(System(), None, self.windows), spawn=lambda body: body())

    def restart(self, reseed=False):
        self.store.close()
        if reseed:  # As if a later build shipped changed records: every shipped record is looked at again.
            store = Store(self.dir / "hud.db", assets=self.dir / "assets")
            with store.tx() as db:
                db.execute("DELETE FROM meta WHERE key = 'seed_digest'")
            store.close()
        self.open()

    def buttons(self):
        return [b["label"] for b in self.store.children("hud.programs") if b["kind"] == "button"]

    def test_first_start_fills_once_and_a_removed_app_stays_removed(self):
        runs = self.behaviours.run_at_start(OWNER)
        self.assertEqual(runs["hud.programs.fill"]["state"], "done")
        self.assertEqual(self.windows.asked, [10])
        self.assertEqual(self.buttons(), ["T3 Code", "App 1", "App 2", "App 3", "Calculator", "App 4", "App 5",
                                          "App 6", "App 7", "App 8"])  # The top 10 less T3 Code, which the dock holds.
        self.assertIsNone(self.store.get("hud.programs.fill"))
        # The shipped T3 Code button shows T3 Code's own icon from Windows, not a drawn one (the owner, 15 November).
        self.assertEqual(self.store.get("hud.programs.t3code")["fields"]["icon"], "icon.app.t3code")
        calc = self.store.get("hud.programs.calculator")
        self.assertEqual(calc["fields"]["icon"], "icon.app.calculator")
        self.assertEqual((calc["label"], calc["description"]),
                         ("Calculator", "Starts Calculator, or brings it to the front if it is open."))  # Its tooltip.
        icon = self.store.get("icon.app.calculator")["fields"]["source"]
        self.assertTrue((self.dir / "assets" / icon["file"]).is_file())
        self.assertEqual(calc["fields"]["behaviour"], "hud.programs.calculator.press")
        self.assertEqual(self.store.get("hud.programs.calculator.press")["fields"]["inputs"],
                         {"app_id": CALC, "start": {"$setting": "program.start"}})
        app1 = self.store.get("hud.programs.app-1.restart")["fields"]["inputs"]
        self.assertEqual(app1, {"program": "D:\\Apps\\app1.exe", "folder": "D:\\Apps",
                                "start": {"$setting": "program.start"},  # Its refusals in its records' words.
                                "not_running": "App 1 is not running",
                                "not_closed": "App 1 did not close, so it was not started again"})
        self.assertEqual(self.store.get("hud.programs.app-1.menu.right")["fields"]["behaviour"],
                         "hud.programs.app-1.right")
        self.assertEqual(self.store.get("hud.programs.app-1.left")["fields"]["inputs"],
                         {"target": "hud.programs.app-1", "step": -1})

        moved = self.behaviours.run(OWNER, "hud.programs.app-1.menu.left")
        self.assertEqual(moved["state"], "done")
        self.assertEqual(self.buttons()[:2], ["App 1", "T3 Code"])

        for removed in ("hud.programs.app-2", "hud.programs.t3code"):
            run = self.behaviours.run(OWNER, "menu.button.remove", subject=removed)
            self.assertEqual(run["state"], "done", run)
            self.assertEqual([n for n in self.store.nodes() if n["id"].startswith(removed + ".")], [])
        self.assertEqual(self.behaviours.run(OWNER, "menu.button.remove")["state"], "failed")  # From no menu.

        for reseed in (False, True):
            self.restart(reseed)
            self.assertEqual(list(self.behaviours.run_at_start(OWNER)), ["hud.programs.icons"])  # Not the fill.
            self.assertEqual(self.buttons(), ["App 1", "App 3", "Calculator", "App 4", "App 5", "App 6", "App 7",
                                              "App 8"])
        self.assertEqual(self.store.check(), [])

    def test_a_locked_dock_is_not_filled_until_unlocked(self):
        """review/dock-controls: a fill that did not finish runs again at the next start; by then the owner may have
        locked the dock, and a locked dock is not added to (Synapse_Overlay's lock)."""
        dock = self.store.get("hud.programs")
        self.store.update("hud.programs", {"settings": {**dock["settings"], "frame": {"locked": True}}},
                          dock["revision"])
        runs = self.behaviours.run_at_start(OWNER)
        self.assertEqual(runs["hud.programs.fill"]["state"], "failed")
        self.assertIn("locked", runs["hud.programs.fill"]["error"])
        self.assertEqual((self.windows.asked, self.buttons()), ([], ["T3 Code"]))
        self.assertIsNotNone(self.store.get("hud.programs.fill"))  # Kept: it fills once the dock is unlocked.

    def test_an_agents_at_start_behaviour_never_runs_as_owner(self):
        shipped = self.store.get("hud.programs.fill")
        self.store.create({**{k: v for k, v in shipped.items() if k != "revision"},
                           "id": "hud.programs.agent_fill", "owner": "agent:x"})
        runs = self.behaviours.run_at_start(OWNER)
        self.assertNotIn("hud.programs.agent_fill", runs)
        self.assertIsNotNone(self.store.get("hud.programs.agent_fill"))
        self.assertEqual(self.windows.asked, [10])  # Only the shipped fill asked Windows.

    def test_an_agents_behaviour_in_the_template_is_not_made_synapses_by_the_fill(self):
        self.store.create({"id": "template.program_button.agent_start", "parent_id": "template.program_button",
                           "kind": "behaviour", "label": "x", "description": "x", "order": 9, "owner": "agent:x",
                           "lifetime": None, "settings": {}, "permissions": [],
                           "fields": {"capability": "event.send", "inputs": {"event": "x"}, "at_start": "once"}})
        self.behaviours.run_at_start(OWNER)  # The first start: the fill copies the template into each button.
        copy = self.store.get("hud.programs.app-1.agent_start")
        self.assertEqual(copy["owner"], "agent:x")  # Still the agent's, so the next start does not run it as the owner.
        self.assertNotIn(copy["id"], self.behaviours.run_at_start(OWNER))

    def test_app_icons_taken_too_small_are_taken_again_at_every_start(self):
        # the owner's PC: icons taken at 32 px looked blurred at 150%. A small one is taken again at the next start,
        # in the same asset; one already at ICON_PX is left alone.
        big = apps._png(apps.ICON_PX, apps.ICON_PX, b"\x10\x20\x30\xff" * apps.ICON_PX * apps.ICON_PX)
        self.behaviours.run_at_start(OWNER)
        icon = self.store.get("icon.app.calculator")
        width = lambda: int.from_bytes(  # noqa: E731
            (self.dir / "assets" / self.store.get("icon.app.calculator")["fields"]["source"]["file"]).read_bytes()[16:20],
            "big")
        self.assertEqual(width(), 1)  # The fake's one-pixel icon: too small.
        self.windows.icon = lambda app: big
        runs = self.behaviours.run_at_start(OWNER)
        self.assertEqual(runs["hud.programs.icons"]["state"], "done")
        self.assertEqual(width(), apps.ICON_PX)
        self.assertEqual(self.store.get("hud.programs.calculator")["fields"]["icon"], "icon.app.calculator")
        self.assertGreater(self.store.get("icon.app.calculator")["revision"], icon["revision"])
        again = self.behaviours.run_at_start(OWNER)["hud.programs.icons"]
        self.assertEqual(again["result"], {"icons": 0})  # Sharp now: nothing taken again.
        self.assertIsNotNone(self.store.get("hud.programs.icons"))  # It stays for every start.

    def test_a_program_buttons_own_icon_never_takes_a_removed_shipped_id(self):
        # PR 306 review B: _own_icons made icon.app.<button's tail> checking only that the id was free, so a removed
        # shipped record's id could be taken (decision shipped-ids-reserved).
        with self.store.tx() as db:  # As if a shipped icon.app.t3code had been removed.
            db.execute("INSERT INTO seed_removed (id) VALUES ('icon.app.t3code')")
        runs = self.behaviours.run_at_start(OWNER)
        self.assertEqual(runs["hud.programs.icons"]["state"], "done", runs)
        self.assertIsNone(self.store.get("icon.app.t3code"))
        self.assertEqual(self.store.get("hud.programs.t3code")["fields"]["icon"], "icon.app.t3code-2")

    def test_no_record_leaves_the_fill_for_the_next_start(self):
        self.windows.ranked = []
        runs = self.behaviours.run_at_start(OWNER)
        self.assertEqual(runs["hud.programs.fill"]["state"], "failed")
        self.assertEqual(runs["hud.programs.fill"]["error"], apps.NO_RECORD)
        self.assertIsNotNone(self.store.get("hud.programs.fill"))
        self.assertEqual(self.buttons(), ["T3 Code"])


class MenuWindows(FakeWindows):
    """Windows' answers for a dock menu's Add an app and Browse too: the Start menu's apps, and a file browsed to."""

    def __init__(self, ranked, start=(), files=None):
        super().__init__(ranked)
        self.start, self.files = list(start), dict(files or {})

    def start_apps(self):
        return list(self.start)

    def app_from_file(self, path):
        if path not in self.files:
            raise apps.AppsError("pick a program (.exe) or a shortcut to one (.lnk)")
        return self.files[path]


class DockMenuTests(unittest.TestCase):
    """docs/reference/overlay-buttons/dock-menus.md: the Dock section of a dock's menu does what Synapse_Overlay's
    does (docks.py ops add, pick, browse, rename, fill, remove and close), each run from the menu as the owner's choice
    for the dock it was opened for. Temp database; Windows' answers are the stand-in."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.windows = MenuWindows([exe_app("App 1", "D:\\Apps\\app1.exe"), exe_app("T3 Code", T3)],
                                   start=[{"id": CALC, "name": "Calculator", "app_id": CALC, "start": True}],
                                   files={"D:\\Apps\\paint.lnk": exe_app("Paint", "D:\\Apps\\paint.exe")})
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.behaviours = Behaviours(self.store, Permissions(self.store),
                                     framework_registry(System(), None, self.windows), spawn=lambda body: body())

    def run_entry(self, tail, **kw):
        return self.behaviours.run(OWNER, f"hud.programs.menu.{tail}", subject="hud.programs", **kw)

    def buttons(self):
        return [b["label"] for b in self.store.children("hud.programs") if b["kind"] == "button"]

    def lock(self, on):
        dock = self.store.get("hud.programs")
        self.store.update("hud.programs", {"settings": {**dock["settings"], "frame": {"locked": on}}}, dock["revision"])

    def test_add_an_app_adds_the_start_menu_app_picked_and_browse_the_file_picked(self):
        run = self.run_entry("add_app", choice=CALC)
        self.assertEqual((run["state"], run["result"]), ("done", {"added": ["Calculator"]}), run)
        calc = self.store.get("hud.programs.calculator")
        self.assertEqual((calc["fields"]["icon"], self.store.get(calc["fields"]["behaviour"])["fields"]["inputs"]),
                         ("icon.app.calculator", {"app_id": CALC, "start": {"$setting": "program.start"}}))
        gone = self.run_entry("add_app", choice="Gone.App_1!App")  # Read again now: no longer in the Start menu.
        self.assertEqual((gone["state"], gone["error"]), ("failed", apps.GONE))
        run = self.run_entry("browse", given={"program": "D:\\Apps\\paint.lnk"})
        self.assertEqual(run["state"], "done", run)
        self.assertEqual(self.buttons(), ["T3 Code", "Calculator", "Paint"])  # At the end, in that order.
        bad = self.run_entry("browse", given={"program": "D:\\Apps\\notes.txt"})
        self.assertEqual((bad["state"], bad["error"]),
                         ("failed", "Browse: pick a program (.exe) or a shortcut to one (.lnk)"))
        self.assertEqual(self.run_entry("browse")["state"], "failed")  # No file given: nothing added.
        self.lock(True)
        locked = self.run_entry("add_app", choice=CALC)
        self.assertEqual(locked["state"], "failed")
        self.assertIn("locked", locked["error"])
        self.assertEqual(self.buttons(), ["T3 Code", "Calculator", "Paint"])

    def test_an_app_added_never_takes_the_id_of_a_shipped_button_owner_removed(self):
        # PR 306 review A: the id of a shipped record the owner removed stays reserved (Store.shipped_removed). An app
        # named Settings added to the Control dock took hud.control.settings and its .press from the template copy.
        from synapse_hud.core.tree import Tree
        shipped = self.store.get("hud.control.settings")
        Tree(self.store).delete(shipped["id"], shipped["revision"])
        self.assertTrue(self.store.shipped_removed("hud.control.settings.press"))  # The whole subtree is recorded.
        self.windows.files["D:\\Apps\\settings.lnk"] = exe_app("Settings", "D:\\Apps\\settings.exe")
        run = self.behaviours.run(OWNER, "hud.programs.menu.browse", subject="hud.control",
                                  given={"program": "D:\\Apps\\settings.lnk"})
        self.assertEqual(run["state"], "done", run)
        self.assertIsNone(self.store.get("hud.control.settings"))
        self.assertIsNone(self.store.get("hud.control.settings.press"))
        self.assertEqual(self.store.get("hud.control.settings-2")["label"], "Settings")

    def test_rename_names_the_dock_and_empty_text_gives_back_its_shipped_name(self):
        self.lock(True)  # A locked dock is renamed too, as Synapse_Overlay's.
        run = self.run_entry("rename", given={"label": "  Work\x07 apps  "})
        self.assertEqual(run["state"], "done", run)
        dock = self.store.get("hud.programs")
        self.assertEqual((dock["label"], dock["fields"]["title"]), ("Work apps", "Work apps"))
        self.run_entry("rename", given={"label": "x" * 60})
        self.assertEqual(self.store.get("hud.programs")["label"], "x" * 40)  # Cut to 40, as the overlay's.
        self.run_entry("rename", given={"label": "   "})
        self.assertEqual(self.store.get("hud.programs")["label"], "Programs")
        self.assertEqual(self.run_entry("rename")["state"], "failed")  # No text given.

    def test_fill_close_and_remove_act_on_the_dock_the_menu_was_opened_for(self):
        run = self.run_entry("fill")
        self.assertEqual((run["state"], run["result"]), ("done", {"added": ["App 1"]}), run)
        again = self.run_entry("fill")
        self.assertEqual((again["state"], again["result"]), ("done", {"added": [], "said": apps.ALL_HELD}))
        self.windows.ranked = []
        self.assertEqual(self.run_entry("fill")["error"], apps.NO_RECORD)
        self.assertEqual(self.run_entry("close")["state"], "done")
        self.assertTrue(self.store.get("hud.programs")["settings"]["show"]["held_hidden"])  # Until Docks opens it.
        self.lock(True)
        self.assertEqual(self.run_entry("remove")["state"], "failed")  # Unlock it first, as the overlay says.
        self.lock(False)
        self.assertEqual(self.run_entry("remove")["state"], "done")
        self.assertEqual([n["id"] for n in self.store.nodes() if n["id"].startswith("hud.programs")], [])

    def test_fill_adds_nothing_to_a_dock_locked_while_it_read_the_most_used_apps(self):
        """PR 296 review A: Fill checked the lock only before reading Windows' record, so a dock the owner locked while
        "Loading your most used apps…" showed was still added to. Synapse_Overlay's _add looks again and says so."""
        ranked = self.windows.most_used

        def locked_meanwhile(limit):
            self.lock(True)  # the owner's padlock, while the record is read.
            return ranked(limit)
        self.windows.most_used = locked_meanwhile
        run = self.run_entry("fill")
        self.assertEqual((run["state"], run.get("error")), ("failed", apps.LOCKED_MEANWHILE), run)
        self.assertEqual(self.buttons(), ["T3 Code"])

    def test_fill_and_add_an_app_add_nothing_to_a_dock_locked_while_they_read_the_apps_icons(self):
        """PR 296 review B: the lock was looked at again before the apps' icons were read from Windows, not with the
        write, so a dock locked while the icons loaded was still added to. Synapse_Overlay's _add reads the icons
        first, then looks at the lock and adds under the one lock."""
        icon = self.windows.icon

        def locked_meanwhile(app):
            if app.get("name") in ("App 1", "Calculator"):  # An app being added, not T3 Code's own icon taken first.
                self.lock(True)  # the owner's padlock, while Windows gives the app's icon.
            return icon(app)
        self.windows.icon = locked_meanwhile
        run = self.run_entry("fill")
        self.assertEqual((run["state"], run.get("error")), ("failed", apps.LOCKED_MEANWHILE), run)
        self.lock(False)
        run = self.run_entry("add_app", choice=CALC)
        self.assertEqual((run["state"], run.get("error")), ("failed", apps.LOCKED_MEANWHILE), run)
        self.assertEqual(self.buttons(), ["T3 Code"])

    def keys_max(self, most, dock_id="hud.programs"):
        dock = self.store.get(dock_id)
        self.store.update(dock_id, {"settings": {**dock["settings"], "keys_max": most}}, dock["revision"])

    # PR 333 review B: the owner's plan holds a dock to the dock kind's keys_max (Synapse_Overlay's 59 apps), and the
    # HUD only left Add an app, Browse and Fill out of a full dock's menu: every way in added past it. The words are
    # the dock kind's full_note setting, {keys_max} filled.
    FULL = "The dock is full (1 apps)"

    def test_add_an_app_is_refused_by_a_full_dock_in_its_words(self):
        self.keys_max(1)  # T3 Code fills it.
        run = self.run_entry("add_app", choice=CALC)
        self.assertEqual((run["state"], run.get("error")), ("failed", self.FULL), run)
        self.assertEqual(self.buttons(), ["T3 Code"])

    def test_browse_is_refused_by_a_full_dock_in_its_words(self):
        self.keys_max(1)
        run = self.run_entry("browse", given={"program": "D:\\Apps\\paint.lnk"})
        self.assertEqual((run["state"], run.get("error")), ("failed", self.FULL), run)
        self.assertEqual(self.buttons(), ["T3 Code"])

    def test_fill_adds_only_what_fits_and_says_the_dock_is_full(self):
        """As Synapse_Overlay's _add (made[:room], then "The dock is full"): the apps that fit, then the words; a full
        dock is refused in them."""
        self.windows.ranked = [exe_app(f"App {n}", f"D:\\Apps\\app{n}.exe") for n in (1, 2, 3)]
        self.keys_max(3)  # T3 Code and two more.
        run = self.run_entry("fill")
        self.assertEqual((run["state"], run.get("result")),
                         ("done", {"added": ["App 1", "App 2"], "said": "The dock is full (3 apps)"}), run)
        self.assertEqual(self.buttons(), ["T3 Code", "App 1", "App 2"])
        again = self.run_entry("fill")
        self.assertEqual((again["state"], again.get("error")), ("failed", "The dock is full (3 apps)"), again)
        self.assertEqual(self.buttons(), ["T3 Code", "App 1", "App 2"])

    def test_move_to_dock_is_refused_into_a_full_dock_in_its_words(self):
        self.keys_max(1)
        run = self.behaviours.run(OWNER, "menu.button.move", subject="hud.control.theme", choice="hud.programs")
        self.assertEqual((run["state"], run.get("error")), ("failed", self.FULL), run)
        self.assertEqual(self.store.get("hud.control.theme")["parent_id"], "hud.control")
        self.assertEqual(self.buttons(), ["T3 Code"])


class RestartTests(unittest.TestCase):
    def test_restart_closes_waits_then_starts_again_and_not_one_that_stays(self):
        class Desk(System):
            def __init__(self):
                self.calls, self.alive = [], {41}

            def processes(self):
                return [(pid, APP, []) for pid in self.alive]

            def windows(self):
                return [(1, pid) for pid in self.alive]

            def tree(self, pids):
                return list(pids)

            def close_windows(self, pids):
                self.calls.append(("close", set(pids)))
                return 1

            def wait_ended(self, procs, wait_s):
                self.calls.append(("wait", wait_s))
                if self.closes:
                    self.alive = set()

            def popen(self, argv, folder=None, group=False):
                self.calls.append(("start", argv))

                class Proc:
                    pid = 42

                    def wait(self):
                        return 0
                return Proc()

        from synapse_hud.core import programs
        APP = "\\".join(["D:", "Apps", "app.exe"])
        directory = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, directory, True)
        store = Store(directory / "hud.db", assets=directory / "assets")
        self.addCleanup(store.close)
        store.load_seed()
        for closes in (True, False):
            desk = Desk()
            desk.closes = closes
            behaviours = Behaviours(store, Permissions(store), framework_registry(desk), spawn=lambda body: body())
            node = store.get("hud.programs.t3code.restart")
            store.update(node["id"], {"fields": {"capability": "program.restart",
                                                 "inputs": {"program": APP}}},
                         node["revision"])
            with mock.patch.object(programs, "problem", lambda inputs: None):  # No such .exe on this PC.
                run = behaviours.run(OWNER, "hud.programs.t3code.menu.restart")
            if closes:
                self.assertEqual(run["state"], "done", run)
                self.assertEqual([c[0] for c in desk.calls], ["close", "wait", "start"])
                self.assertEqual(desk.calls[1][1], 30)
            else:
                self.assertEqual(run["state"], "failed")
                self.assertIn("did not close", run["error"])
                self.assertEqual([c[0] for c in desk.calls], ["close", "wait"])

    def test_the_slots_refusals_name_the_program_in_its_records_words(self):
        """program-slot.md picking an entry, Restart: Bring to front on a program that is not running is refused
        "<name> is not running" and never starts it (op show); Close and Restart on one not running say the same; a
        Restart that does not close says "<name> did not close, so it was not started again". The words are the
        behaviour records', so T3 Code's runs name T3 Code."""
        from synapse_hud.core import programs
        APP = "\\".join(["D:", "Apps", "app.exe"])

        class Desk(System):
            def __init__(self):
                self.calls, self.alive = [], set()

            def processes(self):
                return [(pid, APP, []) for pid in self.alive]

            def windows(self):
                return [(1, pid) for pid in self.alive]

            def tree(self, pids):
                return list(pids)

            def close_windows(self, pids):
                self.calls.append("close")
                return 1

            def wait_ended(self, procs, wait_s):
                self.calls.append("wait")

            def popen(self, argv, folder=None, group=False):
                self.calls.append("start")
                raise AssertionError("started")

        directory = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, directory, True)
        store = Store(directory / "hud.db", assets=directory / "assets")
        self.addCleanup(store.close)
        store.load_seed()
        desk = Desk()
        behaviours = Behaviours(store, Permissions(store), framework_registry(desk), spawn=lambda body: body())
        for part in ("front", "close", "restart"):
            node = store.get(f"hud.programs.t3code.{part}")
            fields = node["fields"]
            store.update(node["id"], {"fields": {**fields, "inputs": {**fields["inputs"], "program": APP}}},
                         node["revision"])
        with mock.patch.object(programs, "problem", lambda inputs: None):  # No such .exe on this PC.
            said = [behaviours.run(OWNER, f"hud.programs.t3code.menu.{part}")
                    for part in ("front", "close", "restart")]
            self.assertEqual([(r["state"], r.get("error")) for r in said], [("failed", "T3 Code is not running")] * 3)
            self.assertEqual(desk.calls, [])  # Nothing was started or asked to close.
            desk.alive = {41}  # Running, and it stays open when asked to close.
            run = behaviours.run(OWNER, "hud.programs.t3code.menu.restart")
        self.assertEqual((run["state"], run["error"]),
                         ("failed", "T3 Code did not close, so it was not started again"))
        self.assertEqual(desk.calls, ["close", "wait"])


if __name__ == "__main__":
    unittest.main()
