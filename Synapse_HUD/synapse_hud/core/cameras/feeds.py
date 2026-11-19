"""The camera feeds, ported from Synapse_Overlay's camera/feeds.py (ARC-0020): one reader per camera while it has a
viewer allowed to run it, and each viewer gets the newest frame at its own rate. A camera window the owner opened may run
its camera whatever the active mode (REQ-0033 r4); a screen's tab or TV panel only while the mode allows the camera
(Modes.allows("camera"), core/modes.py; a mode that cannot be read allows nothing: the gate fails closed).

A Feed holds its camera's newest frame and that frame's number. A reader (readers.py, ps3eye.py) runs on its own thread
and hands each frame to its sink: JPEG bytes, or a callable that makes them. The JPEG is made once per frame, and only
when a viewer asks for it, so frames nobody is sent cost no encoding. Feeds.view(camera_id, window) is one viewer: the
first starts the camera's reader (a window's always, a screen's when the mode allows the camera); linger_s after the
last leaves with none back, tick() stops it (so a window drawn again, whose picture reconnects, does not turn the camera
off and on). frames() yields JPEG frames no faster than the viewer's fps, skipping to the newest, until the viewer is no
longer wanted (its still() is false), the mode stops allowing the camera (a screen's viewer only), or the feeds close. A
reader that fails is started again retry_s later while it has viewers (a new viewer does not cut that short); its
reason is the feed's error until a frame arrives. A reader stopped or failed that is still cleaning up (a webcam letting
go) is waited for before another starts on its camera, and close() waits for each up to its own cleanup time. retry_s
and linger_s are the camera list's camera_timing, read at each use (timing()).

Whether the mode allows the camera is read outside Feeds.lock (it may take the hub's lock) by tick() and by each new
viewer; each reading is numbered before it is taken, and one that allows the camera counts only when it is newer than
the last kept, so a viewer that read the mode before a tick stopped the cameras cannot start one again after it.
One that does not allow it always counts: the gate fails closed (a stale one is put right next tick).

The gate is per viewer kind. While the mode does not allow the camera, a reader runs only for a camera with a window
viewer (or one that left under linger_s ago, so a window drawn again keeps its camera), and a screen's viewer of that
camera is sent nothing: its frames() ends, and stream.py refuses it before it starts.

Lock order: Feeds.lock, then a Feed's cond. Nothing here calls back into the hub, so callers may hold the hub's lock.
"""
from __future__ import annotations

import contextlib
import threading
import time

from .readers import ReaderError

JOIN_S = 5.0  # How long close() waits for a reader that names no cleanup_s of its own to finish cleaning up.
WAIT_S = 1.0  # How long a viewer waits for a frame before checking it is still wanted.
EARLY_S = 0.005  # A viewer at the source's own rate takes a frame that comes this much early.


class FeedsClosed(Exception):
    pass


class Feed:
    def __init__(self, camera_id):
        self.camera_id = camera_id
        self.cond = threading.Condition()
        self.seq, self.make, self.cache = 0, None, (0, None)
        self.encode = threading.Lock()
        self.viewers = 0
        self.windows, self.window_left = 0, None  # Window viewers now; when the last of them left.
        self.reader = self.sink = None
        self.ending = None  # A reader stopped or failed whose thread may still be cleaning up.
        self.error, self.failed_at = None, None
        self.idle_since = None


class _Sink:
    """What one reader hands its frames to. Once the reader is stopped or has failed, publish() returns False and
    nothing it hands over counts."""

    def __init__(self, feeds, feed):
        self.feeds, self.feed, self.live, self.reader = feeds, feed, True, None

    def publish(self, frame):
        feed = self.feed
        with feed.cond:
            if not self.live:
                return False
            feed.seq += 1
            feed.make, feed.error, feed.failed_at = frame, None, None
            feed.cond.notify_all()
        return True

    def fail(self, reason):
        feed, reason = self.feed, str(reason)[:300]
        with self.feeds.lock, feed.cond:
            if not self.live:
                return
            self.live = False
            feed.reader = feed.sink = None
            feed.ending = self.reader
            feed.error, feed.failed_at = reason, self.feeds.clock()
            feed.cond.notify_all()
        self.feeds.emit({"camera": "reader failed", "camera_id": feed.camera_id, "reason": reason})


