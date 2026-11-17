"""Hiding for full-screen video (REQ-0024; docs/reference/overlay-buttons/video-hide.md, Synapse_Overlay autohide.py):
which window in front counts as full-screen video, the media check, the grace, the HUD's own window in front, the docks
on the video's monitor hiding, the bell coming back alone for a notification from the video and going again once it
is closed, and the setting off. The live windows are proven in the Windows VM (docs/evidence/video-hide/), never on
the owner's PC."""
import unittest
from types import SimpleNamespace
from unittest import mock

from synapse_hud.core.permissions import OWNER
from synapse_hud.host import video
from tests.test_attention import BELL, VOICE, Base

DESKTOP = ("Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd")
MONITOR = (0, 0, 1920, 1080)
HUD_PID = 4242


class FakeWin:
    """The window in front, as Windows would say it."""

    def __init__(self, rect=MONITOR, caption=False, cls="Chrome_WidgetWin_1", pid=100, iconic=False, hwnd=7,
                 monitor=MONITOR):
        self.hwnd, self._rect, self._caption, self.cls, self.pid, self._iconic = hwnd, rect, caption, cls, pid, iconic
        self._monitor = monitor

    def front(self):
        return self.hwnd

    def iconic(self, hwnd):
        return self._iconic

    def pid_of(self, hwnd):
        return self.pid

    def class_of(self, hwnd):
        return self.cls

    def rect(self, hwnd):
        return self._rect

    def monitor(self, hwnd):
        return self._monitor

    def caption(self, hwnd):
        return self._caption


def full(win):
    return video.full_screen_monitor(win, lambda: {HUD_PID}, DESKTOP)


class Media:
    def __init__(self, playing):
        self.on, self.asked = playing, 0

    def playing(self):
        self.asked += 1
        return self.on


class FullScreen(unittest.TestCase):
    def test_no_title_bar_covering_the_monitor_is_full_screen_and_a_smaller_window_is_not(self):
        self.assertEqual(full(FakeWin()), [0, 0, 1920, 1080])  # A browser's video in full screen.
        self.assertEqual(full(FakeWin(rect=(-8, -8, 1928, 1088))), [0, 0, 1920, 1080])  # No title bar, overhanging.
        self.assertIsNone(full(FakeWin(rect=(0, 0, 1920, 1040))))  # Short of the monitor (the taskbar showing).
        second = (1920, 0, 3840, 1080)
        self.assertEqual(full(FakeWin(rect=second, monitor=second)), [1920, 0, 1920, 1080])  # On its own monitor.

    def test_a_title_bar_counts_only_when_the_window_fits_the_monitor_exactly(self):
        self.assertEqual(full(FakeWin(caption=True)), [0, 0, 1920, 1080])

    def test_a_maximised_window_with_its_title_bar_and_the_taskbar_hidden_is_not_full_screen(self):
        """Synapse_Overlay pitfall 2026-11-13: YouTube in a maximised Firefox with the taskbar hiding itself covers
        the monitor, its frame hanging past the edges, and was taken for video."""
        self.assertIsNone(full(FakeWin(rect=(-8, -8, 1928, 1088), caption=True)))

    def test_the_desktop_and_taskbars_are_never_video(self):
        for cls in DESKTOP:
            self.assertIsNone(full(FakeWin(cls=cls)), cls)

    def test_a_minimised_window_or_none_in_front_is_never_video(self):
        self.assertIsNone(full(FakeWin(iconic=True)))
        self.assertIsNone(full(FakeWin(hwnd=0)))

    def test_the_huds_own_window_in_front_keeps_what_was_found(self):
        self.assertEqual(full(FakeWin(pid=HUD_PID)), video.OWN)
        self.assertEqual(video.video_monitors(lambda: video.OWN, Media(False)), video.OWN)

    def test_windows_failing_to_say_where_the_window_is_is_not_video(self):
        self.assertIsNone(full(FakeWin(rect=None)))
        self.assertIsNone(full(FakeWin(monitor=None)))


