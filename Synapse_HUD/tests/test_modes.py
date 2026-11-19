"""Capture modes, the override and kept items (REQ-0046), ported from Synapse_Overlay's settings.py modes and
settings_panel.py (docs/reference/overlay-buttons/capture-modes.md): the shipped modes and the fallback, refusals with
their reasons, names unique ignoring case, the copy on Approve holding the whole definition, the asks on the trusted
surface (capture, unlock, delete, the override), the agent tools and Settings' Kept items. The Settings group itself is
proven in the Windows VM (docs/evidence/capture-modes/README.md)."""
import shutil
import tempfile
import threading
import unittest
from pathlib import Path

from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.kept import Kept, KeptError
from synapse_hud.core.modes import ModeError, Modes, ModesPage
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.settings import Registry, SettingsError, Values
from synapse_hud.core.store import Store
from synapse_hud.service.tools import Refused, Tools

AGENT = "agent:alpha"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-modes-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.open_store()

    def open_store(self):
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.modes = Modes(self.store, clock=lambda: 1_800_000_000.0)
        self.perms = Permissions(self.store)
        self.hud = Behaviours(self.store, self.perms, framework_registry(modes=self.modes))
        self.page = ModesPage(self.modes, self.hud)
        self.reg = Registry(self.store)
        self.reg.live.update({"modes": self.page, "captures": self.page, "override": self.page})

    def names(self):
        return [m["name"] for m in self.modes.listing()["modes"]]

    def line(self, name):
        return self.names().index(name)

    def click(self, setting, **message):
        return self.reg.apply(setting, message)

    def act(self, name, act):
        return self.click("setting.modes", op="run", row=self.line(name), label=name, act=act)

    def approve(self, ask_id):
        return self.hud.resume(ask_id, self.perms.approve(ask_id, by=OWNER))

    def asked(self):
        """The one ask waiting on the trusted surface: (its id, its words)."""
        pending = self.perms.pending()
        self.assertEqual(len(pending), 1, pending)
        ask_id, ask = next(iter(pending.items()))
        return ask_id, ask["words"]["what"]

    def copy_screen(self):
        """Note-taker active, Screen turned on and approved: the copy Note-taker + Screen is active."""
        self.modes.switch("mode.note-taker")
        self.assertEqual(self.click("setting.mode_captures", op="set", field="screen", value=True), "asked")
        ask_id, _ = self.asked()
        self.assertEqual(self.approve(ask_id)["state"], "done")
        return self.modes.active()


class ShippedModes(Base):
    def test_off_and_note_taker_ship_locked_and_off_is_the_fallback(self):
        listing = self.modes.listing()
        self.assertEqual([(m["mode_id"], m["captures"], m["keep"], m["locked"], m["shipped"]) for m in listing["modes"]],
                         [("mode.off", [], [], True, True),
                          ("mode.note-taker", ["mic", "pc_audio"], ["notes", "todos"], True, True)])
        self.assertEqual(listing["refused"], [])
        self.assertEqual(self.modes.active()["mode_id"], "mode.off")

    def test_switching_turns_on_every_capture_it_allows_and_a_capture_it_does_not_list_is_never_on(self):
        self.modes.switch("mode.note-taker")
        self.assertEqual(self.modes.active()["captures_on"], ["mic", "pc_audio"])
        state = self.store.get("state.modes")
        self.store.update("state.modes", {"fields": {**state["fields"], "on": ["mic", "screen"]}}, state["revision"])
        self.assertEqual(self.modes.active()["captures_on"], ["mic"])

    def test_shipped_modes_are_never_deleted_unlocked_or_renamed_and_off_is_never_hidden(self):
        for act in ("delete", "unlock"):
            with self.assertRaises(SettingsError) as e:
                self.click("setting.modes", op="run", row=1, label="Note-taker", act=act)
            self.assertIn("shipped with Synapse", str(e.exception))
        with self.assertRaises(ModeError):
            self.modes.rename("mode.note-taker", "Notes")
        with self.assertRaises(ModeError) as e:
            self.modes.hide("mode.off")
        self.assertIn("neither hidden nor deleted", str(e.exception))
        self.assertEqual(self.perms.pending(), {})  # Nothing that would be refused is ever asked about.
        self.assertIsNotNone(self.store.get("mode.note-taker"))

    def test_hiding_the_active_shipped_mode_switches_to_off_first_and_show_brings_it_back(self):
        self.modes.switch("mode.note-taker")
        self.act("Note-taker", "hide")
        self.assertTrue(self.modes.listing()["modes"][1]["hidden"])
        self.assertEqual(self.modes.active()["mode_id"], "mode.off")
        with self.assertRaises(ModeError):
            self.modes.switch("mode.note-taker")  # A hidden mode is not switched to.
        self.act("Note-taker", "show")
        self.modes.switch("mode.note-taker")
        self.assertEqual(self.modes.active()["mode_id"], "mode.note-taker")

    def test_a_missing_active_mode_falls_back_to_off_with_the_version_raised(self):
        active = self.copy_screen()
        rec = self.store.get(active["mode_id"])
        self.store.delete(rec["id"], rec["revision"])
        now = self.modes.active()
        self.assertEqual((now["mode_id"], now["captures_on"]), ("mode.off", []))
        self.assertGreater(now["version"], active["version"])


