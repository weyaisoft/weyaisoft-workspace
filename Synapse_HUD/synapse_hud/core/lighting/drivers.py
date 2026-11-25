"""The two routes to the PC's lights, ported from Synapse_Overlay's lighting/drivers.py. Each opens, finds its devices
({id, name, zone}), paints one device with {zone: (r, g, b)}, lets one go and closes; any failure raises (DriverError
says why in words).

Icue: iCUE's own SDK (cuesdk), so iCUE stays in charge of Corsair devices: a device is taken (exclusive lighting
control) only when it is first painted and given back when let go or when the session ends. Each device's zone comes
from its type through the light list's lighting_zones (the shipped map: a keyboard keyboard, a headset headset, a mouse
mouse, every other device case); a keyboard zone's keyboard-group LEDs are keyboard and its other LEDs (edge, light
bar, logo) keyboard_accent.

OpenRgb: OpenRGB 1.1 (identified by its OpenRGB.exe's SHA-256, since the exe carries no version), started hidden with
its SDK server on the light list's lighting_openrgb_port and its own config folder, whose OpenRGB.json is written before
each start with every detector OpenRGB 1.1 knows (openrgb-detectors.json, the overlay's list) off except the allowed
ones, so it never probes a Corsair device. A detector name it does not know, or one naming Corsair, is not allowed. A
device lighting_fixed_colours names is listed with the one colour its LEDs show ("fixed"). Each device is put in Direct
mode when first painted, an empty linear zone (an ARGB header) sized to lighting_argb_leds. Its OpenRGB.exe is kept in
a job Windows ends when Synapse ends, so it never outlives a crashed HUD holding its port.
"""
from __future__ import annotations

import ctypes
import hashlib
import json
import socket
import subprocess
import time
from ctypes import wintypes as wt
from pathlib import Path

ZONE_KEYBOARD, ZONE_ACCENT = "keyboard", "keyboard_accent"
CLG_KEYBOARD = 0  # cuesdk's CorsairLedGroup for the keys; a LED id's group is id >> 16.
DETECTORS = Path(__file__).with_name("openrgb-detectors.json")
CREATE_NO_WINDOW = 0x08000000
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_EXTENDED_LIMITS = 0x2000, 9
PROCESS_SET_QUOTA, PROCESS_TERMINATE = 0x0100, 0x0001
NAME_MOST = 24
CLIENT_NAME = "synapse-hud"
RESCAN = 140  # OpenRGB SDK NET_PACKET_ID_REQUEST_RESCAN_DEVICES (NetworkProtocol.h).
KEPT_CALLBACKS = []  # cuesdk session callbacks, never freed (Icue.close): one per iCUE session, a few bytes each.


class DriverError(Exception):
    """A route or device that cannot be used, with why in words."""


def device_id(route, key):
    return f"{route}-" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]


def clip(name):
    return " ".join(str(name).split())[:NAME_MOST].strip() or "Device"


def hidden():
    """A STARTUPINFO that starts a child's window hidden (with CREATE_NO_WINDOW: no console either)."""
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0  # SW_HIDE
    return si


