#!/usr/bin/env python3
"""Press to screen change, timed black-box in a cua QEMU VM (docs/evidence/update-path): a hardware click on QEMU's
USB tablet (as qclick.py), then QEMU's own framebuffer dumped over and over until a region of the screen changes. The
same way for any program in the guest, so the HUD and Synapse_Overlay are timed alike. Runs on linux-host.

Usage: qtime.py VMNAME X Y --region X0 Y0 X1 Y1 [--right] [--away AX AY] [--wait S] [--gap MS] [--label L]
  X Y      where to click (guest screen px, 1280x800)
  region   the part of the screen watched (x1, y1 exclusive), where the click's effect shows and the key itself does
           not (its hover and pressed looks are not the effect)
  away     where the pointer rests before and goes straight after the click (default 640 700), so no tooltip or hover
           look lands in the region
  wait     how long to keep dumping after the click (default 2.5 s)
  gap      ms to wait between dumps (default 0: about 4 ms apart on linux-host)
Prints one JSON line: first_ms (the first dump that differs from the one before the click), final_ms (the first dump
that already matches the last one: the screen had settled), the dumps taken and their mean spacing in ms. Each time
is when that dump returned, so it is at most one spacing late. first_ms is null when nothing changed."""
import argparse
import json
import os
import socket
import subprocess
import sys
import time

WIDTH, HEIGHT = 1280, 800
ap = argparse.ArgumentParser()
ap.add_argument("vm")
ap.add_argument("x", type=int)
ap.add_argument("y", type=int)
ap.add_argument("--region", type=int, nargs=4, required=True)
ap.add_argument("--right", action="store_true")
ap.add_argument("--away", type=int, nargs=2, default=[640, 700])
ap.add_argument("--wait", type=float, default=2.5)
ap.add_argument("--label", default="")
ap.add_argument("--gap", type=float, default=0)
a = ap.parse_args()

sock = None
ps = subprocess.run(["pgrep", "-a", "qemu-system"], capture_output=True, text=True,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
for line in ps.splitlines():
    if f"-name {a.vm} " in line:
        for part in line.split():
            if part.startswith("unix:") and "qmp" in part:
                sock = part[5:].split(",")[0]
if not sock:
    sys.exit(f"no QMP socket for {a.vm}")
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
    return [{"type": "abs", "data": {"axis": "x", "value": round(px * 0x7FFF / WIDTH)}},
            {"type": "abs", "data": {"axis": "y", "value": round(py * 0x7FFF / HEIGHT)}}]


DUMP = f"/dev/shm/qtime-{a.vm}.ppm"
x0, y0, x1, y1 = a.region


def dump():
    r = call({"execute": "screendump", "arguments": {"filename": DUMP, "format": "ppm"}})
    if "error" in r:
        sys.exit(r["error"])
    with open(DUMP, "rb") as fh:
        data = fh.read()
    head = 0
    for _ in range(3):  # P6, the size, the depth: three header lines.
        head = data.index(b"\n", head) + 1
    w = int(data[3:data.index(b"\n", 3)].split()[0])
    return b"".join(data[head + (y * w + x0) * 3: head + (y * w + x1) * 3] for y in range(y0, y1))


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
button = "right" if a.right else "left"
send(move(*a.away))
time.sleep(0.8)  # Whatever the pointer's move started has settled.
before = dump()
send(move(a.x, a.y))  # On its own report first: Raw Input puts a press where the pointer was before its report moved
time.sleep(0.05)  # it, so a press in the moving report is not where the page got it (the HUD ignores such a click).
t0 = time.monotonic()
send([{"type": "btn", "data": {"down": True, "button": button}}])
send([{"type": "btn", "data": {"down": False, "button": button}}])
send(move(*a.away))
frames = []
while time.monotonic() - t0 < a.wait:
    frames.append((time.monotonic() - t0, dump()))
    time.sleep(a.gap / 1000)
os.unlink(DUMP)
first = next((t for t, fr in frames if fr != before), None)
last = frames[-1][1]
final = next((t for t, fr in frames if fr == last), None) if first is not None else None
spacing = (frames[-1][0] - frames[0][0]) / max(1, len(frames) - 1) * 1000
print(json.dumps({"label": a.label, "first_ms": None if first is None else round(first * 1000),
                  "final_ms": None if final is None else round(final * 1000), "dumps": len(frames),
                  "spacing_ms": round(spacing, 1)}))
