"""The screen pages over the tool server's own loopback port, ported from Synapse_Overlay's screens/pages.py. The tool
server (synapse_hud/service/server.py) hands every /screen path here before it asks for a token.

GET /screen, /screen/screen.js and /screen/screen.css are fixed files (nothing in a request names a file). GET
/screen/state and /screen/explanation take the serial and page token as s and t. POST /screen/act takes a JSON object
{s, t, action, ...}, application/json, at most MAX_BODY bytes. Every request must name this server's loopback host
(Host localhost:<port> or 127.0.0.1:<port>, so a page on another name cannot reach it through the browser) and any
Origin must be the page's own. Replies are never cached, carry a content security policy that allows only this
origin's own script, style, images and requests, and refusals are JSON {"error"}. Feed travels with the state poll.
Quiz result reads use the state's opaque references. /screen/quiz, /screen/quiz/act and the Deck's /screen/act
feed_clear additionally require a separate owner proof delivered to the approved ADB device. Quiz service calls are
separate from the ordinary state poll.

Away from home (issue 335): service/remote.py serves these same pages on this PC's tailnet address with remote set:
the Host must be that address and port, and s/t a paired screen's device token (Screens.check_remote), never the
loopback page token. There only, while Answer from your phone is on: GET /screen/attention/media?s&t&i=<item>&m=<n>
gives an open item's image, and POST /screen/attention/answer {s, t, id, action answer|dismiss, n, comment} answers it
as the owner from that screen (Screens.answer_remote); off, both are refused and the state carries no body.
"""
from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from ..feed_views import PAGES as VIEWS
from ..feed_views import served
from .screens import Refused

PAGE = Path(__file__).resolve().parents[2] / "pages"
FILES = {"/screen": (PAGE / "screen.html", "text/html; charset=utf-8"),
         "/screen/screen.js": (PAGE / "screen.js", "text/javascript; charset=utf-8"),
         "/screen/screen.css": (PAGE / "screen.css", "text/css; charset=utf-8")}
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
MAX_BODY = 4096
VIEW_TYPES = {"html": "text/html; charset=utf-8", "css": "text/css; charset=utf-8"}


def owns(path):
    path = path.split("?", 1)[0]
    return path == "/screen" or path.startswith("/screen/")


def _json(status, reply):
    return status, json.dumps(reply, ensure_ascii=False).encode("utf-8"), "application/json"