# iCUE ---------------------------------------------------------------------------------------------------------------
class Icue:
    route = "icue"

    def __init__(self, make_sdk=None, wait_s=10):
        self.make_sdk, self.wait_s = make_sdk, wait_s
        self.sdk = None
        self.devices = {}  # id -> (cuesdk device id, zone, [(led id, zone)])
        self.taken = set()

    def open(self):
        import cuesdk
        self.cue = cuesdk
        self.sdk = (self.make_sdk or cuesdk.CueSdk)()
        states = []
        err = self.sdk.connect(lambda evt: states.append(evt.state))
        if err != cuesdk.CorsairError.CE_Success:
            raise DriverError(f"iCUE refused the connection ({err})")
        deadline = time.monotonic() + self.wait_s
        while cuesdk.CorsairSessionState.CSS_Connected not in states:
            if time.monotonic() > deadline:
                self.close()
                raise DriverError("iCUE did not answer: is iCUE running with its SDK on?")
            time.sleep(0.1)

    def find(self, types, other):
        """The devices iCUE lists: types (lighting_zones' icue map, iCUE's type name -> zone) and other (the zone of
        any other type) give each its zone."""
        cue = self.cue
        found, err = self.sdk.get_devices(cue.CorsairDeviceFilter(device_type_mask=cue.CorsairDeviceType.CDT_All))
        if err != cue.CorsairError.CE_Success:
            raise DriverError(f"iCUE could not list its devices ({err})")
        out, devices = [], {}
        for d in found:
            leds, err = self.sdk.get_led_positions(d.device_id)
            if err != cue.CorsairError.CE_Success:
                continue  # Listed again at the next finding.
            zone = types.get(str(d.type).rsplit(".", 1)[-1], other)
            split = [(p.id, (ZONE_KEYBOARD if p.id >> 16 == CLG_KEYBOARD else ZONE_ACCENT) if zone == "keyboard"
                      else zone) for p in leds]
            key = device_id(self.route, d.serial or d.device_id)
            devices[key] = (d.device_id, zone, split)
            out.append({"id": key, "name": clip(d.model), "zone": zone})
        self.devices = devices
        return out

    def paint(self, key, zones):
        cue = self.cue
        native, _, leds = self.devices[key]
        if key not in self.taken:
            err = self.sdk.request_control(native, cue.CorsairAccessLevel.CAL_ExclusiveLightingControl)
            if err != cue.CorsairError.CE_Success:
                raise DriverError(f"iCUE would not hand it over ({err})")
            self.taken.add(key)
        err = self.sdk.set_led_colors(native, [cue.CorsairLedColor(id=i, r=zones[z][0], g=zones[z][1], b=zones[z][2],
                                                                   a=255) for i, z in leds])
        if err != cue.CorsairError.CE_Success:
            raise DriverError(f"iCUE refused the colours ({err})")

    def let_go(self, key):
        if key in self.taken:
            self.taken.discard(key)
            if key in self.devices:
                self.sdk.release_control(self.devices[key][0])

    def close(self):
        """iCUE takes every device back when the session ends. cuesdk's disconnect() drops its session-state callback
        before CorsairDisconnect, which still calls it from iCUE's thread (the overlay's service crashed on every stop
        from it), so the callback is kept for the life of the process."""
        if self.sdk is not None:
            handler = getattr(self.sdk, "session_state_changed_event_handler", None)
            if handler is not None:
                KEPT_CALLBACKS.append(handler)
            try:
                self.sdk.disconnect()
            finally:
                self.sdk, self.taken = None, set()


# OpenRGB ------------------------------------------------------------------------------------------------------------
def known_detectors():
    """(OpenRGB 1.1's SHA-256, every detector name it knows), from openrgb-detectors.json."""
    doc = json.loads(DETECTORS.read_text(encoding="utf-8"))
    return doc["sha256"], doc["detectors"]


def allowed_detectors(names, known):
    """(allowed, refused: [(name, why)]): names OpenRGB 1.1 knows that are not Corsair's."""
    allowed, refused, known = [], [], set(known)
    for name in names:
        if "corsair" in name.casefold():
            refused.append((name, "names Corsair (iCUE drives Corsair devices)"))
        elif name not in known:
            refused.append((name, "not a detector OpenRGB 1.1 knows"))
        else:
            allowed.append(name)
    return allowed, refused


