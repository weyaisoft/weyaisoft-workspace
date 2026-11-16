#!/usr/bin/env python3
"""Black-box press-to-screen timing for a cua QEMU VM (linux-host only). Sends one hardware input through QMP on the
VM's USB tablet / keyboard and watches a screen region in QEMU's own framebuffer (QMP screendump, which no in-guest
capture exclusion affects) as fast as QMP returns frames. All times are host monotonic seconds, so neither app's code
is touched.

Usage: qwatch.py VM X0 Y0 X1 Y1 ACTION [--for S] [--settle N] [--save PREFIX] [--thresh T] [--pre S]
  region X0 Y0 X1 Y1 in guest screen px (1280x800). ACTION is one of:
    click:X:Y  rclick:X:Y  move:X:Y  key:QCODE  none  drag:X:Y:X2:Y2:STEPS:STEP_MS
Prints one JSON line: first change and settled time (ms after the input: a click's press (its release goes 80 ms
later, release_ms), a move, a key, a drag's first step), the frame interval, and the per-frame trace (ms, diff from the frame before the input, diff from the
previous frame). A frame differs where more than --thresh pixels (green channel) differ by more than 24 levels."""
import json
import os
import socket
import subprocess
import sys
import time
import zlib

W, H = 1280, 800
args = sys.argv[1:]


def opt(name, default, conv=str):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return conv(v)
    return default


dur = opt("--for", 3.0, float)
settle_n = opt("--settle", 8, int)
save = opt("--save", None)
thresh = opt("--thresh", 3, int)  # changed pixels that count as a change
pre = opt("--pre", 0.4, float)
track = opt("--track", None, int)  # drags: per frame, the leftmost dark pixel (r+g+b < 200) in this screen row
run_cmd = opt("--run", None)
final_s = opt("--final", None, float)  # keep every frame for this many seconds; done = first frame matching the last
dump = opt("--dump", None)  # folder: each changed region saved as PPM, named by its ms
name, x0, y0, x1, y1, action = args[0], *map(int, args[1:5]), args[5]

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
    send([{"type": "abs", "data": {"axis": "x", "value": round(px * 0x7FFF / W)}},
          {"type": "abs", "data": {"axis": "y", "value": round(py * 0x7FFF / H)}}])


def btn(b, down):
    send([{"type": "btn", "data": {"down": down, "button": b}}])


f.readline()
call({"execute": "qmp_capabilities"})
SHM = f"/dev/shm/qwatch-{os.getpid()}.ppm"


def grab():
    a = time.monotonic()
    r = call({"execute": "screendump", "arguments": {"filename": SHM}})
    b = time.monotonic()
    if "error" in r:
        sys.exit(r["error"])
    with open(SHM, "rb") as fh:
        data = fh.read()
    head_end = 0
    for _ in range(3):
        head_end = data.index(b"\n", head_end) + 1
    hdr = data[:head_end].split()
    fw, fh_ = int(hdr[1]), int(hdr[2])
    px = data[head_end:]
    rows = [px[(yy * fw + x0) * 3:(yy * fw + x1) * 3] for yy in range(y0, min(y1, fh_))]
    return (a + b) / 2, b"".join(rows), (fw, fh_), px


def diff(p, q):
    """Pixels (green channel of each) that differ by more than 24 levels."""
    if len(p) != len(q):
        return 10 ** 9
    return sum(1 for a, b in zip(p[1::3], q[1::3]) if abs(a - b) > 24)


def save_ppm(path, full, size):
    with open(path, "wb") as fh:
        fh.write(b"P6\n%d %d\n255\n" % size + full)


kind, *rest = action.split(":")
steps = []
t_down = None
if kind in ("click", "rclick", "move"):
    move(int(rest[0]) - 3, int(rest[1]))
    time.sleep(0.05)
    move(int(rest[0]), int(rest[1]))
    time.sleep(pre)
    t_base, base, size, base_full = grab()
    if kind == "move":
        move(int(rest[0]) + 1, int(rest[1]))
        t_in = time.monotonic()
    else:
        b = "right" if kind == "rclick" else "left"
        btn(b, True)
        t_down = t_in = time.monotonic()  # Times are from the press; the release goes out 80 ms later, in the loop.
elif kind == "hover":  # hover:X:Y:FX:FY - the pointer rests at FX,FY, then moves onto X,Y at the input time
    move(int(rest[2]), int(rest[3]))
    time.sleep(pre)
    t_base, base, size, base_full = grab()
    hx, hy = int(rest[0]), int(rest[1])
    for i in range(5, 0, -1):  # Arrives as a hand does: a few moves 10 ms apart, the last one onto the key.
        move(hx - 2 * i, hy)
        time.sleep(0.01)
    move(hx, hy)
    t_in = time.monotonic()
