"""VM only (docs/evidence/monitor-parity): a stand-in for T3's loopback API, so both programs' T3 cards have threads
to show in a VM that has no T3. It writes %USERPROFILE%\\.t3\\userdata\\server-runtime.json as T3 does, then answers
GET /api/orchestration/shell on 127.0.0.1 with three fixed threads, only with the read token in tokfile (made in the
guest by seal.py; never printed). Anything else: 401 or 404.

Run hidden in the guest: pythonw t3stand.py C:/hud/t3tok.txt
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

PORT = 3773
TOKEN = Path(sys.argv[1]).read_text(encoding="utf-8").strip()
NOW = datetime.now(timezone.utc)


def ago(**kw):
    return (NOW - timedelta(**kw)).isoformat().replace("+00:00", "Z")


home = Path(os.environ["USERPROFILE"]) / ".t3" / "userdata"
home.mkdir(parents=True, exist_ok=True)
(home / "server-runtime.json").write_text(json.dumps({"host": "127.0.0.1", "port": PORT, "pid": os.getpid(),
                                                      "serverVersion": "0.0.24-vm", "startedAt": ago(hours=2)}),
                                          encoding="utf-8")
SHELL = {
    "projects": [{"id": "p1", "title": "Synapse_HUD"}, {"id": "p2", "title": "Evo_Auth"},
                 {"id": "p3", "title": "Old", "archivedAt": ago(days=3)}],
    "threads": [
        {"id": "th-build", "title": "Build the monitor parity", "status": "running", "projectId": "p1",
         "providerInstanceId": "claudeAgent", "updatedAt": ago(minutes=3)},
        {"id": "th-review", "title": "Review PR 293", "status": "idle", "projectId": "p1",
         "providerInstanceId": "codex", "pendingRuntimeRequest": {"blocking": True}, "updatedAt": ago(minutes=9)},
        {"id": "th-release", "title": "Release 0.1.0", "status": "idle", "projectId": "p2",
         "providerInstanceId": "claudeAgent", "lastError": "usage limit reached",
         "usageLimitResetAt": (NOW + timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
         "updatedAt": ago(minutes=40)},
    ],
}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/api/orchestration/shell":
            return self._send(404, {"error": "not found"})
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            return self._send(401, {"error": "unauthorized"})
        self._send(200, SHELL)

    def _send(self, code, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
