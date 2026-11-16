"""The stack monitor's sources (REQ-0034): the code readers a monitor_source record names by its reader field, ported
from Synapse_Overlay's synapse_overlay/monitor/sources.py (docs/reference/overlay-buttons/stack-monitor.md).

Every reader takes the context (store, permissions, the clock) and the source record's options and returns
(value, None) or (None, why not). None raises for a source that is silent or answers badly, none holds a lock the
window host takes, none writes anything, and none ends or starts a process. Values are plain fields a card's
templates name (monitor_card records), never words of their own beyond what the source itself says.

This PC: CPU, RAM, uptime and fixed drives from psutil; each graphics card's name and dedicated memory from DXGI and
its use from Windows' GPU Adapter Memory counters (PDH), matched by adapter LUID; the integrated GPU is the UMA adapter
(DXGI's non-local memory group has no budget). Nothing makes a device on any GPU: only counters are read.
Linked hosts: each linked host's state and resources as the linked hosts' worker last read them (core/linked.py),
or unknown with the reason.
Synapse: its own agents (principal records of the types the options name, each live, revoked or waiting on the owner by
its asks) and services, after Synapse's own row: a service Synapse runs (its record says how, run_exe) has the state
the Services panel shows, from the same runner (services_run.Runner.health); any other answers on its manual URL's
loopback port or is down.
"""
from __future__ import annotations

import ctypes
import os
import re
import socket
import sys
import time
from datetime import datetime
from urllib.parse import urlsplit

import psutil

LOOPBACK = ("127.0.0.1", "localhost", "::1")
CONNECT_S = 0.5  # A service that does not take a connection in this long is down (sources.py CONNECT_S).
INTEGRATED_MB = 1024  # With no UMA answer from DXGI, a GPU with less of its own memory is the integrated one.
PRINCIPAL = "principal."


def one_line(text, limit):
    """text on one line, control characters dropped, clipped to limit (sources.one_line)."""
    if not isinstance(text, str):
        return ""
    text = " ".join("".join(c if c.isprintable() else " " for c in text).split())
    return text if len(text) <= limit else text[:limit - 1] + "…"


def duration(seconds):
    """A span as the owner reads it: 40 s, 12 min, 4 h 12 min, 3 d 4 h (sources.duration)."""
    s = max(0, int(seconds))
    if s < 60:
        return f"{s} s"
    if s < 3600:
        return f"{s // 60} min"
    if s < 86400:
        return f"{s // 3600} h {s % 3600 // 60} min"
    return f"{s // 86400} d {s % 86400 // 3600} h"


def local_time(epoch, now=None):
    """A time in the owner's local time (the PC's zone): 14:05, or 3 Nov 14:05 when not today (sources.local_time)."""
    when = datetime.fromtimestamp(epoch)
    today = datetime.fromtimestamp(time.time() if now is None else now).date()
    return when.strftime("%H:%M") if when.date() == today else when.strftime("%d %b %H:%M").lstrip("0")


def gb(n):
    return round(n / (1 << 30), 1)


def _os_failed(e):
    return None, f"Windows did not report it ({type(e).__name__})"


# This PC -------------------------------------------------------------------------------------------------------------

def pc_cpu(ctx, options):
    """CPU use since the last call (psutil keeps the previous sample; Sampler primes it at start)."""
    try:
        return {"pct": float(psutil.cpu_percent(None))}, None
    except (OSError, psutil.Error) as e:
        return _os_failed(e)


def pc_ram(ctx, options):
    try:
        vm = psutil.virtual_memory()
    except (OSError, psutil.Error) as e:
        return _os_failed(e)
    return {"pct": float(vm.percent), "used_gb": gb(vm.used), "total_gb": gb(vm.total)}, None


def pc_uptime(ctx, options):
    """How long the PC has been up, and since when (the owner's local time)."""
    try:
        boot = psutil.boot_time()
    except (OSError, psutil.Error) as e:
        return _os_failed(e)
    now = ctx.now()
    return {"for": duration(now - boot), "since": local_time(boot, now)}, None


