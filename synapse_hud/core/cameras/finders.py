"""Finding cameras, ported from Synapse_Overlay's camera/finders.py (ARC-0020, REQ-0032). Finders only list; none opens
a camera, so nothing here turns one on.

usb_cameras(): this PC's cameras from Windows' device list (SetupAPI, read only), present devices only:
- every device with a camera interface (KSCATEGORY_VIDEO_CAMERA, which Windows' own camera driver and others register):
  a webcam, opened through DirectShow by its Windows name; a PS3 Eye with a camera driver of its own is opened that
  way too. Webcams that share a name (two of one model) are each opened by their own DirectShow device path instead
  (@device_pnp_ and the device's capture interface path, as FFmpeg names it), so each opens its own; one of those with
  no capture interface path is left unlisted, since its name could open its twin. A DirectShow-only source (OBS's
  virtual camera) registers no camera interface, so it is never listed or taken.
- a PS3 Eye (USB 1415:2000) with no camera interface: read through libusb over WinUSB (ps3eye.py), opened by its USB
  port numbers from Windows' location path, which libusb reads from the same place; the nth such camera in Windows'
  order is taken as libusb's nth only when no one PS3 Eye is on those port numbers. Only devices on the USB enumerator
  are walked for it, not every device on the PC.

Each camera found is {"row": the cameras setting's row fields but name, "open": how a reader opens it}, its id stable
for the same camera: usb-<vid>-<pid>-<8 hex of the device's instance id>.

android_cameras(devices): each phone's or tablet's back and front cameras as the screens' adb discovery read them from
its features (the overlay's android_cameras), id <serial>-<position>, opened by scrcpy-server (phone.py). A linked
host's cameras are not found here: the HUD has no linked hosts yet (cameras.md, "What the HUD does not have yet").
"""
from __future__ import annotations

import ctypes
import hashlib
import re
import uuid
from ctypes import wintypes

PS3EYE_HWID = "USB\\VID_1415&PID_2000"
KSCATEGORY_VIDEO_CAMERA = "{E5323777-F976-4F5B-9B55-B94699C46E44}"
KSCATEGORY_CAPTURE = "{65E8773D-8F56-11D0-A3B9-00A0C9223196}"  # The interface DirectShow's device path names.
DIGCF_PRESENT, DIGCF_ALLCLASSES, DIGCF_DEVICEINTERFACE = 0x2, 0x4, 0x10
SPDRP_DEVICEDESC, SPDRP_HARDWAREID, SPDRP_FRIENDLYNAME, SPDRP_LOCATION_PATHS = 0x0, 0x1, 0xC, 0x23
VIDPID = re.compile(r"VID_([0-9A-F]{4})&PID_([0-9A-F]{4})", re.I)
USB_PORT = re.compile(r"#USB\((\d+)\)", re.I)  # A hub port in a location path: USBROOT(0)#USB(3)#USB(2).
CONTROL = re.compile(r"[\x00-\x1f\x7f]")


class GUID(ctypes.Structure):
    _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD),
                ("Data4", ctypes.c_ubyte * 8)]


class SP_DEVINFO_DATA(ctypes.Structure):  # noqa: N801 - Windows' name.
    _fields_ = [("cbSize", wintypes.DWORD), ("ClassGuid", GUID), ("DevInst", wintypes.DWORD),
                ("Reserved", ctypes.c_void_p)]


class SP_DEVICE_INTERFACE_DATA(ctypes.Structure):  # noqa: N801 - Windows' name.
    _fields_ = [("cbSize", wintypes.DWORD), ("InterfaceClassGuid", GUID), ("Flags", wintypes.DWORD),
                ("Reserved", ctypes.c_void_p)]


def _guid(text):
    return GUID.from_buffer_copy(uuid.UUID(text).bytes_le)


