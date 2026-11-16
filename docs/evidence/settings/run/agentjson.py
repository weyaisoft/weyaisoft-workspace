"""VM only: agent.py with the arguments as one JSON file (nested records have commas agent.py splits on).
    python agentjson.py WHO TOOL ARGS.json [grant]"""
import http.client
import json
import sys
from pathlib import Path

who, tool, path = sys.argv[1:4]
args = json.loads(Path(path).read_text(encoding="utf-8"))
if len(sys.argv) > 4 and sys.argv[4] == "grant":
    args["grant"] = Path("C:/hud/grant.txt").read_text(encoding="utf-8").strip()
raw = Path(f"C:/hud/tokens/{who}.txt").read_bytes()
token = (raw.decode("utf-16") if raw[:2] == bytes([0xFF, 0xFE]) else raw.decode("utf-8-sig")).strip().splitlines()[-1].strip()
port = json.loads(Path("C:/hud/app/runtime/service.json").read_text(encoding="utf-8"))["port"]
conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
conn.request("POST", f"/tools/{tool}", body=json.dumps(args),
             headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
reply = conn.getresponse()
body = json.loads(reply.read() or b"null")
if isinstance(body, dict) and "grant" in body:
    Path("C:/hud/grant.txt").write_text(body["grant"], encoding="utf-8")
    body["grant"] = "<grant>"
print(reply.status, json.dumps(body)[:600])
