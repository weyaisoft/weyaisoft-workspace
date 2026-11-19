"""A camera window's picture over the tool server's own loopback port, ported from Synapse_Overlay's camera/stream.py
(ARC-0020). The tool server (synapse_hud/service/server.py) hands every /camera path here before it asks for a token.

GET /camera/stream?c=<camera id>&k=<its key this run>&n=<the window's start>: the camera as multipart/x-mixed-replace
JPEG frames, each the newest, at no more than WINDOW_FPS a second, while the window is open and on (whatever the active
mode: the owner opened it, REQ-0033 r4), until the window stops or closes or the service stops. The key is an HMAC of the
camera id under a secret this run made (Cameras.stream_key), so only the page the window host drew can name it.

GET /camera/stream?s=<serial>&t=<its page token>&n=<epoch>[&fps=1..30]: a screen's picture (Synapse_Overlay's): the
picked camera, at the fps given or the screen's camera frame rate, while the screen shows the camera, the pick and the
mode are unchanged and the mode allows the camera (not yet wired to the HUD's capture modes, core/modes.py: refused 409 until it is).
GET /camera/panel, /camera/panel.js, /camera/panel.css: the TV's camera panel (fixed files), drawn by Synapse Screen.
GET /camera/state?s=&t=: what the panel shows (Cameras.screen_view), the theme's tokens it is drawn in, its words, and
close: whether its x is shown (Screens.touch: a touch screen this PC read, never a TV).

Every request must name this server's loopback host (Host 127.0.0.1:<port> or localhost:<port>) and any Origin must be
that host's; replies are never cached, carry a content security policy allowing nothing but this origin, and refusals
are JSON {"error"}. A viewer that stops reading is let go once a write has waited the server's request timeout.
"""
from __future__ import annotations

import hmac
import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from .feeds import FeedsClosed

CSP = "default-src 'none'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
PANEL_CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; "
             "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
PAGE = Path(__file__).resolve().parents[2] / "pages"
FILES = {"/camera/panel": (PAGE / "camera_panel.html", "text/html; charset=utf-8"),
         "/camera/panel.js": (PAGE / "camera_panel.js", "text/javascript; charset=utf-8"),
         "/camera/panel.css": (PAGE / "camera_panel.css", "text/css; charset=utf-8")}
BOUNDARY = "synapseframe"
CAMERA_ID = re.compile(r"[A-Za-z0-9._-]{1,72}")
KEY = re.compile(r"[0-9a-f]{64}")
NUMBER = re.compile(r"[0-9]{1,12}")
WINDOW_FPS = 30


def owns(path):
    path = path.split("?", 1)[0]
    return path == "/camera" or path.startswith("/camera/")