class MediaPlaying(unittest.TestCase):
    def test_full_screen_counts_only_while_media_plays_and_media_is_asked_only_then(self):
        playing, paused = Media(True), Media(False)
        self.assertEqual(video.video_monitors(lambda: [0, 0, 1920, 1080], playing), [[0, 0, 1920, 1080]])
        self.assertEqual(video.video_monitors(lambda: [0, 0, 1920, 1080], paused), [])
        idle = Media(True)
        self.assertEqual(video.video_monitors(lambda: None, idle), [])
        self.assertEqual(idle.asked, 0)

    def test_media_sessions_read_windows_playback_status(self):
        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status

        def session(status):
            return SimpleNamespace(get_playback_info=lambda: SimpleNamespace(playback_status=status))
        m = video.MediaSessions()
        m.manager = SimpleNamespace(get_sessions=lambda: [session(Status.PAUSED), session(Status.PLAYING)])
        self.assertTrue(m.playing())
        m.manager = SimpleNamespace(get_sessions=lambda: [session(Status.PAUSED), session(Status.STOPPED)])
        self.assertFalse(m.playing())
        m.manager = SimpleNamespace(get_sessions=lambda: [])
        self.assertFalse(m.playing())


CONFIG = {"tick_s": 1, "grace_s": 10, "desktop_classes": list(DESKTOP), "reason_max": 300,
          "words": {"failed": "video check failed: {reason}", "state": "video {monitors} back {bell_back}"}}
RECT = [0, 0, 1920, 1080]


class Grace(unittest.TestCase):
    def setUp(self):
        self.found, self.on, self.wall, self.latest, self.logged = [RECT], [True], [1000.0], [None], []

        def detect(desktop):
            if isinstance(self.found, Exception):
                raise self.found
            return self.found
        self.v = video.VideoHide(lambda: CONFIG, lambda: self.on[0], lambda: self.latest[0], detect,
                                 lambda: self.wall[0], log=self.logged.append)

    def test_a_video_gone_less_than_the_grace_is_the_same_video_and_after_it_the_docks_come_back(self):
        self.assertTrue(self.v.tick())
        self.assertEqual(self.v.state, ([RECT], False))
        self.assertTrue(self.v.playing())
        self.found = []
        self.wall[0] += 9  # Paused or out of full screen: still hidden for the grace.
        self.assertFalse(self.v.tick())
        self.assertEqual(self.v.state, ([RECT], False))
        self.wall[0] += 1
        self.assertTrue(self.v.tick())
        self.assertEqual(self.v.state, ([], False))
        self.assertFalse(self.v.playing())

    def test_the_huds_own_window_in_front_keeps_the_video_and_its_start(self):
        self.v.tick()
        since = self.v.since
        self.found = video.OWN
        self.wall[0] += 60  # Longer than the grace: the own window keeps it all the same.
        self.assertFalse(self.v.tick())
        self.assertEqual((self.v.state, self.v.since), (([RECT], False), since))
        self.found = []
        self.wall[0] += 1
        self.v.tick()
        self.assertEqual(self.v.state, ([], False))  # The grace runs from when it was last really found.

    def test_the_setting_off_shows_everything_at_once(self):
        self.v.tick()
        self.on[0] = False
        self.assertTrue(self.v.tick())
        self.assertEqual(self.v.state, ([], False))

    def test_a_notification_from_the_video_brings_the_bell_back_while_open(self):
        self.latest[0] = 999.0  # Open from before the video: no bell.
        self.v.tick()
        self.assertEqual(self.v.state, ([RECT], False))
        self.wall[0] += 5
        self.latest[0] = 1004.0  # Created during the video.
        self.assertTrue(self.v.tick())
        self.assertEqual(self.v.state, ([RECT], True))
        self.latest[0] = 999.0  # It closed: the older one does not keep the bell.
        self.assertTrue(self.v.tick())
        self.assertEqual(self.v.state, ([RECT], False))

    def test_a_failed_look_is_no_video_and_said_once(self):
        self.found = OSError("media gone")
        self.v.tick()
        self.v.tick()
        self.assertEqual(self.v.state, ([], False))
        self.assertEqual([line for line in self.logged if line.startswith("video check failed")],
                         ["video check failed: OSError: media gone"])