def _setupapi():
    api = ctypes.WinDLL("setupapi", use_last_error=True)
    api.SetupDiGetClassDevsW.restype = ctypes.c_void_p
    api.SetupDiGetClassDevsW.argtypes = [ctypes.POINTER(GUID), wintypes.LPCWSTR, wintypes.HWND, wintypes.DWORD]
    api.SetupDiEnumDeviceInfo.restype = wintypes.BOOL
    api.SetupDiEnumDeviceInfo.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(SP_DEVINFO_DATA)]
    api.SetupDiGetDeviceRegistryPropertyW.restype = wintypes.BOOL
    api.SetupDiGetDeviceRegistryPropertyW.argtypes = [
        ctypes.c_void_p, ctypes.POINTER(SP_DEVINFO_DATA), wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
        ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    api.SetupDiGetDeviceInstanceIdW.restype = wintypes.BOOL
    api.SetupDiGetDeviceInstanceIdW.argtypes = [ctypes.c_void_p, ctypes.POINTER(SP_DEVINFO_DATA), wintypes.LPWSTR,
                                                wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    api.SetupDiDestroyDeviceInfoList.restype = wintypes.BOOL
    api.SetupDiDestroyDeviceInfoList.argtypes = [ctypes.c_void_p]
    api.SetupDiEnumDeviceInterfaces.restype = wintypes.BOOL
    api.SetupDiEnumDeviceInterfaces.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(GUID), wintypes.DWORD,
                                                ctypes.POINTER(SP_DEVICE_INTERFACE_DATA)]
    api.SetupDiGetDeviceInterfaceDetailW.restype = wintypes.BOOL
    api.SetupDiGetDeviceInterfaceDetailW.argtypes = [
        ctypes.c_void_p, ctypes.POINTER(SP_DEVICE_INTERFACE_DATA), ctypes.c_void_p, wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(SP_DEVINFO_DATA)]
    return api


def _open_list(api, interface=None, enumerator=None):
    if interface:
        devs = api.SetupDiGetClassDevsW(ctypes.byref(_guid(interface)), None, None,
                                        DIGCF_PRESENT | DIGCF_DEVICEINTERFACE)
    else:
        devs = api.SetupDiGetClassDevsW(None, enumerator, None, DIGCF_PRESENT | DIGCF_ALLCLASSES)
    if devs in (None, ctypes.c_void_p(-1).value):
        raise OSError(f"SetupDiGetClassDevs failed (error {ctypes.get_last_error()})")
    return devs


def _property(api, devs, info, prop):
    """A device's registry property as a list of strings (one for REG_SZ, each for REG_MULTI_SZ), [] when unset."""
    need = wintypes.DWORD(0)
    api.SetupDiGetDeviceRegistryPropertyW(devs, ctypes.byref(info), prop, None, None, 0, ctypes.byref(need))
    if need.value == 0:
        return []
    buf = ctypes.create_unicode_buffer(need.value // 2 + 1)
    if not api.SetupDiGetDeviceRegistryPropertyW(devs, ctypes.byref(info), prop, None, buf, ctypes.sizeof(buf), None):
        return []
    return [s for s in buf[:need.value // 2].split("\x00") if s]


def _instance_id(api, devs, info):
    buf = ctypes.create_unicode_buffer(512)
    if not api.SetupDiGetDeviceInstanceIdW(devs, ctypes.byref(info), buf, len(buf), None):
        return None
    return buf.value


def windows_devices(interface=None, enumerator=None):
    """[{instance, name, hwids, location}] of present devices: those with interface (a class GUID string), else those
    enumerator (a PnP enumerator, such as USB) lists, else all. location: the first of the device's location paths, or
    an empty string."""
    api = _setupapi()
    devs = _open_list(api, interface, enumerator)
    out = []
    try:
        index = 0
        while True:
            info = SP_DEVINFO_DATA()
            info.cbSize = ctypes.sizeof(SP_DEVINFO_DATA)
            if not api.SetupDiEnumDeviceInfo(devs, index, ctypes.byref(info)):
                break
            index += 1
            instance = _instance_id(api, devs, info)
            if instance is None:
                continue
            name = (_property(api, devs, info, SPDRP_FRIENDLYNAME) or _property(api, devs, info, SPDRP_DEVICEDESC)
                    or [""])[0]
            out.append({"instance": instance, "name": name, "hwids": _property(api, devs, info, SPDRP_HARDWAREID),
                        "location": (_property(api, devs, info, SPDRP_LOCATION_PATHS) or [""])[0]})
    finally:
        api.SetupDiDestroyDeviceInfoList(devs)
    return out


def interface_paths(interface):
    """{device instance id, upper case: the path of its interface} for present devices with interface (a class GUID
    string); a device with more than one such interface keeps the one whose reference string is global (the one
    DirectShow names a capture device by), else its first."""
    api = _setupapi()
    devs = _open_list(api, interface)
    guid, out = _guid(interface), {}
    try:
        index = 0
        while True:
            data = SP_DEVICE_INTERFACE_DATA()
            data.cbSize = ctypes.sizeof(SP_DEVICE_INTERFACE_DATA)
            if not api.SetupDiEnumDeviceInterfaces(devs, None, ctypes.byref(guid), index, ctypes.byref(data)):
                break
            index += 1
            need = wintypes.DWORD(0)
            api.SetupDiGetDeviceInterfaceDetailW(devs, ctypes.byref(data), None, 0, ctypes.byref(need), None)
            if need.value <= 4:
                continue
            buf = ctypes.create_string_buffer(need.value)  # SP_DEVICE_INTERFACE_DETAIL_DATA_W: cbSize, then the path.
            ctypes.c_uint32.from_buffer(buf).value = 8 if ctypes.sizeof(ctypes.c_void_p) == 8 else 6
            info = SP_DEVINFO_DATA()
            info.cbSize = ctypes.sizeof(SP_DEVINFO_DATA)
            if not api.SetupDiGetDeviceInterfaceDetailW(devs, ctypes.byref(data), buf, need, None, ctypes.byref(info)):
                continue
            instance = _instance_id(api, devs, info)
            path = ctypes.wstring_at(ctypes.addressof(buf) + 4)
            key = (instance or "").upper()
            if key and path and (key not in out or path.lower().endswith("\\global")
                                 and not out[key].lower().endswith("\\global")):
                out[key] = path
    finally:
        api.SetupDiDestroyDeviceInfoList(devs)
    return out


def whole_words(text, most):
    """text at most most long, cut only between words (one word longer than most alone is cut inside)."""
    if len(text) <= most:
        return text
    head = text[:most + 1]
    return (head.rsplit(" ", 1)[0] if " " in head else text[:most]).strip()


def _clean(text, fallback):
    """A device's name for the cameras setting's device (at most 40), never cut inside a word."""
    text = CONTROL.sub("", text or "").strip()
    return whole_words(text or fallback, 40)


def usb_id(instance):
    """A USB camera's id: its vendor and product and a short hash of Windows' instance id (stable per port)."""
    m = VIDPID.search(instance)
    vp = f"{m.group(1)}-{m.group(2)}".lower() if m else "dev"
    return f"usb-{vp}-{hashlib.sha1(instance.upper().encode('utf-8')).hexdigest()[:8]}"


def _is_ps3eye(device):
    return any(h.upper().startswith(PS3EYE_HWID) for h in device["hwids"]) or \
        device["instance"].upper().startswith(PS3EYE_HWID)


def usb_ports(location):
    """The hub port numbers in a location path, root hub first (as libusb's port_numbers), or None when it has none."""
    ports = tuple(int(n) for n in USB_PORT.findall(location or ""))
    return ports or None


def usb_cameras(devices=windows_devices, paths=interface_paths):
    """The cameras on this PC (see the module's words). devices(interface=None, enumerator=None): windows_devices or a
    stand-in; paths(interface): interface_paths or a stand-in, asked only when two webcams share a name."""
    cams, seen = [], set()
    for d in sorted(devices(KSCATEGORY_VIDEO_CAMERA), key=lambda d: d["instance"].upper()):
        key = d["instance"].upper()
        if key in seen or not CONTROL.sub("", d["name"]).strip():
            continue  # DirectShow opens a webcam by its name: one with none cannot be opened.
        seen.add(key)
        cams.append((d, CONTROL.sub("", d["name"]).strip()))
    names = [name for _, name in cams]
    shared = {name for name in names if names.count(name) > 1}
    capture = paths(KSCATEGORY_CAPTURE) if shared else {}
    found = []
    for d, name in cams:
        path = capture.get(d["instance"].upper()) if name in shared else None
        if name in shared and not path:
            continue  # Its name could open its twin: left unlisted, never opened as another camera.
        found.append({"row": {"id": usb_id(d["instance"]), "device": _clean(name, "Webcam"), "position": "usb",
                              "kind": "ps3eye" if _is_ps3eye(d) else "webcam", "available": True},
                      "open": {"dshow": "@device_pnp_" + path.replace(":", "_") if path else name}})
    if not any(c["row"]["kind"] == "ps3eye" for c in found):
        # The PS3 Eye's own device (not an interface's child: its instance has no &MI_), on WinUSB or no driver yet.
        eyes = sorted((d for d in devices(enumerator="USB") if _is_ps3eye(d) and "&MI_" not in d["instance"].upper()),
                      key=lambda d: d["instance"].upper())
        for n, d in enumerate(eyes):
            found.append({"row": {"id": usb_id(d["instance"]), "device": "PS3 Eye" + (f" {n + 1}" if n else ""),
                                  "position": "usb", "kind": "ps3eye", "available": True},
                          "open": {"usb": n, "ports": usb_ports(d.get("location"))}})
    return found


def android_cameras(devices):
    """Each Android screen's cameras. devices: the screens discovery's {serial: {kind, name, cameras, ...}}."""
    found = []
    for serial, d in sorted(devices.items()):
        for position in d.get("cameras") or ():
            found.append({"row": {"id": f"{serial}-{position}", "device": _clean(d["name"], serial),
                                  "position": position, "kind": d["kind"], "available": True},
                          "open": {"adb": serial, "facing": position}})
    return found
