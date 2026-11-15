"""In-guest stand-in for an agent (IMP-0010 VM proof): calls the HUD's tool server with a principal's token read from
C:/hud/tokens/<who>.txt. Prints the HTTP status and the reply with any grant replaced by <grant>; a grant is kept in
C:/hud/grant.txt so the next call can bring it ('grant' as the last argument). Runs only inside the throwaway VM.

    python agent.py WHO TOOL key=value,key=value [grant]   (a value that reads as JSON is taken as JSON)
"""
import http.client
import json
import sys
from pathlib import Path

def value(text):
    try:
        return json.loads(text)
    except ValueError:
        return text


who, tool = sys.argv[1], sys.argv[2]
args = dict((k, value(v)) for k, v in (pair.split("=", 1) for pair in sys.argv[3].split(",") if pair))
if len(sys.argv) > 4 and sys.argv[4] == "grant":
    args["grant"] = Path("C:/hud/grant.txt").read_text(encoding="utf-8").strip()
raw = Path(f"C:/hud/tokens/{who}.txt").read_bytes()  # PowerShell's *> writes UTF-16.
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
if isinstance(body, dict) and "node" in body and isinstance(body["node"], dict):
    n = body["node"]
    body["node"] = {k: n.get(k) for k in ("id", "parent_id", "settings")}
print(reply.status, json.dumps(body)[:1500])