class CameraGate(Base):
    """Modes.allows, the cameras' gate (Synapse_Overlay Cameras.allowed): a screen's camera only while the active mode
    has the capture on; a mode state that cannot be read allows nothing."""

    def test_off_allows_no_camera_and_a_mode_with_the_camera_on_allows_it(self):
        self.assertFalse(self.modes.allows("camera"))  # Off, the fallback, allows nothing.
        self.modes.switch("mode.note-taker")
        self.assertFalse(self.modes.allows("camera"))
        self.assertEqual(self.click("setting.mode_captures", op="set", field="camera", value=True), "asked")
        ask_id, _ = self.asked()
        self.assertEqual(self.approve(ask_id)["state"], "done")  # The copy "Note-taker + Camera" is active.
        self.assertTrue(self.modes.allows("camera"))
        self.assertFalse(self.modes.allows("screen"))

    def test_a_mode_state_that_cannot_be_read_allows_nothing(self):
        self.modes.active = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("store gone"))
        self.assertFalse(self.modes.allows("camera"))


class Refusals(Base):
    def test_a_mode_that_takes_a_name_ignoring_case_is_refused_with_the_reason_and_never_used(self):
        self.store.create({"id": "mode.dup", "parent_id": "store.modes", "kind": "mode", "label": "dup",
                           "description": "A second Note-taker.", "order": 9, "owner": OWNER, "lifetime": None,
                           "fields": {"name": "NOTE-taker", "captures": ["screen"], "keep": [], "locked": False},
                           "settings": {}, "permissions": []})
        self.assertEqual(self.modes.listing()["refused"],
                         [{"mode_id": "mode.dup", "reason": "the name NOTE-taker is already taken by Note-taker"}])
        self.assertNotIn("NOTE-taker", self.names())
        with self.assertRaises(ModeError):
            self.modes.switch("mode.dup")

    def test_a_shipped_mode_unlocked_or_its_id_taken_is_refused_and_the_active_one_falls_back(self):
        self.modes.switch("mode.note-taker")
        rec = self.store.get("mode.note-taker")
        self.store.update(rec["id"], {"fields": {**rec["fields"], "locked": False}}, rec["revision"])
        self.assertEqual(self.modes.listing()["refused"],
                         [{"mode_id": "mode.note-taker", "reason": "a shipped mode must be locked"}])
        self.assertEqual(self.modes.active()["mode_id"], "mode.off")
        rec = self.store.get("mode.note-taker")
        self.store.update(rec["id"], {"fields": {**rec["fields"], "locked": True}, "owner": OWNER}, rec["revision"])
        self.assertEqual(self.modes.listing()["refused"],
                         [{"mode_id": "mode.note-taker", "reason": "mode.note-taker is a shipped mode's id"}])

    def test_a_rename_that_fails_the_schema_or_takes_a_name_is_refused_and_changes_nothing(self):
        mode_id = self.copy_screen()["mode_id"]
        for name, why in (("note-TAKER", "already taken by Note-taker"), ("off", "already taken by Off"),
                          (" Spaced", "name"), ("", "name")):
            with self.assertRaises(SettingsError) as e:
                self.click("setting.modes", op="edit", row=self.line("Note-taker + Screen"),
                           label="Note-taker + Screen", fields={"name": name})
            self.assertIn(why, str(e.exception))
        self.assertEqual(self.store.get(mode_id)["fields"]["name"], "Note-taker + Screen")
        self.click("setting.modes", op="edit", row=self.line("Note-taker + Screen"), label="Note-taker + Screen",
                   fields={"name": "Meeting"})
        self.assertEqual(self.modes.active()["name"], "Meeting")

    def test_a_click_on_a_line_that_moved_changes_nothing(self):
        with self.assertRaises(SettingsError) as e:
            self.click("setting.modes", op="run", row=0, label="Note-taker", act="use")
        self.assertIn("the list changed", str(e.exception))
        self.assertEqual(self.modes.active()["mode_id"], "mode.off")


