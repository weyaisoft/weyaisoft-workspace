"""adb for the screens service, ported from Synapse_Overlay's screens/adb.py: Google's platform-tools, pinned by version,
size and SHA-256, run hidden; and the parsers for what adb prints.

Adb runs one adb command (CREATE_NO_WINDOW, no shell, stdin closed, a timeout) and gives back its standard output, or ""
when it could not run or ran out of time: callers treat "" as "nothing found". With both=True it gives back standard
output then standard error, for install and uninstall, whose failures (Failure [INSTALL_FAILED_...]) adb prints on
stderr. fetch_platform_tools (scripts/get_screen_tools.py) downloads the pinned zip, checks its size and hash before
anything is unpacked, refuses any entry that would land outside the folder, and moves the unpacked folder into place
only once it is whole. The service never downloads by itself.

The pin is the overlay's own (37.0.1): one adb server serves every adb client of this Windows user, and a client of
another version stops it and starts its own, dropping every other program's connections, tunnels and streams.
"""
from __future__ import annotations

import ctypes
import hashlib
import ipaddress
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import psutil

CREATE_NO_WINDOW = 0x08000000
# Google's platform-tools for Windows, release 37.0.1 (Synapse_Overlay's pin: repository2-3.xml lists its SHA-1 as
# e03e78b1d80b396f1c3358e31251cb31740e1110; the SHA-256 below is of the same file).
PLATFORM_TOOLS = {
    "version": "37.0.1",
    "url": "https://dl.google.com/android/repository/platform-tools_r37.0.1-win.zip",
    "size": 8_044_989,
    "sha256": "45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99",
}
ADB_PORT = 5555  # adb over TCP (adb tcpip 5555, or a TV's network debugging).
TIMEOUT_S = 8


class AdbError(RuntimeError):
    pass


def adb_exe(tools):
    """Where the unpacked adb is: tools/platform-tools/adb.exe."""
    return Path(tools) / "platform-tools" / "adb.exe"


class Adb:
    """One adb executable. run(argv, timeout[, both=True]) -> stdout (and stderr) is the subprocess call, swappable for
    a stand-in in tests."""

    def __init__(self, exe, run=None):
        self.exe = str(exe)
        self.run = run or self._run

    @staticmethod
    def _run(argv, timeout, both=False):
        try:
            done = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace",
                                  timeout=timeout, shell=False, stdin=subprocess.DEVNULL,
                                  creationflags=CREATE_NO_WINDOW)
        except (OSError, subprocess.TimeoutExpired):
            return ""
        return (done.stdout or "") + (done.stderr or "" if both else "")

    def __call__(self, *args, timeout=TIMEOUT_S, both=False):
        argv = [self.exe, *map(str, args)]
        return self.run(argv, timeout, both=True) if both else self.run(argv, timeout)

    def shell(self, transport, *args, timeout=TIMEOUT_S):
        return self("-s", transport, "shell", *args, timeout=timeout)


# Download ----------------------------------------------------------------------------------------------------------
def fetch_platform_tools(tools, pin=PLATFORM_TOOLS, urlopen=urllib.request.urlopen):
    """Download and unpack the pinned platform-tools into tools/platform-tools (replacing a damaged one). Returns the
    path to adb.exe. AdbError when the download is not exactly the pinned file or an entry would land outside."""
    tools = Path(tools)
    tools.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=tools, prefix=".pt-") as scratch:
        scratch = Path(scratch)
        zip_path = scratch / "platform-tools.zip"
        digest, size = hashlib.sha256(), 0
        with urlopen(pin["url"], timeout=60) as reply, open(zip_path, "wb") as out:
            while chunk := reply.read(1 << 16):
                size += len(chunk)
                if size > pin["size"]:
                    raise AdbError(f"platform-tools download is larger than the pinned {pin['size']} bytes")
                digest.update(chunk)
                out.write(chunk)
        if size != pin["size"] or digest.hexdigest() != pin["sha256"]:
            raise AdbError(f"platform-tools download is not the pinned file (size {size}, sha256 "
                           f"{digest.hexdigest()[:16]}...)")
        unpacked = scratch / "unpacked"
        unpack(zip_path, unpacked)
        if not adb_exe(unpacked).is_file():
            raise AdbError("platform-tools download has no platform-tools/adb.exe")
        target = tools / "platform-tools"
        if target.exists():
            shutil.rmtree(target)
        os.replace(unpacked / "platform-tools", target)
    return adb_exe(tools)


