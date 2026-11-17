"""Hiding for full-screen video (REQ-0024), ported from Synapse_Overlay's autohide.py
(docs/reference/overlay-buttons/video-hide.md).

Each tick (config.video_hide tick_s): with the video_hide setting on, a full-screen window in front on a monitor while
Windows reports media playing (its media sessions, as the volume flyout lists them) is a video on that monitor. A
window counts as full screen when it covers its monitor and either has no title bar or fits the monitor exactly (a
maximised window keeps its title bar and its frame hangs past the monitor's edges); never the desktop or a taskbar
(config.video_hide desktop_classes), never a minimised one. One of the HUD's own windows in front (made by this
process, or a WebView2 process it started) keeps what was found before, as does a video gone for less than grace_s
(a click on it, a blip in Windows' media state). bell_back: a notification created since the video began is still
open, so the bell's dock comes back with the bell alone (Host.wanted, Host.hidden_keys).

The rects are the monitors' [x, y, width, height] in device pixels; the host hides each dock whose centre is on one.
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes

from . import foreground

CONFIG = "config.video_hide"
OWN = "own"  # The window in front is one of the HUD's own: what was found before holds.
MONITOR_DEFAULTTONEAREST = 2
GWL_STYLE, WS_CAPTION = -16, 0x00C00000  # WS_CAPTION is two bits (WS_BORDER | WS_DLGFRAME): both mean a title bar.


class _MonitorInfo(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT),
                ("dwFlags", wintypes.DWORD)]


class Win(foreground.Win):
    """What full_screen_monitor asks of Windows (user32), one place for tests to stand in for."""

    def __init__(self):
        super().__init__()
        u, H = self.u, wintypes.HWND
        u.GetForegroundWindow.restype, u.GetForegroundWindow.argtypes = H, []
        u.IsIconic.restype, u.IsIconic.argtypes = wintypes.BOOL, [H]
        u.GetWindowRect.restype, u.GetWindowRect.argtypes = wintypes.BOOL, [H, ctypes.POINTER(wintypes.RECT)]
        u.MonitorFromWindow.restype, u.MonitorFromWindow.argtypes = wintypes.HMONITOR, [H, wintypes.DWORD]
        u.GetMonitorInfoW.restype = wintypes.BOOL
        u.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(_MonitorInfo)]
        u.GetWindowLongW.restype, u.GetWindowLongW.argtypes = wintypes.LONG, [H, ctypes.c_int]

    def front(self):
        return self.u.GetForegroundWindow() or 0

    def iconic(self, hwnd):
        return bool(self.u.IsIconic(hwnd))

    def rect(self, hwnd):
        """(left, top, right, bottom) of the window, or None."""
        r = wintypes.RECT()
        return (r.left, r.top, r.right, r.bottom) if self.u.GetWindowRect(hwnd, ctypes.byref(r)) else None

    def monitor(self, hwnd):
        """(left, top, right, bottom) of the monitor the window is on (the nearest), or None."""
        handle = self.u.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
        info = _MonitorInfo()
        info.cbSize = ctypes.sizeof(_MonitorInfo)
        if not handle or not self.u.GetMonitorInfoW(handle, ctypes.byref(info)):
            return None
        m = info.rcMonitor
        return (m.left, m.top, m.right, m.bottom)

    def caption(self, hwnd):
        return self.u.GetWindowLongW(hwnd, GWL_STYLE) & WS_CAPTION == WS_CAPTION


def full_screen_monitor(win, own, desktop):
    """The monitor the window in front fills, as [x, y, width, height] in device px, None, or OWN when the window in
    front is the HUD's own (own(): the HUD's process ids). desktop: the window classes that are never video."""
    hwnd = win.front()
    if not hwnd or win.iconic(hwnd):
        return None
    if win.pid_of(hwnd) in own():
        return OWN
    if win.class_of(hwnd) in desktop:
        return None
    r, m = win.rect(hwnd), win.monitor(hwnd)
    if r is None or m is None:
        return None
    if not (r[0] <= m[0] and r[1] <= m[1] and r[2] >= m[2] and r[3] >= m[3]):
        return None
    if win.caption(hwnd) and tuple(r) != tuple(m):
        return None  # Maximised with its title bar: its frame hangs past the monitor (Synapse_Overlay pitfall).
    return [m[0], m[1], m[2] - m[0], m[3] - m[1]]


class MediaSessions:
    """Whether any media session Windows lists is playing (Windows.Media.Control, as the volume flyout shows them)."""

    def __init__(self):
        self.manager = None

    def playing(self):
        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager
        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status
        if self.manager is None:
            import asyncio
            self.manager = asyncio.run(_request(Manager))
        return any(s.get_playback_info().playback_status == Status.PLAYING for s in self.manager.get_sessions())


async def _request(manager):
    return await manager.request_async()


def video_monitors(full_screen, media):
    """[[x, y, width, height]]: the monitor a full-screen window fills while media plays, else []; OWN when the HUD's
    own window is in front. Media is asked only when something is full screen."""
    rect = full_screen()
    if rect is None or rect == OWN:
        return [] if rect is None else OWN
    return [rect] if media.playing() else []


class VideoHide:
    """Synapse_Overlay AutoHide.tick's video part: what is hidden worked out each tick. config(): config.video_hide's
    fields; on(): the video_hide setting; open_latest(): created_at of the newest open attention item or None; clock:
    the wall clock the items' times use; detect(desktop): video_monitors for those classes."""

    def __init__(self, config, on, open_latest, detect, clock, log=lambda line: None):
        self.config, self.on, self.open_latest, self.detect, self.clock, self.log = \
            config, on, open_latest, detect, clock, log
        # (the monitors hidden for video now, whether a notification since the video began is open so the bell
        # alone comes back): set whole, so a reader on another thread never sees half of a change.
        self.state = ([], False)
        self.since = None  # When the video began (wall clock), None while there is none.
        self.found, self.found_at = [], None  # The last video found, and when.
        self.failed = None  # The last failure said, so each is said once.

    def playing(self):
        """Whether a full-screen video is on now (Synapse_Overlay video_since, which speech's not_video reads)."""
        return self.since is not None

    def tick(self):
        """Look once; True when what is hidden (the monitors or bell_back) changed."""
        cfg = self.config()
        on = self.on()
        try:
            video = self.detect(cfg["desktop_classes"]) if on else []
        except Exception as e:  # noqa: BLE001 - one bad read must not stop the next look; said once per kind.
            said = f"{type(e).__name__}: {e}"[:cfg["reason_max"]]
            if said != self.failed:
                self.failed = said
                self.log(cfg["words"]["failed"].format(reason=said))
            video = []
        now = self.clock()
        if video == OWN or (not video and on and self.found_at is not None and now - self.found_at < cfg["grace_s"]):
            video = self.found
        elif video:
            self.found, self.found_at = video, now
        else:
            self.found, self.found_at = [], None
        if video and self.since is None:
            self.since = now
        elif not video:
            self.since = None
        latest = self.open_latest() if video else None
        back = bool(video) and latest is not None and latest >= self.since
        state = ([list(r) for r in video], back)
        changed, self.state = state != self.state, state
        if changed:
            self.log(cfg["words"]["state"].format(monitors=state[0], bell_back=back))
        return changed


def covers(video, rect):
    """Whether a rect's centre ([x, y, width, height], device px) is on one of the video monitors (Synapse_Overlay
    host.py in_video)."""
    if not rect:
        return False
    x, y = rect[0] + rect[2] // 2, rect[1] + rect[3] // 2
    return any(vx <= x < vx + vw and vy <= y < vy + vh for vx, vy, vw, vh in video)
