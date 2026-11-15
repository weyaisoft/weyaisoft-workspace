"""The tool server (ARC-0007, REQ-0009, REQ-0052): HTTP on 127.0.0.1 only, from the standard library.

  GET  /utcp           the UTCP manual, generated from the tool records each time it is read: utcp_version,
                       manual_version (the config record's) and one tool per record, each with its input schema as the
                       tool's args (UTCP body_field "args"), its output schema, and an http call template: POST
                       /tools/<name>, auth api_key "Bearer ${SYNAPSE_HUD_TOKEN}" in the Authorization header. The same
                       shape as Synapse_Overlay's manual, so the stock utcp-http client and @utcp/mcp-bridge read it.
  POST /tools/<name>   one tool (tools.py); the JSON body is its args, the reply JSON.

A request carrying an Origin header (a web page) is refused with 403 before anything else, unless the config record's
allowed_origins names that page: such a page gets its preflight answered and the headers that let it read replies, and
still needs a token for every call. Every other request needs a valid bearer token (tokens.py); the caller it maps to
is who the call is for. Replies: 200 done, 202 waiting for the owner's Approve (ask_id), errors {error, detail} with error
"code: reason" (a stock utcp-http client shows only the first of error, message and detail) and never a token, a stack
trace or the request's body. emit() gets one line per request: the path, the caller, the status and an error's code.
"""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from synapse_hud.core.store import StoreError

from . import tokens
from .tools import Refused

HOST = "127.0.0.1"
CONFIG = "config.service"
UTCP_VERSION = "1.0.1"
TOKEN_VARIABLE = "SYNAPSE_HUD_TOKEN"
MAX_BODY = 1_000_000
MAX_DEPTH = 64
REQUEST_TIMEOUT_S = 10
PREFLIGHT_HEADERS = {"Access-Control-Allow-Methods": "GET, POST",
                     "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600"}


class ConfigError(StoreError):
    pass


def config(store):
    """The config record's fields (port, allowed_origins, manual_version); ConfigError when it is missing."""
    record = store.get(CONFIG)
    if record is None or record["kind"] != "config":
        raise ConfigError(f"there is no config record {CONFIG}")
    return record["fields"]


def _error(code, detail):
    return {"error": f"{code}: {detail}", "detail": detail}


def _depth(value):
    deepest, stack = 0, [(value, 1)]
    while stack:
        node, level = stack.pop()
        if isinstance(node, (dict, list)):
            deepest = max(deepest, level)
            stack.extend((child, level + 1) for child in (node.values() if isinstance(node, dict) else node))
    return deepest


class ToolServer:
    def __init__(self, store, tools, port=None, emit=lambda line: None):
        self.store, self.tools, self.emit = store, tools, emit
        self.server = ThreadingHTTPServer((HOST, config(store)["port"] if port is None else port), _Handler)
        self.server.daemon_threads = True
        self.server.service = self
        self.port = self.server.server_address[1]
        self.base_url = f"http://{HOST}:{self.port}"
        self.thread = None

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

    def manual(self):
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
                                                 "body_field": "args", "auth": auth}})
        return {"utcp_version": UTCP_VERSION, "manual_version": config(self.store)["manual_version"], "tools": tools}

    def handle(self, method, path, headers, read_body):
        """(HTTP status, reply or None, caller or None) for one request."""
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
        if path == "/utcp":
            return (200, self.manual(), caller) if method == "GET" else (405, _error("get_only", "GET /utcp"), caller)
        name = path[len("/tools/"):]
        if method != "POST":
            return 405, _error("post_only", f"POST /tools/{name[:64]}"), caller
        try:
            length = int(headers.get("Content-Length") or "0")
        except ValueError:
            return 400, _error("bad_length", "Content-Length must be a whole number"), caller
        if not 0 <= length <= MAX_BODY:
            return 413, _error("too_large", f"the body is at most {MAX_BODY} bytes"), caller
        try:
            args = json.loads(read_body(length).decode("utf-8")) if length else {}
        except (UnicodeDecodeError, ValueError, RecursionError):
            return 400, _error("malformed_json", "the body must be a JSON object in UTF-8"), caller
        if not isinstance(args, dict):
            return 400, _error("malformed_json", "the body must be a JSON object"), caller
        if _depth(args) > MAX_DEPTH:
            return 400, _error("malformed_json", f"the body nests deeper than {MAX_DEPTH} levels"), caller
        try:
            reply = self.tools.call(caller, name, args)
        except Refused as e:
            return e.status, _error(e.code, e.detail), caller
        except Exception as e:  # noqa: BLE001 - reported by type only: no stack trace, nothing the caller sent.
            return 500, _error("internal", type(e).__name__), caller
        return (202 if reply.get("answer") == "ask" else 200), reply, caller


class _Handler(BaseHTTPRequestHandler):
    server_version = "SynapseHUD"
    sys_version = ""
    timeout = REQUEST_TIMEOUT_S  # A client that stops sending is dropped instead of holding its thread for good.

    def log_message(self, *_):
        pass  # emit() gets its own lines, with no headers or inputs.

    def _serve(self):
        service = self.server.service
        status, reply, caller = service.handle(self.command, self.path, self.headers, self.rfile.read)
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
