"""VM-only service records for the final stack monitor proof: `runs` (enabled, so Synapse starts it at start-up and it
answers on 127.0.0.1:8771) and `rests` (says how to run it but disabled, so stopped). Both are harmless Python
one-liners in the fork's venv. Usage (on this PC, after pack.sh):
.venv/Scripts/python.exe docs/evidence/stack-monitor/final/run/services.py temp/vm_host_app.zip"""
import json
import sys
import zipfile

PY = "C:\\hud\\app\\.venv\\Scripts\\python.exe"


def record(name, order, port, enabled):
    args = ["-c", f"import socket;s=socket.socket();s.bind(('127.0.0.1',{port}));s.listen();"
                  f"[s.accept()[0].close() for _ in iter(int, 1)]"]
    return {"id": f"service.{name}", "parent_id": "store.services", "kind": "service", "label": name,
            "description": f"VM test service {name}.", "order": order, "owner": "synapse", "lifetime": None,
            "fields": {"name": name, "manual_url": f"http://127.0.0.1:{port}/utcp", "token_variable": None,
                       "token_secret": None, "run_exe": PY, "run_args": args, "run_cwd": None,
                       "enabled": enabled, "stop_tool": None},
            "settings": {"service_run": {"start_wait_s": 60, "stop_wait_s": 10, "poll_s": 5, "connect_s": 0.5}},
            "permissions": []}


if __name__ == "__main__":
    with zipfile.ZipFile(sys.argv[1], "a") as z:
        for rec in (record("runs", 0, 8771, True), record("rests", 1, 8772, False)):
            z.writestr(f"data/seed/vmtest/{rec['id']}.json", json.dumps(rec, indent=2) + "\n")
    print("added service.runs and service.rests")