def pc_disks(ctx, options):
    """Each fixed drive: name, free and total GB, the share used, and whether it is the system drive. A drive that
    could not be read is listed with no figures and named in why_some; removable and CD drives are left out
    (sources.pc_disks)."""
    try:
        parts = psutil.disk_partitions(all=False)
    except (OSError, psutil.Error) as e:
        return _os_failed(e)
    system = (ctx.environ.get("SystemDrive") or "C:").upper()
    items, failed = [], []
    for part in parts:
        if not part.fstype or "cdrom" in part.opts or "removable" in part.opts:
            continue
        name = part.mountpoint.rstrip("\\") or part.mountpoint
        row = {"name": name, "system": name.upper() == system}
        try:
            use = psutil.disk_usage(part.mountpoint)
        except (OSError, psutil.Error) as e:
            failed.append(f"{name} ({type(e).__name__})")
            items.append(row)
            continue
        row.update(free_gb=gb(use.free), total_gb=gb(use.total),
                   used_pct=round((use.total - use.free) / use.total * 100, 1) if use.total else None)
        items.append(row)
    if items and len(failed) == len(items):
        return None, f"Windows did not report it (not read: {', '.join(failed[:4])})"
    out = {"items": items, "n": len(items)}
    if failed:
        out["why_some"] = f"not read: {', '.join(failed[:4])}"
    return out, None


class _LUID(ctypes.Structure):
    _fields_ = [("LowPart", ctypes.c_uint32), ("HighPart", ctypes.c_int32)]


class _DESC1(ctypes.Structure):  # DXGI_ADAPTER_DESC1
    _fields_ = [("Description", ctypes.c_wchar * 128), ("VendorId", ctypes.c_uint), ("DeviceId", ctypes.c_uint),
                ("SubSysId", ctypes.c_uint), ("Revision", ctypes.c_uint), ("DedicatedVideoMemory", ctypes.c_size_t),
                ("DedicatedSystemMemory", ctypes.c_size_t), ("SharedSystemMemory", ctypes.c_size_t),
                ("AdapterLuid", _LUID), ("Flags", ctypes.c_uint)]


class _MEMINFO(ctypes.Structure):  # DXGI_QUERY_VIDEO_MEMORY_INFO
    _fields_ = [("Budget", ctypes.c_uint64), ("CurrentUsage", ctypes.c_uint64),
                ("AvailableForReservation", ctypes.c_uint64), ("CurrentReservation", ctypes.c_uint64)]


class _VALUE(ctypes.Union):
    _fields_ = [("longValue", ctypes.c_long), ("doubleValue", ctypes.c_double), ("largeValue", ctypes.c_longlong)]


class _ITEM(ctypes.Structure):  # PDH_FMT_COUNTERVALUE_ITEM_W
    _fields_ = [("szName", ctypes.c_wchar_p), ("CStatus", ctypes.c_uint32), ("value", _VALUE)]


def _guid(text):
    return (ctypes.c_ubyte * 16).from_buffer_copy(bytes.fromhex(text))


IID_FACTORY1 = _guid("78ae0a776ff2ba4da829253c83d1b387")  # IDXGIFactory1 770aae78-f26f-4dba-a829-253c83d1b387
IID_ADAPTER3 = _guid("a467596492131043a7988053ce3e93fd")  # IDXGIAdapter3 645967a4-1392-4310-a798-8053ce3e93fd
SOFTWARE_ADAPTER = 2  # DXGI_ADAPTER_FLAG_SOFTWARE
QUERY_INTERFACE, RELEASE, GET_DESC1, ENUM_ADAPTERS1, QUERY_VIDEO_MEMORY_INFO = 0, 2, 10, 12, 14  # vtable slots
NON_LOCAL = 1  # DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL
PDH_FMT_LARGE = 0x00000400
PDH_VALID = (0, 1)  # PDH_CSTATUS_VALID_DATA, PDH_CSTATUS_NEW_DATA
COUNTER = r"\GPU Adapter Memory(*)\Dedicated Usage"


def _vcall(obj, slot, argtypes, *args):
    vtable = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    return ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtable[slot])(obj, *args)


