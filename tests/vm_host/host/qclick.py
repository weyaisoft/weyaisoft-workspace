#!/usr/bin/env python3
"""A real (hardware) left click in a cua QEMU VM: moved and pressed through QMP on the VM's USB tablet, so Windows in
the guest sees device input, not injected input (unlike SendInput or mouse_event inside the guest). Runs on linux-host.
Usage: qclick.py VMNAME X Y [WIDTH HEIGHT]   (guest screen pixels; the screen is 1280x800 unless given)"""
import json
import socket
import subprocess
import sys
import time

name, x, y = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
width, height = (int(sys.argv[4]), int(sys.argv[5])) if len(sys.argv) > 5 else (1280, 800)
sock = None
ps = subprocess.run(["pgrep", "-a", "qemu-system"], capture_output=True, text=True,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
for line in ps.splitlines():
    if f"-name {name} " in line:
        for part in line.split():
            if part.startswith("unix:") and "qmp" in part:
                sock = part[5:].split(",")[0]
if not sock:
    sys.exit(f"no QMP socket for {name}")
s = socket.socket(socket.AF_UNIX)
s.connect(sock)
f = s.makefile("rw")


def call(cmd):
    f.write(json.dumps(cmd) + "\n")
    f.flush()
    while True:
        r = json.loads(f.readline())
        if "return" in r or "error" in r:
            return r


def send(events):
    r = call({"execute": "input-send-event", "arguments": {"events": events}})
    if "error" in r:
        sys.exit(r["error"])


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
send([{"type": "abs", "data": {"axis": "x", "value": round(x * 0x7FFF / width)}},
      {"type": "abs", "data": {"axis": "y", "value": round(y * 0x7FFF / height)}}])
time.sleep(0.3)
send([{"type": "btn", "data": {"down": True, "button": "left"}}])
time.sleep(0.08)
send([{"type": "btn", "data": {"down": False, "button": "left"}}])
print(f"hardware click at ({x},{y})")
