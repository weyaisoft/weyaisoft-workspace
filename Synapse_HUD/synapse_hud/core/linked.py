"""Linked hosts (docs/reference/overlay-buttons/linked-hosts.md), ported from Synapse_Overlay's host_agent/link.py: the
HUD's side of synapse-host, the agent Set up installs on another PC (synapse_hud/linked_host/agent.py).

LinkedHosts keeps one SSH local forward per row of the linked hosts setting (the setting config.linked_hosts names):
Windows' own ssh.exe, hidden, BatchMode so it never asks for a password, 127.0.0.1:<a free port here> to
127.0.0.1:<agent port> there, so nothing listens beyond loopback on either side. Its worker thread reads each host's
/status (data/schemas/host-status.v2) and /cameras (host-cameras.v1) every refresh_s seconds with the row's token,
which is sealed as the row's secret field and never stored in the row; a reply that fails its schema is refused with
the reason. The stack monitor's Linked hosts card (hosts(), readers.linked_hosts) and the cameras' finding
(cameras_found()) read what it kept; Settings draws each row's status and its Set up (row_view, act). A tunnel that
ends is started again after retry_s. Times and words come from the config.linked_hosts record.

LinkedReader reads a linked camera's multipart JPEG stream through the tunnel; the cameras' feeds open it only while
something views the camera, and stopping it closes the connection, which ends ffmpeg there.

Set up (the owner's Set up on a row in Settings, or an agent's linked_host_set on his Approve): the token (made here when
the row has none, then sealed as the row's), the port, agent.py and synapse-host.service are written over SSH with
their line endings made LF, then the user unit is enabled and started. It changes nothing else on the host.
"""
from __future__ import annotations

import hashlib
import http.client
import json
import os
import secrets
import socket
import subprocess
import threading
import time
from pathlib import Path

from jsonschema import Draft202012Validator

from .cameras.readers import Reader, ReaderError
from .readers import connects, one_line
from .settings import Registry, SettingsError

CONFIG = "config.linked_hosts"
CREATE_NO_WINDOW = 0x08000000
SSH = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "OpenSSH" / "ssh.exe"
FILES = Path(__file__).resolve().parent.parent / "linked_host"
AGENT, UNIT = FILES / "agent.py", FILES / "synapse-host.service"
SCHEMAS = Path(__file__).resolve().parents[2] / "data" / "schemas"
SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15",
               "-o", "ServerAliveCountMax=2"]  # Kept in code: they keep ssh from ever asking for a password.
PART_MAX = 8 << 20  # No JPEG from a USB camera is near this; a bigger part is a broken stream.
BODY_MAX = 1 << 20  # A /status or /cameras reply past this is refused.
HOST_ID_MOST = 44  # A camera id is <host>.<camera id there>: 44 + 1 + 22 within the camera row's 72.
DEVICE_MOST = 40  # The camera row's device maxLength.
SETUP_STEPS = (  # (what, the command run there, what it is given on stdin): link.py SETUP_STEPS.
    ("token", "umask 077 && mkdir -p ~/.config/synapse-host && rm -f ~/.config/synapse-host/token && "
              "cat > ~/.config/synapse-host/token", "token"),
    ("port", "umask 077 && mkdir -p ~/.config/synapse-host && rm -f ~/.config/synapse-host/env && "
             "cat > ~/.config/synapse-host/env", "env"),
    ("agent", "mkdir -p ~/.local/share/synapse-host && cat > ~/.local/share/synapse-host/agent.py", "agent"),
    ("unit", "mkdir -p ~/.config/systemd/user && cat > ~/.config/systemd/user/synapse-host.service", "unit"),
    ("start", "systemctl --user daemon-reload && systemctl --user enable synapse-host.service && "
              "systemctl --user restart synapse-host.service && sleep 1 && systemctl --user is-active "
              "synapse-host.service", None))
VALIDATORS = {name: Draft202012Validator(json.loads((SCHEMAS / f"{name}.schema.json").read_text(encoding="utf-8")))
              for name in ("host-status.v2", "host-cameras.v1")}


def fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def free_port():
    """A port free on 127.0.0.1 now (ssh binds it a moment later; ExitOnForwardFailure ends ssh if it was taken)."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def tunnel_argv(ssh, target, local, agent_port):
    return [str(ssh), *SSH_OPTIONS, "-o", "ExitOnForwardFailure=yes", "-N",
            "-L", f"127.0.0.1:{local}:127.0.0.1:{agent_port}", "--", target]


def lf(path):
    return Path(path).read_bytes().replace(b"\r\n", b"\n")


def host_id(host):
    """host as the first part of its cameras' ids: itself when it fits HOST_ID_MOST, else cut with 8 hex of its hash
    so two long names that share a beginning still differ."""
    if len(host) <= HOST_ID_MOST:
        return host
    return f"{host[:HOST_ID_MOST - 9]}-{hashlib.sha1(host.encode('utf-8')).hexdigest()[:8]}"


def camera_entry(host, cam, words):
    """A linked camera as the cameras' finders give theirs: its row (but the name) and how a reader opens it."""
    device = one_line(fill(words["device"], camera=cam["name"], host=host), DEVICE_MOST) or host[:DEVICE_MOST]
    return {"row": {"id": f"{host_id(host)}.{cam['id']}", "device": device, "position": "usb",
                    "kind": cam["kind"], "available": True},
            "open": {"linked": host, "camera": cam["id"]}}


def schema_problem(name, doc):
    """The first way doc fails the named schema, or None."""
    errors = sorted(VALIDATORS[name].iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))
    if not errors:
        return None
    where = "/".join(map(str, errors[0].absolute_path))
    return (f"{where}: " if where else "") + errors[0].message


def http_json(port, path, headers, timeout):
    """(JSON value, None) or (None, why not) from a GET on 127.0.0.1:port; never raises, never follows a redirect."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        conn.request("GET", path, headers=headers)
        reply = conn.getresponse()
        body = reply.read(BODY_MAX + 1)
    except (OSError, http.client.HTTPException) as e:
        return None, one_line(f"{type(e).__name__}: {e}", 120)
    finally:
        conn.close()
    if reply.status != 200:
        return None, f"HTTP {reply.status}"
    if len(body) > BODY_MAX:
        return None, "its reply is too big"
    try:
        return json.loads(body.decode("utf-8")), None
    except (UnicodeDecodeError, ValueError):
        return None, "its reply is not JSON"


class Link:
    """One linked host: its row's target and port, its tunnel and what it last answered."""

    def __init__(self, row):
        self.name, self.target, self.agent_port = row["name"], row["ssh_target"], row["agent_port"]
        self.local = self.proc = None
        self.failed_at, self.errors = None, b""
        self.status = (None, "no data yet")
        self.cameras = (None, "no data yet")
        self.setup = None  # What Set up last said, or None.
        self.setup_state = None  # None, "running" (Set up is running), "done" or "failed".
        self.retired = False  # Replaced or removed: its tunnel is never opened again.

    def same(self, row):
        return (row["ssh_target"], row["agent_port"]) == (self.target, self.agent_port)

    def said(self):
        lines = self.errors.decode("utf-8", "replace").strip().splitlines()
        return one_line(lines[-1], 160) if lines else "it said nothing"

    def read_errors(self, proc):
        try:
            for line in proc.stderr:
                self.errors = (self.errors + line)[-2000:]
        except (OSError, ValueError):
            pass

    def retire(self):
        """No longer this host's link (its row changed or went, or Synapse is stopping): its tunnel ends and a round
        still holding it opens none."""
        self.retired = True
        self.stop()

    def stop(self):
        proc, self.proc = self.proc, None
        if proc is not None and proc.poll() is None:
            proc.kill()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                pass


