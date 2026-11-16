"""The lighting keeper, ported from Synapse_Overlay's lighting/keeper.py: a hidden process of its own holding the iCUE
route's cuesdk session (drivers.Icue), so it outlives the HUD. When the HUD restarts, stops or crashes, iCUE does not see
its controller go, and the Corsair devices keep the HUD's last colours rather than showing iCUE's own profile until the
new HUD paints.

  pythonw -m synapse_hud.core.lighting.keeper --folder <runtime>/lighting

It listens on a named pipe named for that folder (SynapseHUD.LightingKeeper.<12 hex>, never the overlay's name);
Windows gives the pipe's first instance to one process only, so one keeper runs per folder. It answers only a peer
proving it holds the key in <folder>/keeper.key (random, its access list naming this Windows user alone, never logged),
and proves the same to it. Each request is one JSON message: {"op": "hello"} (the keeper's code version), "open",
{"op": "find", "types": {iCUE type: zone}, "other": zone} (the light list's lighting_zones), {"op": "paint", "key",
"zones": {zone: [r, g, b]}}, {"op": "let_go", "key"} or "close" (iCUE takes every device
back and the keeper ends). Anything else is refused. Each reply is {"ok": true, ...} or {"ok": false, "error": why}.

KeptIcue is the HUD's side, with Icue's interface: open reaches the running keeper, or starts one hidden and out of any
job the HUD runs in (where the job allows it) and waits for it. close gives every device back (lights follow turned
off, or the route failed and opens again); leave, at the HUD's stop, only disconnects, so the devices keep their
colours. A keeper that cannot be reached or stops answering fails the route as iCUE's failure does, and the route's
next opening starts a new one.
"""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import msvcrt
import os
import re
import secrets
import subprocess
import sys
import threading
import time
from ctypes import wintypes as wt
from multiprocessing.connection import AuthenticationError, Client, Listener, answer_challenge, deliver_challenge
from pathlib import Path

from synapse_hud.core.lighting import drivers, plan
from synapse_hud.core.lighting.drivers import CREATE_NO_WINDOW, DriverError, Icue, hidden
from synapse_hud.core.lighting.plan import ZONES

ROOT = Path(__file__).resolve().parents[3]
KEY_FILE, KEY_HEX = "keeper.key", 64
PIPE = "\\\\.\\pipe\\SynapseHUD.LightingKeeper."
DETACHED_PROCESS, CREATE_BREAKAWAY_FROM_JOB = 0x00000008, 0x01000000
ERROR_ACCESS_DENIED, ERROR_FILE_EXISTS = 5, 80
GENERIC_WRITE, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, TOKEN_QUERY, TOKEN_USER = 0x40000000, 1, 0x80, 0x0008, 1
INVALID_HANDLE = wt.HANDLE(-1).value
REQUEST_MOST, REPLY_MOST, DEVICE_KEY_MOST = 4096, 1 << 20, 64
TYPES_MOST, TYPE_NAME = 32, re.compile(r"[A-Za-z_]{1,40}")  # Input checks on a find's zone map (cuesdk has 14 types).
GONE_WAIT_S, POLL_S = 10, 0.2  # The keeper's own wait for the HUD to let go; the HUD's poll while it waits on a keeper.
OPS = {"hello": set(), "open": set(), "find": {"types", "other"}, "paint": {"key", "zones"}, "let_go": {"key"},
       "close": set()}
# The keeper's code as each side imported it, so a keeper left running from before an update is told apart.
VERSION = hashlib.sha256(b"".join(Path(m).read_bytes() for m in (__file__, drivers.__file__, plan.__file__)))
VERSION = VERSION.hexdigest()[:16]

_k32 = ctypes.WinDLL("kernel32", use_last_error=True)  # Own instances: these argtypes change nothing else.
_adv = ctypes.WinDLL("advapi32", use_last_error=True)
for _dll, _name, _res, _args in [
    (_k32, "GetCurrentProcess", wt.HANDLE, []), (_k32, "CloseHandle", wt.BOOL, [wt.HANDLE]),
    (_k32, "LocalFree", wt.LPVOID, [wt.LPVOID]),
    (_k32, "CreateFileW", wt.HANDLE, [wt.LPCWSTR, wt.DWORD, wt.DWORD, wt.LPVOID, wt.DWORD, wt.DWORD, wt.HANDLE]),
    (_adv, "OpenProcessToken", wt.BOOL, [wt.HANDLE, wt.DWORD, ctypes.POINTER(wt.HANDLE)]),
    (_adv, "GetTokenInformation", wt.BOOL, [wt.HANDLE, ctypes.c_int, wt.LPVOID, wt.DWORD, ctypes.POINTER(wt.DWORD)]),
    (_adv, "ConvertSidToStringSidW", wt.BOOL, [wt.LPVOID, ctypes.POINTER(wt.LPWSTR)]),
    (_adv, "ConvertStringSecurityDescriptorToSecurityDescriptorW", wt.BOOL,
     [wt.LPCWSTR, wt.DWORD, ctypes.POINTER(wt.LPVOID), wt.LPVOID]),
]:
    _f = getattr(_dll, _name)
    _f.restype, _f.argtypes = _res, _args


