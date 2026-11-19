"""the owner's apps as Windows knows them, and the dock.fill_most_used capability (REQ-0025, BRN-0005, BRN-0010).
Read only; nothing here needs admin. Ported from Synapse_Overlay's apps.py and docks.py so the Programs dock fills
itself exactly as Overlay's dock of most used apps does.

start_apps(): the Start menu's apps (shell:AppsFolder) that start without a shell: a packaged app by its
AppUserModelID, or a shortcut whose target is an existing .exe with windows (a console program, by the PE header's
subsystem, would start hidden and show nothing), its arguments split as Windows splits them, its folder the .exe's.
userassist(): every count Windows keeps in HKCU's UserAssist (value names ROT13; in a value of 72 bytes or more the
run count is a uint32 at offset 4, the focus count at 8, the focus time in ms at 12 and the last run a FILETIME at 60).
most_used(entries, apps): the apps used most, ranked by focus time, then focus count, then run count, then last run,
then name, each app once under all its names (its AppUserModelID, an .exe path behind a {KnownFolder} GUID, a
versioned WindowsApps path, or a shortcut), leaving out Windows' own counters (UEME_...), anything no longer installed,
and an .exe inside the Windows folder that no Start menu entry names (a part of Windows passed through).
icon_png(app): the app's icon as PNG bytes (IShellItemImageFactory), or None.

dock.fill_most_used runs on a dock: the `count` apps used most, less those a button on the dock already starts, each
made a button from `template` (the template's ids, references and {name} filled; its behaviours' "{program}" input
replaced by the app's program, arguments and folder, or its app_id), with the app's own icon as an asset record, at
the dock's end. Windows is reached only through a Windows() object, the boundary tests stand in for.

COM is reached through ctypes vtables; every call initialises COM on its own thread and releases what it took.
"""
from __future__ import annotations

import codecs
import ctypes
import os
import re
import struct
import zlib
from contextlib import contextmanager
from ctypes import HRESULT, POINTER, WINFUNCTYPE, byref, c_void_p, c_wchar_p, wintypes
from pathlib import Path

from .capabilities import NODE_ID, Capability, CapabilityError, _not_full, _unlocked
from .programs import APP_ID, SCRIPTS, cmd_path_unsafe
from .programs import problem as program_problem

USERASSIST = r"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist"
APPS_FOLDER = "shell:AppsFolder\\"
ICON_PX = 64  # Taken large and drawn smaller, so it stays sharp at any scaling (32 px looked blurred at 150%).
APPS_MAX = 400
NAME_MAX = 60
PATH_MAX = 260
NO_RECORD = "Windows has no record of the apps you use"
_KNOWN = re.compile(r"^\{([0-9A-Fa-f-]{36})\}(\\.*)?$")
_WINDOWSAPPS = re.compile(r"\\WindowsApps\\([^\\_]+)_[^\\_]*_[^\\_]*_[^\\_]*_([^\\_]+)\\", re.I)  # name_ver_arch_res_pub
WINDOWS_GUI = 2  # IMAGE_SUBSYSTEM_WINDOWS_GUI; console programs (3) are left out.
_SUBSYSTEM_AT = 4 + 20 + 68  # "PE\0\0", the COFF header, then Subsystem's offset in the optional header.


class AppsError(Exception):
    pass


# COM through ctypes ---------------------------------------------------------------------------------------------
class GUID(ctypes.Structure):
    _fields_ = [("a", ctypes.c_uint32), ("b", ctypes.c_uint16), ("c", ctypes.c_uint16), ("d", ctypes.c_ubyte * 8)]


class PROPERTYKEY(ctypes.Structure):
    _fields_ = [("fmtid", GUID), ("pid", wintypes.DWORD)]


class SIZE(ctypes.Structure):
    _fields_ = [("cx", wintypes.LONG), ("cy", wintypes.LONG)]


class BITMAP(ctypes.Structure):
    _fields_ = [("bmType", wintypes.LONG), ("bmWidth", wintypes.LONG), ("bmHeight", wintypes.LONG),
                ("bmWidthBytes", wintypes.LONG), ("bmPlanes", wintypes.WORD), ("bmBitsPixel", wintypes.WORD),
                ("bmBits", c_void_p)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
                ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]


def _guid(text):
    g = GUID()
    ctypes.oledll.ole32.CLSIDFromString(c_wchar_p("{" + text.strip("{}") + "}"), byref(g))
    return g