def _uma(adapter):
    """Whether the adapter is UMA (integrated): its non-local memory group has no budget. None when DXGI cannot say."""
    a3 = ctypes.c_void_p()
    if _vcall(adapter, QUERY_INTERFACE, [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)],
              ctypes.byref(IID_ADAPTER3), ctypes.byref(a3)) != 0 or not a3.value:
        return None
    try:
        info = _MEMINFO()
        if _vcall(a3, QUERY_VIDEO_MEMORY_INFO, [ctypes.c_uint, ctypes.c_int, ctypes.POINTER(_MEMINFO)], 0, NON_LOCAL,
                  ctypes.byref(info)) != 0:
            return None
        return info.Budget == 0
    finally:
        _vcall(a3, RELEASE, [])


def adapters():
    """Each hardware GPU from DXGI: [{name, luid, dedicated_mb, uma}], software adapters left out. Raises OSError."""
    if sys.platform != "win32":
        raise OSError("graphics cards are read from DXGI on Windows")
    dxgi = ctypes.WinDLL("dxgi")
    dxgi.CreateDXGIFactory1.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    dxgi.CreateDXGIFactory1.restype = ctypes.c_long
    factory = ctypes.c_void_p()
    hr = dxgi.CreateDXGIFactory1(ctypes.byref(IID_FACTORY1), ctypes.byref(factory))
    if hr != 0 or not factory.value:
        raise OSError(f"CreateDXGIFactory1 failed ({hr & 0xFFFFFFFF:#x})")
    out = []
    try:
        for index in range(16):
            adapter = ctypes.c_void_p()
            if _vcall(factory, ENUM_ADAPTERS1, [ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p)], index,
                      ctypes.byref(adapter)) != 0:
                break  # DXGI_ERROR_NOT_FOUND: no more adapters.
            try:
                desc = _DESC1()
                if _vcall(adapter, GET_DESC1, [ctypes.POINTER(_DESC1)], ctypes.byref(desc)) == 0 and not (
                        desc.Flags & SOFTWARE_ADAPTER):
                    luid = f"luid_0x{desc.AdapterLuid.HighPart & 0xFFFFFFFF:08x}_0x{desc.AdapterLuid.LowPart:08x}"
                    out.append({"name": one_line(desc.Description, 80) or "GPU", "luid": luid,
                                "dedicated_mb": desc.DedicatedVideoMemory // (1 << 20), "uma": _uma(adapter)})
            finally:
                _vcall(adapter, RELEASE, [])
    finally:
        _vcall(factory, RELEASE, [])
    return out


def adapter_memory():
    """{luid: dedicated MB in use} from Windows' GPU Adapter Memory counters. Raises OSError."""
    if sys.platform != "win32":
        raise OSError("GPU memory counters are read with PDH on Windows")
    pdh = ctypes.WinDLL("pdh")
    pdh.PdhOpenQueryW.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    pdh.PdhAddEnglishCounterW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_void_p,
                                          ctypes.POINTER(ctypes.c_void_p)]
    pdh.PdhCollectQueryData.argtypes = [ctypes.c_void_p]
    pdh.PdhGetFormattedCounterArrayW.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32),
                                                 ctypes.POINTER(ctypes.c_uint32), ctypes.c_void_p]
    pdh.PdhCloseQuery.argtypes = [ctypes.c_void_p]
    for fn in (pdh.PdhOpenQueryW, pdh.PdhAddEnglishCounterW, pdh.PdhCollectQueryData,
               pdh.PdhGetFormattedCounterArrayW, pdh.PdhCloseQuery):
        fn.restype = ctypes.c_uint32
    query, counter = ctypes.c_void_p(), ctypes.c_void_p()
    if pdh.PdhOpenQueryW(None, None, ctypes.byref(query)):
        raise OSError("PdhOpenQuery failed")
    try:
        if pdh.PdhAddEnglishCounterW(query, COUNTER, None, ctypes.byref(counter)) or pdh.PdhCollectQueryData(query):
            raise OSError("the GPU Adapter Memory counters are not there")
        size, count = ctypes.c_uint32(0), ctypes.c_uint32(0)
        pdh.PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, ctypes.byref(size), ctypes.byref(count), None)
        buffer = (ctypes.c_byte * max(size.value, 1))()
        if pdh.PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, ctypes.byref(size), ctypes.byref(count), buffer):
            raise OSError("the GPU Adapter Memory counters could not be read")
        items = ctypes.cast(buffer, ctypes.POINTER(_ITEM))
        used = {}
        for i in range(count.value):
            match = re.match(r"luid_0x[0-9a-f]{8}_0x[0-9a-f]{8}", (items[i].szName or "").lower())
            if match and items[i].CStatus in PDH_VALID:
                used[match.group(0)] = used.get(match.group(0), 0) + items[i].value.largeValue // (1 << 20)
        return used
    finally:
        pdh.PdhCloseQuery(query)