class Feeds:
    """open_reader(camera_id, sink) -> a reader with start(), stop() (which returns at once) and join(timeout) (whether
    its thread has ended), or raises with the reason the camera cannot be read. allowed() -> whether the active mode
    allows the camera; it may take the hub's lock, so it is never called with Feeds.lock held."""

    def __init__(self, open_reader, allowed, timing, clock=time.monotonic, emit=print):
        """timing() -> camera_timing ({retry_s, linger_s, ...}) as the camera list has it now."""
        self.open_reader, self.allowed, self.clock, self.emit = open_reader, allowed, clock, emit
        self.timing = timing
        self.lock = threading.Lock()
        self.feeds = {}
        self.allowed_now = False
        self.readings = self.kept = 0  # The mode readings numbered, and the number of the one allowed_now holds.
        self.closed = False

    def _read_gate(self):
        """Read whether the mode allows the camera (outside Feeds.lock): kept unless it allows the camera and a newer
        reading was kept. A gate that raises allows nothing (the gate must never be what keeps a camera on)."""
        with self.lock:
            self.readings += 1
            n = self.readings
        try:
            allowed = bool(self.allowed())
        except Exception:  # noqa: BLE001 - fail closed: else tick() raises before it stops a screen's camera.
            allowed = False
        with self.lock:
            if n > self.kept or not allowed:
                self.kept, self.allowed_now = max(n, self.kept), allowed

    # Viewers -----------------------------------------------------------------------------------------------------------
    @contextlib.contextmanager
    def view(self, camera_id, window=False):
        """One viewer of camera_id while the block runs: a camera window's (window), whose camera runs whatever the
        mode, or a screen's. FeedsClosed after close()."""
        self._read_gate()
        with self.lock:
            if self.closed:
                raise FeedsClosed("the camera feeds are closed")
            feed = self.feeds.setdefault(camera_id, Feed(camera_id))
            if (window or self.allowed_now) and self._due(feed):
                self._start(feed)
            feed.viewers += 1  # Only now: from here the finally below takes the viewer off again.
            feed.windows += bool(window)
            feed.idle_since = None
        try:
            yield feed
        finally:
            with self.lock:
                feed.viewers -= 1
                if window:
                    feed.windows -= 1
                    if feed.windows == 0:
                        feed.window_left = self.clock()
                if feed.viewers == 0:
                    feed.idle_since = self.clock()

    def frames(self, feed, fps, still, window=False):
        """JPEG frames of feed at no more than fps a second, each the newest, while still() and this viewer may have
        them: a window's whatever the mode, a screen's while the mode allows the camera. Paced by the real clock it
        sleeps on (self.clock times lingers and retries)."""
        gap, last, due = 1.0 / fps, 0, 0.0
        while not self.closed and (window or self.allowed_now) and still():
            now = time.monotonic()
            if now < due:
                time.sleep(min(due - now, WAIT_S))
                continue
            with feed.cond:
                if feed.seq == last:
                    feed.cond.wait(WAIT_S)
                if feed.seq == last or self.closed:
                    continue
                last = feed.seq
            due = time.monotonic() + gap - EARLY_S
            data = self.jpeg(feed)
            if data:
                yield data

    def jpeg(self, feed):
        """The newest frame as JPEG bytes, made once per frame however many viewers ask."""
        with feed.encode:
            with feed.cond:
                seq, make = feed.seq, feed.make
                if feed.cache[0] == seq:
                    return feed.cache[1]
            try:
                data = make if isinstance(make, (bytes, bytearray)) else make()
            except Exception as e:  # noqa: BLE001 - one bad frame is skipped, not the stream.
                self.emit({"camera": "frame not encoded", "camera_id": feed.camera_id,
                           "reason": f"{type(e).__name__}: {e}"[:300]})
                return None
            with feed.cond:
                if seq >= feed.cache[0]:
                    feed.cache = (seq, bytes(data))
            return bytes(data)

    # Readers ----------------------------------------------------------------------------------------------------------
    def tick(self):
        """Called about once a second: read whether the mode allows the camera; when it does not, stop every reader
        whose camera no window views (nor left under linger_s ago); stop each with no viewer for linger_s; start a
        reader whose camera has viewers allowed to run it and none (once a failed one's retry_s has passed and a
        stopped one has ended). Returns whether the mode allows the camera."""
        self._read_gate()
        with self.lock:
            allowed = self.allowed_now
            for feed in self.feeds.values():
                if not (allowed or self._window_held(feed)) or (
                        not feed.viewers and feed.idle_since is not None
                        and self.clock() - feed.idle_since >= self.timing()["linger_s"]):
                    self._stop(feed)
                elif (feed.windows or (allowed and feed.viewers)) and self._due(feed):
                    self._start(feed)
                with feed.cond:
                    feed.cond.notify_all()
        return allowed

    def close(self):
        """Stop every reader and wait for each to finish cleaning up, up to its own cleanup_s (JOIN_S if it names none)
        from now: they clean up at the same time, so one slow reader does not cut short another's."""
        with self.lock:
            self.closed = True
            for feed in self.feeds.values():
                self._stop(feed)
                with feed.cond:
                    feed.cond.notify_all()
            ending = [f.ending for f in self.feeds.values() if f.ending is not None]
        start = time.monotonic()
        left = [r for r in ending
                if not r.join(max(0.0, start + getattr(r, "cleanup_s", JOIN_S) - time.monotonic()))]
        if left:
            self.emit({"camera": "readers still cleaning up at close", "count": len(left)})

    def _window_held(self, feed):
        """Whether a window views feed's camera, or the last left under linger_s ago (its picture reconnecting)."""
        return bool(feed.windows) or (feed.window_left is not None
                                      and self.clock() - feed.window_left < self.timing()["linger_s"])

    def _due(self, feed):
        """Whether a reader may start on feed now: none runs, the last one has ended, and retry_s has passed since one
        failed."""
        if feed.reader is not None:
            return False
        if feed.ending is not None:
            if not feed.ending.join(0):
                return False
            feed.ending = None
        return feed.failed_at is None or self.clock() - feed.failed_at >= self.timing()["retry_s"]

    def _start(self, feed):
        sink = _Sink(self, feed)
        try:
            reader = sink.reader = self.open_reader(feed.camera_id, sink)
            reader.start()
        except Exception as e:  # noqa: BLE001 - said on the camera's window; tried again retry_s later.
            sink.live = False
            reason = f"{e}" if isinstance(e, ReaderError) else f"{type(e).__name__}: {e}"
            feed.error, feed.failed_at = reason[:300], self.clock()
            self.emit({"camera": "reader not started", "camera_id": feed.camera_id, "reason": feed.error})
            return
        feed.reader, feed.sink = reader, sink

    def _stop(self, feed):
        if feed.sink is not None:
            with feed.cond:
                feed.sink.live = False
        reader, feed.reader, feed.sink = feed.reader, None, None
        feed.error = feed.failed_at = feed.idle_since = None
        with feed.cond:
            feed.make, feed.cache = None, (feed.seq, None)
        if reader is not None:
            feed.ending = reader
            reader.stop()

    # What a window shows -----------------------------------------------------------------------------------------------
    def status(self, camera_id):
        """(state, words) of camera_id's feed: running, starting, failed or stopped."""
        with self.lock:
            feed = self.feeds.get(camera_id)
            if feed is None or (feed.reader is None and feed.error is None):
                return "stopped", "Stopped"
            if feed.reader is None:
                return "failed", f"Error: {feed.error}"
            with feed.cond:
                return ("running", "Live") if feed.make is not None else ("starting", "Starting")

    def running(self):
        """The camera ids whose reader runs now."""
        with self.lock:
            return sorted(c for c, f in self.feeds.items() if f.reader is not None)
