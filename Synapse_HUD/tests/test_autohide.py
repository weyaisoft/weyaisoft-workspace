"""Per-dock auto-hide (REQ-0003, REQ-0043; docs/reference/overlay-buttons/auto-hide.md, Synapse_Overlay host.py
autohide_loop, drawn, hidden_why, rule_allows, toggle_key and layout.py's checks): a dock hidden after its auto_hide_s
with the pointer away and back when the pointer comes over its place, show on hover, show on its own hotkey (held as
Synapse's keys are, never a real key here), hide under the pointer on a dock that lets clicks through, edit mode
showing them all, the scene's reasons, the checks, and Gaming's and Quiet's 10 s panels.

The clock and the pointer are the test's (the host's clock, autohide_tick's pointer); a dock's place is a stand-in
window's rect. No window is made and no global key is held."""
import unittest
from types import SimpleNamespace

from synapse_hud.core import autohide, hotkeys, layouts
from synapse_hud.core.capabilities import CapabilityError, _rule_checked
from synapse_hud.core.permissions import OWNER
from synapse_hud.core.scene import _filled
from tests.test_attention import Base
from tests.test_hotkeys import FakeWindows, SyncHotkeys

PLACE = [100, 100, 300, 200]  # Where the stand-in window of a dock sits (device px).
OVER, AWAY = (150, 150), (1500, 900)


class Auto(Base):
    def setUp(self):
        super().setUp()
        self.host.registry.typed = lambda name: None  # No character typed: never this PC's keyboard.
        self.cfg = autohide.config(self.store)

    def placed(self, dock_id, rect=PLACE, focused=False):
        """A stand-in window for the dock, placed at rect, as fit leaves it."""
        w = SimpleNamespace(dock=list(rect), focused=focused, visible=True, hwnd=0, node_id=dock_id)
        self.host.windows[dock_id] = w
        return w

    def settings(self, dock_id, **parts):
        """Merge show and frame changes into a dock's own settings (straight into the store, unchecked)."""
        node = self.store.get(dock_id)
        s = dict(node["settings"])
        for part, values in parts.items():
            s[part] = {**(s.get(part) or {}), **values}
        self.store.update(dock_id, {"settings": s}, node["revision"])

    def tick(self, pointer, after=0.0):
        self.now[0] += after
        return self.host.autohide_tick(pointer=pointer)

    def open_settings(self):
        self.behaviours.run(OWNER, "hud.control.settings")
        self.assertTrue(self.host.view.is_open("hud.settings"))


class Timer(Auto):
    def setUp(self):
        super().setUp()
        layouts.use(self.store, "layout.gaming")  # Its panels: auto_hide_s 10.
        self.placed("hud.settings")
        self.open_settings()

    def test_a_dock_hides_its_seconds_after_the_pointer_leaves_and_shows_when_it_comes_back(self):
        self.tick(OVER)
        self.assertIn("hud.settings", self.host.wanted())
        self.tick(AWAY, 9.9)
        self.assertIn("hud.settings", self.host.wanted())
        self.assertEqual(self.tick(AWAY, 0.2), ["hud.settings"])
        self.assertNotIn("hud.settings", self.host.wanted())
        self.assertEqual(self.host.why_not("hud.settings"), "timer")
        self.assertEqual(self.tick(OVER, 30), ["hud.settings"])  # Over where it sits, though hidden.
        self.assertIn("hud.settings", self.host.wanted())

    def test_a_focused_field_counts_as_the_pointer_over_it(self):
        self.host.windows["hud.settings"].focused = True
        self.tick(AWAY, 60)
        self.assertIn("hud.settings", self.host.wanted())

    def test_edit_mode_shows_every_auto_hidden_dock_and_keeps_it_seen(self):
        self.tick(AWAY, 11)
        self.assertEqual(self.host.why_not("hud.settings"), "timer")
        self.host.view.set_edit("on")
        self.assertIn("hud.settings", self.host.wanted())
        self.tick(AWAY, 60)
        self.assertIn("hud.settings", self.host.wanted())
        self.host.view.set_edit("off")
        self.tick(AWAY, 9)
        self.assertIn("hud.settings", self.host.wanted())  # Seen until edit mode went off.
        self.tick(AWAY, 2)
        self.assertNotIn("hud.settings", self.host.wanted())

    def test_opened_again_or_changed_it_shows_again_for_its_time(self):
        self.tick(AWAY, 11)
        self.assertNotIn("hud.settings", self.host.wanted())
        self.host.view.close("hud.settings")
        self.open_settings()  # Opened afresh (the overlay's show: drawn()).
        self.assertIn("hud.settings", self.host.wanted())
        self.tick(AWAY, 11)
        self.assertNotIn("hud.settings", self.host.wanted())
        self.host.auto_changes()
        self.settings("hud.settings", frame={"opacity": 0.8})  # Its records changed.
        self.host.auto_changes()
        self.assertIn("hud.settings", self.host.wanted())

    def test_hide_everything_and_video_come_first_and_the_scene_says_the_seconds(self):
        self.tick(AWAY, 11)
        self.host.view.hide_everything("hide")
        self.assertEqual(self.host.why_not("hud.settings"), "everything")
        self.host.view.hide_everything("show")
        self.assertEqual(self.host.why_not("hud.settings"), "timer")
        words = self.store.get("config.scene_capture")["fields"]["hidden_why"]
        self.assertEqual(_filled(words["timer"], self.host.auto_fill("hud.settings", "timer")),
                         "it hid after 10 s; a change shows it again")

    def test_quiets_panels_hide_too_and_desk_gives_none(self):
        layouts.use(self.store, "layout.quiet")
        self.tick(AWAY, 11)
        self.assertEqual(self.host.why_not("hud.settings"), "timer")
        layouts.use(self.store, "layout.desk")
        self.assertIsNone(self.host.auto_rules()["hud.settings"]["auto_hide_s"] or None)
        self.assertIn("hud.settings", self.host.wanted())


