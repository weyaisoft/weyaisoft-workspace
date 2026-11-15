# Evidence: project scaffold (IMP-0004)

Built on the owner's PC inside the repo only (a repo `.venv`, no system changes). The service ran on a throwaway runtime
folder under `temp/`, hidden, and the real `runtime/` and Synapse_Overlay's port 8840 and hotkeys were never touched.

- `py -3.12 -m venv .venv`, then `pip install -r requirements.txt`: the nine pins of the framework (pywebview 6.2.1,
  pythonnet 3.2.1, clr_loader 0.3.1, bottle 0.13.4, proxy_tools 0.1.0, jsonschema 4.26.0, jsonschema-specifications
  2025.9.1, utcp 1.2.0, utcp-http 1.1.15) and their dependencies as `pip freeze` reports them. No hardware, voice or
  camera packages. Authlib is pinned at 1.9.5, the old overlay's version.
- `.venv/Scripts/python.exe -m unittest discover -s tests -f -v`: 6 tests, OK. They cover the smoke check (package
  imports, installed versions equal requirements.txt), the mutex, state file and stop logic, and a hidden start, second
  start, status and stop round trip on a temporary runtime folder.
- `scripts/hud_service.py` start, status and stop on `--runtime temp/rt`: `started: pid 10568`, `running: pid 10568`,
  state file `{"pid": 10568, "state": "idle", "port": null}`, `stopped`, then `not running` (exit 1).
- Port 8850 is the config record's default for the later tool server (ARC record); nothing listens on it yet and no
  port is held in code.
- The service started is a placeholder (`synapse_hud/__main__.py`) that holds the mutex and idles until the stop event.
