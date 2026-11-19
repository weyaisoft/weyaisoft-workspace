"""Away from home over Tailscale (issue 335; the owner, 19 November 2026): the HUD's second listener, on this PC's tailnet
address only, for the screens paired as Away from home.

Where it answers: the address this PC has in the screen list's screens_remote network (Tailscale's 100.64.0.0/10) on
one of its interfaces (Tailscale's adapter), found at run time every look_s, at the tool server's port. Never
0.0.0.0, loopback (the tool server's own), a home (RFC 1918) network or anything outside that range: bind() refuses
them whatever the data says. While Tailscale has no address here nothing listens; when the address goes or changes the
listener goes or moves with it.

What it answers: only the screen pages (core/screens/pages.py, in its remote mode: the Host must be this tailnet
address and port, any Origin that page's own, and s/t the screen's device token, Screens.check_remote) and Synapse
Screen's two calls for items sent to phone:

  GET  /phone/notices?s=<serial>&t=<device token>  the open items escalated to that screen and not yet taken
       ({id, from, title, urgency, text}: never the body or media), held open up to wait_s while there is none; with
       wait_s, retry_s and the notification's words.
  POST /phone/taken {s, t, ids}                     the app has shown these; they are not given again.

Everything else, the agents' /utcp and /tools/ above all, the cameras' and the HTML mocks' pages, is 404 here: those
stay on the loopback tool server (server.py, whose Host check still accepts only 127.0.0.1 and localhost). A request
with a Host other than this tailnet address and port is refused 403 first, so another name rebound to it reaches
nothing; one carrying an Origin is refused on /phone/ (the app sends none). Every refused request costs no wait: the
token is checked before anything is held open. Unpaired devices, other tailnet devices and a revoked token get 403.

The loop (every look_s) also sends due items to phone (Attention.escalate with Screens.paired). Replies are never
cached; refusals are JSON {"error"}; emit() gets one line per refusal (the path, never the query or a token).
"""
from __future__ import annotations

import io
import ipaddress
import json
import re
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import psutil

from synapse_hud.core.screens.adb import HOME_NETWORKS
from synapse_hud.core.screens.pages import ScreenPages

from .server import _Deadline, config

MAX_BODY = 4096
MAX_IDS = 50  # One reply's notices are the open items sent to one screen; a guard on what the app sends back.
ITEM_ID = re.compile(r"[0-9a-f]{16}")


def tailnet_ip(rules, addrs=psutil.net_if_addrs, stats=psutil.net_if_stats):
    """This PC's IPv4 address in rules["network"] on an interface named in rules["interfaces"] that is up, or None."""
    network = ipaddress.ip_network(rules["network"])
    names, up = set(rules["interfaces"]), stats()
    for name, found in sorted(addrs().items()):
        if name not in names or not (up.get(name) and up[name].isup):
            continue
        for a in found:
            if a.family == socket.AF_INET and bindable(a.address, network):
                return a.address
    return None


def bindable(ip, network):
    """Whether ip may be listened on: inside network, and never unspecified, loopback, link-local, multicast or a home
    network, whatever network says."""
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return (address.version == 4 and address in network and not address.is_unspecified and not address.is_loopback
            and not address.is_link_local and not address.is_multicast
            and not any(address in home for home in HOME_NETWORKS))


def _json(status, reply):
    return status, json.dumps(reply, ensure_ascii=False).encode("utf-8"), "application/json"


