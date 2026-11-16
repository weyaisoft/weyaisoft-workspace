"""cfg.py FIELD VALUE: set one field of the config record config.service in the guest HUD's store, as the owner's edit
would; prints the stored value, or the store's refusal."""
import json, sys
sys.path.insert(0, "C:/hud/app")
from synapse_hud.core.store import RecordInvalid, Store
s = Store("C:/hud/app/runtime/hud.db", assets="C:/hud/app/runtime/assets")
c = s.get("config.service"); field, value = sys.argv[1], json.loads(sys.argv[2])
try:
    s.update("config.service", {"fields": {**c["fields"], field: value}}, c["revision"])
    print(f"set {field} = {s.get('config.service')['fields'][field]}")
except RecordInvalid as e:
    print(f"refused {field} = {value}: {e}; still {s.get('config.service')['fields'][field]}")
s.close()
