"""In-guest check for the Services proof (docs/evidence/services-full/): each service record's owner and fields, the
sealed secret files' names, and how many times the test token appears in the HUD's database, logs and secrets folder
(it must be 0: sealed with DPAPI, never in a record or a log). Prints no token. Runs only inside the throwaway VM.
    python svccheck.py"""
import json
import sqlite3
from pathlib import Path

RUNTIME = Path("C:/hud/app/runtime")
token = Path("C:/hud/svc_token.txt").read_text(encoding="utf-8").strip().encode()
db = sqlite3.connect(f"file:{RUNTIME / 'hud.db'}?mode=ro", uri=True)
for node_id, owner, body in db.execute("SELECT id, owner, body FROM nodes WHERE kind = 'service' ORDER BY id"):
    print(node_id, owner, json.dumps(json.loads(body)["fields"], sort_keys=True))
db.close()
secrets = sorted(p.name for p in (RUNTIME / "secrets").glob("*.bin")) if (RUNTIME / "secrets").exists() else []
print("sealed:", secrets)
hits = {p.name: p.read_bytes().count(token) for p in RUNTIME.rglob("*") if p.is_file()}
print("token found in runtime files:", sum(hits.values()), [n for n, c in hits.items() if c])