class RemoteServer:
    """store; screens: Screens (rows, check_remote, paired, page words); attention: Attention; port: the tool server's.
    find(rules) and listen((ip, port)): stand-ins for tests (the interfaces, the socket)."""

    def __init__(self, store, screens, attention, port, emit=lambda line: None, find=tailnet_ip, listen=None):
        self.store, self.screens, self.attention, self.port, self.emit = store, screens, attention, port, emit
        self.find, self.listen = find, listen or self._listen
        self.ip = None
        self.server = self.thread = self.loop = None
        self.lock = threading.Lock()
        self.stopping = threading.Event()
        self.said = None
        self.pages = ScreenPages(screens, port, emit=emit, remote=self.host)

    def rules(self):
        """screens_remote as the screen list has it (else as its kind ships it)."""
        node = self.screens.holder()
        if node is not None:
            return self.screens.tree.settings(node["id"])["values"]["screens_remote"]
        return self.store.kinds.by_name["screen_list"]["fields"]["default_settings"]["screens_remote"]

    def host(self):
        """"<tailnet address>:<port>" while listening there, else None."""
        ip = self.ip
        return f"{ip}:{self.port}" if ip else None

    # Listening --------------------------------------------------------------------------------------------------------
    def _listen(self, address):
        server = _Server(address, _Handler)
        server.daemon_threads = True
        return server

    def bind(self, ip):
        """Listen on ip at the tool server's port (closing any other address first); refused unless bindable."""
        rules = self.rules()
        if ip is not None and not bindable(ip, ipaddress.ip_network(rules["network"])):
            raise ValueError("the HUD answers only on this PC's tailnet address")
        with self.lock:
            if ip == self.ip:
                return
            self._unbind()
            if ip is None:
                return
            server = self.listen((ip, self.port))
            server.remote = self
            self.server, self.ip = server, ip
            self.thread = threading.Thread(target=server.serve_forever, daemon=True, name="hud-remote-server")
            self.thread.start()
        self.emit({"remote": "answering on this PC's tailnet address", "host": self.host()})

    def _unbind(self):
        server, thread, self.server, self.thread, gone = self.server, self.thread, None, None, self.ip
        self.ip = None
        if server is not None:
            server.shutdown()
            if thread is not None:
                thread.join(5)
            server.server_close()
            self.emit({"remote": "stopped answering on the tailnet address", "was": f"{gone}:{self.port}"})

    def step(self):
        """One pass: the tailnet address looked for (listening there, moving or stopping with it), then items due sent
        to phone."""
        try:
            self.bind(self.find(self.rules()))
            self.said = None
        except (OSError, ValueError) as e:
            reason = f"{type(e).__name__}: {e}"[:200]
            if reason != self.said:
                self.said = reason
                self.emit({"remote": "not answering on the tailnet address", "reason": reason})
        self.attention.escalate(paired=self.screens.paired)

    def start(self):
        self.loop = threading.Thread(target=self._run, daemon=True, name="hud-remote")
        self.loop.start()
        return self

    def _run(self):
        while not self.stopping.is_set():
            try:
                self.step()
            except Exception as e:  # noqa: BLE001 - said once; the next pass tries again.
                reason = f"{type(e).__name__}"
                if reason != self.said:
                    self.said = reason
                    self.emit({"remote": "step failed", "reason": reason})
            self.stopping.wait(self.rules()["look_s"])

    def close(self):
        self.stopping.set()
        with self.attention.changed:
            self.attention.changed.notify_all()  # A notices ask held open ends now.
        if self.loop is not None:
            self.loop.join(10)
        with self.lock:
            self._unbind()

    # Requests ---------------------------------------------------------------------------------------------------------
    def handle(self, method, path, headers, read_body):
        """(status, body, content type) for a /phone request."""
        own = self.host()
        if own is None or (headers.get("Host") or "").lower() != own:
            return _json(403, {"error": "answered only on this PC's tailnet address"})
        if headers.get("Origin") is not None:
            return _json(403, {"error": "requests from a web page are refused"})
        parts = urlsplit(path)
        if parts.path == "/phone/notices":
            if method != "GET":
                return _json(405, {"error": "GET only"})
            q = parse_qs(parts.query)
            serial = self.screens.check_remote((q.get("s") or [""])[0], (q.get("t") or [""])[0])
            if serial is None:
                return _json(403, {"error": "not a paired screen"})
            return _json(200, self.notices(serial))
        if parts.path == "/phone/taken":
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
            except (UnicodeDecodeError, ValueError, RecursionError, OSError):
                return _json(400, {"error": "the body must be a JSON object"})
            if not isinstance(body, dict):
                return _json(400, {"error": "the body must be a JSON object"})
            serial = self.screens.check_remote(body.get("s"), body.get("t"))
            if serial is None:
                return _json(403, {"error": "not a paired screen"})
            ids = body.get("ids")
            if not (isinstance(ids, list) and len(ids) <= MAX_IDS
                    and all(isinstance(i, str) and ITEM_ID.fullmatch(i) for i in ids)):
                return _json(400, {"error": f"ids is a list of at most {MAX_IDS} item ids"})
            return _json(200, {"taken": self.attention.notices_taken(serial, ids)})
        return _json(404, {"error": "no such page"})

    def notices(self, serial):
        """The items sent to serial and not yet taken, waiting up to wait_s for one while there is none."""
        rules = self.rules()
        end = time.monotonic() + rules["wait_s"]
        while True:
            found = self.attention.notices(serial)
            left = end - time.monotonic()
            if found or left <= 0 or self.stopping.is_set() or not self.screens.paired(serial):
                break
            with self.attention.changed:  # Woken by any store change; never held while the store is read.
                self.attention.changed.wait(min(left, 1.0))
        words = self.screens.page_words()
        notices = [{**n, "text": words.get("notice_text", "{from}").replace("{from}", n["from"]).replace(
            "{urgency}", words.get(f"urgency_{n['urgency']}", n["urgency"]))} for n in found]
        return {"notices": notices, "wait_s": rules["wait_s"], "retry_s": rules["retry_s"],
                "words": {"channel": words.get("notice_channel", ""), "listening": words.get("notice_listening", "")}}


class _Server(ThreadingHTTPServer):
    allow_reuse_address = False  # Never share the address with another listener (Windows' SO_REUSEADDR would).


class _Handler(BaseHTTPRequestHandler):
    server_version = "SynapseHUD"
    sys_version = ""

    def setup(self):
        """As the tool server's: each read waits at most request_timeout_s, and the whole request must arrive within
        request_deadline_s of the connection (the config record's)."""
        settings = config(self.server.remote.store)
        self.timeout = settings["request_timeout_s"]
        super().setup()
        self.rfile.close()
        deadline = time.monotonic() + settings["request_deadline_s"]
        self.rfile = io.BufferedReader(socket.SocketIO(_Deadline(self.connection, self.timeout, deadline), "rb"))

    def log_message(self, *_):
        pass  # emit() gets its own lines, with no query, headers or inputs.

    def _serve(self):
        remote = self.server.remote
        if remote.pages.owns(self.path):
            remote.pages.serve(self, self.timeout)
            return
        status, body, ctype = remote.handle(self.command, self.path, self.headers, self.rfile.read)
        if status >= 400:
            remote.emit({"path": self.path.split("?", 1)[0][:40], "caller": None, "status": status})
        self.connection.settimeout(self.timeout)
        self.send_response(status)
        for name, value in (("Content-Type", ctype), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                            ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer")):
            self.send_header(name, value)
        self.close_connection = True
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = _serve