def pc_gpus(ctx, options, read_adapters=None, read_memory=None):
    """Each graphics card: name (and short, with the options' drop words taken out), integrated, total and used GB
    of its own memory and the share used, and known (whether Windows' counter had a value for it; used is left out
    when not) (sources.gpus)."""
    try:
        found = (read_adapters or adapters)()
    except OSError as e:
        return None, f"Windows did not list the GPUs ({one_line(str(e), 120)})"
    try:
        used = (read_memory or adapter_memory)()
    except OSError:
        used = {}
    items = []
    for a in found:
        integrated = a["uma"] if a.get("uma") is not None else a["dedicated_mb"] < INTEGRATED_MB
        short = a["name"]
        for word in options.get("drop", ()):
            short = short.replace(word, "")
        row = {"name": a["name"], "short": one_line(short, 60) or a["name"], "integrated": bool(integrated),
               "total_gb": round(a["dedicated_mb"] / 1024, 1)}
        mb = used.get(a["luid"])
        row["known"] = mb is not None  # Windows' counter gave its memory in use.
        if mb is not None:
            row["used_mb"] = int(mb)
            row["used_gb"] = round(mb / 1024, 1)
            if a["dedicated_mb"] and not integrated:
                row["used_pct"] = round(min(100.0, mb / a["dedicated_mb"] * 100), 1)
        items.append(row)
    return {"items": items, "n": len(items), "cards": sum(not g["integrated"] for g in items)}, None


# Synapse -------------------------------------------------------------------------------------------------------------

def synapse_agents(ctx, options):
    """Synapse's own agents: the principal records of the option's types (agent, provider), each live, revoked or with
    no token, and how many of its asks wait on the owner (the trusted surface's pending asks)."""
    types = set(options.get("types") or ("agent",))
    try:
        waiting = {}
        for ask in (ctx.permissions.pending() if ctx.permissions is not None else {}).values():
            waiting[ask.get("caller")] = waiting.get(ask.get("caller"), 0) + 1
        items = []
        for rec in ctx.store.children("store.principals"):
            f = rec.get("fields") or {}
            if rec["kind"] != "principal" or f.get("principal_type") not in types:
                continue
            name = rec["id"][len(PRINCIPAL):] if rec["id"].startswith(PRINCIPAL) else rec["id"]
            caller = f"{f['principal_type']}:{name}"
            state = "revoked" if f.get("revoked") else "no token" if not f.get("token_sha256") else "live"
            n = waiting.get(caller, 0)
            row = {"name": one_line(rec.get("label") or name, 120), "type": f["principal_type"],
                   "state": "waiting on you" if n and state == "live" else state, "waiting": n,
                   "live": state == "live"}
            issued = _iso(f.get("issued"))
            if issued is not None:
                row["issued"] = local_time(issued, ctx.now())
            items.append(row)
    except Exception as e:  # noqa: BLE001 - a reader never raises: the reason is the card's.
        return None, f"the agents could not be read ({type(e).__name__})"
    items.sort(key=lambda r: (not r["waiting"], not r["live"], r["name"].lower()))
    return {"items": items, "n": len(items), "live": sum(r["live"] for r in items),
            "waiting": sum(r["waiting"] for r in items)}, None


def _iso(text):
    if not isinstance(text, str) or len(text) > 40:
        return None
    try:
        when = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return when.timestamp() if when.tzinfo is not None else None