elif kind == "key":
    t_base, base, size, base_full = grab()
    call({"execute": "send-key", "arguments": {"keys": [{"type": "qcode", "data": k} for k in rest[0].split("-")]}})
    t_in = time.monotonic()
elif kind == "none":
    t_base, base, size, base_full = grab()
    t_in = time.monotonic()
    if run_cmd:  # --run CMD: started at the input time (start-up timing); its output goes to qwatch-run.log
        subprocess.Popen(run_cmd, shell=True, stdin=subprocess.DEVNULL, stdout=open("qwatch-run.log", "a"),
                         stderr=subprocess.STDOUT, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
elif kind == "drag":
    sx, sy, ex, ey, n, ms = map(int, rest)
    move(sx, sy)
    time.sleep(pre)
    btn("left", True)
    time.sleep(0.3)
    t_base, base, size, base_full = grab()
    t_in = time.monotonic()
else:
    sys.exit("unknown action")

frames = []
allregs = []  # every frame's region (--final only)
if final_s:
    dur = final_s
regs = []  # (ms, region) for each changed frame
edges = []
t_up = None
prev = base
first = last_change = saved_first = None
unchanged = 0
end = t_in + dur
drag_i = 0
full = base_full
while time.monotonic() < end:
    if kind == "drag" and drag_i < n and time.monotonic() >= t_in + drag_i * ms / 1000:
        drag_i += 1
        move(sx + (ex - sx) * drag_i / n, sy + (ey - sy) * drag_i / n)
        steps.append(round((time.monotonic() - t_in) * 1000, 1))
    if t_down is not None and t_up is None and time.monotonic() >= t_down + 0.08:
        btn(b, False)
        t_up = time.monotonic()
    t, reg, _, full = grab()
    d0, d1 = diff(reg, base), diff(reg, prev)
    ms_ = round((t - t_in) * 1000, 1)
    frames.append((ms_, d0, d1))
    if d1 > thresh or not regs:
        regs.append((ms_, reg))
        if dump:
            os.makedirs(dump, exist_ok=True)
            with open(os.path.join(dump, f"{ms_:08.1f}.ppm"), "wb") as fh:
                fh.write(b"P6 %d %d 255\n" % (x1 - x0, len(reg) // 3 // (x1 - x0)) + reg)
    if track is not None:
        row = (track - y0) * (x1 - x0) * 3
        edge = next((xx for xx in range(x1 - x0) if sum(reg[row + xx * 3:row + xx * 3 + 3]) < 200), None)
        edges.append((ms_, None if edge is None else edge + x0))
    if d0 > thresh and first is None:
        first, saved_first = frames[-1][0], full
    if d1 > thresh:
        last_change, unchanged = frames[-1][0], 0
    else:
        unchanged += 1
    prev = reg
    if final_s:
        allregs.append(zlib.compress(reg, 1))  # kept small: long start-up watches hold thousands
        continue  # --final: every frame is kept until the final frame's time; no early stop
    if kind != "drag" and first is not None and unchanged >= settle_n and (t_down is None or t_up is not None):
        break
if kind == "drag":
    btn("left", False)
gaps = [b[0] - a[0] for a, b in zip(frames, frames[1:])]
done = None
if final_s and first is not None:
    # done: the first frame from which every later frame matches the frame at --final seconds (a fade counts until it
    # ends, however small each step of it is). Each frame's difference from the final one goes in the trace as a 4th
    # value.
    final = zlib.decompress(allregs[-1])
    to_final = [diff(zlib.decompress(r), final) for r in allregs]
    frames = [(*f, d) for f, d in zip(frames, to_final)]
    i = len(to_final)
    while i > 0 and to_final[i - 1] <= thresh:
        i -= 1
    done = frames[i][0] if i < len(frames) else frames[-1][0]
elif first is not None:
    final = regs[-1][1]
    for ms_, reg in regs:
        if ms_ >= first and diff(reg, final) <= thresh:
            done = ms_
            break
out = {"action": action, "first_ms": first, "done_ms": done, "settled_ms": last_change, "frames": len(frames),
       "frame_gap_ms": {"min": min(gaps) if gaps else None, "mean": round(sum(gaps) / len(gaps), 1) if gaps else None,
                        "max": max(gaps) if gaps else None},
       "trace": frames}
if t_up is not None:
    out["release_ms"] = round((t_up - t_down) * 1000, 1)
if steps:
    out["steps_ms"] = steps
if track is not None:
    out["edges"] = edges
if save:
    save_ppm(save + "-before.ppm", base_full, size)
    if saved_first is not None:
        save_ppm(save + "-first.ppm", saved_first, size)
    save_ppm(save + "-after.ppm", full, size)
os.unlink(SHM)
print(json.dumps(out))