class AsksAndCopies(Base):
    def test_a_listed_capture_switches_at_once_and_an_unlisted_one_asks_naming_the_capture_and_what_is_kept(self):
        self.modes.switch("mode.note-taker")
        self.assertEqual(self.click("setting.mode_captures", op="set", field="mic", value=False), "saved")
        self.assertEqual(self.modes.active()["captures_on"], ["pc_audio"])
        self.assertEqual(self.perms.pending(), {})
        self.assertEqual(self.click("setting.mode_captures", op="set", field="screen", value=True), "asked")
        _, what = self.asked()
        self.assertEqual(what, "Turn on Screen? Note-taker does not allow it, so it will be copied to a new mode "
                               "\"Note-taker + Screen\" that allows Mic, PC audio, Screen and keeps notes, todos. "
                               "Note-taker stays as it is.")
        self.assertEqual(self.modes.active()["mode_id"], "mode.note-taker")  # Nothing until Approve.

    def test_approve_copies_the_whole_definition_into_a_new_custom_mode_and_switches_to_it(self):
        active = self.copy_screen()
        self.assertEqual((active["name"], active["captures_on"], active["keep"]),
                         ("Note-taker + Screen", ["mic", "pc_audio", "screen"], ["notes", "todos"]))
        copy = self.store.get(active["mode_id"])
        self.assertEqual((copy["owner"], copy["fields"]["locked"], copy["fields"]["copied_from"]),
                         (OWNER, False, "mode.note-taker"))
        self.assertEqual(self.store.get("mode.note-taker")["fields"]["captures"], ["mic", "pc_audio"])  # Untouched.
        # The copy holds the definition, not a reference: its source going leaves it as it is.
        second = self.modes.copy_on(active["mode_id"], "camera")["mode_id"]
        rec = self.store.get(active["mode_id"])
        self.store.delete(rec["id"], rec["revision"])
        self.modes.switch(second)
        self.assertEqual(self.modes.active()["captures_allowed"], ["mic", "pc_audio", "screen", "camera"])

    def test_refuse_changes_nothing_and_an_existing_match_is_offered_instead_of_a_second_copy(self):
        self.modes.switch("mode.note-taker")
        self.click("setting.mode_captures", op="set", field="screen", value=True)
        ask_id, _ = self.asked()
        self.perms.refuse(ask_id, by=OWNER)
        self.assertEqual(self.hud.resume(ask_id, None)["state"], "cancelled")
        self.assertEqual(self.names(), ["Off", "Note-taker"])
        self.copy_screen()
        self.modes.switch("mode.note-taker")
        self.click("setting.mode_captures", op="set", field="screen", value=True)
        ask_id, what = self.asked()
        self.assertIn("Switch to your mode \"Note-taker + Screen\"", what)
        self.approve(ask_id)
        self.assertEqual(self.names(), ["Off", "Note-taker", "Note-taker + Screen"])
        self.assertEqual(self.modes.active()["name"], "Note-taker + Screen")

    def test_a_copy_that_changed_since_the_ask_is_not_made(self):
        self.modes.switch("mode.note-taker")
        self.click("setting.mode_captures", op="set", field="screen", value=True)
        ask_id, _ = self.asked()
        self.modes.copy_on("mode.note-taker", "screen")  # Meanwhile a matching mode appeared: not what was asked.
        self.modes.switch("mode.note-taker")
        run = self.approve(ask_id)
        self.assertEqual(run["state"], "failed")
        self.assertIn("what the ask named changed", run["error"])

    def test_lock_applies_at_once_unlock_asks_and_a_locked_mode_is_never_renamed(self):
        self.copy_screen()
        self.act("Note-taker + Screen", "lock")
        self.assertTrue(self.store.get("mode.note-taker-screen")["fields"]["locked"])
        self.assertEqual(self.perms.pending(), {})
        with self.assertRaises(ModeError):
            self.modes.rename("mode.note-taker-screen", "Meeting")
        self.assertEqual(self.act("Note-taker + Screen", "unlock"), "asked")
        ask_id, what = self.asked()
        self.assertEqual(what, "Unlock Note-taker + Screen? It can then be renamed.")
        self.approve(ask_id)
        self.assertFalse(self.store.get("mode.note-taker-screen")["fields"]["locked"])

    def test_every_delete_asks_naming_the_mode_its_lock_and_kept_items_and_a_locked_one_can_go(self):
        self.copy_screen()
        self.act("Note-taker + Screen", "lock")
        self.assertEqual(self.act("Note-taker + Screen", "delete"), "asked")
        ask_id, what = self.asked()
        self.assertEqual(what, "Delete Note-taker + Screen? It is locked. It is the active mode, so Synapse switches "
                               "to Off first. Kept items stay; they have their own delete controls.")
        self.assertIsNotNone(self.store.get("mode.note-taker-screen"))  # Nothing until Approve.
        run = self.approve(ask_id)
        self.assertEqual(run["result"], {"result": "deleted", "mode_id": "mode.note-taker-screen",
                                         "name": "Note-taker + Screen"})
        self.assertIsNone(self.store.get("mode.note-taker-screen"))
        self.assertEqual(self.names(), ["Off", "Note-taker"])
        self.assertEqual(self.modes.active()["mode_id"], "mode.off")

    def test_a_delete_that_leaves_the_mode_there_is_said_at_the_top_of_settings(self):
        """Issue 295 item 6: the owner's Delete whose after-check found the mode still there finished as done and nothing
        showed it to him. The settings window says it, in the mode list's words (REQ-0046: reports it still there)."""
        from unittest import mock

        from synapse_hud.core import drawing
        from synapse_hud.core.answers import Answers
        from synapse_hud.core.store import StoreError
        from synapse_hud.host.host import Host
        host = Host(self.store, self.perms, self.hud, Answers(self.perms), modes=self.modes)
        self.copy_screen()
        self.assertEqual(self.act("Note-taker + Screen", "delete"), "asked")
        ask_id, _ = self.asked()
        with mock.patch.object(self.store, "delete", side_effect=StoreError("the store is busy")):
            run = self.approve(ask_id)
        self.assertEqual(run["result"]["result"], "still_there")
        host.notice_run(run)
        said = "Note-taker + Screen is still there after the delete: the store is busy"
        self.assertEqual(host.notices["hud.settings"]["text"], said)
        page = drawing.model(self.store, "hud.settings", {"notice": host.notices["hud.settings"]})["settings"]
        self.assertIn({"kind": "refused", "reason": said}, page["warnings"])

    def test_the_override_asks_on_and_goes_off_at_once(self):
        version = self.modes.active()["version"]
        self.assertEqual(self.click("setting.override", op="set", value=True), "asked")
        ask_id, what = self.asked()
        self.assertTrue(what.startswith("Turn the override on?"))
        self.assertFalse(self.modes.active()["override_on"])
        self.approve(ask_id)
        active = self.modes.active()
        self.assertTrue(active["override_on"])
        self.assertGreater(active["version"], version)
        row = self.reg.rows(self.store.get("setting.override"))[0]
        self.assertTrue(row["value"] and row["help"].startswith("On since "))
        self.assertEqual(self.click("setting.override", op="set", value=False), "saved")
        self.assertFalse(self.modes.active()["override_on"])

    def test_no_agent_runs_the_asking_capability(self):
        run = self.hud.run(AGENT, "behaviour.mode_ask", given={"act": "override_on"})
        self.assertEqual(run["state"], "failed")
        self.assertFalse(self.modes.active()["override_on"])


