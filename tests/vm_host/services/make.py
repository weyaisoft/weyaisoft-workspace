"""VM-only service records for the Services panel proof (docs/evidence/services/): harmless Python one-liners in the
fork's own venv, each listening (or not) on a loopback port. Writes them into the packed build's data/seed/vmtest/.
Usage (on this PC, after pack.sh): .venv/Scripts/python.exe tests/vm_host/services/make.py temp/vm_host_app.zip"""
import json
import sys
import zipfile

PY = "C:\\hud\\app\\.venv\\Scripts\\python.exe"


def listen(port, delay=0):
    return ["-c", f"import socket,time;time.sleep({delay});s=socket.socket();s.bind(('127.0.0.1',{port}));"
                  f"s.listen();[s.accept()[0].close() for _ in iter(int, 1)]"]


def record(name, order, port, args=None, start_wait=60, run=True):
    fields = {"name": name, "manual_url": f"http://127.0.0.1:{port}/utcp", "token_variable": None,
              "token_secret": None}
    if run:
        fields.update({"run_exe": PY, "run_args": args, "run_cwd": None, "enabled": False, "stop_tool": None})
    return {"id": f"service.{name}", "parent_id": "store.services", "kind": "service", "label": name,
            "description": f"VM test service {name}.", "order": order, "owner": "synapse", "lifetime": None,
            "fields": fields,
            "settings": {"service_run": {"start_wait_s": start_wait, "stop_wait_s": 10, "poll_s": 5,
                                         "connect_s": 0.5}},
            "permissions": []}


RECORDS = [
    record("demo", 0, 8761, listen(8761)),                                # starts and answers at once
    record("slow", 1, 8762, listen(8762, 8)),                             # starting for 8 s, then running
    record("broken", 2, 8763, ["-c", "import sys; sys.exit(3)"]),         # ends by itself: exit code 3
    record("mute", 3, 8764, ["-c", "import time; time.sleep(3600)"], 10),  # never answers: failed after 10 s
    record("outside", 4, 8765, listen(8765)),                             # started outside Synapse: elsewhere
    record("manual", 5, 8766, run=False),                                 # says no program: not run by Synapse
]

if __name__ == "__main__":
    with zipfile.ZipFile(sys.argv[1], "a") as z:
        for rec in RECORDS:
            z.writestr(f"data/seed/vmtest/{rec['id']}.json", json.dumps(rec, indent=2) + "\n")
    print(f"added {len(RECORDS)} service records")
