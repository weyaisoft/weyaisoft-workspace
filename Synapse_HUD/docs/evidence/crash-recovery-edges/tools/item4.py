"""item4.py OLD_SEED: whether a store can end up with a config.service that lacks the restart_* fields (issue 181 item 4).
OLD_SEED is data/seed from before the fields were shipped (git archive dd38e56d). Runs this checkout's store code on
temporary folders only; no HUD starts.

  A  the old seed loaded, the owner's own change to config.service (port 8851), then this checkout's seed loaded: what the
     merge did to his record.
  B  the same, but with a shipped kind.config that his port breaks (maximum 8850), so the merge is refused and his
     record is kept whole: what the load does then.
  C  a write that drops the restart_* fields from config.service.
Run: .venv/Scripts/python.exe docs/evidence/crash-recovery-edges/tools/item4.py temp/seed-old/Synapse_HUD/data/seed
"""
import json
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))
from synapse_hud.core.store import RecordInvalid, Store  # noqa: E402

NEW = Path(__file__).resolve().parents[4] / "data" / "seed"
FIELDS = ("restart_wait_s", "restart_limit", "restart_window_s")


def his_store(folder, old):
    s = Store(Path(folder) / "hud.db", assets=Path(folder) / "assets")
    s.load_seed(old)
    c = s.get("config.service")
    s.update("config.service", {"fields": {**c["fields"], "port": 8851}}, c["revision"])
    return s


def show(label, s):
    f = s.get("config.service")["fields"]
    print(f"{label}: port {f['port']}, " + ", ".join(f"{k} {f.get(k, 'MISSING')}" for k in FIELDS))


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    old = Path(sys.argv[1])
    s = his_store(Path(tmp) / "a", old)
    show("A before", s)
    report = s.load_seed(NEW)
    print("A load:", {k: v for k, v in report.items() if "config.service" in (v if isinstance(v, (list, dict)) else [])})
    show("A after", s)
    s.close()

    seed = Path(tmp) / "seed-b"
    shutil.copytree(NEW, seed)
    kind = seed / "kinds" / "config.json"
    rec = json.loads(kind.read_text(encoding="utf-8"))
    rec["fields"]["schema"]["properties"]["port"]["maximum"] = 8850
    kind.write_text(json.dumps(rec, indent=2), encoding="utf-8")
    s = his_store(Path(tmp) / "b", old)
    try:
        s.load_seed(seed)
        print("B load: accepted")
        show("B after", s)
    except RecordInvalid as e:
        print("B load refused (the HUD's start-up fails: exit 2, logged in service.log):", str(e)[:400])
        show("B after (unchanged)", s)
    s.close()

    s = Store(Path(tmp) / "c" / "hud.db", assets=Path(tmp) / "c" / "assets")
    s.load_seed(NEW)
    c = s.get("config.service")
    try:
        s.update("config.service", {"fields": {k: v for k, v in c["fields"].items() if k not in FIELDS}},
                 c["revision"])
        print("C write: accepted")
    except RecordInvalid as e:
        print("C write refused:", str(e)[:300])
    s.close()
