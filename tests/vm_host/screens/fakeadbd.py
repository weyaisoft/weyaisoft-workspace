"""VM-only stand-in phones, tablet and TV for the screens service (never on the owner's PC): each listens on 127.0.0.1 at
its own port and answers Google's real adb (platform-tools 37.0.1, `adb connect 127.0.0.1:<port>`) with the adb wire
protocol a device's adbd speaks without authentication (CNXN, OPEN, OKAY, WRTE, CLSE; legacy shell: and reverse:
services), so everything from `adb devices -l` up is the shipped HUD code and the real adb server.

Each device's answers come from devices.json (serial, android_id, name, model, features, wm size and density, whether
it has a browser). `am start -a android.intent.action.VIEW -d '<url>'` opens the URL in a window of its own sized like
the device (screenview.py, pywebview), standing in for the device's browser; it reaches the HUD at localhost directly,
so `adb reverse` is acknowledged and not used. Every shell command each device was given is logged, one JSON line each,
to C:/hud/screens/adbd.log.

    pythonw fakeadbd.py devices.json
"""
import json
import shlex
import socket
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path

CNXN, OPEN, OKAY, CLSE, WRTE = 0x4E584E43, 0x4E45504F, 0x59414B4F, 0x45534C43, 0x45545257
VERSION, MAXDATA = 0x01000001, 256 * 1024
HERE = Path(__file__).resolve().parent
LOG = Path("C:/hud/screens/adbd.log")
lock = threading.Lock()


def log(**line):
    with lock, open(LOG, "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": time.strftime("%H:%M:%S"), **line}) + "\n")


def packet(cmd, a0, a1, data=b""):
    return struct.pack("<6I", cmd, a0, a1, len(data), sum(data) & 0xFFFFFFFF, cmd ^ 0xFFFFFFFF) + data


def read(sock, n):
    out = b""
    while len(out) < n:
        chunk = sock.recv(n - len(out))
        if not chunk:
            raise ConnectionError("closed")
        out += chunk
    return out


class Device:
    def __init__(self, spec):
        self.spec = spec
        self.windows = []

    def shell(self, text):
        d = self.spec
        try:
            argv = shlex.split(text)
        except ValueError:
            argv = text.split()
        log(device=d["serial"], shell=argv)
        answers = {("getprop", "ro.serialno"): d["serial"],
                   ("settings", "get", "secure", "android_id"): d["android_id"],
                   ("pm", "list", "features"): "".join(f"feature:{f}\n" for f in d["features"]),
                   ("wm", "size"): f"Physical size: {d['size']}\n",
                   ("wm", "density"): f"Physical density: {d['density']}\n",
                   ("settings", "get", "global", "device_name"): d["name"] + "\n",
                   ("settings", "get", "secure", "bluetooth_name"): d["name"] + "\n",
                   ("dumpsys", "power"): "mWakefulness=Awake\n",
                   ("dumpsys", "package", "com.synapse.screen"): "",
                   ("pidof", "com.synapse.screen"): ""}
        if tuple(argv) in answers:
            return answers[tuple(argv)]
        if argv[:2] == ["cmd", "package"]:
            return ("priority=0 preferredOrder=0 match=0x208000 specificIndex=-1 isDefault=true\n"
                    "com.android.chrome/com.google.android.apps.chrome.IntentDispatcher\n") if d["browser"] \
                else "No activity found\n"
        if argv[:2] == ["am", "start"] and "-d" in argv:
            url = argv[argv.index("-d") + 1]
            if "-a" in argv and url.startswith("http://localhost:"):  # The device's browser opening the page.
                w, h = d["window"]
                pyw = Path(sys.executable).with_name("pythonw.exe")
                self.windows.append(subprocess.Popen([str(pyw), str(HERE / "screenview.py"), d["name"], str(w),
                                                      str(h), str(d["x"]), url],
                                                     creationflags=0x08000000))
                return "Starting: Intent { act=android.intent.action.VIEW }\n"
        return ""


def serve(device, conn):
    streams = 0
    try:
        while True:
            head = read(conn, 24)
            cmd, a0, a1, length, _, _ = struct.unpack("<6I", head)
            data = read(conn, length) if length else b""
            if cmd == CNXN:
                d = device.spec
                conn.sendall(packet(CNXN, VERSION, MAXDATA, f"device::ro.product.name={d['model']};"
                                                            f"ro.product.model={d['model']};"
                                                            f"ro.product.device={d['model']};\0".encode()))
            elif cmd == OPEN:
                streams += 1
                local, mine = a0, streams
                service = data.rstrip(b"\0").decode("utf-8", "replace")
                conn.sendall(packet(OKAY, mine, local))
                if service.startswith("shell:"):
                    out = device.shell(service[len("shell:"):]).encode("utf-8")
                elif service.startswith("reverse:"):
                    log(device=device.spec["serial"], reverse=service)
                    out = b"OKAY"
                else:
                    log(device=device.spec["serial"], service=service)
                    out = b""
                if out:
                    conn.sendall(packet(WRTE, mine, local, out))
                conn.sendall(packet(CLSE, mine, local))
            # OKAY and CLSE from the host need no answer here.
    except (ConnectionError, OSError):
        pass
    finally:
        conn.close()


def listen(spec):
    device = Device(spec)
    server = socket.socket()
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("127.0.0.1", spec["port"]))
    server.listen(4)
    log(device=spec["serial"], listening=spec["port"])
    while True:
        conn, _ = server.accept()
        threading.Thread(target=serve, args=(device, conn), daemon=True).start()


if __name__ == "__main__":
    LOG.parent.mkdir(parents=True, exist_ok=True)
    specs = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    for spec in specs:
        threading.Thread(target=listen, args=(spec,), daemon=True).start()
    while True:
        time.sleep(3600)
