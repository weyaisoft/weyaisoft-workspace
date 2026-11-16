"""A camera window's picture over the tool server's own loopback port, ported from Synapse_Overlay's camera/stream.py
(ARC-0020). The tool server (synapse_hud/service/server.py) hands every /camera path here before it asks for a token.

GET /camera/stream?c=<camera id>&k=<its key this run>&n=<the window's start>: the camera as multipart/x-mixed-replace
JPEG frames, each the newest, at no more than WINDOW_FPS a second, while the window is open and on (whatever the active
mode: the owner opened it, REQ-0033 r4), until the window stops or closes or the service stops. The key is an HMAC of the
camera id under a secret this run made (Cameras.stream_key), so only the page the window host drew can name it. A
screen's stream and the TV's camera panel pages are the overlay's Screens feature, which the HUD does not have yet.

Every request must name this server's loopback host (Host 127.0.0.1:<port> or localhost:<port>) and any Origin must be
that host's; replies are never cached, carry a content security policy allowing nothing but this origin, and refusals
are JSON {"error"}. A viewer that stops reading is let go once a write has waited the server's request timeout.
"""
from __future__ import annotations

import hmac
import json
import re
from urllib.parse import parse_qs, urlsplit

from .feeds import FeedsClosed

CSP = "default-src 'none'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
BOUNDARY = "synapseframe"
CAMERA_ID = re.compile(r"[A-Za-z0-9._-]{1,72}")
KEY = re.compile(r"[0-9a-f]{64}")
NUMBER = re.compile(r"[0-9]{1,12}")
WINDOW_FPS = 30


def owns(path):
    path = path.split("?", 1)[0]
    return path == "/camera" or path.startswith("/camera/")


class CameraPages:
    """cameras: Cameras; port: the tool server's; emit(line): one dict per refusal."""

    owns = staticmethod(owns)

    def __init__(self, cameras, port, emit=lambda line: None):
        self.cameras, self.port, self.emit = cameras, port, emit

    def serve(self, h, timeout):
        """Answer one request on the server's handler h (a stream holds its thread until it ends). timeout: how long
        one write may wait for the viewer."""
        parts = urlsplit(h.path)
        refused = self._refused(h.command, h.headers)
        if refused:
            return self._reply(h, 403, refused)
        if parts.path == "/camera/stream":
            return self._stream(h, parse_qs(parts.query), timeout)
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
        """(camera id, still) for a window stream's query, or (None, reason)."""
        camera_id, key, n = _one(q, "c"), _one(q, "k"), _one(q, "n")
        if not (CAMERA_ID.fullmatch(camera_id) and KEY.fullmatch(key) and NUMBER.fullmatch(n)):
            return None, "c, k and n name a camera window's stream"
        if not hmac.compare_digest(key, self.cameras.stream_key(camera_id)):
            return None, "not a camera window's stream"
        n = int(n)
        if not self.cameras.window_still(camera_id, n):
            return None, "that camera window is not on"
        return (camera_id, lambda: self.cameras.window_still(camera_id, n)), None

    def _stream(self, h, q, timeout):
        found, reason = self.viewer(q)
        if found is None:
            return self._reply(h, 403, reason)
        camera_id, still = found
        feeds = self.cameras.feeds
        try:
            with feeds.view(camera_id, window=True) as feed:
                h.connection.settimeout(timeout)  # A viewer that stops reading lets go of the camera.
                h.close_connection = True
                h.send_response(200)
                for name, value in (("Content-Type", f"multipart/x-mixed-replace; boundary={BOUNDARY}"),
                                    ("Cache-Control", "no-store"), ("Connection", "close"),
                                    ("Content-Security-Policy", CSP), ("X-Content-Type-Options", "nosniff"),
                                    ("Referrer-Policy", "no-referrer")):
                    h.send_header(name, value)
                h.end_headers()
                for data in feeds.frames(feed, WINDOW_FPS, still, window=True):
                    h.wfile.write(f"--{BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: {len(data)}\r\n\r\n"
                                  .encode("ascii") + data + b"\r\n")
                    h.wfile.flush()
        except FeedsClosed:
            return self._reply(h, 503, "the service is stopping")
        except (ConnectionError, OSError):
            pass  # The viewer went away.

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