def connects(host, port, timeout=CONNECT_S):
    """Whether host:port (loopback only) takes a connection now."""
    if host not in LOOPBACK:
        return False
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def synapse_services(ctx, options):
    """Synapse's own row (the option's self name, up since Synapse started), then each service record, with its id
    and whether its owner offers a restart or unload tool (restart, unload: the monitor's controls).

    A service naming a status tool or status path (with the runner in the context) has its own status, read for each
    refresh and waited for up to the option's status_wait_s (Synapse_Overlay monitor.py _services): its state (ok,
    degraded, down) and as the detail its version, uptime and detail, what it has loaded and, when Synapse runs it,
    "Run by Synapse: <state>"; a status that is late, silent or malformed is unknown with the reason while its port
    answers, else down. Any other service Synapse runs (run_exe) takes the runner's state, as the Services panel
    does: running, starting, stopping, stopped or failed, with enabled or disabled, its pid and its reason as the
    detail; one that answers while Synapse holds no process for it answers. Any other answers when its manual URL's
    loopback port takes a connection, else down (a row with no status source shows whether it answers). up counts
    the rows that answer, run or report themselves not down."""
    items = []
    own = options.get("self")
    if own:
        items.append({"name": own, "state": "ok", "detail": f"up {duration(ctx.now() - ctx.started)}", "up": True})
    try:
        records = [r for r in ctx.store.children("store.services") if r["kind"] == "service"]
    except Exception as e:  # noqa: BLE001 - a reader never raises.
        return None, f"the services could not be read ({type(e).__name__})"
    statuses = ctx.runner.statuses() if ctx.runner is not None else {}
    # The Services panel's words and limits, which these rows speak in too (none: read() says it could not be read).
    sl = sorted(ctx.store.nodes("service_list"), key=lambda n: (n["order"], n["id"]))[0]["fields"]
    for rec in sorted(records, key=lambda r: (r.get("order", 0), r["fields"].get("name", ""))):
        name = rec["fields"].get("name") or rec["id"]
        base = {"id": rec["id"], "restart": bool(rec["fields"].get("restart_tool")),
                "unload": bool(rec["fields"].get("unload_tool"))}
        before = len(items)
        _service_item(ctx, rec, name, statuses, items, sl)
        if len(items) > before:
            items[-1] = {**base, **items[-1]}
    return {"items": items, "n": len(items), "up": sum(r["up"] for r in items),
            "down": sum(not r["up"] for r in items)}, None


def _port(rec):
    try:
        parts = urlsplit(rec["fields"].get("manual_url") or "")
        return parts.hostname, parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError:
        return None, None


def _service_item(ctx, rec, name, statuses, items, sl):
    """One service's monitor row (synapse_services), in the service list's words sl["words"] (the mon_ ones). The
    state values (ok, degraded, down, unknown, answers) are the monitor card's to match (its ok field), not words."""
    from .services_run import fill, status_text
    w, most = sl["words"], sl["reason_max"]
    runs = ctx.runner is not None and rec["fields"].get("run_exe")
    host, port = _port(rec)
    if rec["id"] in statuses:
        status, why = statuses[rec["id"]]
        words = []
        if runs:
            words.append(fill(w["mon_run_by"], state=ctx.runner.health(rec["id"])["shown"]))
        if status is not None:
            words = [t for t in [status_text(status, sl)] if t] + words
            words += [one_line(fill(w["mon_loaded"], model=m["model"], gpu=m["gpu"]), most)
                      for m in (status.get("loaded") or [])[:sl["loaded_max"]] if m.get("gpu")]
            items.append({"name": name, "state": status["state"], "detail": w["mon_join"].join(words),
                          "up": status["state"] != "down"})
        elif host in LOOPBACK and ctx.connect(host, port):
            items.append({"name": name, "state": "unknown",
                          "detail": w["mon_join"].join([one_line(why or "", most)] + words), "up": False})
        else:
            items.append({"name": name, "state": "down",
                          "detail": w["mon_join"].join([fill(w["mon_down"], port=port)] + words), "up": False})
    elif runs:
        _run_item(ctx, rec, name, items, sl)
    elif host not in LOOPBACK:
        items.append({"name": name, "state": "unknown", "detail": w["mon_not_local"], "up": False})
    elif ctx.connect(host, port):
        items.append({"name": name, "state": "answers", "detail": w["mon_no_status"], "up": True})
    else:
        items.append({"name": name, "state": "down", "detail": fill(w["mon_down"], port=port), "up": False})