def write_config(folder, allowed, known):
    """OpenRGB.json in folder with every known detector off but allowed, keeping what else OpenRGB wrote there."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "OpenRGB.json"
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        doc = doc if isinstance(doc, dict) else {}
    except (OSError, ValueError):
        doc = {}
    on = set(allowed)
    doc["Detectors"] = {"detectors": {name: name in on for name in known}}
    path.write_text(json.dumps(doc, indent=4), encoding="utf-8")
    return path


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest().upper()


def port_in_use(port):
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


class _BasicLimits(ctypes.Structure):
    _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", wt.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wt.DWORD),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", wt.DWORD), ("SchedulingClass", wt.DWORD)]


class _Limits(ctypes.Structure):  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    _fields_ = [("BasicLimitInformation", _BasicLimits), ("IoInfo", ctypes.c_uint64 * 6),
                ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]


def end_with_us(pid):
    """A job holding process pid that Windows ends when this process ends, however it ends (a crash included), so an
    OpenRGB Synapse started never outlives it holding PORT. The job's handle (close it to end the job), or None when
    Windows would not make one; OpenRGB then still ends on a clean close."""
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateJobObjectW.restype = k32.OpenProcess.restype = wt.HANDLE
    k32.CreateJobObjectW.argtypes = [wt.LPVOID, wt.LPCWSTR]
    k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    k32.SetInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, wt.LPVOID, wt.DWORD]
    k32.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
    k32.CloseHandle.argtypes = [wt.HANDLE]
    job = k32.CreateJobObjectW(None, None)
    if not job:
        return None
    limits = _Limits()
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    proc = k32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, False, pid)
    try:
        if proc and k32.SetInformationJobObject(job, JOB_EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)) \
                and k32.AssignProcessToJobObject(job, proc):
            return job
    finally:
        if proc:
            k32.CloseHandle(proc)
    k32.CloseHandle(job)
    return None


def close_job(job):
    if job:
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CloseHandle.argtypes = [wt.HANDLE]
        k32.CloseHandle(job)


class OpenRgb:
    route = "openrgb"

    def __init__(self, exe, detectors, config_dir, port, argb_leds, types, other, fixed, timing,
                 popen=subprocess.Popen,
                 client=None, stopping=lambda: False, job=end_with_us):
        """port, argb_leds: lighting_openrgb_port and lighting_argb_leds; types, other: lighting_zones' openrgb map
        and other zone; fixed: {OpenRGB device name: colour in words} from lighting_fixed_colours; timing() ->
        lighting_timing as the light list has it now (openrgb_open_s)."""
        self.exe, self.detectors, self.config_dir, self.port = exe, list(detectors), Path(config_dir), port
        self.argb_leds, self.types, self.other, self.fixed = argb_leds, dict(types), other, dict(fixed)
        self.popen, self.timing, self.stopping, self.make_job = popen, timing, stopping, job
        self.make_client = client
        self.proc = self.client = self.job = None
        self.devices = {}  # id -> openrgb Device
        self.ready = set()

    def open(self):
        exe = Path(self.exe) if self.exe else None
        if exe is None:
            raise DriverError("no OpenRGB: set OpenRGB.exe in Lighting")
        if exe.name.casefold() != "openrgb.exe" or not exe.is_file():
            raise DriverError("lighting_openrgb is not an OpenRGB.exe that is there")
        digest, known = known_detectors()
        if sha256(exe) != digest:
            raise DriverError("this OpenRGB.exe is not OpenRGB 1.1, so a detector it has could probe Corsair devices")
        allowed, _ = allowed_detectors(self.detectors, known)
        if port_in_use(self.port):
            raise DriverError(f"port {self.port} is in use: another OpenRGB server may be running")
        write_config(self.config_dir, allowed, known)
        self.proc = self.popen([str(exe), "--noautoconnect", "--server", "--server-port", str(self.port), "--config",
                                str(self.config_dir)], startupinfo=hidden(), creationflags=CREATE_NO_WINDOW,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.job = self.make_job(self.proc.pid)
        if self.make_client is None:
            from openrgb import OpenRGBClient
            self.make_client = lambda: OpenRGBClient("127.0.0.1", self.port, CLIENT_NAME)
        deadline = time.monotonic() + self.timing()["openrgb_open_s"]
        while self.client is None:
            try:
                self.client = self.make_client()
            except OSError:
                if self.proc.poll() is not None or time.monotonic() > deadline or self.stopping():
                    self.close()
                    raise DriverError("OpenRGB's server did not start") from None
                time.sleep(0.5)
            except Exception as exc:  # Any other failure still ends the OpenRGB it started.
                self.close()
                raise DriverError(f"OpenRGB's server did not answer properly ({type(exc).__name__})") from None

    def find(self):
        from openrgb.utils import ZoneType
        self.client.update()
        self.devices, out, self.zone_type = {}, [], ZoneType
        for d in self.client.devices:
            key = device_id(self.route, f"{d.name}|{getattr(d, 'location', '')}|{getattr(d, 'serial', '')}")
            self.devices[key] = d
            out.append({"id": key, "name": clip(d.name), "zone": self.zone(d), "fixed": self.fixed.get(d.name)})
        self.ready &= set(self.devices)
        return out

    def zone(self, device):
        return self.types.get(device.type.name, self.other)

    def paint(self, key, zones):
        from openrgb.utils import RGBColor
        d = self.devices[key]
        if key not in self.ready:
            try:
                d.set_mode("direct")
            except ValueError:
                raise DriverError("it has no Direct mode") from None
            resized = False
            for z in d.zones:
                if z.type == self.zone_type.LINEAR and not z.leds:
                    z.resize(self.argb_leds)
                    resized = True
            if resized:  # Its LED count changed: read it again, as a colour is sent per LED.
                self.find()
                d = self.devices[key]
            self.ready.add(key)
        r, g, b = zones[self.zone(d)]
        d.set_color(RGBColor(r, g, b), fast=True)

    def rescan(self):
        """Ask OpenRGB to detect its devices again (SDK packet 140, which openrgb-python 0.3.8 has no call for); the
        next find lists what it found. Every device is put in Direct mode again when next painted."""
        self.client.comms.send_header(0, RESCAN, 0)
        self.ready = set()

    def let_go(self, key):
        self.ready.discard(key)  # OpenRGB keeps the last colour; Direct mode is set again when next painted.

    def close(self):
        """Synapse's OpenRGB ends."""
        client, proc, job = self.client, self.proc, self.job
        self.client, self.proc, self.job, self.ready = None, None, None, set()
        try:
            if client is not None:
                client.disconnect()
        finally:
            try:
                if proc is not None and proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(15)
                    except subprocess.TimeoutExpired:
                        proc.kill()
            finally:
                close_job(job)  # Ends anything still in it.
