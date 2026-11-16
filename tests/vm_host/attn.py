"""In-guest stand-in for an agent posting attention items (bell VM proof): calls the HUD's attention tools with a
principal's token from C:/hud/tokens/<who>.txt, as agent.py does, with fixed items so choice lists need no quoting.
Runs only inside the throwaway VM.

    python attn.py WHO post notify|ask|urgent|review|mock   post that item
    python attn.py WHO get ID [WAIT_S]                 the item's state (and the owner's answer)
    python attn.py WHO list [STATUS]                   the caller's items
    python attn.py WHO withdraw ID
"""
import base64
import http.client
import json
import sys
import zlib
from pathlib import Path


def png(width, height, rgb):
    """A plain one-colour PNG, so a review has real image media."""
    row = b"\x00" + bytes(rgb) * width
    raw = zlib.compress(row * height)

    def chunk(kind, data):
        return (len(data).to_bytes(4, "big") + kind + data
                + (zlib.crc32(kind + data) & 0xFFFFFFFF).to_bytes(4, "big"))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", width.to_bytes(4, "big") + height.to_bytes(4, "big")
                                          + b"\x08\x02\x00\x00\x00")
            + chunk(b"IDAT", raw) + chunk(b"IEND", b""))


ITEMS = {
    "notify": {"kind": "notify", "urgency": "fyi", "title": "Build finished",
               "body": "The nightly build finished with no failures."},
    "ask": {"kind": "ask", "urgency": "needs_you", "title": "Deploy to staging?",
            "body": "The release branch passed its checks. Deploy it to staging now?",
            "choices": ["Deploy now", "Wait"], "allow_text": True},
    "urgent": {"kind": "notify", "urgency": "urgent", "title": "Disk almost full",
               "body": "Drive D has 2 GB free."},
    "review": {"kind": "review", "urgency": "needs_you", "title": "New header colour",
               "body": "Approve the header colour, or reject it with a reason.",
               "media": [{"type": "image/png", "data": base64.b64encode(png(160, 60, (40, 110, 200))).decode()}]},
    "mock": {"kind": "review", "urgency": "needs_you", "title": "Sign-in page mock",
             "body": "Approve the layout, or reject it with a reason.",
             "media": [{"type": "text/html", "data": base64.b64encode(
                 b"<style>body{margin:0;font:16px sans-serif;background:#f4efe6}"
                 b"h1{color:#b3261e;margin:12px}</style><h1>Sign in</h1>"
                 b"<p style=\"margin:12px;padding:8px;background:#1e5bb3;color:#fff\">Inline style</p>"
                 b"<img src=\"https://upload.wikimedia.org/wikipedia/commons/7/70/Example.png\" alt=\"remote image\">"
                 b"<script>document.body.append('SCRIPT RAN')</script>").decode()}]},
}

who, verb = sys.argv[1], sys.argv[2]
if verb == "post":
    tool, args = "attention_post", ITEMS[sys.argv[3]]
elif verb == "get":
    tool, args = "attention_get", {"id": sys.argv[3], **({"wait_s": int(sys.argv[4])} if len(sys.argv) > 4 else {})}
elif verb == "list":
    tool, args = "attention_list", ({"status": sys.argv[3]} if len(sys.argv) > 3 else {})
else:
    tool, args = "attention_withdraw", {"id": sys.argv[3]}
raw = Path(f"C:/hud/tokens/{who}.txt").read_bytes()  # PowerShell's *> writes UTF-16.
token = (raw.decode("utf-16") if raw[:2] == bytes([0xFF, 0xFE]) else raw.decode("utf-8-sig")).strip().splitlines()[-1].strip()
port = json.loads(Path("C:/hud/app/runtime/service.json").read_text(encoding="utf-8"))["port"]
conn = http.client.HTTPConnection("127.0.0.1", port, timeout=330)
conn.request("POST", f"/tools/{tool}", body=json.dumps(args),
             headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
reply = conn.getresponse()
print(reply.status, json.dumps(json.loads(reply.read() or b"null"))[:1500])
