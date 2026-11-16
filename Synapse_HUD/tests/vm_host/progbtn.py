"""VM proof only (fix/program-buttons): adds Notepad to the Programs dock as a program button made from
template.program_button, through the dock fill's own code (apps.Fill._add), so the button is the one the owner's
Most used fill makes. Run in the guest with the HUD stopped, after fresh.sh (C:/hud/app/runtime/hud.db exists):

    C:/hud/app/.venv/Scripts/python.exe C:/hud/progbtn.py
"""
import sys
from pathlib import Path
from types import SimpleNamespace

APP = Path("C:/hud/app")
sys.path.insert(0, str(APP))

from synapse_hud.core.apps import Fill  # noqa: E402
from synapse_hud.core.store import Store  # noqa: E402

store = Store(APP / "runtime" / "hud.db", assets=APP / "runtime" / "assets")
try:
    ctx = SimpleNamespace(store=store, inputs={"template": "template.program_button"})
    app = {"id": "notepad", "name": "Notepad", "program": r"C:\Windows\System32\notepad.exe"}
    if store.get("hud.programs.notepad") is None:
        print("added", Fill(windows=object())._add(ctx, store.get("hud.programs"), [app], {}))
    print([c["id"] for c in store.children("hud.programs")])
finally:
    store.close()
