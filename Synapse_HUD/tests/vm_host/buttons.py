"""In the VM only: the Programs dock's buttons as the HUD's database holds them, and whether the fill is still to run."""
import json
import sqlite3

db = sqlite3.connect(r"C:/hud/app/runtime/hud.db")
for node_id, label, body in db.execute('SELECT id, label, body FROM nodes WHERE parent_id = ? AND kind = ? '
                                       'ORDER BY "order", id', ("hud.programs", "button")):
    print(node_id, "|", label, "|", json.loads(body)["fields"].get("icon"))
print("fill record still there:", bool(db.execute("SELECT 1 FROM nodes WHERE id = ?", ("hud.programs.fill",)).fetchone()))
print("removed shipped ids:", [r[0] for r in db.execute("SELECT id FROM seed_removed ORDER BY id")])