IID_IShellItem2 = "7e9fb0d3-919f-4307-ab2e-9b1860310c93"
IID_IEnumShellItems = "70629033-e363-4a28-a567-0db78006e6d7"
IID_IShellItemImageFactory = "bcc18b79-ba16-442f-80c4-8a59c30c463b"
BHID_EnumItems = "94f60519-2850-4924-aa5a-d15e84868039"
FOLDERID_AppsFolder = "1e87508d-89c2-42f0-8a7e-645a0f50ca58"
FOLDERID_Windows = "F38BF404-1D43-42F2-9305-67DE0B28FC23"
PKEY_TARGET = ("B9B4B3FC-2B51-4A42-B5D8-324146AFCF25", 2)  # System.Link.TargetParsingPath
PKEY_ARGS = ("436F2667-14E2-4FEB-B30A-146C53B5B674", 100)  # System.Link.Arguments
PKEY_AUMID = ("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3", 5)  # System.AppUserModel.ID
SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING = 0, 0x80018001
SIIGBF_ICONONLY = 0x4
RPC_E_CHANGED_MODE = -2147417850


def _method(ptr, index, *argtypes):
    vtbl = ctypes.cast(ptr, POINTER(POINTER(c_void_p)))[0]
    fn = WINFUNCTYPE(HRESULT, c_void_p, *argtypes)(vtbl[index])
    return lambda *args: fn(ptr, *args)


def _release(ptr):
    if ptr:
        vtbl = ctypes.cast(ptr, POINTER(POINTER(c_void_p)))[0]
        WINFUNCTYPE(wintypes.ULONG, c_void_p)(vtbl[2])(ptr)


@contextmanager
def _com():
    hr = ctypes.windll.ole32.CoInitializeEx(None, 2)
    if hr < 0 and hr != RPC_E_CHANGED_MODE:
        raise AppsError(f"COM could not start (0x{hr & 0xFFFFFFFF:08X})")
    try:
        yield
    finally:
        if hr >= 0:
            ctypes.windll.ole32.CoUninitialize()


def _taken(p):
    s = p.value
    ctypes.windll.ole32.CoTaskMemFree(p)
    return s


def _name(item, sigdn):
    p = c_wchar_p()
    _method(item, 5, wintypes.DWORD, POINTER(c_wchar_p))(sigdn, byref(p))
    return _taken(p)


def _prop(item2, key):
    p, k = c_wchar_p(), PROPERTYKEY(_guid(key[0]), key[1])
    try:
        _method(item2, 17, POINTER(PROPERTYKEY), POINTER(c_wchar_p))(byref(k), byref(p))
    except OSError:
        return None
    return _taken(p)


def _item(parsing, iid):
    out = c_void_p()
    try:
        ctypes.oledll.shell32.SHCreateItemFromParsingName(c_wchar_p(parsing), None, byref(_guid(iid)), byref(out))
    except OSError as e:
        raise AppsError(f"{parsing[:200]} is not there ({e.strerror or e})") from None
    return out


# Apps -----------------------------------------------------------------------------------------------------------
def split_args(line):
    """A command line's arguments as Windows splits them (CommandLineToArgvW), after a stand-in program name."""
    if not line or not line.strip():
        return []
    shell32, kernel32 = ctypes.WinDLL("shell32", use_last_error=True), ctypes.WinDLL("kernel32")
    shell32.CommandLineToArgvW.restype = POINTER(c_wchar_p)
    shell32.CommandLineToArgvW.argtypes = [c_wchar_p, POINTER(ctypes.c_int)]
    kernel32.LocalFree.argtypes = [c_void_p]
    count = ctypes.c_int()
    argv = shell32.CommandLineToArgvW("x " + line, byref(count))
    if not argv:
        raise ValueError("the arguments could not be split")
    try:
        return [argv[i] for i in range(1, count.value)]
    finally:
        kernel32.LocalFree(ctypes.cast(argv, c_void_p))


def _clean(text, limit):
    text = "".join(c for c in str(text or "") if ord(c) >= 32 and ord(c) != 127).strip()
    return text[:limit].strip()


def subsystem(path):
    """The Subsystem field of an .exe's PE header (2 for a program with windows, 3 for a console one), or None."""
    try:
        with open(path, "rb") as f:
            dos = f.read(64)
            if len(dos) < 64 or dos[:2] != b"MZ":
                return None
            f.seek(struct.unpack_from("<I", dos, 0x3C)[0])
            nt = f.read(_SUBSYSTEM_AT + 2)
    except (OSError, ValueError, OverflowError):
        return None
    if len(nt) < _SUBSYSTEM_AT + 2 or nt[:4] != b"PE\0\0":
        return None
    return struct.unpack_from("<H", nt, _SUBSYSTEM_AT)[0]