def unpack(zip_path, into):
    """Unpack a zip into into, refusing absolute names, drive names and any entry that resolves outside it."""
    into = Path(into).resolve()
    with zipfile.ZipFile(zip_path) as z:
        for info in z.infolist():
            name = info.filename.replace("\\", "/")
            if name.startswith("/") or ":" in name or any(p == ".." for p in name.split("/")):
                raise AdbError(f"zip entry {name[:80]!r} would land outside the folder")
            dest = (into / name).resolve()
            if dest != into and into not in dest.parents:
                raise AdbError(f"zip entry {name[:80]!r} would land outside the folder")
        z.extractall(into)


# Parsers -----------------------------------------------------------------------------------------------------------
def parse_devices(text):
    """`adb devices -l` -> [(transport, state, {key: value})], e.g. ("R3CT...", "device", {"model": "SM_S906B"})."""
    out = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) < 2 or line.startswith(("List of devices", "*")):
            continue
        out.append((parts[0], parts[1], dict(p.split(":", 1) for p in parts[2:] if ":" in p)))
    return out


def wireless(transport):
    """A network transport (host:port, or adb's own mDNS name), not USB."""
    return ":" in transport or "._adb-tls-" in transport


def parse_mdns(text):
    """`adb mdns services` -> the host:port of each wireless-debugging service announced (_adb-tls-connect)."""
    out = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 3 and parts[1].startswith("_adb-tls-connect") and re.fullmatch(r"[0-9.]+:\d+", parts[2]):
            out.append(parts[2])
    return out


def _wm(text, what):
    """The override value if set, else the physical one, from `wm size` or `wm density`."""
    found = {}
    for line in text.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            found[k.strip().lower()] = v.strip()
    return found.get(f"override {what}") or found.get(f"physical {what}")


def smallest_dp(size_text, density_text):
    """The screen's smallest width in dp from `wm size` and `wm density`, or None if either is unreadable."""
    size, density = _wm(size_text, "size"), _wm(density_text, "density")
    m = re.fullmatch(r"(\d+)x(\d+)", size or "")
    if not m or not (density or "").isdigit() or int(density) == 0:
        return None
    return min(int(m.group(1)), int(m.group(2))) * 160 // int(density)


def _features(features_text):
    return {line.strip().removeprefix("feature:").split("=", 1)[0] for line in features_text.splitlines()}


def kind_of(features_text, size_text, density_text):
    """tv (leanback or television feature), tablet (smallest width 600 dp or more), else phone."""
    features = _features(features_text)
    if "android.software.leanback" in features or "android.hardware.type.television" in features:
        return "tv"
    sw = smallest_dp(size_text, density_text)
    return "tablet" if sw is not None and sw >= 600 else "phone"


CAMERA_FEATURES = {"android.hardware.camera": "back", "android.hardware.camera.front": "front"}


def camera_positions(features_text):
    """The cameras `pm list features` says a device has, as positions in order (back, front): only these two exact
    features count (android.hardware.camera is the back camera; .any, .external and the rest say nothing of which).
    A TV (kind_of) has none: a Fire TV Stick lists android.hardware.camera with no camera in it."""
    features = _features(features_text)
    if kind_of(features_text, "", "") == "tv":
        return []
    return [pos for feature, pos in CAMERA_FEATURES.items() if feature in features]


def touch_screen(features_text):
    """Whether `pm list features` lists android.hardware.touchscreen (a real touch screen; faketouch is not one)."""
    return "android.hardware.touchscreen" in _features(features_text)


def awake(power_text):
    """Whether `dumpsys power` says the screen is on (mWakefulness=Awake). Unreadable counts as not awake."""
    m = re.search(r"mWakefulness=(\w+)", power_text)
    return bool(m) and m.group(1) == "Awake"


# Android's BatteryManager status codes that mean the battery is taking charge: 2 charging, 5 full (dumpsys battery
# prints the code; Synapse_Overlay adb.STATUS). These are Android's, not a setting.
CHARGING_STATUS = ("2", "5")


def parse_battery(text):
    """`dumpsys battery` -> {level (%), charging, temp_c (degrees C, or None)}, or None when it has no level
    (Synapse_Overlay adb.parse_battery). The first value of each key counts (some makers add later sections); the
    temperature is printed in tenths of a degree."""
    seen = {}
    for line in text.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            seen.setdefault(k.strip().lower(), v.strip())
    try:
        level, scale = int(seen["level"]), int(seen.get("scale") or 100)
    except (KeyError, ValueError):
        return None
    if scale <= 0 or not 0 <= level <= scale:
        return None
    try:
        temp_c = int(seen["temperature"]) / 10
    except (KeyError, ValueError):
        temp_c = None
    return {"level": round(level * 100 / scale), "charging": seen.get("status", "") in CHARGING_STATUS,
            "temp_c": temp_c}


