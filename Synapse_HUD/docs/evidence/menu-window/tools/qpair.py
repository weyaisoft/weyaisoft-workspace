#!/usr/bin/env python3
"""Two hardware clicks in a cua QEMU VM through QMP on the VM's USB tablet (as qclick.py), timed from one process so
the gap between them is exact: the first opens a menu, the second comes GAP seconds after the first press.
Runs on linux-host.
Usage: qpair.py VM X1 Y1 B1 X2 Y2 B2 GAP   (guest screen px on its 1280x800 screen; B1, B2 are left or right; each
press is released 80 ms later). The pointer comes onto X1, Y1 in a few moves, rests 0.3 s, then the first press.
Prints one JSON line: the gap and each press's and release's time (ms from the first press)."""
import json
import socket
import subprocess
import sys
import time

WIDTH, HEIGHT = 1280, 800
name, x1, y1, b1, x2, y2, b2, gap = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], int(sys.argv[5]), \
    int(sys.argv[6]), sys.argv[7], float(sys.argv[8])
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


def btn(b, down):
    send([{"type": "btn", "data": {"down": down, "button": b}}])


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
for i in range(1, 6):
    move(x1 - 5 + i, y1)
    time.sleep(0.05)
time.sleep(0.3)
times = {}
t0 = time.monotonic()
btn(b1, True)
times["press1"] = 0.0
while time.monotonic() < t0 + 0.08:
    time.sleep(0.001)
btn(b1, False)
times["release1"] = (time.monotonic() - t0) * 1000
if (x2, y2) != (x1, y1):
    while time.monotonic() < t0 + gap - 0.01:
        time.sleep(0.001)
    move(x2, y2)
while time.monotonic() < t0 + gap:
    time.sleep(0.0005)
btn(b2, True)
t2 = time.monotonic()
times["press2"] = (t2 - t0) * 1000
while time.monotonic() < t2 + 0.08:
    time.sleep(0.001)
btn(b2, False)
times["release2"] = (time.monotonic() - t0) * 1000
print(json.dumps({"gap": gap, **{k: round(v, 1) for k, v in times.items()}}))