class OverrideWarning(Base):
    def test_hide_everything_leaves_the_override_warning_up_while_the_override_is_on(self):
        """Issue 295 item 10: the owner's own Hide everything hid the override's warning while the override stayed on;
        REQ-0046 says the warning shows while it is on. Both hide behaviours keep it (data), as they keep the Hide key,
        from his key, his hotkey and an agent's hide; with the override off it is shut and nothing keeps it up."""
        from synapse_hud.core.answers import Answers
        from synapse_hud.host.host import Host
        host = Host(self.store, self.perms, self.hud, Answers(self.perms), modes=self.modes)
        tools = Tools(self.store, self.perms, self.hud, modes=self.modes)
        self.modes.override_now(True)
        self.assertIn("hud.override", host.wanted())
        self.assertEqual(self.hud.run(OWNER, "hud.notifications.hide")["result"], {"hidden": True})
        self.assertEqual(sorted(host.wanted()), ["hud.notifications", "hud.override"])
        self.hud.run(OWNER, "hud.notifications.hide")
        self.assertEqual(self.hud.run(OWNER, "config.hotkeys.hide")["result"], {"hidden": True})
        self.assertEqual(host.wanted(), ["hud.override"])
        self.hud.view.hide_everything("show")
        asked = tools.call(AGENT, "hide", {"hidden": True})
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.assertEqual(tools.call(AGENT, "hide", {"hidden": True, "grant": grant})["run"]["result"], {"hidden": True})
        self.assertEqual(sorted(host.wanted()), ["hud.notifications", "hud.override"])
        self.modes.override_now(False)
        self.assertEqual(host.wanted(), ["hud.notifications"])