def app_record(app_id, name, target, args_line, aumid, split=split_args, gui=subsystem):
    """{id, name, app_id} for a packaged app, {id, name, program, args, folder} for an .exe with windows, or None when
    it cannot start without the shell or is a console program."""
    name = _clean(name, NAME_MAX)
    if not name:
        return None
    if aumid and "!" in aumid and not target:
        return {"id": app_id, "name": name, "app_id": aumid}
    if not target or len(target) > PATH_MAX or not target.lower().endswith(".exe") or not Path(target).is_absolute():
        return None
    if not Path(target).is_file() or gui(target) != WINDOWS_GUI:
        return None
    try:
        args = split(args_line or "")
    except ValueError:
        return None
    return {"id": app_id, "name": name, "program": target, "args": args, "folder": str(Path(target).parent)}


def start_apps(split=split_args):
    """The Start menu's apps that can start without the shell, by name; each marked start (its icon is Start's)."""
    out = []
    with _com():
        folder, enum = c_void_p(), c_void_p()
        try:
            ctypes.oledll.shell32.SHGetKnownFolderItem(byref(_guid(FOLDERID_AppsFolder)), 0, None,
                                                       byref(_guid(IID_IShellItem2)), byref(folder))
            _method(folder, 3, c_void_p, POINTER(GUID), POINTER(GUID), POINTER(c_void_p))(
                None, byref(_guid(BHID_EnumItems)), byref(_guid(IID_IEnumShellItems)), byref(enum))
            nxt = _method(enum, 3, wintypes.ULONG, POINTER(c_void_p), POINTER(wintypes.ULONG))
            while len(out) < APPS_MAX * 2:
                child, got = c_void_p(), wintypes.ULONG()
                if nxt(1, byref(child), byref(got)) != 0 or not got.value:
                    break
                item2 = c_void_p()
                try:
                    _method(child, 0, POINTER(GUID), POINTER(c_void_p))(byref(_guid(IID_IShellItem2)), byref(item2))
                    app_id = _name(child, SIGDN_PARENTRELATIVEPARSING)
                    target = _prop(item2, PKEY_TARGET)
                    packaged = "!" in app_id and not target
                    app = app_record(app_id, _name(child, SIGDN_NORMALDISPLAY), None if packaged else target,
                                     _prop(item2, PKEY_ARGS), app_id if packaged else None, split)
                    if app:
                        out.append(dict(app, start=True))
                except OSError:
                    pass  # One item that cannot be read is left out, not the list.
                finally:
                    _release(item2)
                    _release(child)
        except OSError as e:
            raise AppsError(f"the Start menu's apps could not be read ({e.strerror or e})") from None
        finally:
            _release(enum)
            _release(folder)
    out.sort(key=lambda a: a["name"].lower())
    return out[:APPS_MAX]


def resolve_link(path):
    """A shortcut's (target, arguments, AppUserModelID), read from its properties without starting anything."""
    with _com():
        item2 = _item(path, IID_IShellItem2)
        try:
            return _prop(item2, PKEY_TARGET), _prop(item2, PKEY_ARGS), _prop(item2, PKEY_AUMID)
        finally:
            _release(item2)


def app_from_file(path, split=split_args, link=resolve_link, gui=subsystem):
    """Browse's pick (Synapse_Overlay apps.app_from_file): an existing .exe, or a shortcut to one, as an app;
    AppsError says why another file cannot be one."""
    p = Path(str(path))
    if not p.is_absolute() or not p.is_file():
        raise AppsError(f"{str(path)[:200]} is not there")
    kind, target = p.suffix.lower(), None
    if kind == ".exe":
        app = app_record(str(p), p.stem, str(p), "", None, split, gui)
    elif kind == ".lnk":
        target, args, aumid = link(str(p))
        packaged = bool(aumid and "!" in aumid and not target)
        app = app_record(str(p), p.stem, None if packaged else target, args, aumid if packaged else None, split, gui)
    else:
        raise AppsError("pick a program (.exe) or a shortcut to one (.lnk)")
    if app is None:
        exe = str(p) if kind == ".exe" else target
        if exe and str(exe).lower().endswith(".exe") and Path(exe).is_file() and gui(exe) != WINDOWS_GUI:
            raise AppsError(f"{p.name[:120]} is a console program: a dock starts programs hidden, so it would show "
                            "nothing")
        raise AppsError(f"{p.name[:120]} does not start a program the dock can start without the shell")
    return app


