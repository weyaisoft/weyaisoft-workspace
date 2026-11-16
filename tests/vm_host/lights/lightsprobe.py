"""In-guest probe for the Lights VM proof (docs/evidence/lights/README.md). Runs only inside the throwaway Windows VM,
never on the owner's PC: it talks to the OpenRGB server the HUD started there (a second SDK client, as OpenRGB allows) and
reads the HUD's database and lighting state file.

    python lightsprobe.py colours          each OpenRGB device: name, type, mode and its first LED's colour
    python lightsprobe.py state            the lighting state file, one line per route and device
    python lightsprobe.py settings         the light list's lighting settings as the store keeps them
    python lightsprobe.py detectors NAME   (HUD stopped) the OpenRGB detectors setting set to NAME, as a test set-up
    python lightsprobe.py keeper           the lighting keeper processes and OpenRGB.exe: pid, window shown or not
"""
import json
import sys
from pathlib import Path

APP = Path("C:/hud/app")
STATE = APP / "runtime/lighting/state.json"
sys.path.insert(0, str(APP))


def colours():
    from openrgb import OpenRGBClient
    client = OpenRGBClient("127.0.0.1", 6744, "lights-probe")
    try:
        client.update()
        for d in client.devices:
            c = d.colors[0] if d.colors else None
            hexc = "#%02x%02x%02x" % (c.red, c.green, c.blue) if c is not None else None
            print(f"{d.name} | type {d.type.name} | mode {d.modes[d.active_mode].name} | first LED {hexc} | "
                  f"{len(d.colors)} LEDs")
    finally:
        client.disconnect()


def state():
    doc = json.loads(STATE.read_text(encoding="utf-8"))
    print(f"follow {doc['follow']} off {doc['off']} brightness {doc['brightness']} theme {doc['theme']} "
          f"written {doc['written']} pid {doc['pid']}")
    for name, r in doc["routes"].items():
        print(f"route {name}: {r['state']} {r.get('why') or ''}".rstrip())
    for d in doc["devices"]:
        print(f"device {d['name']} ({d['route']}, {d['zone']}): controller {d['controller']} colour {d['colour']} "
              f"pattern {d['pattern']} state {d['state']} '{d['text']}'")


def _store():
    from synapse_hud.core.store import Store
    return Store(APP / "runtime/hud.db", assets=APP / "runtime/assets")


def settings():
    from synapse_hud.core.lighting import lights
    store = _store()
    try:
        v = lights.values(store)
        print(json.dumps({k: v[k] for k in sorted(v) if k.startswith("lighting_")}))
        home = store.get("store.themes")["settings"]
        print(json.dumps({"theme": home.get("theme"), "lights_theme": home.get("lights_theme")}))
    finally:
        store.close()


def detectors(name):
    from synapse_hud.core.lighting import lights
    store = _store()
    try:
        lights._set_settings(store, "hud.lights.list", {"lighting_openrgb_detectors": [{"name": name}]})
        print("detectors set:", lights.values(store)["lighting_openrgb_detectors"])
    finally:
        store.close()


def keeper():
    import ctypes
    import psutil
    user32 = ctypes.windll.user32
    shown = set()

    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def each(h, _):
        if user32.IsWindowVisible(h):
            pid = ctypes.c_ulong()
            user32.GetWindowThreadProcessId(h, ctypes.byref(pid))
            shown.add(pid.value)
        return True

    user32.EnumWindows(each, 0)
    for p in psutil.process_iter(["pid", "name", "cmdline"]):
        cmd = " ".join(p.info["cmdline"] or [])
        if "lighting.keeper" in cmd or (p.info["name"] or "").lower() == "openrgb.exe":
            print(f"{p.info['name']} pid {p.info['pid']} visible window {p.info['pid'] in shown} | {cmd[:160]}")


def diag():
    """Each route opened by hand, outside the HUD (HUD stopped): OpenRGB.exe started as the driver starts it, and iCUE's
    SDK connected directly, each failure printed whole."""
    import subprocess
    import time
    import traceback
    exe = APP / "runtime/tools/OpenRGB_1.1/OpenRGB.exe"
    cfg = APP / "runtime/lighting/openrgb"
    p = subprocess.Popen([str(exe), "--noautoconnect", "--server", "--server-port", "6744", "--config", str(cfg)],
                         creationflags=0x08000000, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    time.sleep(15)
    print("openrgb after 15 s: returncode", p.poll())
    if p.poll() is not None:
        print((p.stdout.read() or b"")[-1500:].decode("utf-8", "replace"))
    else:
        p.kill()
    from synapse_hud.core.lighting import drivers
    try:
        drivers.Icue(wait_s=5).open()
        print("icue: open")
    except BaseException:
        traceback.print_exc()


if __name__ == "__main__":
    {"colours": colours, "state": state, "settings": settings, "keeper": keeper, "diag": diag,
     "detectors": lambda: detectors(sys.argv[2])}[sys.argv[1]]()
