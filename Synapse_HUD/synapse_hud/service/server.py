"""The tool server (ARC-0007, REQ-0009, REQ-0052): HTTP on 127.0.0.1 only, from the standard library.

  GET  /utcp           the UTCP manual, generated from the tool records each time it is read: utcp_version,
                       manual_version (the config record's) and one tool per record, each with its input schema as the
                       tool's args (UTCP body_field "args"), its output schema, and an http call template: POST
                       /tools/<name>, auth api_key "Bearer ${SYNAPSE_HUD_TOKEN}" in the Authorization header. The same
                       shape as Synapse_Overlay's manual, so the stock utcp-http client and @utcp/mcp-bridge read it.
  POST /tools/<name>   one tool (tools.py); the JSON body is its args, the reply JSON.
  GET  /camera/stream  a camera window's picture (synapse_hud/core/cameras/stream.py), named by a key only this run's
                       window host knows, so it needs no token; its own Host and Origin checks.
  GET  /attention/mock an attention item's HTML mock as its own page (synapse_hud/core/attention_pages.py), named by a
                       key only this run's window host knows, while the item is open; its own strict policy, sandboxed,
                       and the cameras' Host and Origin checks.

An agent connected through the bridge (bridge/start.mjs) sends X-Synapse-Identity on GET /utcp (providers.py checks
it, 400 bad_identity otherwise); the manual then gives every tool's call template that checked identity as a header,
so its calls carry it, and a call that answers ask is handed to the providers for answer-back when the owner answers.
Every tool call is handed the checked identity and the SHA-256 of the token it used (attention_post keeps them with
the item, so the owner's answer line goes back to that thread).

A request whose Host header is not this server's own loopback address (127.0.0.1:<port> or localhost:<port>) is refused
with 403 first, so a web page that rebinds a name of its own to 127.0.0.1 reaches nothing. A request carrying an Origin
header (a web page) is refused with 403 before anything else, unless the config record's
allowed_origins names that page: such a page gets its preflight answered and the headers that let it read replies, and
still needs a token for every call. Every other request needs a valid bearer token (tokens.py); the caller it maps to
is who the call is for. Replies: 200 done, 202 waiting for the owner's Approve (ask_id), errors {error, detail} with error
"code: reason" (a stock utcp-http client shows only the first of error, message and detail) and never a token, a stack
trace or the request's body. emit() gets one line per request: the path, the caller, the status and an error's code.

The limits are the config record's: max_body (bytes), max_depth (JSON nesting), request_timeout_s (the longest wait for
any one read) and request_deadline_s (the whole request, line, headers and body, must arrive within it from the
connection, so a client that sends a byte at a time cannot hold a thread).
"""
from __future__ import annotations

import io
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from synapse_hud.core.store import StoreError

from . import tokens
from .providers import HEADER as IDENTITY_HEADER
from .providers import IdentityError
from .tools import Refused

HOST = "127.0.0.1"
CONFIG = "config.service"
UTCP_VERSION = "1.0.1"
TOKEN_VARIABLE = "SYNAPSE_HUD_TOKEN"
PREFLIGHT_HEADERS = {"Access-Control-Allow-Methods": "GET, POST",
                     "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600"}


class ConfigError(StoreError):
    pass


def config(store):
    """The config record's fields (port, allowed_origins, manual_version and the limits); ConfigError when it is
    missing."""
    record = store.get(CONFIG)
    if record is None or record["kind"] != "config":
        raise ConfigError(f"there is no config record {CONFIG}")
    return record["fields"]


def _error(code, detail):
    return {"error": f"{code}: {detail}", "detail": detail}


def _not_json(name):
    """NaN, Infinity and -Infinity are not JSON; Python's reader takes them, and NaN passes every minimum and maximum
    in a tool's schema (a NaN wait never ends)."""
    raise ValueError(f"{name} is not JSON")