class Restart(Base):
    def test_owner_modes_the_active_mode_and_the_override_survive_a_restart(self):
        self.copy_screen()
        self.modes.override_now(True)
        self.store.close()
        self.open_store()
        active = self.modes.active()
        self.assertEqual((active["name"], active["captures_on"], active["override_on"]),
                         ("Note-taker + Screen", ["mic", "pc_audio", "screen"], True))
        self.assertEqual(self.names(), ["Off", "Note-taker", "Note-taker + Screen"])


class AgentTools(Base):
    def setUp(self):
        super().setUp()
        self.tools = Tools(self.store, self.perms, self.hud, modes=self.modes)

    def test_mode_active_and_modes_list_read_and_mode_active_waits_for_a_newer_version(self):
        active = self.tools.call(AGENT, "mode_active", {})
        self.assertEqual((active["answer"], active["mode_id"], active["override_on"]), ("allow", "mode.off", False))
        self.assertEqual([m["name"] for m in self.tools.call(AGENT, "modes_list", {})["modes"]], ["Off", "Note-taker"])
        waited = self.tools.call(AGENT, "mode_active", {"after_version": active["version"], "timeout_s": 0.2})
        self.assertEqual(waited["version"], active["version"])  # Nothing changed: what is there, after the wait.

    def test_a_switch_adding_nothing_applies_and_one_adding_captures_asks_then_applies_with_the_grant(self):
        self.modes.switch("mode.note-taker")
        done = self.tools.call(AGENT, "mode_request", {"act": "switch", "mode_id": "mode.off"})
        self.assertEqual((done["status"], done["mode_id"]), ("applied", "mode.off"))
        args = {"act": "switch", "mode_id": "mode.note-taker"}
        asked = self.tools.call(AGENT, "mode_request", args)
        self.assertEqual(asked["answer"], "ask")
        self.assertEqual(self.perms.pending()[asked["ask_id"]]["words"]["what"],
                         "Switch to Note-taker? This turns on Mic, PC audio. It keeps notes, todos, which Off does "
                         "not.")
        self.assertEqual(self.modes.active()["mode_id"], "mode.off")
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        done = self.tools.call(AGENT, "mode_request", {**args, "grant": grant})
        self.assertEqual((done["status"], done["mode_id"]), ("applied", "mode.note-taker"))

    def test_a_switch_that_would_add_more_than_was_asked_is_asked_again(self):
        self.modes.switch("mode.note-taker")
        self.modes.capture_set("mic", False)
        args = {"act": "switch", "mode_id": "mode.note-taker"}
        asked = self.tools.call(AGENT, "mode_request", args)  # Turns Mic back on.
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.modes.capture_set("pc_audio", False)  # Now it would turn on PC audio too.
        again = self.tools.call(AGENT, "mode_request", {**args, "grant": grant})
        self.assertEqual(again["answer"], "ask")
        self.assertEqual(self.modes.active()["captures_on"], [])

    def test_a_capture_owner_turns_off_while_an_approved_switch_applies_stays_off(self):
        """Issue 295 item 7: the owner's click between the grant's check and the switch never comes undone."""
        self.modes.switch("mode.note-taker")
        self.modes.capture_set("mic", False)
        args = {"act": "switch", "mode_id": "mode.note-taker"}
        asked = self.tools.call(AGENT, "mode_request", args)  # Turns Mic back on; PC audio is on already.
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        real, calls, clicks = self.modes.widens, [], []

        def widens(mode_id):
            seen = real(mode_id)
            calls.append(mode_id)
            if len(calls) == 2:  # The grant's check (the first is the request's own): the owner turns PC audio off now.
                clicks.append(threading.Thread(target=self.modes.capture_set, args=("pc_audio", False)))
                clicks[0].start()
                clicks[0].join(0.3)
            return seen
        self.modes.widens = widens
        done = self.tools.call(AGENT, "mode_request", {**args, "grant": grant})
        clicks[0].join()
        self.assertEqual(done["status"], "applied")
        self.assertEqual(self.modes.active()["captures_on"], ["mic"])

    def test_no_agent_deletes_or_changes_the_mode_asks_behaviour(self):
        """Issue 295 item 8: an agent's delete of behaviour.mode_ask asked the owner with the generic words, and on his
        Approve every Modes and captures ask failed. It is denied outright, as the override's warning is."""
        for tool, args in (("delete", {"node": "behaviour.mode_ask"}),
                           ("move", {"node": "behaviour.mode_ask", "parent_id": "store.modes"})):
            with self.assertRaises(Refused) as e:
                self.tools.call(AGENT, tool, args)
            self.assertEqual(e.exception.code, "denied")
        self.assertEqual(self.perms.pending(), {})  # Nothing put to the owner.
        self.assertEqual(self.store.get("behaviour.mode_ask")["parent_id"], "hud.modes")
        self.assertEqual(self.copy_screen()["name"], "Note-taker + Screen")  # the owner's asks still work.

    def test_deleting_or_hiding_asks_and_a_shipped_mode_is_never_deleted(self):
        self.copy_screen()
        args = {"act": "delete", "mode_id": "mode.note-taker-screen"}
        asked = self.tools.call(AGENT, "mode_request", args)
        self.assertEqual(asked["answer"], "ask")
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.assertEqual(self.tools.call(AGENT, "mode_request", {**args, "grant": grant})["status"], "deleted")
        with self.assertRaises(Refused) as e:
            self.tools.call(AGENT, "mode_request", {"act": "delete", "mode_id": "mode.note-taker"})
        self.assertIn("can be hidden, not deleted", e.exception.detail)
        self.assertEqual(self.tools.call(AGENT, "mode_request", {"act": "hide", "mode_id": "mode.note-taker"})
                         ["answer"], "ask")


