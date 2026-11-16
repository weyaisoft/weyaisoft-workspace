"""An attention item's HTML mock as its own page on the tool server's loopback port (REQ-0018; Synapse_Overlay
panel.html's mock frame), served as the cameras serve a window's picture (cameras/stream.py). The tool server
(synapse_hud/service/server.py) hands every /attention path here before it asks for a token.

GET /attention/mock?i=<item id>&m=<media index>&k=<key>: the mock's HTML, only while its item is open. The key is an
HMAC of the item id and index under a secret this run made (Attention.mock_key), so only the page the window host drew
can name it, and the address dies when the item closes or the service restarts.

The page carries its own policy (POLICY): inline styles and data: images, nothing else: no script, no network, no
forms, no base, and sandboxed, so it has no origin and reaches neither the dock page nor this server. The dock page
frames it with an empty sandbox too, and its own policy admits frames only from 127.0.0.1 (pages/hud.html frame-src).

Every request must name this server's loopback host (Host 127.0.0.1:<port> or localhost:<port>) and any Origin must be
that host's; replies are never cached, and refusals are JSON {"error"} under the cameras' strict policy.
"""
from __future__ import annotations

import hmac
import json
import re
from urllib.parse import parse_qs, urlsplit

POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox"
REFUSAL_POLICY = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
ITEM = re.compile(r"[0-9a-f]{16}")
INDEX = re.compile(r"[0-9]{1,2}")
KEY = re.compile(r"[0-9a-f]{64}")


def owns(path):
    path = path.split("?", 1)[0]
    return path == "/attention" or path.startswith("/attention/")


class AttentionPages:
    """attention: Attention; port: the tool server's; emit(line): one dict per request answered."""

    owns = staticmethod(owns)

    def __init__(self, attention, port, emit=lambda line: None):
        self.attention, self.port, self.emit = attention, port, emit

    def serve(self, h):
        """Answer one request on the server's handler h."""
        parts = urlsplit(h.path)
        refused = self._refused(h.command, h.headers)
        if refused:
            return self._reply(h, 403, refused)
        if parts.path != "/attention/mock":
            return self._reply(h, 404, "no such page")
        q = parse_qs(parts.query)
        item_id, index, key = _one(q, "i"), _one(q, "m"), _one(q, "k")
        if not (ITEM.fullmatch(item_id) and INDEX.fullmatch(index) and KEY.fullmatch(key)):
            return self._reply(h, 403, "i, m and k name an attention item's mock")
        if not hmac.compare_digest(key, self.attention.mock_key(item_id, int(index))):
            return self._reply(h, 403, "not an attention item's mock")
        page = self.attention.mock_page(item_id, int(index))
        if page is None:
            return self._reply(h, 404, "that item is no longer open")
        self.emit({"path": "/attention/mock", "caller": None, "status": 200})
        h.send_response(200)
        for name, value in (("Content-Type", "text/html; charset=utf-8"), ("Content-Length", str(len(page))),
                            ("Cache-Control", "no-store"), ("Content-Security-Policy", POLICY),
                            ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer")):
            h.send_header(name, value)
        h.close_connection = True
        h.end_headers()
        h.wfile.write(page)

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

    def _reply(self, h, status, error):
        self.emit({"path": h.path.split("?", 1)[0][:40], "caller": None, "status": status})
        body = json.dumps({"error": error}).encode("utf-8")
        h.send_response(status)
        for name, value in (("Content-Type", "application/json"), ("Content-Length", str(len(body))),
                            ("Cache-Control", "no-store"), ("Content-Security-Policy", REFUSAL_POLICY),
                            ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer")):
            h.send_header(name, value)
        h.close_connection = True
        h.end_headers()
        h.wfile.write(body)


def _one(q, name):
    values = q.get(name) or [""]
    return values[0] if len(values) == 1 else ""
