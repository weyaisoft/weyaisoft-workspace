#!/usr/bin/env python3
"""synapse-host: Synapse's agent on a linked Linux host (docs/reference/overlay-buttons/linked-hosts.md), as
Synapse_Overlay's host_agent/agent.py. One file, Python 3 standard library only; Synapse's Set up copies it there.

It listens on 127.0.0.1 only (there is no option to listen anywhere else) and answers, to a request carrying the
host's token as a bearer and a loopback Host header:
- GET /status: data/schemas/host-status.v2 with "resources": cpu_pct (since the last ask), ram, disks (real
  filesystems) and gpus (amdgpu's VRAM from sysfs, an NVIDIA card's from nvidia-smi when installed), read from /proc
  and /sys; a part that cannot be read is left out and named in why. A mount this user may not read is left out of
  disks; any other mount that fails is named in why.disks beside the disks that were read. And t3: this host's own T3
  server: its version and uptime from T3's server-runtime.json and a connection to its port on 127.0.0.1, and its
  threads (agents running, queued, and waiting on the owner) from T3's API with a read-only token the agent gets itself
  (`t3 auth session issue --scope orchestration:read`, off the request on a thread of its own), keeps in
  ~/.config/synapse-host/t3-token readable by its owner only, and gets again when T3 refuses it. T3 not running, or
  its threads not read, is said in why.t3 or why.agents; neither makes the agent itself degraded.
- GET /cameras: {"cameras": [...]}: the V4L2 capture devices in /sys/class/video4linux (each device's first node),
  with their USB vendor and product (a PS3 Eye is 1415:2000, kind ps3eye). Listing opens no camera.
- GET /camera/<id>.mjpg: the camera as multipart JPEG from the host's ffmpeg, run only while this request is
  connected (one at a time per camera) and ended when it closes or ffmpeg sends nothing for STALL_S.

The token is read once at start from --token-file (default ~/.config/synapse-host/token), which must hold at least 32
characters and be readable by its owner only. Synapse reaches the agent through an SSH local forward, so nothing
listens beyond loopback on either side. synapse-host.service runs it as a systemd user unit.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import re
import select
import shutil
import signal
import socket
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.1.0"  # The overlay's synapse-host 1.1.0 answers the same: resources.t3 (host-status.v2).
TOKEN_MIN = 32
REAL_FS = {"ext2", "ext3", "ext4", "xfs", "btrfs", "zfs", "f2fs", "bcachefs", "jfs", "reiserfs", "nilfs2"}
VENDORS = {"0x1002": "AMD", "0x10de": "NVIDIA", "0x8086": "Intel"}
PS3EYE = ("1415", "2000")
CAMERA_ID = re.compile(r"^usb-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{8}$|^v4l-[0-9a-f]{8}$")
LOOPBACK_HOST = re.compile(r"^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$", re.I)
CONTROL = re.compile(r"[\x00-\x1f\x7f]")
MOUNT_ESCAPE = re.compile(r"\\([0-7]{3})")  # /proc/mounts writes a space as \040, a tab \011, a backslash \134.
SMI_S = 2  # Well inside Synapse's wait for /status (config.linked_hosts http_s).
SKIPPED_MOUNT = (PermissionError, FileNotFoundError)
CHUNK = 1 << 16
STOP_S = 3
WATCH_S = 0.5  # How often a stream's watcher looks at Synapse's socket and ffmpeg's last output.
STALL_S = 10  # A stream whose ffmpeg sends nothing for this long is ended (a camera that stopped sending frames).
T3_CONNECT_S, T3_HTTP_S = 0.5, 2.0
T3_BODY_MAX = 4 << 20
T3_MINT_S = 30
T3_RETRY_S = 300
T3_RUNNING = ("preparing", "starting", "running")
T3_TOKEN = re.compile(r"[!-~]{16,4096}")
RESOURCE_KEYS = ("cpu_pct", "ram", "disks", "gpus")  # The parts whose failure makes the agent degraded.


def gb(n):
    return round(n / (1 << 30), 1)


def mb(n):
    return int(n // (1 << 20))


def clean(text, most):
    return CONTROL.sub("", text).strip()[:most]


def pci_key(bus_id):
    """(domain, bus:device.function) from a PCI bus id however wide its domain (sysfs 0000:06:00.0, nvidia-smi
    00000000:06:00.0), or None when it is not one."""
    m = re.fullmatch(r"([0-9a-f]{1,8}):([0-9a-f]{2}:[0-9a-f]{2}\.[0-7])", bus_id.strip().lower())
    return (int(m.group(1), 16), m.group(2)) if m else None


class Host:
    """Reads this host's state under root (/ on a real host; a stand-in tree in tests)."""

    def __init__(self, root="/", statvfs=None, clock=time.monotonic, hostname=None, run=subprocess.run,
                 which=shutil.which, t3_home=None, token_dir=None, fetch=None, connect=None, now=time.time):
        self.root, self.statvfs, self.clock = root, statvfs or getattr(os, "statvfs", None), clock
        self.run, self.which = run, which
        self.hostname = hostname or socket.gethostname()
        self.started = clock()
        self.cpu_was = None
        self.lock = threading.Lock()
        home = os.environ.get("T3CODE_HOME") or os.path.expanduser("~/.t3")
        self.t3_home = t3_home or (home if root == "/" else self.path(".t3"))
        token_dir = token_dir or (os.path.expanduser("~/.config/synapse-host") if root == "/" else self.path(".config"))
        self.token_file = os.path.join(token_dir, "t3-token")
        self.fetch, self.connect, self.now = fetch or t3_fetch, connect or t3_connects, now
        self.t3_token = self.t3_refused = self.t3_tried = None
        self.t3_minting, self.t3_why = False, "no T3 read token yet"

    def path(self, *parts):
        return os.path.join(self.root, *[p.lstrip("/") for p in parts])

    def read(self, *parts):
        with open(self.path(*parts), encoding="utf-8", errors="replace") as f:
            return f.read()

    # Resources -------------------------------------------------------------------------------------------------------
    def cpu_pct(self):
        """CPU use since the last ask (since boot on the first)."""
        fields = self.read("proc/stat").split("\n", 1)[0].split()
        if not fields or fields[0] != "cpu":
            raise ValueError("/proc/stat has no cpu line")
        n = [int(x) for x in fields[1:9]]
        total, idle = sum(n), n[3] + n[4]
        with self.lock:
            was, self.cpu_was = self.cpu_was, (total, idle)
        if was is not None and total > was[0]:
            total, idle = total - was[0], idle - was[1]
        return round(100.0 * (total - idle) / total, 1) if total else 0.0

    def ram(self):
        info = {}
        for line in self.read("proc/meminfo").splitlines():
            key, _, rest = line.partition(":")
            parts = rest.split()
            if parts and parts[0].isdigit():
                info[key] = int(parts[0]) * 1024
        total, free = info["MemTotal"], info.get("MemAvailable", info.get("MemFree", 0))
        return {"used_mb": mb(total - free), "total_mb": mb(total)}

    def read_disks(self):
        """(disks, problem or None): each real filesystem once (by device, at the first of its mounts that reads): its
        mount point, free and total GB. A mount this user may not read is left out silently; another failure is the
        problem, naming the mount. OSError only when none could be read."""
        out, seen, first, problem = [], set(), None, None
        for line in self.read("proc/mounts").splitlines():
            parts = line.split()
            if len(parts) < 3 or parts[2] not in REAL_FS or parts[0] in seen:
                continue
            mount = MOUNT_ESCAPE.sub(lambda m: chr(int(m.group(1), 8)), parts[1])
            try:
                v = self.statvfs(mount)
            except OSError as e:
                first = first or e
                if problem is None and not isinstance(e, SKIPPED_MOUNT):
                    problem = f"{mount}: {type(e).__name__}: {e}"
                continue
            seen.add(parts[0])
            out.append({"mount": clean(mount, 128) or "/", "free_gb": gb(v.f_bavail * v.f_frsize),
                        "total_gb": gb(v.f_blocks * v.f_frsize)})
        if first is not None and not out:
            raise first
        return out[:16], problem

    def nvidia_vram(self):
        """{pci_key(bus id): (used MB, total MB)} from nvidia-smi; {} without it or when it fails."""
        exe = self.which("nvidia-smi")
        if exe is None:
            return {}
        try:
            done = self.run([exe, "--query-gpu=pci.bus_id,memory.used,memory.total", "--format=csv,noheader,nounits"],
                            capture_output=True, text=True, timeout=SMI_S, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            return {}
        out = {}
        for line in (done.stdout or "").splitlines():
            parts = [x.strip() for x in line.split(",")]
            if len(parts) == 3 and parts[1].isdigit() and parts[2].isdigit() and pci_key(parts[0]):
                out[pci_key(parts[0])] = (int(parts[1]), int(parts[2]))
        return out

    def gpus(self):
        """Each DRM card: its name (product_name, else vendor and PCI ids) and its VRAM where its driver says (amdgpu)
        or nvidia-smi does (NVIDIA)."""
        drm, out, smi = self.path("sys/class/drm"), [], None
        for card in sorted(os.listdir(drm)) if os.path.isdir(drm) else []:
            if not re.fullmatch(r"card\d+", card):
                continue
            dev = os.path.join("sys/class/drm", card, "device")

            def opt(name, dev=dev):
                try:
                    return self.read(dev, name).strip()
                except OSError:
                    return None
            vendor, device = opt("vendor"), opt("device")
            name = opt("product_name") or f"{VENDORS.get(vendor, 'GPU')} {(vendor or '?')[2:]}:{(device or '?')[2:]}"
            gpu = {"name": clean(name, 128) or card}
            total, used = opt("mem_info_vram_total"), opt("mem_info_vram_used")
            if total and total.isdigit():
                gpu["total_mb"] = mb(int(total))
                gpu["used_mb"] = mb(int(used)) if used and used.isdigit() else None
            elif vendor == "0x10de":
                smi = self.nvidia_vram() if smi is None else smi
                slot = re.search(r"^PCI_SLOT_NAME=(\S+)$", opt("uevent") or "", re.M)
                bus = pci_key(slot.group(1)) if slot else None
                if bus is not None and bus in smi:
                    gpu["used_mb"], gpu["total_mb"] = smi[bus]
            out.append(gpu)
        return out[:8]

    # This host's T3 --------------------------------------------------------------------------------------------------
    def t3(self):
        """(t3, why): t3 is {version?, uptime_s?, agents?} while this host's T3 answers on its port, else None; why is
        {"t3": why not} or {"agents": why its threads were not read}."""
        try:
            with open(os.path.join(self.t3_home, "userdata", "server-runtime.json"), encoding="utf-8") as f:
                doc = json.loads(f.read())
        except FileNotFoundError:
            there = os.path.isdir(self.t3_home)
            return None, {"t3": "T3 is not running (no server-runtime.json)" if there else "T3 is not set up here"}
        except (OSError, UnicodeDecodeError, ValueError):
            return None, {"t3": "T3's server-runtime.json could not be read"}
        port = doc.get("port") if isinstance(doc, dict) else None
        if type(port) is not int or not 0 < port < 65536:
            return None, {"t3": "T3's server-runtime.json names no port"}
        if not self.connect("127.0.0.1", port):
            return None, {"t3": f"T3 is not running (it does not answer on port {port})"}
        out = {}
        version = doc.get("serverVersion")
        if isinstance(version, str) and re.fullmatch(r"[!-~][ -~]{0,63}", version):
            out["version"] = version
        started = iso_time(doc.get("startedAt"))
        if started is not None:
            out["uptime_s"] = min(3153600000, max(0, round(self.now() - started)))
        agents, why = self.agents(f"http://127.0.0.1:{port}")
        if agents is not None:
            out["agents"] = agents
        return out, ({"agents": why} if why else {})

    def agents(self, origin):
        """({running, queued, waiting}, None) from T3's shell snapshot, or (None, why not)."""
        token = self.token()
        if token is None:
            return None, "getting a T3 read token" if self.t3_minting else self.t3_why
        shell, why, code = self.fetch(origin + "/api/orchestration/shell",
                                      {"Authorization": f"Bearer {token}", "x-t3-orchestration-protocol": "2"})
        if code in (401, 403):  # Revoked or expired: a new one, no sooner than T3_RETRY_S after the last ask.
            with self.lock:
                if self.t3_token == token:
                    self.t3_token, self.t3_refused = None, token
            self.t3_why = "T3 refused its read token"
            self.token()
            return None, self.t3_why
        if why:
            return None, f"T3's API: {why}"
        if not (isinstance(shell, dict) and isinstance(shell.get("threads"), list)):
            return None, "T3's API answered in a shape this agent does not read"
        running = queued = waiting = 0
        for t in shell["threads"]:
            if not isinstance(t, dict) or not isinstance(t.get("id"), str):
                continue
            status = t["status"] if isinstance(t.get("status"), str) else "unknown"
            pending = t.get("pendingRuntimeRequest")
            wait = (isinstance(pending, dict) and pending.get("blocking") is not False) or status == "waiting"
            waiting += wait
            running += status in T3_RUNNING and not wait
            queued += status == "queued"
        return {"running": running, "queued": queued, "waiting": waiting}, None

    def token(self):
        """The read token: held, else its file's (unless T3 refused that one), else asked of T3 on a thread of its own
        (None meanwhile, and after a failure until T3_RETRY_S has passed)."""
        with self.lock:
            if self.t3_token:
                return self.t3_token
        kept = kept_t3_token(self.token_file)
        with self.lock:
            if kept and kept != self.t3_refused:
                self.t3_token = kept
                return kept
            if self.t3_minting or (self.t3_tried is not None and self.clock() - self.t3_tried < T3_RETRY_S):
                return None
            self.t3_minting, self.t3_tried = True, self.clock()
        threading.Thread(target=self.mint, daemon=True, name="synapse-host-t3-token").start()
        return None

    def mint(self):
        """Ask this host's T3 for a read-only token and keep it in an owner-only file. The token is never logged."""
        try:
            exe = self.which("t3")
            if exe is None:
                raise ValueError("T3's t3 command is not on this host's PATH")
            done = self.run([exe, "auth", "session", "issue", "--scope", "orchestration:read", "--label",
                             "synapse-host", "--token-only"], capture_output=True, text=True, timeout=T3_MINT_S,
                            stdin=subprocess.DEVNULL)
            words = (done.stdout or "").split()
            token = words[-1] if words else ""
            if done.returncode != 0 or not T3_TOKEN.fullmatch(token):
                raise ValueError(f"t3 auth session issue failed (exit {done.returncode})")
            os.makedirs(os.path.dirname(self.token_file), mode=0o700, exist_ok=True)
            fd = os.open(self.token_file + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(token + "\n")
            os.replace(self.token_file + ".new", self.token_file)
            with self.lock:
                self.t3_token, self.t3_refused = token, None
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            self.t3_why = clean(f"could not get a T3 read token: {e}", 160)
        finally:
            with self.lock:
                self.t3_minting = False

    def status(self):
        """host-status.v2 with resources; a part that cannot be read is named in resources.why. Only this host's own
        resources make the agent degraded."""
        res, why = {}, {}
        for key, read in (("cpu_pct", self.cpu_pct), ("ram", self.ram), ("disks", self.read_disks), ("gpus", self.gpus)):
            try:
                res[key] = read()
            except (OSError, ValueError, KeyError) as e:
                why[key] = clean(f"{type(e).__name__}: {e}", 160)
        if "disks" in res:
            res["disks"], problem = res["disks"]
            if problem:
                why["disks"] = clean(problem, 160)
        missing = [k for k in RESOURCE_KEYS if k in why]
        t3, t3_why = self.t3()
        if t3 is not None:
            res["t3"] = t3
        why.update({k: clean(v, 160) for k, v in t3_why.items()})
        if why:
            res["why"] = why
        up = self.clock() - self.started
        return {"state": "degraded" if missing else "ok", "version": VERSION, "uptime_s": round(up),
                "detail": clean(f"synapse-host on {self.hostname}"
                                + (f"; not read: {', '.join(missing)}" if missing else ""), 200),
                "resources": res}

    # Cameras ---------------------------------------------------------------------------------------------------------
    def _usb_of(self, node_dir):
        """The USB device a V4L2 node hangs off: (vendor, product, product name, its sysfs name) or None."""
        here = os.path.realpath(os.path.join(node_dir, "device"))
        top = os.path.realpath(self.path("sys"))
        while here.startswith(top) and here != top:
            vid, pid = os.path.join(here, "idVendor"), os.path.join(here, "idProduct")
            if os.path.isfile(vid) and os.path.isfile(pid):
                def opt(name):
                    try:
                        with open(os.path.join(here, name), encoding="utf-8", errors="replace") as f:
                            return f.read().strip()
                    except OSError:
                        return ""
                return opt("idVendor").lower(), opt("idProduct").lower(), opt("product"), os.path.basename(here)
            here = os.path.dirname(here)
        return None

    def cameras(self):
        """[{id, name, kind, usb, node}] for each capture device's first node, by node name."""
        base, out = self.path("sys/class/video4linux"), []
        names = sorted(os.listdir(base), key=lambda n: (len(n), n)) if os.path.isdir(base) else []
        for node in names:
            if not re.fullmatch(r"video\d+", node):
                continue
            d = os.path.join(base, node)
            try:
                if self.read("sys/class/video4linux", node, "index").strip() != "0":
                    continue  # A device's other nodes (metadata) are not its picture.
                v4l_name = self.read("sys/class/video4linux", node, "name").strip()
            except OSError:
                continue
            usb = self._usb_of(d)
            if usb and re.fullmatch(r"[0-9a-f]{4}", usb[0]) and re.fullmatch(r"[0-9a-f]{4}", usb[1]):
                vid, pid, product, port = usb
                cam_id = f"usb-{vid}-{pid}-{hashlib.sha1(port.encode('utf-8')).hexdigest()[:8]}"
                kind = "ps3eye" if (vid, pid) == PS3EYE else "webcam"
                name = "PS3 Eye" if kind == "ps3eye" else (product or v4l_name)
                cam = {"id": cam_id, "name": clean(name, 40) or "Camera", "kind": kind, "usb": f"{vid}:{pid}"}
            else:
                real = os.path.realpath(os.path.join(d, "device"))
                cam = {"id": f"v4l-{hashlib.sha1(real.encode('utf-8')).hexdigest()[:8]}",
                       "name": clean(v4l_name, 40) or "Camera", "kind": "webcam"}
            cam["node"] = "/dev/" + node
            out.append(cam)
        return out[:16]

    def node_of(self, cam_id):
        return next((c["node"] for c in self.cameras() if c["id"] == cam_id), None)


# The stream ------------------------------------------------------------------------------------------------------------
def ffmpeg_argv(ffmpeg, node):
    """ffmpeg reading node and writing multipart JPEG (boundary "ffmpeg") at no more than 30 frames a second."""
    return [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "v4l2", "-i", node, "-an", "-r", "30",
            "-f", "mpjpeg", "-q:v", "5", "pipe:1"]


def end(proc):
    """End a stream's ffmpeg: terminate, then kill if it has not gone in STOP_S."""
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(STOP_S)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(STOP_S)


def read_some(pipe):
    return pipe.read1(CHUNK) if hasattr(pipe, "read1") else pipe.read(CHUNK)


# The server ------------------------------------------------------------------------------------------------------------
class Agent(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, token, host, ffmpeg="ffmpeg", popen=subprocess.Popen):
        self.token, self.host, self.ffmpeg, self.popen = token.encode("utf-8"), host, ffmpeg, popen
        self.streaming, self.procs, self.slock = set(), set(), threading.Lock()
        super().__init__(("127.0.0.1", port), Handler)

    def close_streams(self):
        with self.slock:
            procs = list(self.procs)
        for p in procs:
            end(p)


class Handler(BaseHTTPRequestHandler):
    server_version = f"synapse-host/{VERSION}"
    sys_version = ""
    timeout = 30  # A request that sends nothing for this long is dropped.

    def log_message(self, fmt, *args):  # Nothing logged per request: no paths or headers in the journal.
        pass

    def _send(self, code, doc):
        body = json.dumps(doc).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _allowed(self):
        """A loopback Host header and the host's token as a bearer; anything else is refused, saying only that."""
        if not LOOPBACK_HOST.fullmatch(self.headers.get("Host", "")):
            self._send(403, {"error": "refused"})
            return False
        given = self.headers.get("Authorization", "")
        if not (given.startswith("Bearer ") and hmac.compare_digest(given[7:].encode("utf-8"), self.server.token)):
            self._send(401, {"error": "refused"})
            return False
        return True

    def do_GET(self):  # noqa: N802 - http.server's name.
        if not self._allowed():
            return
        path = self.path.split("?", 1)[0]
        if path == "/status":
            self._send(200, self.server.host.status())
        elif path == "/cameras":
            try:
                cams = self.server.host.cameras()
            except OSError as e:
                self._send(500, {"error": clean(f"cameras could not be listed: {e}", 200)})
                return
            self._send(200, {"cameras": [{k: c[k] for k in ("id", "name", "kind", "usb") if k in c} for c in cams]})
        elif path.startswith("/camera/") and path.endswith(".mjpg") and CAMERA_ID.fullmatch(path[8:-5]):
            self._stream(path[8:-5])
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        self._send(405, {"error": "only GET"})

    do_PUT = do_DELETE = do_PATCH = do_POST

    def _stream(self, cam_id):
        server = self.server
        node = server.host.node_of(cam_id)
        if node is None:
            self._send(404, {"error": "no such camera connected"})
            return
        exe = shutil.which(server.ffmpeg)
        if exe is None:
            self._send(503, {"error": f"ffmpeg is not installed on {clean(server.host.hostname, 64)}"})
            return
        with server.slock:
            if cam_id in server.streaming:
                self._send(409, {"error": "the camera is already streaming"})
                return
            server.streaming.add(cam_id)
        proc = None
        try:
            proc = server.popen(ffmpeg_argv(exe, node), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, start_new_session=True)
            with server.slock:
                server.procs.add(proc)
            last = [time.monotonic()]
            threading.Thread(target=self._watch, args=(proc, last), daemon=True).start()
            chunk = read_some(proc.stdout)
            if not chunk:
                try:
                    proc.wait(STOP_S)
                except subprocess.TimeoutExpired:
                    pass
                self._send(502, {"error": f"ffmpeg could not read the camera (exit {proc.returncode})"})
                return
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=ffmpeg")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            while chunk:
                last[0] = time.monotonic()
                self.wfile.write(chunk)
                chunk = read_some(proc.stdout)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, socket.timeout):
            pass  # Synapse closed the stream: the camera stops below.
        finally:
            if proc is not None:
                end(proc)
                with server.slock:
                    server.procs.discard(proc)
            with server.slock:
                server.streaming.discard(cam_id)

    def _watch(self, proc, last):
        """End the stream's ffmpeg once Synapse has gone (its socket reads end or fail) or ffmpeg has sent nothing for
        STALL_S: the stream loop blocks reading ffmpeg and would otherwise notice a closed socket only on its next
        write, which a camera that stopped sending frames never makes."""
        sock = self.connection
        while proc.poll() is None:
            try:
                ready, _, _ = select.select([sock], [], [], WATCH_S)
                if ready and not sock.recv(4096):  # Synapse sends nothing after its request: data is dropped.
                    break
            except (OSError, ValueError):
                break
            if time.monotonic() - last[0] > STALL_S:
                break
        end(proc)


# Start -----------------------------------------------------------------------------------------------------------------
def iso_time(text):
    """Seconds since 1970 from T3's ISO time (2026-11-13T00:08:12.705Z), or None."""
    if not isinstance(text, str):
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def t3_connects(host, port, timeout=T3_CONNECT_S):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # The token never follows a redirect.


def t3_fetch(url, headers, timeout=T3_HTTP_S):
    """(JSON value, None, HTTP status) or (None, why not, status or None) from a GET on this host's T3; never raises."""
    try:
        with urllib.request.build_opener(_NoRedirect).open(urllib.request.Request(url, headers=headers),
                                                           timeout=timeout) as reply:
            code, body = reply.status, reply.read(T3_BODY_MAX + 1)
    except urllib.error.HTTPError as e:
        return None, f"HTTP {e.code}", e.code
    except (OSError, ValueError) as e:
        return None, clean(f"{type(e).__name__}: {e}", 120), None
    if len(body) > T3_BODY_MAX:
        return None, "its reply is too big", code
    try:
        return json.loads(body.decode("utf-8")), None, code
    except (UnicodeDecodeError, ValueError):
        return None, "its reply is not JSON", code


def kept_t3_token(path):
    """The T3 read token the agent kept, or None when there is none, it is not one, or others may read its file."""
    try:
        info = os.stat(path)
        with open(path, encoding="utf-8") as f:
            token = f.read().strip()
    except (OSError, UnicodeDecodeError):
        return None
    if os.name == "posix" and info.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        return None
    return token if T3_TOKEN.fullmatch(token) else None


def read_token(path):
    """The token file's text; ValueError when it is missing, short or readable by anyone but its owner."""
    try:
        info = os.stat(path)
        with open(path, encoding="utf-8") as f:
            token = f.read().strip()
    except OSError as e:
        raise ValueError(f"token file {path} could not be read ({type(e).__name__})") from None
    if os.name == "posix" and info.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        raise ValueError(f"token file {path} is readable by others (chmod 600 it)")
    if len(token) < TOKEN_MIN or CONTROL.search(token) or " " in token:
        raise ValueError(f"token file {path} must hold one token of at least {TOKEN_MIN} characters")
    return token


def main(argv=None):
    parser = argparse.ArgumentParser(description="synapse-host: Synapse's agent (listens on 127.0.0.1 only)")
    parser.add_argument("--port", type=int, required=True, help="the loopback port to listen on")
    parser.add_argument("--token-file", default=os.path.expanduser("~/.config/synapse-host/token"))
    parser.add_argument("--root", default="/", help="where /proc and /sys are read from (tests use a stand-in)")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="the ffmpeg to run for a camera")
    args = parser.parse_args(argv)
    if not 0 <= args.port <= 65535:
        parser.error("--port must be 0 to 65535")
    try:
        token = read_token(args.token_file)
    except ValueError as e:
        print(f"synapse-host: {e}", file=sys.stderr)
        return 2
    agent = Agent(args.port, token, Host(args.root), ffmpeg=args.ffmpeg)

    def stop(_sig, _frame):
        threading.Thread(target=agent.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    print(f"synapse-host {VERSION} listening on 127.0.0.1:{agent.server_address[1]}", flush=True)
    try:
        agent.serve_forever(poll_interval=0.5)
    finally:
        agent.close_streams()
        agent.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