class _SecurityAttributes(ctypes.Structure):
    _fields_ = [("nLength", wt.DWORD), ("lpSecurityDescriptor", wt.LPVOID), ("bInheritHandle", wt.BOOL)]


def pipe_name(folder):
    return PIPE + hashlib.sha256(str(Path(folder).resolve()).lower().encode("utf-8")).hexdigest()[:12]


# The key -------------------------------------------------------------------------------------------------------------
def _user_sid():
    """This process's Windows user as a SID string."""
    token = wt.HANDLE()
    if not _adv.OpenProcessToken(_k32.GetCurrentProcess(), TOKEN_QUERY, ctypes.byref(token)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        size = wt.DWORD()
        _adv.GetTokenInformation(token, TOKEN_USER, None, 0, ctypes.byref(size))
        buf = ctypes.create_string_buffer(size.value)
        if not _adv.GetTokenInformation(token, TOKEN_USER, buf, size, ctypes.byref(size)):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        _k32.CloseHandle(token)
    text = wt.LPWSTR()
    sid = ctypes.c_void_p.from_buffer(buf).value  # TOKEN_USER starts with its Sid pointer.
    if not _adv.ConvertSidToStringSidW(sid, ctypes.byref(text)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return text.value
    finally:
        _k32.LocalFree(ctypes.cast(text, wt.LPVOID))


def _create_user_only(path, data):
    """path made holding data, its access list protected and giving this user alone any access. Opened unshared until
    written, so the other side reads it whole or not at all. FileExistsError when it is there already."""
    sd = wt.LPVOID()
    if not _adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(f"D:P(A;;FA;;;{_user_sid()})", 1,
                                                                     ctypes.byref(sd), None):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        sa = _SecurityAttributes(ctypes.sizeof(_SecurityAttributes), sd, False)
        handle = _k32.CreateFileW(str(path), GENERIC_WRITE, 0, ctypes.byref(sa), CREATE_NEW, FILE_ATTRIBUTE_NORMAL,
                                  None)
        err = ctypes.get_last_error()
    finally:
        _k32.LocalFree(sd)
    if handle in (None, INVALID_HANDLE):
        if err == ERROR_FILE_EXISTS:
            raise FileExistsError(str(path))
        raise ctypes.WinError(err)
    with os.fdopen(msvcrt.open_osfhandle(handle, os.O_WRONLY | os.O_BINARY), "wb") as f:
        f.write(data)


def secret(folder):
    """The key both sides prove they hold: <folder>/keeper.key, made by whichever side finds it missing. One that is not
    a key (a write cut short) is made again."""
    path = Path(folder) / KEY_FILE
    for _ in range(20):
        try:
            key = path.read_bytes()
            if len(key) == KEY_HEX and all(c in b"0123456789abcdef" for c in key):
                return key
            path.unlink()
        except FileNotFoundError:
            pass
        except OSError:  # The other side is writing it: read again in a moment.
            time.sleep(0.05)
            continue
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            _create_user_only(path, secrets.token_hex(KEY_HEX // 2).encode("ascii"))
        except FileExistsError:
            pass  # The other side made it meanwhile.
    raise DriverError("the lighting keeper's key cannot be read")


# The keeper's side ---------------------------------------------------------------------------------------------------
def parse(data):
    """A request's bytes -> the request; ValueError says why one is refused."""
    try:
        req = json.loads(data.decode("utf-8"))
    except ValueError:  # UnicodeDecodeError included.
        raise ValueError("not JSON") from None
    op = req.get("op") if isinstance(req, dict) else None
    if not isinstance(op, str) or op not in OPS:
        raise ValueError("no known op")
    if set(req) != {"op"} | OPS[op]:
        raise ValueError(f"{op} takes {sorted(OPS[op]) or 'nothing'}")
    if "key" in req and not (isinstance(req["key"], str) and 0 < len(req["key"]) <= DEVICE_KEY_MOST):
        raise ValueError("key is not a device id")
    zones = req.get("zones")
    if "zones" in req and not (isinstance(zones, dict) and zones and set(zones) <= set(ZONES) and all(
            isinstance(c, list) and len(c) == 3 and all(type(x) is int and 0 <= x <= 255 for x in c)
            for c in zones.values())):
        raise ValueError("zones are not {zone: [r, g, b]}")
    types = req.get("types")
    if "types" in req and not (isinstance(types, dict) and len(types) <= TYPES_MOST and all(
            isinstance(t, str) and TYPE_NAME.fullmatch(t) and z in ZONES for t, z in types.items())):
        raise ValueError("types are not {iCUE type: zone}")
    if "other" in req and req["other"] not in ZONES:
        raise ValueError("other is not a zone")
    return req


class Keeper:
    """One iCUE session (driver: drivers.Icue, a stand-in in tests) shared by the keeper's connections, one request at a
    time."""

    def __init__(self, driver=None):
        self.driver = driver if driver is not None else Icue()
        self.opened = self.closed = False
        self.lock = threading.Lock()
        self.done = threading.Event()

    def reply(self, data):
        try:
            req = parse(data)
        except ValueError as e:
            return {"ok": False, "error": f"refused: {e}"}
        with self.lock:
            try:
                return {"ok": True, **self._do(req)}
            except Exception as e:  # noqa: BLE001 - said to the HUD, whose route takes it as iCUE's failure.
                why = str(e) if isinstance(e, DriverError) else f"{type(e).__name__}: {e}"
                return {"ok": False, "error": why[:300]}

    def _do(self, req):
        op = req["op"]
        if self.closed:
            raise DriverError("the lighting keeper is ending")
        if op == "hello":
            return {"version": VERSION}
        if op == "open":
            if not self.opened:  # A second HUD finds the session open: nothing is let go in between.
                self.driver.open()
                self.opened = True
        elif op == "close":
            self.opened, self.closed = False, True
            self.driver.close()
        elif op == "let_go":
            if self.opened:
                self.driver.let_go(req["key"])
        elif not self.opened:
            raise DriverError("iCUE is not open in the lighting keeper")
        elif op == "find":
            return {"devices": self.driver.find(req["types"], req["other"])}
        else:
            self.driver.paint(req["key"], req["zones"])
        return {}


def _session(keeper, conn, folder):
    with conn:
        try:
            key = secret(folder)
            deliver_challenge(conn, key)
            answer_challenge(conn, key)
            while not keeper.done.is_set():
                conn.send_bytes(json.dumps(keeper.reply(conn.recv_bytes(REQUEST_MOST))).encode("utf-8"))
                if keeper.closed:
                    conn.poll(GONE_WAIT_S)  # The HUD reads the reply and lets go before the keeper ends.
        except (AuthenticationError, EOFError, OSError, DriverError):
            pass  # A peer without the key, one gone, or a message longer than a request: its connection ends.
        finally:
            if keeper.closed:  # Also when the HUD let go first and the wait above saw a broken pipe.
                keeper.done.set()


def serve(folder, keeper=None):
    """Answer folder's pipe until a close. OSError when another keeper has it."""
    address = pipe_name(folder)
    listener = Listener(address, family="AF_PIPE")
    keeper = keeper if keeper is not None else Keeper()

    def accept():
        while not keeper.done.is_set():
            try:
                conn = listener.accept()
            except OSError:
                return
            if keeper.done.is_set():
                conn.close()
                return
            threading.Thread(target=_session, args=(keeper, conn, folder), daemon=True,
                             name="keeper-session").start()

    thread = threading.Thread(target=accept, daemon=True, name="keeper-accept")
    thread.start()
    keeper.done.wait()
    listener.close()  # Its spare pipe instance. The one accept waits on goes once a connection wakes it.
    try:
        Client(address, family="AF_PIPE").close()
    except OSError:
        pass
    thread.join(GONE_WAIT_S)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Hold iCUE's lighting session for Synapse HUD.")
    parser.add_argument("--folder", required=True, help="the runtime's lighting folder (keeper.key, the pipe's name)")
    args = parser.parse_args(argv)
    try:
        serve(Path(args.folder))
    except OSError:
        return 1  # Another keeper serves this folder.
    return 0


# The HUD's side --------------------------------------------------------------------------------------------------
def launch(folder, popen=subprocess.Popen):
    """The keeper started hidden (pythonw where there is one, no console) and out of any job the HUD runs in, so it
    outlives the HUD."""
    exe = Path(sys.executable)
    quiet = exe.with_name("pythonw.exe")
    cmd = [str(quiet if quiet.is_file() else exe), "-m", "synapse_hud.core.lighting.keeper", "--folder",
           str(Path(folder).resolve())]
    kw = dict(cwd=str(ROOT), startupinfo=hidden(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
              stderr=subprocess.DEVNULL)
    flags = DETACHED_PROCESS | CREATE_NO_WINDOW
    try:
        return popen(cmd, creationflags=flags | CREATE_BREAKAWAY_FROM_JOB, **kw)
    except OSError as e:
        if getattr(e, "winerror", None) != ERROR_ACCESS_DENIED:
            raise
        # A job that allows no breaking away: the keeper starts in it, so it ends with that job.
        return popen(cmd, creationflags=flags, **kw)


class KeptIcue:
    """The iCUE route through the keeper: drivers.Icue's open, find, paint, let_go and close, and leave. folder:
    <runtime>/lighting; types, other: lighting_zones' icue map and other zone, sent with each find; launch(folder) -> a
    process with poll(): a stand-in in tests; timing() -> lighting_timing as the light list has it now
    (keeper_launch_s, keeper_gone_s, keeper_reply_s), read at each use. The keeper process reads no store and is sent
    nothing new, so a keeper started by an older HUD answers as before."""
    route = Icue.route

    def __init__(self, folder, types, other, timing, launch=launch):
        self.folder, self.launch = Path(folder), launch
        self.types, self.other = dict(types), other
        self.timing = timing
        self.conn = None

    def connect(self):
        """A connection to folder's keeper, or None when none runs. DriverError when one will not take the key."""
        try:
            return Client(pipe_name(self.folder), family="AF_PIPE", authkey=secret(self.folder))
        except FileNotFoundError:
            return None
        except (AuthenticationError, EOFError, OSError) as e:
            raise DriverError(f"the lighting keeper would not talk to the HUD ({type(e).__name__})") from None

    def open(self):
        self.leave()
        conn = self.connect()
        if conn is not None and self._ask_on(conn, {"op": "hello"}).get("version") != VERSION:
            # The keeper runs other code (the HUD was updated since it started), so it is replaced. It gives iCUE
            # every device back as it ends: this one case still shows iCUE's own lighting until the new keeper paints.
            try:
                self._ask_on(conn, {"op": "close"})
            except DriverError:
                pass  # Gone already.
            self._drop(conn)
            self._wait_gone()
            conn = None
        self.conn = conn if conn is not None else self._start()
        self._ask("open")

    def _wait_gone(self):
        deadline = time.monotonic() + self.timing()["keeper_gone_s"]
        while True:
            try:
                conn = self.connect()
            except DriverError:  # Still ending.
                conn = False
            if conn is None:
                return
            if conn:
                conn.close()
            if time.monotonic() > deadline:
                raise DriverError("the old lighting keeper did not end")
            time.sleep(POLL_S)

    def _start(self):
        proc = self.launch(self.folder)
        deadline = time.monotonic() + self.timing()["keeper_launch_s"]
        while True:
            conn = self.connect()
            if conn is not None:
                return conn
            if proc.poll() is not None or time.monotonic() > deadline:
                raise DriverError("the lighting keeper did not start")
            time.sleep(POLL_S)

    def find(self):
        devices = self._ask("find", types=self.types, other=self.other).get("devices")
        if not isinstance(devices, list):
            raise DriverError("the lighting keeper's device list is not one")
        return devices

    def paint(self, key, zones):
        self._ask("paint", key=key, zones={z: [int(c) for c in rgb] for z, rgb in zones.items()})

    def let_go(self, key):
        self._ask("let_go", key=key)

    def close(self):
        """Every device back to iCUE (lighting turned off, or the route failed and opens again); the keeper ends."""
        try:
            self.conn = self.conn or self.connect()
            if self.conn is not None:
                self._ask("close")
        except DriverError:
            pass  # A keeper gone holds nothing: iCUE took its devices back as it ended.
        finally:
            self.leave()

    def leave(self):
        """The HUD stops: the keeper keeps the session, so the devices keep their colours."""
        if self.conn is not None:
            self._drop(self.conn)

    def _ask(self, op, **args):
        if self.conn is None:
            raise DriverError("not connected to the lighting keeper")
        return self._ask_on(self.conn, {"op": op, **args})

    def _ask_on(self, conn, req):
        try:
            conn.send_bytes(json.dumps(req).encode("utf-8"))
            if not conn.poll(self.timing()["keeper_reply_s"]):
                raise TimeoutError
            reply = json.loads(conn.recv_bytes(REPLY_MOST))
        except (EOFError, OSError, ValueError):  # A late reply must not answer the next request: the connection ends.
            self._drop(conn)
            raise DriverError("the lighting keeper stopped answering") from None
        if not isinstance(reply, dict) or reply.get("ok") is not True:
            why = reply.get("error") if isinstance(reply, dict) else None
            raise DriverError(str(why or "the lighting keeper's reply is not one")[:300])
        return reply

    def _drop(self, conn):
        try:
            conn.close()
        except OSError:
            pass
        if conn is self.conn:
            self.conn = None


if __name__ == "__main__":
    sys.exit(main())