class _Deadline:
    """The connection as the request reader sees it: each read waits at most the time left before the deadline (and
    never longer than the timeout), so the whole request must arrive in time however slowly it drips."""

    def __init__(self, sock, timeout, deadline):
        self.sock, self.timeout, self.deadline = sock, timeout, deadline

    def recv_into(self, buffer, *args):
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError("the request did not arrive in time")
        self.sock.settimeout(min(self.timeout, left))
        return self.sock.recv_into(buffer, *args)

    def _decref_socketios(self):
        pass  # The server closes the real socket.

    def __getattr__(self, name):
        return getattr(self.sock, name)


def _depth(value):
    deepest, stack = 0, [(value, 1)]
    while stack:
        node, level = stack.pop()
        if isinstance(node, (dict, list)):
            deepest = max(deepest, level)
            stack.extend((child, level + 1) for child in (node.values() if isinstance(node, dict) else node))
    return deepest


class ToolServer:
    def __init__(self, store, tools, port=None, emit=lambda line: None, providers=None):
        self.store, self.tools, self.emit, self.providers = store, tools, emit, providers
        self.server = ThreadingHTTPServer((HOST, config(store)["port"] if port is None else port), _Handler)
        self.server.daemon_threads = True
        self.server.service = self
        self.port = self.server.server_address[1]
        self.base_url = f"http://{HOST}:{self.port}"
        self.thread = None
        self.pages = None  # GET /camera/...: a camera window's picture (cameras/stream.py CameraPages), set by build().
        self.mocks = None  # GET /attention/mock: an attention item's HTML mock (core/attention_pages.py), set by build().

    def start(self):
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True, name="hud-tool-server")
        self.thread.start()
        return self

    def close(self):
        if self.thread is not None:
            self.server.shutdown()
            self.thread.join(5)
        self.server.server_close()

    def allowed_origins(self):
        return set(config(self.store)["allowed_origins"])

    def manual(self, identity=None):
        auth = {"auth_type": "api_key", "api_key": "Bearer ${" + TOKEN_VARIABLE + "}", "var_name": "Authorization",
                "location": "header"}
        tools = []
        for name, record in self.tools.records().items():
            f = record["fields"]
            tools.append({"name": name, "description": record["description"], "tags": [f["permission"]],
                          "inputs": {"type": "object", "properties": {"args": f["input_schema"]}, "required": ["args"]},
                          "outputs": f["output_schema"],
                          "tool_call_template": {"call_template_type": "http", "url": f"{self.base_url}/tools/{name}",
                                                 "http_method": "POST", "content_type": "application/json",
                                                 "body_field": "args", "auth": auth,
                                                 **({"headers": {IDENTITY_HEADER: identity["header"]}}
                                                    if identity else {})}})
        return {"utcp_version": UTCP_VERSION, "manual_version": config(self.store)["manual_version"], "tools": tools}

    def handle(self, method, path, headers, read_body):
        """(HTTP status, reply or None, caller or None) for one request."""
        settings = config(self.store)
        host = (headers.get("Host") or "").lower()
        if host not in (f"{HOST}:{self.port}", f"localhost:{self.port}"):
            return 403, _error("host_refused", "the Host header must be this server's own loopback address"), None
        path = path.split("?", 1)[0]
        if path != "/utcp" and not path.startswith("/tools/"):
            return 404, _error("not_found", "the paths are GET /utcp and POST /tools/<name>"), None
        origin = headers.get("Origin")  # Browsers send Origin; agents do not.
        if origin is not None and origin not in self.allowed_origins():
            return 403, _error("origin_refused", "requests from a web page are refused unless the owner allows it"), None
        if method == "OPTIONS":
            if origin is None:
                return 405, _error("not_preflight", "OPTIONS is a browser's preflight and needs an Origin"), None
            return 204, None, None
        caller = tokens.caller_for(self.store, headers.get("Authorization"))
        if caller is None:
            return 401, _error("bad_token", "a valid bearer token is needed"), None
        identity = None
        if self.providers is not None and headers.get(IDENTITY_HEADER) is not None:
            try:
                identity = self.providers.identify(headers.get(IDENTITY_HEADER))
            except IdentityError as e:
                return 400, _error("bad_identity", str(e)), caller
        if path == "/utcp":
            if method != "GET":
                return 405, _error("get_only", "GET /utcp"), caller
            return 200, self.manual(identity), caller
        name = path[len("/tools/"):]
        if method != "POST":
            return 405, _error("post_only", f"POST /tools/{name[:64]}"), caller
        try:
            length = int(headers.get("Content-Length") or "0")
        except ValueError:
            return 400, _error("bad_length", "Content-Length must be a whole number"), caller
        if not 0 <= length <= settings["max_body"]:
            return 413, _error("too_large", f"the body is at most {settings['max_body']} bytes"), caller
        try:
            raw = read_body(length)
        except (TimeoutError, OSError):
            return 408, _error("timeout", "the request did not arrive in time"), caller
        try:
            args = json.loads(raw.decode("utf-8"), parse_constant=_not_json) if length else {}
        except (UnicodeDecodeError, ValueError, RecursionError):
            return 400, _error("malformed_json", "the body must be a JSON object in UTF-8"), caller
        if not isinstance(args, dict):
            return 400, _error("malformed_json", "the body must be a JSON object"), caller
        if _depth(args) > settings["max_depth"]:
            return 400, _error("malformed_json", f"the body nests deeper than {settings['max_depth']} levels"), caller
        made_with = tokens.digest(headers["Authorization"][len("Bearer "):])  # The token caller_for verified.
        try:
            reply = self.tools.call(caller, name, args, identity=identity, token=made_with)
        except Refused as e:
            return e.status, _error(e.code, e.detail), caller
        except Exception as e:  # noqa: BLE001 - reported by type only: no stack trace, nothing the caller sent.
            return 500, _error("internal", type(e).__name__), caller
        if reply.get("answer") == "ask" and identity is not None:
            self.providers.asked(reply["ask_id"], caller, identity, made_with)
        return (202 if reply.get("answer") == "ask" else 200), reply, caller