class LinkedHosts:
    """store: the record store (config.linked_hosts and the setting it names); registry: settings.Registry (the rows
    and their sealed tokens). popen, fetch(port, path, headers, timeout), run, connect and clock: stand-ins in tests."""

    def __init__(self, store, registry=None, emit=lambda line: None, popen=subprocess.Popen, fetch=http_json,
                 run=subprocess.run, connect=connects, clock=time.monotonic, ssh=SSH):
        self.store = store
        self.registry = registry or Registry(store)
        self.emit, self.popen, self.fetch, self.run = emit, popen, fetch, run
        self.connect, self.clock, self.ssh = connect, clock, ssh
        self.links = {}  # name -> Link
        self.lock = threading.Lock()
        self.stopped, self.wake = threading.Event(), threading.Event()
        self.worker = None
        self.listeners = []  # Called when a host's state, cameras or Set up words change (Settings, the cameras).
        self.seen = None

    # Records ---------------------------------------------------------------------------------------------------------
    def config(self):
        node = self.store.get(CONFIG)
        return node["fields"] if node is not None and node["kind"] == "linked_hosts" else None

    def setting_id(self):
        c = self.config()
        return c["setting"] if c else None

    def rows(self):
        """The linked hosts setting's rows ([] without the config or the setting)."""
        sid = self.setting_id()
        node = self.store.get(sid) if sid else None
        if node is None or node["kind"] != "setting":
            return []
        return [r for r in (self.registry.value(node) or []) if isinstance(r, dict)]

    def token(self, name):
        sid = self.setting_id()
        return self.registry.secret(Registry.row_secret_key(sid, name, "token")) if sid else None

    def _times(self):
        c = self.config() or {}
        return {k: c.get(k, d) for k, d in (("refresh_s", 10), ("retry_s", 30), ("up_s", 15), ("setup_s", 60),
                                            ("http_s", 5), ("read_s", 10))}

    def _words(self):
        return (self.config() or {}).get("words") or {}

    # The worker ------------------------------------------------------------------------------------------------------
    def start(self):
        self.worker = threading.Thread(target=self._loop, daemon=True, name="linked-hosts")
        self.worker.start()

    def _loop(self):
        while not self.stopped.is_set():
            try:
                self.refresh()
            except Exception as e:  # noqa: BLE001 - one failed round must not end it; the next tries again.
                self.emit({"linked_hosts": "refresh failed", "reason": f"{type(e).__name__}: {e}"[:300]})
            self.wake.wait(self._times()["refresh_s"])
            self.wake.clear()

    def close(self):
        """Synapse is stopping: the worker ends and every tunnel's ssh is ended."""
        self.stopped.set()
        self.wake.set()
        t = self._times()
        if self.worker is not None:
            self.worker.join(t["up_s"] + 2 * t["http_s"] + 5)
        with self.lock:
            links, self.links = list(self.links.values()), {}
        for link in links:
            link.retire()

    def _sync(self):
        """The links follow the rows: a removed or changed row's tunnel ends; a new row gets a link."""
        rows = {r["name"]: r for r in self.rows()}
        with self.lock:
            gone = [link for n, link in self.links.items() if n not in rows or not link.same(rows[n])]
            for link in gone:
                del self.links[link.name]
            for name, row in rows.items():
                self.links.setdefault(name, Link(row))
            links = [self.links[n] for n in rows]
        for link in gone:
            link.retire()
        return links

    def refresh(self):
        """One round: each host's tunnel kept up, then its status and cameras read."""
        for link in self._sync():
            if self.stopped.is_set():
                return
            if link.retired:  # Set up replaced it since _sync.
                continue
            token = self.token(link.name)
            if not token:
                link.status = link.cameras = (None, self._words().get("no_token", "no token yet"))
                continue
            why = self._tunnel(link)
            if why:
                link.status = link.cameras = (None, why)
                continue
            link.status = self._read(link, token, "/status", "host-status.v2")
            got, why = self._read(link, token, "/cameras", "host-cameras.v1")
            link.cameras = (got["cameras"], None) if got is not None else (None, why)
            proc = link.proc
            if why and proc is not None and proc.poll() is not None:
                link.status = link.cameras = (None, f"the SSH tunnel ended: {link.said()}")
        self._changed()

    def _changed(self):
        """Listeners are told when what Settings, the monitor or the cameras read has changed."""
        with self.lock:
            now = [(n, link.status, link.cameras, link.setup, link.setup_state)
                   for n, link in sorted(self.links.items())]
        if now != self.seen:
            self.seen = now
            for listener in list(self.listeners):
                listener()

    def _tunnel(self, link):
        """None when link's tunnel answers; else why not (and, when due, its ssh started again). A retired link's
        tunnel is never opened: one opened as it was retired is ended at once."""
        if link.retired:
            return "replaced by a new link"
        t = self._times()
        proc = link.proc
        if proc is not None and proc.poll() is None:
            return None
        if proc is not None:
            link.failed_at, link.proc = self.clock(), None
            return f"the SSH tunnel ended: {link.said()}"
        if link.failed_at is not None and self.clock() - link.failed_at < t["retry_s"]:
            return f"the SSH tunnel is down: {link.said()}"
        link.local, link.errors = free_port(), b""
        try:
            proc = link.proc = self.popen(tunnel_argv(self.ssh, link.target, link.local, link.agent_port),
                                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                          shell=False, creationflags=CREATE_NO_WINDOW)
        except OSError as e:
            link.failed_at = self.clock()
            return one_line(f"ssh could not be started ({self.ssh}): {type(e).__name__}: {e}", 200)
        if link.retired:  # Retired while ssh started: nothing else holds this link to end it.
            link.stop()
            return "replaced by a new link"
        threading.Thread(target=link.read_errors, args=(proc,), daemon=True, name="linked-ssh-stderr").start()
        until = self.clock() + t["up_s"]
        while self.clock() < until and not self.stopped.is_set():
            if proc.poll() is not None:
                link.failed_at, link.proc = self.clock(), None
                time.sleep(0.2)  # Its last words reach read_errors.
                return f"the SSH tunnel could not start: {link.said()}"
            if self.connect("127.0.0.1", link.local):
                link.failed_at = None
                return None
            time.sleep(0.25)
        link.stop()
        link.failed_at = self.clock()
        return "the SSH tunnel did not open in time"

    def _read(self, link, token, path, schema):
        got, why = self.fetch(link.local, path, {"Authorization": f"Bearer {token}"}, self._times()["http_s"])
        if why:
            return None, f"synapse-host did not answer {path}: {why}"
        problem = schema_problem(schema, got)
        if problem:
            return None, f"its {path} does not fit {schema} ({one_line(problem, 140)})"
        return got, None

    # What the monitor, the cameras and Settings read -----------------------------------------------------------------
    def _ordered(self):
        order = {r["name"]: i for i, r in enumerate(self.rows())}
        with self.lock:
            return sorted(self.links.values(), key=lambda link: order.get(link.name, len(order)))

    def hosts(self):
        """[(name, status or None, why not)] in the rows' order."""
        return [(link.name, *link.status) for link in self._ordered()]

    def setup_said(self, name):
        """What the named host's last Set up said, or None."""
        with self.lock:
            link = self.links.get(name)
        return link.setup if link is not None else None

    def cameras_found(self):
        """Each linked camera as the cameras' finders give theirs, hosts in the rows' order."""
        words = self._words()
        return [camera_entry(link.name, c, words) for link in self._ordered() if link.cameras[0]
                for c in link.cameras[0]]

    def stream(self, host, camera):
        """(port, path, headers) for a linked camera's stream through its tunnel; ReaderError when it is not up."""
        with self.lock:
            link = self.links.get(host)
        proc = link.proc if link is not None else None
        if proc is None or proc.poll() is not None or link.local is None:
            raise ReaderError(f"{host} is unreachable")
        token = self.token(host)
        if not token:
            raise ReaderError(f"{host} has no token")
        return link.local, f"/camera/{camera}.mjpg", {"Authorization": f"Bearer {token}"}

    def read_s(self):
        return self._times()["read_s"]

    def row_view(self, row):
        """A Linked hosts row's status and its one control, Set up (Settings' extras for the setting)."""
        c = self.config() or {}
        words, acts = c.get("words") or {}, [dict(a) for a in c.get("acts") or []]
        with self.lock:
            link = self.links.get(row.get("name"))
        if link is None:
            return {"status": {"state": "stopped", "text": words.get("not_connected", "")}, "acts": acts}
        if link.setup_state == "running":
            return {"status": {"state": "starting", "text": words.get("setting_up", "")}, "acts": []}
        status, why = link.status
        if status is not None:
            return {"status": {"state": "running", "text": fill(words.get("connected", ""), state=status["state"])},
                    "acts": acts}
        failed = link.setup_state == "failed"
        return {"status": {"state": "failed" if failed else "stopped",
                           "text": one_line(link.setup if failed else why, 80)}, "acts": acts}

    # Set up ----------------------------------------------------------------------------------------------------------
    def act(self, index, label, act):
        """Settings' Set up on a row (the registry has checked the row is still index and label): Set up runs on its
        own thread; the row shows how it goes."""
        rows = self.rows()
        row = rows[index]
        if act != "setup":
            raise SettingsError(fill(self._words().get("not_offered", "{name}: {act} is not offered"),
                                     name=row["name"], act=str(act)[:20]))
        replaced = None
        with self.lock:
            link = self.links.get(row["name"])
            if link is None or not link.same(row):
                replaced, link = link, Link(row)
                self.links[row["name"]] = link
                if replaced is not None:
                    replaced.retired = True  # A round holding it opens no tunnel; _setup ends the one it has.
            if link.setup_state == "running":
                return "already setting up"
            link.setup, link.setup_state = self._words().get("setting_up", "Setting up"), "running"
        threading.Thread(target=self._setup, args=(dict(row), replaced), daemon=True, name="linked-setup").start()
        self._changed()
        return "setting up"

    def _setup(self, row, replaced=None):
        name, words = row["name"], self._words()
        if replaced is not None:
            replaced.stop()  # The row's old target or port (retired in act): its tunnel ends.
        try:
            self.setup(row)
            said, state = words.get("setup_done", "Set up"), "done"
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            said, state = one_line(fill(words.get("setup_failed", "Setup failed: {reason}"), reason=e), 200), "failed"
        with self.lock:
            link = self.links.get(name)
        if link is not None:
            link.setup, link.setup_state = said, state
            link.stop()  # The next round opens its tunnel again, to the agent just started.
            link.failed_at = None
        self.emit({"linked_hosts": "setup", "host": name, "result": said})
        self._changed()
        self.wake.set()

    def setup(self, row):
        """Write the token, port, agent and unit there over SSH and start the unit; ValueError naming the step that
        failed with what ssh said (never the token)."""
        sid = self.setting_id()
        token = self.token(row["name"])
        made = token is None
        if made:
            token = secrets.token_urlsafe(32)
        given = {"token": (token + "\n").encode("utf-8"), "env": f"SYNAPSE_HOST_PORT={row['agent_port']}\n".encode(),
                 "agent": lf(AGENT), "unit": lf(UNIT)}
        for what, command, stdin in SETUP_STEPS:
            try:
                done = self.run([str(self.ssh), *SSH_OPTIONS, "--", row["ssh_target"], command],
                                input=given[stdin] if stdin else b"", capture_output=True,
                                timeout=self._times()["setup_s"], shell=False, creationflags=CREATE_NO_WINDOW)
            except subprocess.TimeoutExpired:
                raise ValueError(f"{what}: ssh did not finish in {self._times()['setup_s']:g} s") from None
            if done.returncode != 0:
                lines = ((done.stderr or b"").strip() or (done.stdout or b"")).decode("utf-8", "replace").strip() \
                    .splitlines()
                raise ValueError(f"{what}: {one_line(lines[-1], 160) if lines else f'exit {done.returncode}'}")
            if what == "token" and made:
                try:
                    self.registry.row_secret_set(sid, row["name"], "token", token)
                except SettingsError as e:
                    raise ValueError(f"token: {e}") from None


