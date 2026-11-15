#!/usr/bin/env python3
"""Ground-truth screenshot of a cua QEMU VM through its QMP socket (QEMU's own framebuffer, which no in-guest capture
exclusion can affect). Runs on linux-host. Usage: qshot.py VMNAME OUT.png"""
import json
import os
import socket
import subprocess
import sys

name, out = sys.argv[1], os.path.abspath(sys.argv[2])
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


f.readline()  # greeting
call({"execute": "qmp_capabilities"})
r = call({"execute": "screendump", "arguments": {"filename": out, "format": "png"}})
print(out if "return" in r else r)
