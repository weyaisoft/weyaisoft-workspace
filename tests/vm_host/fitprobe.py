"""In-guest data changes for the framework-fit VM proof (docs/evidence/framework-fit/README.md). Runs only inside the
throwaway Windows VM, never on the owner's PC: it changes the HUD's records through the HUD's own Store, so every change is
checked by the record's kind exactly as any other write is, and prints what the store answered.

    python fitprobe.py setting NODE KEY JSON    set one of NODE's own settings (KEY) to JSON
    python fitprobe.py field NODE KEY JSON      set one of NODE's fields (KEY) to JSON
    python fitprobe.py kind NAME PATH JSON      set the kind record kind.NAME's fields at the dotted PATH to JSON
    python fitprobe.py show NODE [KEY...]       NODE's cascaded setting values (only KEY... when given)

Each change prints "changed" and the new value, or "refused:" and the store's reasons.
"""
import json
import sys
from pathlib import Path

APP = Path("C:/hud/app")
sys.path.insert(0, str(APP))

from synapse_hud.core.store import RecordInvalid, Store  # noqa: E402
from synapse_hud.core.tree import Tree  # noqa: E402


def store():
    return Store(APP / "runtime/hud.db", assets=APP / "runtime/assets")


def write(s, node_id, change):
    node = s.get(node_id)
    try:
        s.update(node_id, change(node), node["revision"])
    except RecordInvalid as e:
        print("refused:", "; ".join(e.errors))
        return
    print("changed")


def main(argv):
    s = store()
    try:
        if argv[0] == "setting":
            node_id, key, value = argv[1], argv[2], json.loads(argv[3])
            write(s, node_id, lambda n: {"settings": {**n["settings"], key: value}})
        elif argv[0] == "field":
            node_id, key, value = argv[1], argv[2], json.loads(argv[3])
            write(s, node_id, lambda n: {"fields": {**n["fields"], key: value}})
        elif argv[0] == "kind":
            path, value = argv[2].split("."), json.loads(argv[3])

            def change(n):
                fields = json.loads(json.dumps(n["fields"]))
                at = fields
                for part in path[:-1]:
                    at = at[part]
                at[path[-1]] = value
                return {"fields": fields}
            write(s, "kind." + argv[1], change)
        elif argv[0] == "show":
            values = Tree(s).settings(argv[1])["values"]
            keys = argv[2:] or sorted(values)
            for k in keys:
                print(k, json.dumps(values.get(k)))
        else:
            raise SystemExit(__doc__)
    finally:
        s.close()


if __name__ == "__main__":
    main(sys.argv[1:])