class SettingsGroup(Base):
    def test_the_group_lists_each_mode_with_its_controls_and_a_toggle_per_capture(self):
        self.copy_screen()
        group = next(g for g in self.reg.page()["groups"] if g["id"] == "settings.modes")
        modes, *captures = group["rows"]
        self.assertEqual([(i["label"], [a["id"] for a in i.get("acts", [])], i.get("current", False))
                          for i in modes["items"]],
                         [("Off", ["use"], False), ("Note-taker", ["use", "hide"], False),
                          ("Note-taker + Screen", ["lock", "delete"], True)])
        self.assertEqual(modes["items"][2]["fields"][0]["value"], "Note-taker + Screen")
        self.assertEqual([(r["field"], r["value"], "help" in r) for r in captures],
                         [("mic", True, False), ("pc_audio", True, False), ("screen", True, False),
                          ("region", False, True), ("page_watch", False, True), ("camera", False, True),
                          ("key_input", False, True)])
        self.assertNotIn("modes", Values(self.store, self.reg).read()[1])  # Never read by settings_get.

    def test_the_window_model_carries_the_icons_of_the_mode_lines_and_their_controls(self):
        """VM run: the window drew its fallback icon for Use and Hide, as the page model left the live lines' icons
        out."""
        from synapse_hud.core import drawing
        live = {s["id"]: self.reg.rows(s) for s in self.store.nodes("setting") if "live" in s["fields"]}
        model = drawing.model(self.store, "hud.settings", {"live": live})
        self.assertLessEqual({"icon.use", "icon.hide", "icon.lock"}, set(model["assets"]))


class KeptItems(unittest.TestCase):
    """The service's tools are the boundary: a stand-in answers kept_list and kept_delete as a service would."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-kept-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.store.create({"id": "service.notes", "parent_id": "store.services", "kind": "service",
                           "label": "notes", "description": "A note taker.", "order": 1, "owner": OWNER,
                           "lifetime": None, "fields": {"name": "notes", "manual_url": "http://127.0.0.1:9/utcp",
                                                        "token_variable": None, "token_secret": None, "kept": True},
                           "settings": {}, "permissions": []})
        self.items = [{"id": "k1", "session": "s1", "mode": "mode.note-taker", "time": "2026-11-16T09:00:00+00:00",
                       "kind": "transcript"},
                      {"id": "k2", "session": "s1", "mode": "mode.note-taker", "time": "2026-11-16T09:05:00+00:00",
                       "kind": "transcript"}]
        self.calls, self.forget = [], True
        test = self

        class Service:
            def call(self, name, tool, inputs, owner=None):
                test.calls.append((name, tool, inputs, owner))
                if tool == "kept_list":
                    return {"items": list(test.items)}
                if test.forget:
                    test.items = []
                return {"deleted": 2, "checked": True, "remaining": 0}
        self.kept = Kept(self.store, Service(), spawn=lambda work: work(), now=lambda: "09:30")
        self.setting = self.store.get("setting.kept_items")

    def row(self):
        return self.kept.rows(self.setting)[0]

    def click(self, line, act):
        item = self.row()["items"][line]
        message = {"op": "run", "field": "notes", "row": line, "label": item["label"], "text": item["text"],
                   "key": item["key"], "act": act}
        if "seen" in item:  # As the page sends it (hud.js): the ids a session or All Delete covers.
            message["seen"] = item["seen"]
        return self.kept.apply(self.setting, message)

    def hot(self, before, after, row):
        """The buttons draw.js itemsRow (its helpers stubbed) draws armed for the after row, once the owner armed the
        Delete at line row of the before row."""
        import json
        import re
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        js = (Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "draw.js").read_text(encoding="utf-8")

        def fn(name):  # One function of draw.js, whole, by its braces.
            start = re.search(r"\n  function " + name + r"\(", js).start()
            depth, i = 0, js.index("{", start)
            while True:
                depth += {"{": 1, "}": -1}.get(js[i], 0)
                i += 1
                if depth == 0:
                    return js[start:i]
        script = """
