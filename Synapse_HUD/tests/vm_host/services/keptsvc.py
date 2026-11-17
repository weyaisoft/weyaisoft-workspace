"""VM only: a stand-in keeping service for the kept items proof (docs/evidence/capture-modes/, PR 293). It answers
kept_list and kept_delete (data/schemas/kept.v1.schema.json) from a list held in memory: it captures nothing and keeps
nothing real, and its items are made-up names. Loopback only, no token.

    python keptsvc.py PORT LOG_FILE           serve (in the fork, started hidden with pythonw)
    python keptsvc.py seed ZIP PORT           add its service record (Keeps items on) to a packed build's
                                              data/seed/vmtest/ (on this PC, after pack.sh, before the copy)

POST /control takes {"delay": seconds} (each kept_list and kept_delete waits that long before it reads its list, so a
reload can finish while the owner has a Delete armed) or {"add": item} (an item kept now, as a running capture would).
Every call is written to LOG_FILE.
"""
import json
import sys
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAME = "keptstub"
ID = {"type": "string"}
ITEM = {"type": "object", "properties": {k: ID for k in ("id", "session", "mode", "time", "kind", "label")}}
LIST = {"type": "object", "properties": {"items": {"type": "array", "items": ITEM}}}
DELETE_IN = {"type": "object", "properties": {"body": {
    "type": "object", "required": ["scope", "ids"],
    "properties": {"scope": {"enum": ["item", "session", "all"]}, "ids": {"type": "array", "items": ID}}}}}
DELETE_OUT = {"type": "object", "properties": {"deleted": {"type": "integer"}, "checked": {"type": "boolean"},
                                               "remaining": {"type": "integer"}, "detail": {"type": "string"}}}
START = [{"id": "k1", "session": "s1", "mode": "mode.note-taker", "time": "2026-11-17T09:00:00+00:00",
          "kind": "transcript", "label": "Stand-up notes"},
         {"id": "k2", "session": "s1", "mode": "mode.note-taker", "time": "2026-11-17T09:05:00+00:00",
          "kind": "transcript", "label": "Stand-up actions"},
         {"id": "k3", "session": "s2", "mode": "mode.note-taker", "time": "2026-11-17T10:00:00+00:00",
          "kind": "transcript", "label": "Review notes"},
         {"id": "k4", "session": "s2", "mode": "mode.note-taker", "time": "2026-11-17T10:05:00+00:00",
          "kind": "transcript", "label": "Review actions"}]


class Kept:
    def __init__(self, port, log):
        self.items, self.delay, self.log, self.lock = [dict(i) for i in START], 0.0, log, threading.Lock()
        self.url = f"http://127.0.0.1:{port}"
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

            def do_GET(self):
                if self.path == "/utcp":
                    return self._reply(200, outer.manual())
                self._reply(404, {"error": "no such path"})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                if self.path == "/control":
                    return self._reply(200, outer.control(body))
                tool = self.path.rsplit("/", 1)[-1]
                if tool in ("kept_list", "kept_delete"):
                    time.sleep(outer.delay)
                    return self._reply(200, outer.list_() if tool == "kept_list" else outer.delete(body))
                self._reply(404, {"error": "no such tool"})

        self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)

    def note(self, line):
        with open(self.log, "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%H:%M:%S')} {line}\n")

    def manual(self):
        def tool(name, does, inputs, outputs, body=None):
            template = {"call_template_type": "http", "url": f"{self.url}/tools/{name}", "http_method": "POST",
                        "content_type": "application/json"}
            if body:
                template["body_field"] = body
            return {"name": name, "description": does, "tags": ["test"], "inputs": inputs, "outputs": outputs,
                    "tool_call_template": template}
        return {"utcp_version": "1.0.1", "manual_version": "1.0.0", "tools": [
            tool("kept_list", "Its kept items (kept.v1).", {"type": "object", "properties": {}}, LIST),
            tool("kept_delete", "Deletes kept items by item, session or all (kept.v1).", DELETE_IN, DELETE_OUT,
                 body="body")]}

    def control(self, body):
        with self.lock:
            if "delay" in body:
                self.delay = float(body["delay"])
            if "add" in body:
                self.items.append(dict(body["add"]))
            self.note(f"control {json.dumps(body)}: now {[i['id'] for i in self.items]}, delay {self.delay}")
            return {"items": [i["id"] for i in self.items], "delay": self.delay}

    def list_(self):
        with self.lock:
            self.note(f"kept_list: {[i['id'] for i in self.items]}")
            return {"items": [dict(i) for i in self.items]}

    def delete(self, body):
        scope, ids = body.get("scope"), body.get("ids") or []
        with self.lock:
            gone = [i for i in self.items if scope == "all" or i["session" if scope == "session" else "id"] in ids]
            self.items = [i for i in self.items if i not in gone]
            self.note(f"kept_delete scope {scope} ids {ids}: deleted {[i['id'] for i in gone]}, "
                      f"left {[i['id'] for i in self.items]}")
            return {"deleted": len(gone), "checked": True, "remaining": 0}


def seed(zip_path, port):
    record = {"id": f"service.{NAME}", "parent_id": "store.services", "kind": "service", "label": NAME,
              "description": "VM only: a stand-in keeping service (tests/vm_host/services/keptsvc.py); keeps nothing "
                             "real.", "order": 5, "owner": "synapse", "lifetime": None,
              "fields": {"name": NAME, "manual_url": f"http://127.0.0.1:{port}/utcp", "token_variable": None,
                         "token_secret": None, "kept": True},
              "settings": {}, "permissions": []}
    with zipfile.ZipFile(zip_path, "a") as z:
        z.writestr(f"data/seed/vmtest/service.{NAME}.json", json.dumps(record, indent=2))


if __name__ == "__main__":
    if sys.argv[1] == "seed":
        seed(sys.argv[2], int(sys.argv[3]))
    else:
        svc = Kept(int(sys.argv[1]), sys.argv[2])
        svc.note(f"listening on {svc.url}")
        svc.server.serve_forever()