TWO = [{"name": r"\\.\DISPLAY1", "rect": [0, 0, 1920, 1080], "work": [0, 0, 1920, 1040], "primary": True},
       {"name": r"\\.\DISPLAY2", "rect": [1920, 0, 1920, 1080], "work": [1920, 0, 1920, 1040], "primary": False}]


class HostVideo(Base):
    def setUp(self):
        super().setUp()
        p = mock.patch("synapse_hud.host.host.win32.monitors", side_effect=lambda: TWO)
        p.start()
        self.addCleanup(p.stop)
        self.found = []
        self.host.video.detect = lambda desktop: self.found

    def play(self, rect=RECT):
        self.found = [rect]
        self.host.video.tick()

    def test_every_dock_on_the_video_monitor_hides_the_notifications_dock_too_and_another_monitor_keeps_them(self):
        before = self.host.wanted()
        self.assertIn("hud.notifications", before)
        self.play()
        self.assertEqual(self.host.wanted(), [])
        self.play([1920, 0, 1920, 1080])  # Video on the second monitor: the docks on the first stay.
        self.assertEqual(self.host.wanted(), before)
        self.play()
        self.found = []
        self.wall[0] += 10  # The grace over: back.
        self.host.video.tick()
        self.assertEqual(self.host.wanted(), before)

    def test_a_dock_kept_above_is_never_hidden_by_video(self):
        node = self.store.get("hud.control")
        self.store.update(node["id"], {"settings": {**node["settings"], "keep_above": True}}, node["revision"])
        self.play()
        self.assertEqual(self.host.wanted(), ["hud.control"])

    def test_the_bell_comes_back_alone_for_a_notification_from_the_video_and_goes_once_it_is_closed(self):
        self.post(kind="ask", title="before", choices=["a"])  # Open from before the video: no bell.
        self.wall[0] += 1
        self.play()
        self.assertEqual(self.host.wanted(), [])
        self.wall[0] += 5
        item = self.post(kind="notify", title="during", urgency="needs_you")
        self.host.video.tick()
        self.assertEqual(self.host.wanted(), ["hud.notifications"])
        hidden = self.host.hidden_keys("hud.notifications")
        self.assertIn(VOICE, hidden)
        self.assertIn("hud.notifications.hide", hidden)
        self.assertNotIn(BELL, hidden)
        self.behaviours.run(OWNER, BELL)  # Its click opens the attention panel over the video.
        self.assertEqual(sorted(self.host.wanted()), ["hud.attention", "hud.notifications"])
        self.behaviours.run(OWNER, BELL)
        self.tools.call("agent:alpha", "attention_withdraw", {"id": item["id"]})
        self.host.video.tick()
        self.assertEqual(self.host.wanted(), [])  # Cleared: the bell goes again until the next one.
        self.assertEqual(self.host.hidden_keys("hud.notifications"), [])

    def test_the_bells_timers_still_hide_the_bell_over_video(self):
        self.look(bell_hide_after=1)
        self.play()
        self.wall[0] += 5
        self.post(kind="notify", title="during", urgency="needs_you")
        self.host.video.tick()
        self.assertEqual(self.host.wanted(), ["hud.notifications"])
        self.wall[0] += 61  # Synapse_Overlay host.py: bell_timer is checked before video.
        self.host.video.tick()
        self.assertEqual(self.host.wanted(), [])

    def test_the_setting_off_keeps_the_docks(self):
        before = self.host.wanted()
        self.look(video_hide=False)
        self.play()
        self.assertEqual(self.host.wanted(), before)


if __name__ == "__main__":
    unittest.main()