def _run_item(ctx, rec, name, items, sl):
    """A service Synapse runs with no status source: the runner's state, as the Services panel shows it."""
    from .services_run import fill
    w = sl["words"]
    h = ctx.runner.health(rec["id"])
    words = [w["mon_enabled"] if rec["fields"].get("enabled") is True else w["mon_disabled"]]
    words += [fill(w["mon_pid"], pid=h["pid"])] if h["pid"] is not None else []
    words += [one_line(h["reason"], sl["reason_max"])] if h["reason"] else []
    if h["shown"] == "elsewhere":
        items.append({"name": name, "state": "answers", "up": True,
                      "detail": w["mon_parts"].join(words + [w["mon_elsewhere"]])})
    else:
        items.append({"name": name, "state": h["shown"], "detail": w["mon_parts"].join(words),
                      "up": h["shown"] == "running"})


def _say(template, fields):
    from .monitor import fill  # Here: monitor imports this module.
    return fill(template, fields) or ""


def host_text(status, words):
    """A linked host's line but its name: its CPU, RAM, each disk, each GPU's memory and each part not read, in the
    source's words (Synapse_Overlay monitor.py host_text)."""
    res, parts = status.get("resources") or {}, []
    if "cpu_pct" in res:
        parts.append(_say(words["cpu"], {"cpu_pct": res["cpu_pct"]}))
    if "ram" in res:
        parts.append(_say(words["ram"], {"used_gb": res["ram"]["used_mb"] / 1024,
                                         "total_gb": res["ram"]["total_mb"] / 1024}))
    parts += [_say(words["disk"], d) for d in res.get("disks", [])]
    for g in res.get("gpus", []):
        if g.get("used_mb") is not None and g.get("total_mb"):
            parts.append(_say(words["gpu"], {"name": g["name"], "used_gb": g["used_mb"] / 1024,
                                             "total_gb": g["total_mb"] / 1024}))
        else:
            parts.append(_say(words["gpu_unknown"], {"name": g["name"]}))
    parts += [_say(words["unknown"], {"part": k, "why": v}) for k, v in (res.get("why") or {}).items()]
    return words["join"].join(p for p in parts if p)


def linked_hosts(ctx, options):
    """Each linked host, in the rows' order: name, state (its synapse-host's, or unknown) and sub (its resources in
    the option's words, or why it is unknown), as Synapse_Overlay's Linked hosts card (monitor.py _hosts)."""
    words = options.get("words") or {}
    hosts = ctx.linked.hosts() if ctx.linked is not None else []
    items = []
    for name, status, why in hosts:
        if status:
            items.append({"name": one_line(name, 300), "state": one_line(status["state"], 60),
                          "sub": one_line(host_text(status, words) or status["state"], 600)})
        else:
            items.append({"name": one_line(name, 300), "state": "unknown", "sub": one_line(str(why), 600)})
    return {"items": items, "n": len(items)}, None


READERS = {
    "pc.cpu": pc_cpu,
    "pc.ram": pc_ram,
    "pc.uptime": pc_uptime,
    "pc.disks": pc_disks,
    "pc.gpus": pc_gpus,
    "synapse.agents": synapse_agents,
    "synapse.services": synapse_services,
    "linked.hosts": linked_hosts,
}


class Context:
    """What the readers read with: the store, the permissions (pending asks), when Synapse started, the clock, the
    environment, the connect check (tests give stand-ins for the clock and connect only) and the services runner
    (services_run.Runner, or None): the state of each service Synapse runs, and the linked hosts (linked.LinkedHosts,
    or None): what each linked host last answered."""

    def __init__(self, store, permissions=None, started=None, now=time.time, environ=None, connect=connects,
                 runner=None, linked=None):
        self.store, self.permissions, self.now, self.connect, self.runner = store, permissions, now, connect, runner
        self.linked = linked
        self.environ = os.environ if environ is None else environ
        if started is None:
            try:
                started = psutil.Process().create_time()
            except (OSError, psutil.Error):
                started = now()
        self.started = started


def read(reader, ctx, options):
    """One reader's (value, why); one that raises anyway is unknown with the reason, never an error out of here."""
    fn = READERS.get(reader)
    if fn is None:
        return None, f"no reader {reader}"
    try:
        return fn(ctx, options or {})
    except Exception as e:  # noqa: BLE001 - a reader never ends the sampler.
        return None, f"it could not be read ({type(e).__name__})"