function el(tag, cls, text) {
  const e = {tag, className: cls || "", textContent: text, dataset: {}, children: [], setAttribute() {},
             appendChild(c) { e.children.push(c); return c; }};
  e.classList = {add: (c) => { e.className += " " + c; }};
  return e;
}
const document = {createTextNode: (t) => ({text: t})};
const icon = () => null, icSpan = () => el("span", "ic"), look = () => null, listForm = () => null;
const style = () => ({options: {icons: {}}}), words = (n, k) => k;
const op = (b, r, name) => { b.dataset.sop = name; b.dataset.setting = r.setting; if (r.field) b.dataset.field = r.field; };
""" + fn("ib") + fn("itemsRow") + """
const [first, second, row] = JSON.parse(process.argv[1]);
const n = {fields: {words: {}}}, ui = {};
const ctx = {view: {settings_ui: ui}, settingsNode: n};
const buttons = (r) => itemsRow(ctx, n, r, el("div", "sr")).children.flatMap((c) => c.children || [])
  .filter((b) => b.tag === "button");
ui.sure = buttons(first).filter((b) => b.dataset.srow === String(row) && b.dataset.sact === "delete")[0].dataset.sure;
const hot = buttons(second).filter((b) => b.className.indexOf("sure") >= 0);
console.log(JSON.stringify(hot.map((b) => b.dataset)));
"""
        out = subprocess.run([node, "-e", script, json.dumps([before, after, row])], capture_output=True, text=True,
                             timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_each_keeping_service_lists_its_items_by_session_and_a_delete_says_what_its_check_found(self):
        self.assertEqual([i["label"] for i in self.row()["items"]],
                         ["All kept items", "Session s1", "transcript", "transcript"])
        self.assertEqual(self.calls[0], ("notes", "kept_list", {}, OWNER))
        self.click(1, "delete")
        self.assertEqual(self.calls[1:3], [("notes", "kept_list", {}, OWNER),  # Read again before the delete.
                                           ("notes", "kept_delete", {"scope": "session", "ids": ["s1"]}, OWNER)])
        self.assertEqual(self.row()["items"][0]["status"],
                         {"state": "done", "text": "09:30: deleted 2 (session s1); checked: none left"})

    def test_a_reply_that_does_not_fit_kept_v1_is_shown_and_never_acted_on(self):
        self.items = [{"id": "k1", "session": "s1"}]
        head = self.row()["items"][0]
        self.assertEqual(head["status"]["state"], "failed")
        self.assertIn("does not fit kept.v1", head["status"]["text"])
        self.assertEqual(len(self.row()["items"]), 1)  # No list it could not give.

    def test_an_armed_delete_stays_on_the_item_owner_armed_when_a_refresh_moves_the_lines(self):
        """Issue 295 item 9: the ask-once key was the line's place, so after a Refresh the armed Delete sat on whatever
        item was now there and one click deleted it. The page arms the item itself (draw.js itemsRow, drawn here with
        its helpers stubbed), and a click naming another item than the line now there is refused."""
        before = self.row()
        armed = before["items"][3]  # The second transcript (k2), at line 3.
        self.items = [{"id": "k3", "session": "s2", "mode": "mode.note-taker", "time": "2026-11-16T10:00:00+00:00",
                       "kind": "transcript"}] + self.items  # A Refresh finds a newer session: k2 moves down two lines.
        self.kept.apply(self.setting, {"op": "run", "field": "notes", "row": 0, "label": before["items"][0]["label"],
                                       "text": before["items"][0]["text"], "key": "all", "act": "refresh"})
        after = self.row()
        self.assertNotEqual(after["items"][3]["key"], armed["key"])  # Another line now sits at line 3.
        hot = self.hot(before, after, 3)
        self.assertEqual([(d["slabel"], d["stext"], d.get("skey")) for d in hot],
                         [(armed["label"], armed["text"], armed["key"])])  # Still armed on k2, wherever it now is.
        deletes = [c for c in self.calls if c[1] == "kept_delete"]
        moved = after["items"][3]  # A click from a page still showing the old list: line 3's words, k2's key.
        with self.assertRaises(KeptError):
            self.kept.apply(self.setting, {"op": "run", "field": "notes", "row": 3, "label": moved["label"],
                                           "text": moved["text"], "key": armed["key"], "act": "delete"})
        self.assertEqual([c for c in self.calls if c[1] == "kept_delete"], deletes)  # Nothing deleted.
        d, reg = hot[0], Registry(self.store)
        reg.live["kept"] = self.kept  # The armed button's click, as the window sends it through the registry.
        reg.apply(self.setting["id"], {"op": "run", "field": "notes", "row": int(d["srow"]), "label": d["slabel"],
                                       "text": d["stext"], "key": d["skey"], "act": "delete"})
        self.assertEqual(self.calls[-2][1:3], ("kept_delete", {"scope": "item", "ids": ["k2"]}))

    def test_a_reload_that_changes_what_a_session_or_all_delete_covers_drops_its_arm(self):
        """Issue 295 item 11: Delete session and Delete all stayed armed on their key through a reload the owner did not
        click, so the second click deleted items that came after the first. The page arms on the ids the line covers
        (draw.js itemsRow), and a confirm whose ids are not the line's now is refused (kept.apply)."""
        before = self.row()
        self.items = self.items + [{"id": "k5", "session": "s1", "mode": "mode.note-taker",
                                    "time": "2026-11-16T09:10:00+00:00", "kind": "transcript"}]
        self.kept._fetch("notes")  # A reload the owner did not click finds a newer item in s1.
        after = self.row()
        self.assertEqual((after["items"][0]["key"], after["items"][1]["key"]), ("all", "session:s1"))
        self.assertEqual(self.hot(before, after, 1), [])  # Delete session: no longer armed.
        self.assertEqual(self.hot(before, after, 0), [])  # Delete all: no longer armed.
        # The host on its own: a page that has not redrawn yet, after a reload that swaps k2 for k4 and leaves every
        # word on the lines the same.
        self.items = self.items[:2]
        self.kept._fetch("notes")
        shown = self.row()
        self.items = [self.items[0], dict(self.items[1], id="k4")]
        self.kept._fetch("notes")
        self.assertEqual([(i["label"], i["text"], i["key"]) for i in self.row()["items"][:2]],
                         [(i["label"], i["text"], i["key"]) for i in shown["items"][:2]])
        for line in (1, 0):
            armed = shown["items"][line]
            with self.assertRaises(KeptError):
                self.kept.apply(self.setting, {"op": "run", "field": "notes", "row": line, "label": armed["label"],
                                               "text": armed["text"], "key": armed["key"], "seen": armed["seen"],
                                               "act": "delete"})
        self.assertEqual([c for c in self.calls if c[1] == "kept_delete"], [])  # Nothing deleted.

    def test_a_session_or_all_delete_kept_more_since_the_list_was_drawn_is_not_sent(self):
        """PR 293 review A loop 5: the list is read only on opening, Refresh and after a delete, so a session or All
        Delete confirmed on a list drawn earlier deleted what the service had kept since, which the owner never saw."""
        for line, scope in ((1, "session"), (0, "all")):
            with self.subTest(scope=scope):
                self.row()
                self.items = self.items + [{"id": f"k{5 + line}", "session": "s1", "mode": "mode.note-taker",
                                            "time": "2026-11-16T09:10:00+00:00", "kind": "transcript"}]
                self.click(line, "delete")  # As drawn: the service now has an item that list never showed.
                self.assertEqual([c for c in self.calls if c[1] == "kept_delete"], [])  # Nothing deleted.
                head = self.row()["items"][0]
                self.assertEqual(head["status"], {"state": "failed", "text": "09:30: the list changed; try again"})
                self.assertIn(f"item:k{5 + line}", [i["key"] for i in self.row()["items"]])  # Now shown.

    def test_a_service_that_says_none_left_while_its_list_still_has_them_is_not_done(self):
        self.forget = False
        self.row()
        self.click(0, "delete")
        self.assertEqual(self.row()["items"][0]["status"]["state"], "failed")
        with self.assertRaises(KeptError):
            self.kept.apply(self.setting, {"op": "run", "field": "notes", "row": 5, "label": "x", "text": "",
                                           "act": "delete"})


if __name__ == "__main__":
    unittest.main()
