#!/usr/bin/env python3
"""A hardware drag in a cua QEMU VM whose release Windows may never show the HUD (review A loop 3, IMP-0010): presses
the left button on QEMU's USB tablet at X Y, drags to X2 Y2, sends KEYS through QEMU's keyboard while the button is
still down (ctrl-alt-delete: the secure desktop, as the lock screen; alt-tab: a focus change), lets go while that is
up, sends esc when the keys were ctrl-alt-delete, then moves the pointer to X3 Y3 with no button held: the dock must
not follow it. Runs on linux-host.
Usage: qhold.py VMNAME X Y X2 Y2 KEYS X3 Y3   (guest screen pixels on its 1280x800 screen; KEYS like ctrl-alt-delete)"""
import json
import socket
import subprocess
import sys
import time

WIDTH, HEIGHT = 1280, 800
name, x, y, x2, y2, keys, x3, y3 = sys.argv[1], *map(int, sys.argv[2:6]), sys.argv[6], *map(int, sys.argv[7:9])
ps = subprocess.run(["pgrep", "-a", "qemu-system"], capture_output=True, text=True,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
sock = next((p[5:].split(",")[0] for line in ps.splitlines() if f"-name {name} " in line
             for p in line.split() if p.startswith("unix:") and "qmp" in p), None)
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
        if "error" in r:
            sys.exit(r["error"])
        if "return" in r:
            return r


def send(events):
    call({"execute": "input-send-event", "arguments": {"events": events}})


def move(px, py):
    send([{"type": "abs", "data": {"axis": "x", "value": round(px * 0x7FFF / WIDTH)}},
          {"type": "abs", "data": {"axis": "y", "value": round(py * 0x7FFF / HEIGHT)}}])


def glide(ax, ay, bx, by):
    for i in range(1, 21):
        move(ax + (bx - ax) * i / 20, ay + (by - ay) * i / 20)
        time.sleep(0.04)


def press(qcodes):
    call({"execute": "send-key", "arguments": {"keys": [{"type": "qcode", "data": k} for k in qcodes.split("-")]}})


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
move(x, y)
time.sleep(0.3)
send([{"type": "btn", "data": {"down": True, "button": "left"}}])
time.sleep(0.3)
glide(x, y, x2, y2)
time.sleep(0.5)
press(keys)
time.sleep(3)
send([{"type": "btn", "data": {"down": False, "button": "left"}}])  # Let go while the other desktop or window is up.
time.sleep(1)
if keys == "ctrl-alt-delete":
    press("esc")
time.sleep(3)
glide(x2, y2, x3, y3)  # No button held: the dock must stay put.
print(f"hardware drag ({x},{y}) to ({x2},{y2}), {keys} with the button down, let go there, then moved to ({x3},{y3})")
