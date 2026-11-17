#!/usr/bin/env python3
"""Frame by frame after a hardware press, in a cua QEMU VM (issue 179): a hardware click on QEMU's USB tablet (as
qtime.py), then QEMU's own framebuffer dumped over and over for --wait seconds. Every dump whose region differs from
the one before is saved as OUT/NNNN-<ms>.png (the region only), with the dump before the press as OUT/before.png.
A blank frame is one where the dock's region holds none of the dock: --dock X0 Y0 X1 Y1 names a box inside the dock
(its background, away from the keys and the pointer), and a frame where fewer than half of that box's pixels match
the before frame's is counted as the dock gone. Runs on linux-host.

Usage: qframes.py VMNAME X Y --region X0 Y0 X1 Y1 --dock X0 Y0 X1 Y1 --out DIR [--away AX AY] [--wait S]
Prints one JSON line: changes [[ms, pixels changed]], gone [ms of each frame with the dock gone], dumps, spacing."""
import argparse
import json
import os
import socket
import subprocess
import sys
import time

from PIL import Image

WIDTH, HEIGHT = 1280, 800
ap = argparse.ArgumentParser()
ap.add_argument("vm")
ap.add_argument("x", type=int)
ap.add_argument("y", type=int)
ap.add_argument("--region", type=int, nargs=4, required=True)
ap.add_argument("--dock", type=int, nargs=4, required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--away", type=int, nargs=2, default=[1100, 500])
ap.add_argument("--wait", type=float, default=1.5)
ap.add_argument("--label", default="")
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


DUMP = f"/dev/shm/qframes-{a.vm}.ppm"
x0, y0, x1, y1 = a.region


def dump():
    r = call({"execute": "screendump", "arguments": {"filename": DUMP, "format": "ppm"}})
    if "error" in r:
        sys.exit(r["error"])
    with open(DUMP, "rb") as fh:
        return fh.read()


def crop(data):
    head = 0
    for _ in range(3):  # P6, the size, the depth: three header lines.
        head = data.index(b"\n", head) + 1
    w = int(data[3:data.index(b"\n", 3)].split()[0])
    return b"".join(data[head + (y * w + x0) * 3: head + (y * w + x1) * 3] for y in range(y0, y1))


def box(fr, b):
    """The pixels of box b (screen px) out of a region crop."""
    bx0, by0, bx1, by1 = b
    rw = x1 - x0
    return [fr[((y - y0) * rw + (x - x0)) * 3:((y - y0) * rw + (x - x0)) * 3 + 3]
            for y in range(by0, by1) for x in range(bx0, bx1)]


os.makedirs(a.out, exist_ok=True)
f.readline()  # greeting
call({"execute": "qmp_capabilities"})
send(move(*a.away))
time.sleep(0.8)
before = crop(dump())
send(move(a.x, a.y))
time.sleep(0.05)
t0 = time.monotonic()
send([{"type": "btn", "data": {"down": True, "button": "left"}}])
send([{"type": "btn", "data": {"down": False, "button": "left"}}])
send(move(*a.away))
frames = []
while time.monotonic() - t0 < a.wait:
    frames.append((time.monotonic() - t0, crop(dump())))
os.unlink(DUMP)
size = (x1 - x0, y1 - y0)
Image.frombytes("RGB", size, before).save(os.path.join(a.out, "before.png"))
ref = box(before, a.dock)
changes, gone, prev = [], [], before
for i, (t, fr) in enumerate(frames):
    if fr == prev:
        continue
    ms = round(t * 1000, 1)
    diff = sum(1 for j in range(0, len(fr), 3) if fr[j:j + 3] != prev[j:j + 3])
    changes.append((ms, diff))
    same = sum(1 for p, q in zip(box(fr, a.dock), ref) if p == q)
    if same * 2 < len(ref):
        gone.append(ms)
    Image.frombytes("RGB", size, fr).save(os.path.join(a.out, f"{i:04d}-{ms:07.1f}.png"))
    prev = fr
span = (frames[-1][0] - frames[0][0]) / max(1, len(frames) - 1) * 1000 if frames else None
print(json.dumps({"label": a.label, "changes": changes, "gone": gone, "dumps": len(frames),
                  "spacing_ms": round(span, 2) if span else None}))