class LinkedReader(Reader):
    """A linked camera's stream (multipart JPEG, boundary ffmpeg, each part with its Content-length) through the
    tunnel. open_stream: a callable giving (port, path, headers), LinkedHosts.stream, called when the reader starts."""

    name = "linked"

    def __init__(self, sink, open_stream, read_s=10.0, make_connection=http.client.HTTPConnection):
        super().__init__(sink)
        self.open_stream, self.read_s, self.make_connection = open_stream, read_s, make_connection
        self.conn = None

    def run(self):
        port, path, headers = self.open_stream()
        self.conn = self.make_connection("127.0.0.1", port, timeout=self.read_s)
        if self.halt.is_set():
            return
        self.conn.request("GET", path, headers=headers)
        reply = self.conn.getresponse()
        if reply.status != 200:
            body = reply.read(2000).decode("utf-8", "replace")
            raise ReaderError(f"synapse-host answered HTTP {reply.status}: {one_line(body, 160)}")
        if "multipart/x-mixed-replace" not in (reply.getheader("Content-Type") or ""):
            raise ReaderError("synapse-host's stream is not multipart JPEG")
        while not self.halt.is_set():
            line = reply.fp.readline(200)
            if not line:
                return
            if line.strip() != b"--ffmpeg":
                continue
            size = None
            while (header := reply.fp.readline(200).strip()):
                name, _, value = header.partition(b":")
                if name.strip().lower() == b"content-length" and value.strip().isdigit():
                    size = int(value.strip())
            if size is None or not 0 < size <= PART_MAX:
                raise ReaderError("synapse-host's stream has a part without a usable Content-length")
            data = reply.fp.read(size)
            if len(data) < size or not self.publish(data):
                return

    def interrupt(self):
        conn = self.conn
        if conn is not None and conn.sock is not None:
            try:
                conn.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def cleanup(self):
        if self.conn is not None:
            self.conn.close()