class CameraPages:
    """cameras: Cameras; port: the tool server's; emit(line): one dict per refusal; screens: the screens service (page
    tokens), or None."""

    owns = staticmethod(owns)

    def __init__(self, cameras, port, emit=lambda line: None, screens=None):
        self.cameras, self.port, self.emit, self.screens = cameras, port, emit, screens

    def serve(self, h, timeout):
        """Answer one request on the server's handler h (a stream holds its thread until it ends). timeout: how long
        one write may wait for the viewer."""
        parts = urlsplit(h.path)
        refused = self._refused(h.command, h.headers)
        if refused:
            return self._reply(h, 403, refused)
        if parts.path == "/camera/stream":
            return self._stream(h, parse_qs(parts.query), timeout)
        if parts.path in FILES and self.screens is not None:
            file, ctype = FILES[parts.path]
            return self._send(h, 200, file.read_bytes(), ctype)
        if parts.path == "/camera/state" and self.screens is not None:
            q = parse_qs(parts.query)
            serial = self.screens.check(_one(q, "s"), _one(q, "t"))
            if serial is None:
                return self._reply(h, 403, "not a screen's page")
            from ..drawing import theme_vars
            from ..themes import theme_in_use
            view = {**self.cameras.screen_view(serial, self.screens.token(serial)),
                    "style": {k: v for k, v in theme_vars(self.cameras.store, theme_in_use(self.cameras.store)).items()
                              if isinstance(v, str)},
                    "words": self.screens.page_words(), "close": self.screens.touch(serial)}
            return self._send(h, 200, json.dumps(view).encode("utf-8"), "application/json")
        return self._reply(h, 404, "no such page")

    def _refused(self, method, headers):
        own = {f"localhost:{self.port}", f"127.0.0.1:{self.port}"}
        if (headers.get("Host") or "").lower() not in own:
            return "this page is served only to localhost"
        origin = headers.get("Origin")
        if origin is not None and origin not in {f"http://{h}" for h in own}:
            return "requests from another page are refused"
        if method != "GET":
            return "GET only"
        return None

    def viewer(self, q):
        """(camera id, fps, still, window: whether it is a camera window's) for a stream's query, or (None, reason)."""
        camera_id, key, n = _one(q, "c"), _one(q, "k"), _one(q, "n")
        if camera_id or key or self.screens is None:
            if not (CAMERA_ID.fullmatch(camera_id) and KEY.fullmatch(key) and NUMBER.fullmatch(n)):
                return None, "c, k and n name a camera window's stream"
            if not hmac.compare_digest(key, self.cameras.stream_key(camera_id)):
                return None, "not a camera window's stream"
            n = int(n)
            if not self.cameras.window_still(camera_id, n):
                return None, "that camera window is not on"
            return (camera_id, WINDOW_FPS, lambda: self.cameras.window_still(camera_id, n), True), None
        serial = self.screens.check(_one(q, "s"), _one(q, "t"))
        if serial is None:
            return None, "not a screen's page"
        shown = self.cameras.screen_stream(serial)
        if shown is None:
            return None, "this screen shows no camera now"
        camera_id, epoch, fps = shown
        asked = _one(q, "fps")
        if asked:
            if not NUMBER.fullmatch(asked) or not 1 <= int(asked) <= 30:
                return None, "fps is 1 to 30"
            fps = int(asked)
        return (camera_id, fps, lambda: self.cameras.screen_still(serial, camera_id, epoch), False), None

    def _stream(self, h, q, timeout):
        found, reason = self.viewer(q)
        if found is None:
            return self._reply(h, 403, reason)
        camera_id, fps, still, window = found
        if not window and not self.cameras.allowed():  # A screen's needs the mode; a window the owner opened does not.
            return self._reply(h, 409, "the active mode does not allow the camera")
        feeds = self.cameras.feeds
        try:
            with feeds.view(camera_id, window=window) as feed:
                h.connection.settimeout(timeout)  # A viewer that stops reading lets go of the camera.
                h.close_connection = True
                h.send_response(200)
                for name, value in (("Content-Type", f"multipart/x-mixed-replace; boundary={BOUNDARY}"),
                                    ("Cache-Control", "no-store"), ("Connection", "close"),
                                    ("Content-Security-Policy", CSP), ("X-Content-Type-Options", "nosniff"),
                                    ("Referrer-Policy", "no-referrer")):
                    h.send_header(name, value)
                h.end_headers()
                for data in feeds.frames(feed, fps, still, window=window):
                    h.wfile.write(f"--{BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: {len(data)}\r\n\r\n"
                                  .encode("ascii") + data + b"\r\n")
                    h.wfile.flush()
        except FeedsClosed:
            return self._reply(h, 503, "the service is stopping")
        except (ConnectionError, OSError):
            pass  # The viewer went away.

    def _send(self, h, status, body, ctype):
        h.send_response(status)
        for name, value in (("Content-Type", ctype), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                            ("Content-Security-Policy", PANEL_CSP), ("X-Content-Type-Options", "nosniff"),
                            ("Referrer-Policy", "no-referrer")):
            h.send_header(name, value)
        h.end_headers()
        h.wfile.write(body)

    def _reply(self, h, status, error):
        self.emit({"path": h.path.split("?", 1)[0][:40], "caller": None, "status": status})
        body = json.dumps({"error": error}).encode("utf-8")
        h.send_response(status)
        for name, value in (("Content-Type", "application/json"), ("Content-Length", str(len(body))),
                            ("Cache-Control", "no-store"), ("Content-Security-Policy", CSP),
                            ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer")):
            h.send_header(name, value)
        h.close_connection = True
        h.end_headers()
        h.wfile.write(body)


def _one(q, name):
    values = q.get(name) or [""]
    return values[0] if len(values) == 1 else ""