def _png(width, height, rgba):
    """RGBA bytes (rows top first) as a PNG file."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    rows = b"".join(b"\0" + rgba[y * width * 4:(y + 1) * width * 4] for y in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def icon_png(app, px=ICON_PX):
    """The app's icon as PNG bytes, or None if Windows gives none."""
    parsing = APPS_FOLDER + (app.get("app_id") or app["id"]) if app.get("app_id") or app.get("start") \
        else app["program"]
    gdi32, user32 = ctypes.windll.gdi32, ctypes.windll.user32
    gdi32.GetObjectW.argtypes = [c_void_p, ctypes.c_int, c_void_p]
    gdi32.GetDIBits.argtypes = [c_void_p, c_void_p, wintypes.UINT, wintypes.UINT, c_void_p, c_void_p, wintypes.UINT]
    gdi32.DeleteObject.argtypes = [c_void_p]
    user32.GetDC.restype = c_void_p
    user32.ReleaseDC.argtypes = [c_void_p, c_void_p]
    with _com():
        try:
            factory = _item(parsing, IID_IShellItemImageFactory)
        except AppsError:
            return None
        bmp = c_void_p()
        try:
            _method(factory, 3, SIZE, ctypes.c_int, POINTER(c_void_p))(SIZE(px, px), SIIGBF_ICONONLY, byref(bmp))
        except OSError:
            return None
        finally:
            _release(factory)
    try:
        bm = BITMAP()
        if not gdi32.GetObjectW(bmp, ctypes.sizeof(bm), byref(bm)) or bm.bmWidth <= 0 or bm.bmHeight <= 0:
            return None
        w, h = bm.bmWidth, abs(bm.bmHeight)
        info = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        buf = ctypes.create_string_buffer(w * h * 4)
        dc = user32.GetDC(None)
        try:
            if gdi32.GetDIBits(dc, bmp, 0, h, buf, byref(info), 0) != h:
                return None
        finally:
            user32.ReleaseDC(None, dc)
    finally:
        gdi32.DeleteObject(bmp)
    bgra = buf.raw
    rgba = bytearray(len(bgra))
    rgba[0::4], rgba[1::4], rgba[2::4], rgba[3::4] = bgra[2::4], bgra[1::4], bgra[0::4], bgra[3::4]
    if not any(rgba[3::4]):  # No alpha at all: an old icon drawn solid.
        rgba[3::4] = b"\xff" * (w * h)
    return _png(w, h, bytes(rgba))


# Most used ------------------------------------------------------------------------------------------------------
def parse_count(raw_name, data):
    """One UserAssist value as (name, runs, focus count, focus ms, last run FILETIME), or None when it is not a count."""
    if not isinstance(raw_name, str) or not isinstance(data, bytes) or len(data) < 72:
        return None
    _, runs, focus_count, focus_ms = struct.unpack_from("<4I", data, 0)
    (last,) = struct.unpack_from("<Q", data, 60)
    return codecs.decode(raw_name, "rot13"), runs, focus_count, focus_ms, last


def userassist():
    """Every count in HKCU's UserAssist, read only."""
    import winreg
    out = []
    try:
        root = winreg.OpenKey(winreg.HKEY_CURRENT_USER, USERASSIST)
    except OSError:
        return out
    with root:
        for n in range(winreg.QueryInfoKey(root)[0]):
            try:
                count = winreg.OpenKey(root, winreg.EnumKey(root, n) + r"\Count")
            except OSError:
                continue
            with count:
                for m in range(winreg.QueryInfoKey(count)[1]):
                    try:
                        raw, data, _ = winreg.EnumValue(count, m)
                    except OSError:
                        continue
                    entry = parse_count(raw, data)
                    if entry:
                        out.append(entry)
    return out


def known_folder(guid_text):
    """A known folder's path (SHGetKnownFolderPath), or None."""
    p = c_wchar_p()
    try:
        ctypes.oledll.shell32.SHGetKnownFolderPath(byref(_guid(guid_text)), 0, None, byref(p))
    except OSError:
        return None
    return _taken(p)


def expand(name, folder=known_folder):
    """A UserAssist name with its {KnownFolder} GUID made the real folder; the name itself when it starts with none;
    None when the GUID is no folder here."""
    m = _KNOWN.match(name)
    if not m:
        return name
    base = folder(m.group(1))
    return None if base is None else base + (m.group(2) or "")


def _norm(path):
    return os.path.normcase(os.path.normpath(path))


