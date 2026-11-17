#!/usr/bin/env python3
"""Hardware key-downs and key-ups one at a time on a cua QEMU VM's keyboard, through QMP input-send-event, so a key can
be held across something else (PR 249 review A's desktop switch fix: Ctrl and Alt held into Ctrl+Alt+Del and let go on
the secure desktop). Runs on linux-host.
Usage: qkeyseq.py VMNAME STEP [STEP ...]   each STEP is d:QCODE (key down), u:QCODE (key up) or w:SECONDS (wait),
such as d:ctrl d:alt w:0.5 d:delete u:delete w:3 u:ctrl u:alt w:1 d:esc u:esc"""
import json
import socket
import subprocess
import sys
import time

name, steps = sys.argv[1], sys.argv[2:]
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


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
for step in steps:
    kind, value = step.split(":", 1)
    if kind == "w":
        time.sleep(float(value))
        continue
    call({"execute": "input-send-event", "arguments": {"events": [
        {"type": "key", "data": {"down": kind == "d", "key": {"type": "qcode", "data": value}}}]}})
    time.sleep(0.05)
print("hardware key steps " + " ".join(steps))