class Hover(Auto):
    def test_a_hover_dock_waits_for_the_pointer_and_goes_a_second_after_it_leaves(self):
        self.settings("hud.programs", show={"when": "hover"})
        self.assertEqual(self.host.why_not("hud.programs"), "hover")
        self.assertEqual(self.host.auto_measure(), ["hud.programs"])  # Drawn once, never shown, for its place.
        self.placed("hud.programs")
        self.assertEqual(self.host.auto_measure(), [])
        self.tick(OVER)
        self.assertIn("hud.programs", self.host.wanted())
        self.tick(AWAY, 0.9)
        self.assertIn("hud.programs", self.host.wanted())
        self.tick(AWAY, 0.2)
        self.assertEqual(self.host.why_not("hud.programs"), "hover")


class OwnKey(Auto):
    def setUp(self):
        super().setUp()
        self.windows = FakeWindows()
        self.host.holder = hotkeys.Holder(self.host.hotkey_rules, self.windows.register, self.windows.unregister)
        self.host.hotkeys = SyncHotkeys(self.host.holder)

    def test_a_hotkey_dock_shows_while_its_key_is_on_and_the_key_is_held_while_a_dock_names_it(self):
        self.settings("hud.programs", show={"when": "hotkey", "hotkey": "M"})
        self.host.watch_hotkeys()
        ident = self.host.holder.dock_ident("Ctrl+Alt+M")
        self.assertEqual(self.windows.held[ident], (0x3, ord("M")))
        self.assertEqual(self.host.holder.action(ident), "dock:Ctrl+Alt+M")
        self.assertEqual(self.host.why_not("hud.programs"), "hotkey")
        self.host.on_hotkey("dock:Ctrl+Alt+M")
        self.assertIn("hud.programs", self.host.wanted())
        self.host.view.set_edit("on")
        self.host.on_hotkey("dock:Ctrl+Alt+M")
        self.assertIn("hud.programs", self.host.wanted())  # Edit mode shows it with its key off.
        self.host.view.set_edit("off")
        self.assertEqual(self.host.why_not("hud.programs"), "hotkey")
        self.host.on_hotkey("dock:Ctrl+Alt+M")
        self.settings("hud.programs", show={"when": "always", "hotkey": None})
        self.host.watch_hotkeys()
        self.assertNotIn(ident, self.windows.held)  # No dock names it: let go and turned off.
        self.assertEqual(self.host.auto.keys_on, set())

    def test_no_dock_key_is_held_while_a_keycap_waits_or_the_overlay_holds_its_mutex(self):
        self.settings("hud.programs", show={"when": "hotkey", "hotkey": "M"})
        self.host.watch_hotkeys()
        self.host.on_hotkey("dock:Ctrl+Alt+M")
        self.host.hotkeys.pause("hud.settings", True)
        self.assertEqual(self.windows.held, {})
        self.host.watch_hotkeys()
        self.assertEqual(self.host.auto.keys_on, {"Ctrl+Alt+M"})  # Kept on while the keycap waits.
        self.host.hotkeys.pause("hud.settings", False)
        self.assertIn((0x3, ord("M")), self.windows.held.values())
        self.host.holder.blocked_now = lambda: True
        self.host.holder.apply()
        self.assertEqual(self.windows.held, {})