def most_used(entries, apps, limit=10, folder=known_folder, link=resolve_link, exists=os.path.isfile,
              record=app_record):
    """The apps used most (entries: userassist(); apps: start_apps()), most first. An entry is matched to an app by
    its AppUserModelID, its package (a WindowsApps path, whatever the version), its .exe or its shortcut's target; an
    .exe on no Start menu entry that still exists counts as an app of its own, unless it is inside the Windows folder."""
    windows = folder(FOLDERID_Windows)
    windows = _norm(windows) + os.sep if windows else None
    by_id = {a["id"].lower(): a for a in apps}
    by_family, by_exe = {}, {}
    for a in apps:
        if a.get("app_id"):
            by_family.setdefault(a["app_id"].split("!", 1)[0].lower(), a)
        elif a.get("program"):
            key = _norm(a["program"])
            if key not in by_exe or (by_exe[key]["args"] and not a["args"]):  # The plainest entry for an .exe.
                by_exe[key] = a

    def from_exe(path):
        m = _WINDOWSAPPS.search(path)
        if m:
            return by_family.get(f"{m.group(1)}_{m.group(2)}".lower())
        hit = by_exe.get(_norm(path))
        if hit is None and windows and _norm(path).startswith(windows):
            return None
        if hit is None and exists(path):
            hit = record(_norm(path), Path(path).stem, path, "", None)
        return hit

    def match(name):
        if name.startswith("UEME_"):
            return None
        hit = by_id.get(name.lower())
        if hit is not None:
            return hit
        path = expand(name, folder)
        if not path or not Path(path).is_absolute():
            return None
        low = path.lower()
        if low.endswith(".exe"):
            return from_exe(path)
        if not low.endswith(".lnk") or not exists(path):
            return None
        try:
            target, _, aumid = link(path)
        except AppsError:
            return None
        if aumid and aumid.lower() in by_id:
            return by_id[aumid.lower()]
        return from_exe(target) if target and target.lower().endswith(".exe") else None

    totals = {}
    for name, runs, focus_count, focus_ms, last in entries:
        app = match(name)
        if app is not None:
            t = totals.setdefault(app["id"].lower(), [0, 0, 0, 0, app])
            t[0] += focus_ms
            t[1] += focus_count
            t[2] += runs
            t[3] = max(t[3], last)
    ranked = sorted(totals.values(), key=lambda t: (-t[0], -t[1], -t[2], -t[3], t[4]["name"].lower()))
    return [t[4] for t in ranked[:limit]]


class Windows:
    """What the fill asks of Windows; tests stand in for it (the boundary)."""

    def most_used(self, limit):
        return most_used(userassist(), start_apps(), limit)

    def icon(self, app):
        return icon_png(app)

    def start_apps(self):
        return start_apps()

    def app_from_file(self, path):
        return app_from_file(path)


# The capabilities -----------------------------------------------------------------------------------------------
FILL_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["template", "count"],
               "properties": {"target": NODE_ID, "template": NODE_ID,
                              "count": {"type": "integer", "minimum": 1, "maximum": 50}}}
ADD_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["target", "template"],
              "properties": {"target": NODE_ID, "template": NODE_ID,
                             "app": {"type": "string", "minLength": 1, "maxLength": PATH_MAX * 2},
                             "program": {"type": "string", "minLength": 1, "maxLength": PATH_MAX}}}
SCRIPT_SCHEMA = {"type": "object", "additionalProperties": False,
                 "required": ["target", "template", "refused", "refused_cmd"],
                 "properties": {"target": NODE_ID, "template": NODE_ID,
                                "program": {"type": "string", "minLength": 1, "maxLength": PATH_MAX},
                                "refused": {"type": "string", "minLength": 1, "maxLength": 200},
                                "refused_cmd": {"type": "string", "minLength": 1, "maxLength": 200}}}
ALL_HELD = "Your most used apps are all on this dock already"
CANNOT_ADD = "That app cannot be added to a dock"
GONE = "That app is no longer in the Start menu"
LOCKED_MEANWHILE = "The dock was locked before the apps could be added"
_SLUG = re.compile(r"[^a-z0-9]+")


def identity(app):
    """The program.start inputs that name the app."""
    if app.get("app_id"):
        return {"app_id": app["app_id"]}
    out = {"program": app["program"]}
    if app.get("args"):
        out["args"] = list(app["args"])
    if app.get("folder"):
        out["folder"] = app["folder"]
    return out