class ScreenPages:
    """screens: Screens; port: the tool server's; emit(line): one dict per refusal. remote: for the tailnet listener
    (remote.py, issue 335), a callable giving this PC's tailnet "address:port" now: the Host must be that one and the
    token the screen's device token (Screens.check_remote), never its loopback page token."""

    owns = staticmethod(owns)

    def __init__(self, screens, port, emit=lambda line: None, remote=None):
        self.screens, self.port, self.emit, self.remote = screens, port, emit, remote

    def _own(self):
        if self.remote is not None:
            host = self.remote()
            return {host} if host else set()
        return {f"localhost:{self.port}", f"127.0.0.1:{self.port}"}

    def _check(self, serial, token):
        return (self.screens.check_remote if self.remote is not None else self.screens.check)(serial, token)

    def serve(self, h, timeout=None):
        """Answer one request on the server's handler h."""
        status, body, ctype = self.handle(h.command, h.path, h.headers, h.rfile.read)
        if status >= 400:  # Polls are not logged: one a second from each screen.
            self.emit({"path": h.path.split("?", 1)[0][:40], "caller": None, "status": status})
        h.send_response(status)
        for name, value in (("Content-Type", ctype), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                            ("Content-Security-Policy", CSP), ("X-Content-Type-Options", "nosniff"),
                            ("Referrer-Policy", "no-referrer")):
            h.send_header(name, value)
        h.end_headers()
        h.wfile.write(body)

    def handle(self, method, path, headers, read_body):
        """(status, body bytes, content type) for one /screen request."""
        parts = urlsplit(path)
        own = self._own()
        if (headers.get("Host") or "").lower() not in own:
            return _json(403, {"error": "this page is served only to localhost" if self.remote is None
                               else "this page is served only to this PC's tailnet address"})
        origin = headers.get("Origin")
        if origin is not None and origin not in {f"http://{h}" for h in own}:
            return _json(403, {"error": "requests from another page are refused"})
        if parts.path in FILES:
            if method != "GET":
                return _json(405, {"error": "GET only"})
            file, ctype = FILES[parts.path]
            return 200, file.read_bytes(), ctype
        if parts.path.startswith("/screen/views/"):  # A view style's template or stylesheet, as config.feed lists.
            if method != "GET":
                return _json(405, {"error": "GET only"})
            name = parts.path[len("/screen/views/"):]
            if name not in served(self.screens.store) or not (VIEWS / name).is_file():
                return _json(404, {"error": "no such page"})
            return 200, (VIEWS / name).read_bytes(), VIEW_TYPES[name.rsplit(".", 1)[1]]
        if parts.path == "/screen/entry":  # Full text: one entry this screen's Feed shows, whole.
            if method != "GET":
                return _json(405, {"error": "GET only"})
            q = parse_qs(parts.query)
            serial = self._check((q.get("s") or [""])[0], (q.get("t") or [""])[0])
            if serial is None:
                return _json(403, {"error": "not a screen's page"})
            try:
                return _json(200, self.screens.entry(serial, (q.get("id") or [""])[0]))
            except Refused as e:
                return _json(e.status, {"error": str(e)})
        if parts.path in ("/screen/state", "/screen/explanation", "/screen/quiz"):
            if method != "GET":
                return _json(405, {"error": "GET only"})
            q = parse_qs(parts.query)
            serial = self._check((q.get("s") or [""])[0], (q.get("t") or [""])[0])
            if serial is None:
                return _json(403, {"error": "not a screen's page"})
            proof = headers.get("X-Synapse-Quiz-Owner")
            if parts.path != "/screen/state":
                view = (q.get("view") or ["explanation"])[0]
                try:
                    if parts.path == "/screen/explanation" and view in ("explanation", "feed"):
                        return _json(200, self.screens.explanation(serial, (q.get("ref") or [""])[0], view))
                    if parts.path == "/screen/quiz" and view in ("deck", "explanation"):
                        return _json(200, self.screens.quiz(serial, proof, view))
                    return _json(400, {"error": "invalid quiz view"})
                except Refused as e:
                    return _json(e.status, {"error": str(e)})
            self.screens.polled(serial)
            feed_version = (q.get("feed") or [None])[0]
            return _json(200, self.screens.state(serial, feed_version=feed_version, owner_proof=proof,
                                                 remote=self.remote is not None))
        if parts.path == "/screen/attention/media" and self.remote is not None:
            if method != "GET":
                return _json(405, {"error": "GET only"})
            q = parse_qs(parts.query)
            serial = self._check((q.get("s") or [""])[0], (q.get("t") or [""])[0])
            if serial is None:
                return _json(403, {"error": "not a screen's page"})
            index = (q.get("m") or [""])[0]
            try:
                data, ctype = self.screens.media_remote(serial, (q.get("i") or [""])[0],
                                                        int(index) if index.isdigit() and len(index) < 4 else None)
            except Refused as e:
                return _json(e.status, {"error": str(e)})
            return 200, data, ctype
        if parts.path == "/screen/attention/answer" and self.remote is not None:
            return self._act(method, headers, read_body, answer=True)
        if parts.path in ("/screen/act", "/screen/quiz/act"):
            return self._act(method, headers, read_body, quiz=parts.path == "/screen/quiz/act")
        return _json(404, {"error": "no such page"})

    def _act(self, method, headers, read_body, quiz=False, answer=False):
        if method != "POST":
            return _json(405, {"error": "POST only"})
        if (headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            return _json(415, {"error": "the body must be application/json"})
        try:
            length = int(headers.get("Content-Length") or "0")
        except ValueError:
            return _json(400, {"error": "Content-Length must be a whole number"})
        if not 0 < length <= MAX_BODY:
            return _json(413, {"error": f"the body is 1 to {MAX_BODY} bytes"})
        try:
            body = json.loads(read_body(length).decode("utf-8"))
        except (UnicodeDecodeError, ValueError, RecursionError):
            return _json(400, {"error": "the body must be a JSON object"})
        if not isinstance(body, dict):
            return _json(400, {"error": "the body must be a JSON object"})
        serial = self._check(body.get("s"), body.get("t"))
        if serial is None:
            return _json(403, {"error": "not a screen's page"})
        try:
            if answer:  # Over Tailscale only, with the device token (issue 335).
                return _json(200, self.screens.answer_remote(serial, body))
            if quiz:
                action = {key: value for key, value in body.items() if key not in ("s", "t")}
                view = "explanation" if action.get("action") == "mode" else "deck"
                result = self.screens.quiz(serial, headers.get("X-Synapse-Quiz-Owner"), view, action)
                return _json(202 if action.get("action") != "mode" else 200, result)
            return _json(200, self.screens.act(serial, body, owner_proof=headers.get("X-Synapse-Quiz-Owner"),
                                               remote=self.remote is not None))
        except Refused as e:
            return _json(e.status, {"error": str(e)})


class Routes:
    """Several page servers on the tool server's one hook (server.pages): the first that owns a path serves it."""

    def __init__(self, *servers):
        self.servers = [s for s in servers if s is not None]

    def owns(self, path):
        return any(s.owns(path) for s in self.servers)

    def serve(self, h, timeout):
        next(s for s in self.servers if s.owns(h.path)).serve(h, timeout)
