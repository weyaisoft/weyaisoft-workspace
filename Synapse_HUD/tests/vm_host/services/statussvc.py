"""A small loopback service with a real UTCP manual for the Services proof (docs/evidence/services-full/): every request
needs its bearer token; its tools are status (its own status in host-status.v2, Synapse_Overlay's overlay-status.v2),
restart (it restarts itself: uptime from zero, a count kept), unload (what it has loaded is let go) and stop (it ends
itself); GET /status answers the same status. It writes what it was asked to its log, never the token.

The unit tests run it in-process (StatusService); in the VM it runs as a program:
    python statussvc.py PORT TOKEN_FILE LOG_FILE      (the token is read from TOKEN_FILE, never from the command line)
"""
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VARIABLE = "SVC_TOKEN"
LOADED = [{"gpu": "Test GPU", "model": "tiny-model", "vram_mb": 512}]
STATUS = {"type": "object", "additionalProperties": False, "required": ["state"],
          "properties": {"state": {"enum": ["ok", "degraded", "down"]}, "version": {"type": "string"},
                         "uptime_s": {"type": "number"}, "detail": {"type": "string"},
                         "loaded": {"type": "array", "items": {
                             "type": "object", "additionalProperties": False, "required": ["gpu", "model"],
                             "properties": {"gpu": {"type": "string"}, "model": {"type": "string"},
                                            "vram_mb": {"type": "integer"}}}}}}
DONE = {"type": "object", "properties": {"done": {"type": "string"}}}


class StatusService:
    def __init__(self, token, port=0, log=None, on_stop=None):
        self.token, self.log_path, self.on_stop = token, log, on_stop
        self.started, self.restarts, self.loaded = time.time(), 0, list(LOADED)
        self.calls = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _reply(self, code, body):
                data = json.dumps(body).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _allowed(self):
                ok = self.headers.get("Authorization") == f"Bearer {outer.token}"
                outer.note(f"{self.command} {self.path} token {'right' if ok else 'wrong or missing'}")
                if not ok:
                    self._reply(401, {"error": "a valid bearer token is needed"})
                return ok

            def do_GET(self):
                if not self._allowed():
                    return
                if self.path == "/utcp":
                    return self._reply(200, outer.manual())
                if self.path == "/status":
                    return self._reply(200, outer.status())
                self._reply(404, {"error": "no such path"})

            def do_POST(self):
                if not self._allowed():
                    return
                self.rfile.read(int(self.headers.get("Content-Length") or 0))
                tool = self.path.rsplit("/", 1)[-1]
                outer.calls.append(tool)
                if tool == "status":
                    return self._reply(200, outer.status())
                if tool == "restart":
                    outer.started, outer.restarts = time.time(), outer.restarts + 1
                    return self._reply(200, {"done": "restarted"})
                if tool == "unload":
                    outer.loaded = []
                    return self._reply(200, {"done": "unloaded"})
                if tool == "stop":
                    self._reply(200, {"done": "stopping"})
                    threading.Timer(0.3, outer.stop).start()
                    return None
                self._reply(404, {"error": "no such tool"})

        self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.port = self.server.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}"

    def note(self, line):
        if self.log_path:
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(f"{time.strftime('%H:%M:%S')} {line}\n")

    def status(self):
        detail = f"restarted {self.restarts} times" if self.restarts else "serving"
        return {"state": "ok", "version": "1.0.0", "uptime_s": round(time.time() - self.started),
                "loaded": self.loaded, "detail": detail}

    def manual(self):
        auth = {"auth_type": "api_key", "api_key": "Bearer ${" + VARIABLE + "}", "var_name": "Authorization",
                "location": "header"}

        def tool(name, does, outputs):
            return {"name": name, "description": does, "tags": ["test"], "inputs": {"type": "object", "properties": {}},
                    "outputs": outputs,
                    "tool_call_template": {"call_template_type": "http", "url": f"{self.url}/tools/{name}",
                                           "http_method": "POST", "content_type": "application/json", "auth": auth}}
        return {"utcp_version": "1.0.1", "manual_version": "1.0.0", "tools": [
            tool("status", "Its status (host-status.v2).", STATUS), tool("restart", "Restarts itself.", DONE),
            tool("unload", "Unloads what it has loaded.", DONE), tool("stop", "Ends itself.", DONE)]}

    def serve(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def stop(self):
        self.note("stop: ending")
        if self.on_stop is not None:
            self.on_stop()
        else:
            self.server.shutdown()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


if __name__ == "__main__":
    port, token_file, log = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    with open(token_file, encoding="utf-8") as f:
        token = f.read().strip()
    svc = StatusService(token, port, log, on_stop=lambda: os._exit(0))
    svc.note(f"listening on 127.0.0.1:{port}, pid {os.getpid()}")
    svc.server.serve_forever()
