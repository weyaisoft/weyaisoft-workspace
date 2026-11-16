"""delivery.py ID: an attention item's status, answer and delivery from the guest's store, opened read-only.
Runs only inside the throwaway VM."""
import json
import sqlite3
import sys

db = sqlite3.connect("file:C:/hud/app/runtime/hud.db?mode=ro", uri=True)
for (body,) in db.execute("SELECT body FROM nodes WHERE id LIKE ?", ("%" + sys.argv[1],)):
    f = json.loads(body)["fields"]
    print(json.dumps({k: f.get(k) for k in ("status", "answer", "reply", "delivery")}))
