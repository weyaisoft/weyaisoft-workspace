"""Time the start-up steps a restart repeats, on a copy of the guest's database (the HUD keeps running)."""
import sqlite3, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, "C:/hud/app")
t = time.perf_counter()
from synapse_hud.core import store as st
import synapse_hud.service  # noqa: F401
print(f"imports {time.perf_counter() - t:.2f} s")
d = Path(tempfile.mkdtemp()); src = sqlite3.connect("file:C:/hud/app/runtime/hud.db?mode=ro", uri=True)
dst = sqlite3.connect(d / "hud.db"); src.backup(dst); src.close(); dst.close()
t = time.perf_counter(); s = st.Store(d / "hud.db", assets=d / "assets"); print(f"Store() {time.perf_counter() - t:.2f} s")
recs = {}
import json
for f in sorted(st.SEED.rglob("*.json")):
    r = st.normalise(json.loads(f.read_text(encoding="utf-8"))); recs[r["id"]] = r
t = time.perf_counter(); st.seed_errors(recs.values()); print(f"seed_errors (the check item 6 skips) {time.perf_counter() - t:.2f} s")
t = time.perf_counter(); s.load_seed(); print(f"load_seed (unchanged seed) {time.perf_counter() - t:.2f} s")
s.close()