def _held(store, dock_id):
    """The programs (normalised paths, with their arguments) and app ids the dock's buttons already start."""
    held = set()
    for b in store.children(dock_id):
        ref = b["fields"].get("behaviour") if b["kind"] == "button" else None
        beh = store.get(ref) if ref else None
        inputs = (beh or {}).get("fields", {}).get("inputs") or {}
        if isinstance(inputs.get("app_id"), str):
            held.add(("app", inputs["app_id"].lower()))
        elif isinstance(inputs.get("program"), str):
            held.add(("path", _norm(inputs["program"]), tuple(inputs.get("args") or ())))
    return held


def _key(app):
    if app.get("app_id"):
        return ("app", app["app_id"].lower())
    return ("path", _norm(app["program"]), tuple(app.get("args") or ()))


def _fill_text(value, name):
    if isinstance(value, str):
        return value.replace("{name}", name)
    if isinstance(value, dict):
        return {k: _fill_text(v, name) for k, v in value.items()}
    if isinstance(value, list):
        return [_fill_text(v, name) for v in value]
    return value


class Fill:
    def __init__(self, windows=None):
        self.windows = windows or Windows()

    def prepare(self, ctx):
        template = ctx.store.get(ctx.inputs["template"])
        if template is None or template["kind"] != "button":
            return [f"inputs.template: {ctx.inputs['template']} is not a button template"]
        return []

    @staticmethod
    def dock(ctx):
        """The dock filled or added to: inputs.target (a dock menu's entry names the dock it was opened for), else the
        element running it (the Programs dock's own fill at the first start)."""
        target = ctx.inputs.get("target")
        dock = ctx.store.get(target) if target else ctx.element
        if dock is None or dock["kind"] != "dock":
            raise CapabilityError(f"{target} is not a dock")
        return dock

    def run(self, ctx):
        dock = self.dock(ctx)
        _unlocked(ctx.store, dock["id"], "fill it")  # A locked dock is not added to; the fill waits for unlock.
        _not_full(ctx.store, dock["id"])  # A full one neither; one with some room takes what fits (_add).

        def work():
            self._own_icons(ctx, dock)
            try:
                chosen = self.windows.most_used(ctx.inputs["count"])
            except (AppsError, OSError) as e:
                ctx.report("failed", error=f"Your most used apps could not be read ({e})")
                return
            if not chosen:  # UserAssist is empty or holds no app Windows can start.
                ctx.report("failed", error=NO_RECORD)
                return
            held = _held(ctx.store, dock["id"])
            chosen = [a for a in chosen if _key(a) not in held
                      and (not a.get("app_id") or re.match(APP_ID, a["app_id"]))]  # program.start's own rule
            if not chosen:  # Done, with nothing to add: said on a dock menu's note line (Synapse_Overlay docks._fill).
                ctx.report("done", result={"added": [], "said": ALL_HELD})
                return
            icons = {}
            for app in chosen:
                png = self._png(app)
                if png:
                    icons[app["id"]] = ctx.store.add_file(png)
            self._report(ctx, self._add(ctx, dock, chosen, icons))
        ctx.spawn(work)

    @staticmethod
    def _report(ctx, out):
        """Done with the apps added, saying the dock is full when some did not fit; failed when none fitted, or when
        the dock was locked before they could be added (_add gives None)."""
        if out is None:
            ctx.report("failed", error=LOCKED_MEANWHILE)
            return
        added, full = out
        if full and not added:
            ctx.report("failed", error=full)
        else:
            ctx.report("done", result={"added": added, **({"said": full} if full else {})})

    def add(self, ctx):
        """dock.add_app (Synapse_Overlay docks.py op pick and browse, _add): the app picked from the Start menu's list
        (app: its id, read again from the Start menu now) or the file the owner browsed to (program: an .exe or a shortcut
        to one), made a button from the template with its own icon at the dock's end. Adding never starts it."""
        dock = self.dock(ctx)
        app_id, program = ctx.inputs.get("app"), ctx.inputs.get("program")
        if (app_id is None) == (program is None):
            raise CapabilityError("give the app picked (app) or the file browsed to (program), one of them")
        _unlocked(ctx.store, dock["id"], "add to it")
        _not_full(ctx.store, dock["id"])

        def work():
            try:
                if app_id is not None:
                    app = next((a for a in self.windows.start_apps() if a["id"] == app_id), None)
                    if app is None:
                        ctx.report("failed", error=GONE)
                        return
                else:
                    app = self.windows.app_from_file(program)
            except (AppsError, OSError) as e:
                ctx.report("failed", error=f"Browse: {e}" if program is not None else str(e))
                return
            if app.get("app_id") and not re.match(APP_ID, app["app_id"]):  # program.start's own rule
                ctx.report("failed", error=CANNOT_ADD)
                return
            png = self._png(app)
            icons = {app["id"]: ctx.store.add_file(png)} if png else {}
            self._report(ctx, self._add(ctx, dock, [app], icons))
        ctx.spawn(work)

    def add_script(self, ctx):
        """dock.add_script (Synapse_Overlay docks.py _browse on a scripts dock): the script the owner browsed to (program:
        a .ps1, .bat, .cmd or .py file on a drive of this machine), made a key from the template at the dock's end,
        named by the file's name without its extension, run in its own folder. Its key runs it hidden (program.start).
        A .bat or .cmd whose path cmd would not take as written (% or !: programs.cmd_path_unsafe) is refused with the
        refused_cmd words, anything else with the refused words, after "Browse: ". Adding never runs it."""
        dock = self.dock(ctx)
        program = ctx.inputs.get("program")
        if program is None:
            raise CapabilityError("give the script browsed to (program)")
        _unlocked(ctx.store, dock["id"], "add to it")
        _not_full(ctx.store, dock["id"])
        path = Path(program)
        app = {"id": program, "name": _clean(path.stem, NAME_MAX) or path.name, "program": program,
               "folder": str(path.parent)}
        if path.suffix.lower() not in SCRIPTS or program_problem(identity(app)) is not None:
            words = ctx.inputs["refused_cmd" if cmd_path_unsafe(program) else "refused"]
            ctx.report("failed", error=f"Browse: {words}")  # Never the path (REQ-0052).
            return

        def work():
            png = self._png(app)
            icons = {app["id"]: ctx.store.add_file(png)} if png else {}
            self._report(ctx, self._add(ctx, dock, [app], icons))
        ctx.spawn(work)

    def _png(self, app):
        try:
            return self.windows.icon(app)
        except (AppsError, OSError):
            return None

    def _stale(self, store, icon_id):
        """An app icon taken smaller than ICON_PX (or missing its file): it is taken again."""
        icon = store.get(icon_id) if icon_id else None
        if icon is None:
            return True
        try:
            head = store.file_path(icon["fields"]["source"]["file"]).read_bytes()[:24]
        except (KeyError, OSError, ValueError):
            return True
        return head[12:16] != b"IHDR" or int.from_bytes(head[16:20], "big") < ICON_PX

    def _own_icons(self, ctx, dock):
        """Buttons on the dock that start a program show that program's own icon, as every slot in Synapse_Overlay
        does (docks.slot_record): a drawn icon is replaced, and an app icon taken smaller than ICON_PX is taken again
        (the same asset, its file replaced). Returns how many icons it set."""
        store, done = ctx.store, 0
        for b in store.children(dock["id"]):
            ref = b["fields"].get("behaviour") if b["kind"] == "button" else None
            beh = store.get(ref) if ref else None
            if beh is None or beh["fields"].get("capability") != "program.start":
                continue
            current = str(b["fields"].get("icon") or "")
            mine = current.startswith("icon.app.")
            if mine and not self._stale(store, current):
                continue
            inputs = beh["fields"].get("inputs") or {}
            app = ({"app_id": inputs["app_id"], "id": inputs["app_id"]} if isinstance(inputs.get("app_id"), str)
                   else {"program": inputs["program"]} if isinstance(inputs.get("program"), str) else None)
            if app:
                app["name"] = b["label"]
            png = self._png(app) if app else None
            if not png:
                continue
            file = store.add_file(png)
            source = {"file": file, "media_type": "image/png"}
            with store.tx():
                icon = store.get(current) if mine else None
                if icon is not None:
                    store.update(current, {"fields": {**icon["fields"], "source": source}}, icon["revision"])
                else:
                    tail = b["id"].rsplit(".", 1)[-1]
                    icon_id, n = f"icon.app.{tail}", 2
                    while store.get(icon_id) is not None or store.shipped_removed(icon_id):  # Reserved, as _add.
                        icon_id, n = f"icon.app.{tail}-{n}", n + 1
                    store.create({"id": icon_id, "parent_id": "store.assets", "kind": "asset", "label": b["label"],
                                  "description": f"{b['label']}'s own icon, as Windows shows it.",
                                  "owner": dock["owner"], "fields": {"asset_type": "icon", "source": source}})
                    now = store.get(b["id"])
                    store.update(b["id"], {"fields": {**now["fields"], "icon": icon_id}}, now["revision"])
            done += 1
        return done

    def icons(self, ctx):
        def work():
            ctx.report("done", result={"icons": self._own_icons(ctx, ctx.element)})
        ctx.spawn(work)

    def _add(self, ctx, dock, chosen, icons):
        """The chosen apps made buttons at the dock's end, once Windows has answered (icons read): the dock is looked
        at again in the same transaction as the write, which the lock toggle's write waits on (Synapse_Overlay
        docks._add, under hub.lock). Only as many as the dock has room for (keys_max) are added, the rest left out
        with its full words, as the overlay's _add extends made[:room]. Gives (added names, full words or None).
        Removed meanwhile raises; locked meanwhile adds nothing and gives None."""
        from .tree import Tree
        store, tree, added = ctx.store, Tree(ctx.store), []
        with store.tx():
            now = store.get(dock["id"])
            if now is None:
                raise CapabilityError(f"{dock['label'] or dock['id']} was removed")
            if tree.locked(dock["id"]):
                return None
            dock = now
            room, words = tree.room(dock["id"])
            full = words if room is not None and room < len(chosen) else None
            if room is not None:
                chosen = chosen[:room]
            siblings = store.children(dock["id"])
            order = max((n["order"] for n in siblings), default=-1) + 1
            for app in chosen:
                name = app["name"]
                slug = _SLUG.sub("-", name.lower()).strip("-")[:40] or "app"
                tail, n = slug, 2
                while any(store.get(i) is not None or store.shipped_removed(i)  # A removed shipped id stays reserved.
                          for i in (f"{dock['id']}.{tail}", f"icon.app.{tail}")):
                    tail, n = f"{slug}-{n}", n + 1
                new_id, icon_id = f"{dock['id']}.{tail}", None
                if app["id"] in icons:
                    icon_id = f"icon.app.{tail}"
                    store.create({"id": icon_id, "parent_id": "store.assets", "kind": "asset", "label": name,
                                  "description": f"{name}'s own icon, as Windows shows it.", "owner": dock["owner"],
                                  "fields": {"asset_type": "icon",
                                             "source": {"file": icons[app["id"]], "media_type": "image/png"}}})
                root = tree.create_from_template(ctx.inputs["template"], new_id, dock["id"], dock["owner"],
                                                 label=name)
                for node in tree.subtree(root["id"]):
                    fields = _fill_text(node["fields"], name)
                    if node["id"] == root["id"]:
                        fields["icon"] = icon_id
                    inputs = fields.get("inputs") if node["kind"] == "behaviour" else None
                    if isinstance(inputs, dict) and inputs.get("program") == "{program}":
                        del inputs["program"]
                        inputs.update(identity(app))
                    changes = {"fields": fields, "label": _fill_text(node["label"], name),
                               "description": _fill_text(node["description"], name)}
                    if node["id"] == root["id"]:
                        changes["order"] = order
                    store.update(node["id"], changes, node["revision"])
                order += 1
                added.append(name)
        return added, full