class UnderPointer(Auto):
    def setUp(self):
        super().setUp()
        node = self.store.get(autohide.CONFIG)  # A click-through dock for the test (the status bars' is elsewhere).
        self.store.update(node["id"], {"fields": {**node["fields"], "click_through": ["hud.programs"]}},
                          node["revision"])
        self.settings("hud.programs", show={"hide_under_pointer": True}, frame={"click_through": True})
        self.placed("hud.programs")

    def test_it_goes_while_the_pointer_is_over_it_only_while_clicks_pass_and_out_of_edit_mode(self):
        self.tick(OVER)
        self.assertEqual(self.host.why_not("hud.programs"), "under_pointer")
        self.tick(AWAY)
        self.assertIn("hud.programs", self.host.wanted())
        self.host.view.set_edit("on")
        self.tick(OVER)
        self.assertIn("hud.programs", self.host.wanted())
        self.host.view.set_edit("off")
        self.settings("hud.programs", frame={"click_through": False})  # the owner made it clickable again.
        self.tick(OVER)
        self.assertIn("hud.programs", self.host.wanted())


class Checks(Auto):
    def refused(self, dock_id, **parts):
        rules, refused = autohide.rules(self.store, self.cfg, self.host.hotkey_rules, typed=lambda n: None)
        return refused.get(dock_id)

    def test_every_shipped_layout_passes_the_checks(self):
        for layout in layouts.records(self.store):
            layouts.use(self.store, layout["id"])
            self.assertEqual(autohide.rules(self.store, self.cfg, self.host.hotkey_rules)[1], {}, layout["id"])

    def test_the_control_dock_and_the_bells_dock_always_show(self):
        self.settings("hud.control", frame={"auto_hide_s": 10})
        self.settings("hud.notifications", show={"when": "hover"})
        self.assertEqual(self.refused("hud.control"), "Control: the Control dock and the bell's dock always show")
        self.assertIsNotNone(self.refused("hud.notifications"))
        self.placed("hud.control")
        self.tick(AWAY, 60)
        self.assertIn("hud.control", self.host.wanted())  # Its rule is not used.

    def test_a_layout_giving_the_control_dock_auto_hide_is_refused(self):
        node = self.store.get("layout.gaming")
        docks = {**node["fields"]["docks"], "hud.control": {"frame": {"auto_hide_s": 10}}}
        self.store.update(node["id"], {"fields": {**node["fields"], "docks": docks}}, node["revision"])
        with self.assertRaises(layouts.LayoutError) as e:
            layouts.use(self.store, "layout.gaming")
        self.assertIn("always show", str(e.exception))
        self.assertEqual(layouts.setting(self.store, layouts.SETTING), "layout.desk")  # Nothing changed.

    def test_hide_under_the_pointer_only_on_a_click_through_dock_not_shown_on_hover(self):
        node = self.store.get("hud.programs")
        settings = {**node["settings"], "show": {"hide_under_pointer": True}}
        with self.assertRaises(CapabilityError) as e:
            _rule_checked(self.store, "hud.programs", settings, node["revision"])
        self.assertIn("only for a dock that lets clicks through", str(e.exception))
        self.assertEqual(self.store.get("hud.programs")["revision"], node["revision"])  # Nothing written.

    def test_a_docks_hotkey_is_never_taken_twice_nor_one_of_synapses_own(self):
        self.settings("hud.programs", show={"when": "hotkey", "hotkey": "M"})
        node = self.store.get("hud.monitor")
        taken = {**node["settings"], "show": {**node["settings"]["show"], "when": "hotkey", "hotkey": "M"}}
        with self.assertRaises(CapabilityError) as e:
            _rule_checked(self.store, "hud.monitor", taken, node["revision"])
        self.assertIn("Ctrl+Alt+M already shows", str(e.exception))
        own = {**node["settings"], "show": {**node["settings"]["show"], "when": "hotkey", "hotkey": "Backspace"}}
        with self.assertRaises(CapabilityError) as e:
            _rule_checked(self.store, "hud.monitor", own, node["revision"])
        self.assertIn("Ctrl+Alt+Backspace is Synapse's key for", str(e.exception))
        self.assertEqual(hotkeys.keys_now(self.store, self.host.hotkey_rules)[1], None)  # the owner's keys kept.


