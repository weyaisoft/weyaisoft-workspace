"""Read-only: the layout in use and each dock's placement and frame auto-hide in the guest HUD's store."""
import json
import sqlite3

db = sqlite3.connect("file:C:/hud/app/runtime/hud.db?mode=ro", uri=True)
rows = {r[0]: json.loads(r[2]) for r in db.execute("SELECT id, kind, body FROM nodes")}
print("layout in use:", (rows["store.layouts"].get("settings") or {}).get("layout", "layout.desk (default)"))
for i in sorted(rows):
    if rows[i].get("settings", {}).get("placement") is None:
        continue
    if not (i.startswith("hud.") and i.count(".") == 1 or i.startswith("hud.camera.")):
        continue
    s = rows[i]["settings"]
    print(i, json.dumps(s.get("placement")), "auto_hide_s", (s.get("frame") or {}).get("auto_hide_s"))
for lay in ("layout.desk", "layout.gaming", "layout.quiet", "layout.wide", "layout.layout-1"):
    if lay in rows:
        print(lay, "frames", json.dumps(rows[lay]["fields"].get("frames")))