class _Handler(BaseHTTPRequestHandler):
    server_version = "SynapseHUD"
    sys_version = ""

    def setup(self):
        """Every read of the request waits at most request_timeout_s and all of it must arrive within
        request_deadline_s of the connection (the config record's)."""
        settings = config(self.server.service.store)
        self.timeout = settings["request_timeout_s"]
        super().setup()
        self.rfile.close()
        deadline = time.monotonic() + settings["request_deadline_s"]
        self.rfile = io.BufferedReader(socket.SocketIO(_Deadline(self.connection, self.timeout, deadline), "rb"))

    def log_message(self, *_):
        pass  # emit() gets its own lines, with no headers or inputs.

    def _serve(self):
        service = self.server.service
        if service.pages is not None and service.pages.owns(self.path):  # A camera window's picture (cameras/stream.py).
            service.pages.serve(self, self.timeout)
            return
        if service.mocks is not None and service.mocks.owns(self.path):  # An HTML mock (core/attention_pages.py).
            service.mocks.serve(self)
            return
        status, reply, caller = service.handle(self.command, self.path, self.headers, self.rfile.read)
        self.connection.settimeout(self.timeout)  # The reply gets the whole timeout, whatever the deadline left.
        service.emit({"path": self.path.split("?", 1)[0][:80], "caller": caller, "status": status,
                      **({"error": reply["error"].split(":", 1)[0]} if reply and status >= 400 else {})})
        body = b"" if reply is None else json.dumps(reply, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        if reply is not None:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        origin = self.headers.get("Origin")
        if origin is not None and origin in service.allowed_origins():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            if self.command == "OPTIONS":
                for header, value in PREFLIGHT_HEADERS.items():
                    self.send_header(header, value)
        self.close_connection = True
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = _serve