class LayoutRules(Auto):
    """A layout's place carries show rules (Synapse_Overlay's layout rule): Gaming's status bars hide under the pointer,
    Quiet's show only when an item needs the owner; the dock's own record wins key by key (Hub.ruled: the plan's frame
    wins over the rule); switching applies and clears them; Save as new layout copies them; the checks run on them."""

    def wide_gives(self, dock_id, show):
        node = self.store.get("layout.wide")
        docks = {**node["fields"]["docks"], dock_id: {**(node["fields"]["docks"].get(dock_id) or {}), "show": show}}
        self.store.update(node["id"], {"fields": {**node["fields"], "docks": docks}}, node["revision"])

    def test_gamings_status_bars_hide_under_the_pointer_and_desk_clears_it(self):
        layouts.use(self.store, "layout.gaming")
        self.placed("hud.bars")
        self.tick(OVER)
        self.assertEqual(self.host.why_not("hud.bars"), "under_pointer")
        self.tick(AWAY)
        self.assertNotEqual(self.host.why_not("hud.bars"), "under_pointer")
        layouts.use(self.store, "layout.desk")
        self.tick(OVER)
        self.assertNotEqual(self.host.why_not("hud.bars"), "under_pointer")
        self.assertNotIn("hide_under_pointer", self.store.get("hud.bars")["settings"]["show"])  # Never written.

    def test_quiets_status_bars_show_only_while_an_item_needs_owner(self):
        layouts.use(self.store, "layout.quiet")
        self.assertEqual(self.host.why_not("hud.bars"), "held_hidden")
        self.post(kind="notify", title="look", urgency="needs_you")
        self.assertNotEqual(self.host.why_not("hud.bars"), "held_hidden")
        layouts.use(self.store, "layout.gaming")
        self.assertIsNone(self.store.get("hud.bars")["settings"]["show"].get("when"))
        self.assertEqual(self.host.auto_rules()["hud.bars"]["show"], "always")

    def test_the_docks_own_record_wins_key_by_key(self):
        self.settings("hud.bars", show={"hide_under_pointer": False})
        layouts.use(self.store, "layout.gaming")
        self.assertFalse(self.host.auto_rules()["hud.bars"]["hide_under_pointer"])
        self.settings("hud.bars", show={"when": "always"})
        layouts.use(self.store, "layout.quiet")
        self.assertEqual(self.host.auto_rules()["hud.bars"]["show"], "always")

    def test_leaving_a_layout_keeps_no_frame_for_a_dock_only_its_show_rule_differs_on(self):
        layouts.use(self.store, "layout.gaming")
        layouts.use(self.store, "layout.desk")  # Gaming's frames kept as he leaves it: hud.bars was never moved.
        frames = self.store.get("layout.gaming")["fields"].get("frames") or {}
        self.assertNotIn("hud.bars", frames.get(layouts.PRIMARY) or {})

    def test_save_as_new_layout_copies_them(self):
        layouts.use(self.store, "layout.gaming")
        new = layouts.save_new(self.store)
        self.assertEqual(self.store.get(new)["fields"]["docks"]["hud.bars"]["show"], {"hide_under_pointer": True})
        self.assertTrue(self.host.auto_rules()["hud.bars"]["hide_under_pointer"])

    def test_a_layout_whose_show_rules_fail_the_checks_is_refused(self):
        self.wide_gives("hud.control", {"when": "hover"})
        with self.assertRaises(layouts.LayoutError) as e:
            layouts.use(self.store, "layout.wide")
        self.assertIn("always show", str(e.exception))
        self.assertEqual(layouts.setting(self.store, layouts.SETTING), "layout.desk")
        self.wide_gives("hud.control", {})
        self.settings("hud.programs", show={"when": "hotkey", "hotkey": "M"})
        self.wide_gives("hud.bars", {"when": "hotkey", "hotkey": "M"})
        with self.assertRaises(layouts.LayoutError) as e:
            layouts.use(self.store, "layout.wide")
        self.assertIn("Ctrl+Alt+M already shows", str(e.exception))

    def test_a_layouts_key_is_one_no_synapse_hotkey_may_take(self):
        self.wide_gives("hud.bars", {"when": "hotkey", "hotkey": "Q"})
        self.assertEqual(hotkeys.dock_keys(self.store, self.host.hotkey_rules)["Ctrl+Alt+Q"], "Status bars in Wide")


if __name__ == "__main__":
    unittest.main()