# The network check -------------------------------------------------------------------------------------------------
def outgoing_ip():
    """This PC's address on the interface that carries outgoing traffic (a UDP connect sends nothing), or None."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))
        return s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()


if sys.platform == "win32":
    from ctypes import wintypes

    class _Guid(ctypes.Structure):
        _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]

    class _IfRow2(ctypes.Structure):  # MIB_IF_ROW2 (netioapi.h), 1352 bytes on 64-bit Windows.
        _fields_ = [("luid", ctypes.c_uint64), ("index", wintypes.ULONG), ("guid", _Guid),
                    ("alias", wintypes.WCHAR * 257), ("description", wintypes.WCHAR * 257), ("pa_len", wintypes.ULONG),
                    ("pa", ctypes.c_ubyte * 32), ("ppa", ctypes.c_ubyte * 32), ("mtu", wintypes.ULONG),
                    ("type", wintypes.ULONG), ("tunnel", wintypes.ULONG), ("media", wintypes.ULONG),
                    ("medium", wintypes.ULONG), ("access", wintypes.ULONG), ("direction", wintypes.ULONG),
                    ("flags", ctypes.c_ubyte), ("oper", wintypes.ULONG), ("admin", wintypes.ULONG),
                    ("connected", wintypes.ULONG), ("network_guid", _Guid), ("connection_type", wintypes.ULONG),
                    ("speeds", ctypes.c_uint64 * 2), ("counters", ctypes.c_uint64 * 18)]

    class _IfTable2(ctypes.Structure):
        _fields_ = [("count", wintypes.ULONG), ("rows", _IfRow2 * 1)]


def if_rows():
    """Every network interface Windows lists (GetIfTable2), as (name, type, flags, oper status, physical medium,
    hardware address in hex) tuples."""
    if sys.platform != "win32":
        raise OSError("network adapters are read on Windows")
    iphlp = ctypes.WinDLL("iphlpapi")
    table = ctypes.POINTER(_IfTable2)()
    if iphlp.GetIfTable2(ctypes.byref(table)) != 0:
        raise OSError("GetIfTable2 failed")
    try:
        rows = ctypes.cast(ctypes.byref(table.contents.rows), ctypes.POINTER(_IfRow2 * table.contents.count)).contents
        return [(r.alias, r.type, r.flags, r.oper, r.medium, bytes(r.pa[:min(r.pa_len, 32)]).hex()) for r in rows]
    finally:
        iphlp.FreeMibTable(table)


WIFI, BLUETOOTH = 9, 10  # NDIS_PHYSICAL_MEDIUM: NdisPhysicalMediumNative802_11, NdisPhysicalMediumBluetooth.


def own_up(rows=if_rows):
    """The names of this PC's own network adapters that are up: those Windows marks as hardware (its Wi-Fi and
    Ethernet cards, a USB-tethered phone), its Bluetooth and Wi-Fi Direct adapters, and a Hyper-V external switch's
    adapter, which takes its card's hardware address. Never a VPN's, the Default or WSL switch's or a filter layer's."""
    rows = [r for r in rows() if not r[2] & 2]  # FilterInterface: a QoS or WFP layer repeating its adapter.
    cards = {pa for _, _, flags, _, _, pa in rows if flags & 1 and pa.strip("0")}  # HardwareInterface; a real address.
    return {name for name, _, flags, oper, medium, pa in rows
            if oper == 1 and (flags & 1 or medium in (WIFI, BLUETOOTH) or pa in cards)}  # IfOperStatusUp.


def own_ips(own=own_up, outgoing=outgoing_ip):
    """This PC's IPv4 addresses on its own networks (its own private /24 only, never another network): those of its
    own adapters that are up (own_up), the one carrying outgoing traffic first. A VPN carrying the traffic is not one,
    so its /24 is never checked. [] when the adapters can't be read."""
    try:
        names = own()
    except OSError:
        return []
    addrs = psutil.net_if_addrs()
    ips = [a.address for n in sorted(names) for a in addrs.get(n, ()) if a.family == socket.AF_INET]
    first = outgoing()
    return sorted(ips, key=lambda ip: ip != first)


HOME_NETWORKS = tuple(ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def private_hosts(ip):
    """The hosts of ip's /24 when it is a home (RFC 1918) network, else [] (any other address is refused).

    Named ranges, not ipaddress's is_private, which also counts documentation and other reserved ranges."""
    try:
        net = ipaddress.ip_network(f"{ip}/24", strict=False)
    except ValueError:
        return []
    if net.version != 4 or not any(net.subnet_of(home) for home in HOME_NETWORKS):
        return []
    return [str(h) for h in net.hosts() if str(h) != ip]


def port_open(host, port=ADB_PORT, timeout=0.5):
    with socket.socket() as s:
        s.settimeout(timeout)
        return s.connect_ex((host, port)) == 0
