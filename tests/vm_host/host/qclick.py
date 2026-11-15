#!/usr/bin/env python3
"""A real (hardware) left click or drag in a cua QEMU VM: moved and pressed through QMP on the VM's USB tablet, so
Windows in the guest sees device input, not injected input (unlike SendInput or mouse_event inside the guest). Runs on
linux-host.
Usage: qclick.py VMNAME X Y [--to X2 Y2]   (guest screen pixels on its 1280x800 screen; --to drags there)"""
import json
import socket
import subprocess
import sys
import time

WIDTH, HEIGHT = 1280, 800
args = sys.argv[1:]
to = rel = None
if "--to" in args:
    i = args.index("--to")
    to, args = (int(args[i + 1]), int(args[i + 2])), args[:i]
if "--rel" in args:  # Drag by DX DY mickeys on QEMU's relative (PS/2) mouse instead: Windows applies its ballistics.
    i = args.index("--rel")
    rel, args = (int(args[i + 1]), int(args[i + 2])), args[:i]
name, x, y = args[0], int(args[1]), int(args[2])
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


def move(px, py):
    send([{"type": "abs", "data": {"axis": "x", "value": round(px * 0x7FFF / WIDTH)}},
          {"type": "abs", "data": {"axis": "y", "value": round(py * 0x7FFF / HEIGHT)}}])


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
move(x, y)
time.sleep(0.3)
send([{"type": "btn", "data": {"down": True, "button": "left"}}])
if to:
    time.sleep(0.3)
    for i in range(1, 21):
        move(x + (to[0] - x) * i / 20, y + (to[1] - y) * i / 20)
        time.sleep(0.04)
    time.sleep(0.3)
elif rel:
    time.sleep(0.3)
    for _ in range(20):
        send([{"type": "rel", "data": {"axis": "x", "value": rel[0] // 20}},
              {"type": "rel", "data": {"axis": "y", "value": rel[1] // 20}}])
        time.sleep(0.04)
    time.sleep(0.6)
else:
    time.sleep(0.08)
send([{"type": "btn", "data": {"down": False, "button": "left"}}])
print(f"hardware {'drag' if to or rel else 'click'} at ({x},{y}){f' to {to}' if to else ''}"
      f"{f' by {rel} mickeys' if rel else ''}")
