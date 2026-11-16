"""thread_ask.py WHO THREAD: post attn.py's ask as WHO, with the X-Synapse-Identity header a T3 agent's bridge sends
(T3CODE_THREAD_ID=THREAD), so the owner's answer line goes to that thread. Runs only inside the throwaway VM."""
import base64
import http.client
import json
import sys
from pathlib import Path

who, thread = sys.argv[1], sys.argv[2]
raw = Path(f"C:/hud/tokens/{who}.txt").read_bytes()  # PowerShell's *> writes UTF-16.
token = (raw.decode("utf-16") if raw[:2] == bytes([0xFF, 0xFE]) else raw.decode("utf-8-sig")).strip().splitlines()[-1].strip()
port = json.loads(Path("C:/hud/app/runtime/service.json").read_text(encoding="utf-8"))["port"]
identity = base64.urlsafe_b64encode(json.dumps({"env": {"T3CODE_THREAD_ID": thread}, "repo": "C:/hud"}).encode()).decode()
item = {"kind": "ask", "urgency": "needs_you", "title": "Merge the release?",
        "body": "Checks passed on the release branch. Merge it now?", "choices": ["Merge", "Hold"], "allow_text": True}
conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
conn.request("POST", "/tools/attention_post", body=json.dumps(item),
             headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                      "X-Synapse-Identity": identity.rstrip("=")})
reply = conn.getresponse()
print(reply.status, json.dumps(json.loads(reply.read() or b"null")))