def capabilities(windows=None):
    fill = Fill(windows)
    return [Capability("dock.own_icons", "Gives each program button on the dock its program's own icon from Windows, "
                       "and takes again any app icon taken smaller than the size it is kept at.",
                       {"type": "object", "additionalProperties": False, "properties": {}}, fill.icons),
            Capability("dock.fill_most_used", "Fills the dock (target, else the element) with the apps Windows has "
                       "recorded the owner using most (UserAssist), less those already on it, each a button made from the "
                       "template with the app's own icon.", FILL_SCHEMA, fill.run, prepare=fill.prepare,
                       targets=lambda inputs, element: [inputs.get("target") or element["id"]]),
            Capability("dock.add_app", "Adds one app to the dock (target) as a button made from the template with its "
                       "own icon: app, the id of one of the Start menu's apps, or program, an .exe or a shortcut to "
                       "one; never starts it.", ADD_SCHEMA, fill.add, prepare=fill.prepare,
                       targets=lambda inputs, element: [inputs["target"]]),
            Capability("dock.add_script", "Adds one script to the dock (target) as a key made from the template, which "
                       "runs it hidden: program, a .ps1, .bat, .cmd or .py file on a drive of this machine; a .bat or "
                       ".cmd whose path holds % or ! is refused with the refused_cmd words, anything else with the "
                       "refused words. Never runs it.", SCRIPT_SCHEMA, fill.add_script,
                       prepare=fill.prepare, targets=lambda inputs, element: [inputs["target"]])]
