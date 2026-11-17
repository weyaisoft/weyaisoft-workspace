"""svc.py ZIP: add two enabled VM-only service records to a packed build (tests/vm_host/pack.sh's zip), so the HUD starts
them at each start (Runner.start_enabled): "edgedemo" listens on 127.0.0.1:8771 at once, "edgeslow" only after 120 s
(a service still starting when the HUD is killed). Harmless Python one-liners in the guest's venv, as
tests/vm_host/services/make.py's."""
import json
import sys
import zipfile

PY = "C:\\hud\\app\\.venv\\Scripts\\python.exe"


def listen(port, delay):
    return ["-c", f"import socket,time;time.sleep({delay});s=socket.socket();s.bind(('127.0.0.1',{port}));"
                  f"s.listen();[s.accept()[0].close() for _ in iter(int, 1)]"]


def record(name, order, port, delay):
    return {"id": f"service.{name}", "parent_id": "store.services", "kind": "service", "label": name,
            "description": f"VM test service {name}.", "order": order, "owner": "synapse", "lifetime": None,
            "fields": {"name": name, "manual_url": f"http://127.0.0.1:{port}/utcp", "token_variable": None,
                       "token_secret": None, "run_exe": PY, "run_args": listen(port, delay), "run_cwd": None,
                       "enabled": True, "stop_tool": None},
            "settings": {"service_run": {"start_wait_s": 300, "stop_wait_s": 10, "poll_s": 5, "connect_s": 0.5}},
            "permissions": []}


if __name__ == "__main__":
    with zipfile.ZipFile(sys.argv[1], "a") as z:
        for rec in (record("edgedemo", 10, 8771, 0), record("edgeslow", 11, 8772, 120)):
            z.writestr(f"data/seed/vmtest/{rec['id']}.json", json.dumps(rec, indent=2) + "\n")
    print("added service.edgedemo and service.edgeslow")
