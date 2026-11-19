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
loopback port or is down. Its logs: the end of Synapse's own log and each service's log_file, read-only, each line
masked for anything that looks like a key or token. Stray processes: read only on Check, nothing ended.
T3: its health from its own server-runtime.json and a loopback connect (no token); its threads, projects and
providers from its loopback API with the owner's sealed read token, sent only in the Authorization header there; its
linked machines from `t3 environment list --json` through the T3 provider record's command, run hidden.
"""
from __future__ import annotations

import ctypes
import json
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path, PureWindowsPath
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
                "unload": bool(rec["fields"].get("unload_tool")), "log": bool(log_file(rec))}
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


def linked_status(ctx, options):
    """Each linked host's last answer for its status bar, in the rows' order: name and status (as its synapse-host
    gave it, checked against overlay-status.v2 by the worker) or why it did not answer (Synapse_Overlay monitor.py
    _host_blocks reads hosts() so)."""
    hosts = ctx.linked.hosts() if ctx.linked is not None else []
    items = [{"name": one_line(name, 300), "status": status} if status else
             {"name": one_line(name, 300), "status": None, "why": one_line(str(why or ""), 280)}
             for name, status, why in hosts]
    return {"items": items, "n": len(items)}, None


def synapse_attention(ctx, options):
    """How many attention items are open, and how many of them need the owner (Synapse_Overlay monitor.py _pc_get
    attention.open)."""
    items = [n for n in ctx.store.children("store.attention")
             if n["kind"] == "attention_item" and (n.get("fields") or {}).get("status") == "open"]
    return {"open": len(items), "needs": sum(n["fields"].get("urgency") != "fyi" for n in items)}, None


# T3 (sources.py t3_runtime, t3_server, t3_shell, threads_of, t3_machines) -------------------------------------------

T3_SHELL = "/api/orchestration/shell"  # T3's API: its shell snapshot (threads, projects), orchestration:read.
T3_PROTOCOL = "2"  # The x-t3-orchestration-protocol T3's API speaks.
HTTP_S = 2.0  # A GET on T3's loopback API waits this long (sources.py HTTP_S).
BODY_MAX = 4 << 20  # T3's shell snapshot is tens of KB; a reply past this is refused (sources.py BODY_MAX).
RUNNING = ("preparing", "starting", "running")  # T3 thread statuses that count as running (sources.py RUNNING).


def t3_home(environ):
    """T3's data folder: T3CODE_HOME, else %USERPROFILE%\\.t3 (delivery.py _home)."""
    if environ.get("T3CODE_HOME"):
        return Path(environ["T3CODE_HOME"])
    return Path(environ.get("USERPROFILE") or Path.home()) / ".t3"


def t3_runtime(environ):
    """T3's server as its server-runtime.json says: ({host, port, version, started}, None) or (None, why not). A
    missing file in an existing T3 folder means T3 is not running (the reason starts "T3 is not running")."""
    home = t3_home(environ)
    try:
        doc = json.loads((home / "userdata" / "server-runtime.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None, ("T3 is not running (no server-runtime.json)" if home.is_dir() else "T3 is not set up on this PC")
    except (OSError, UnicodeDecodeError, ValueError):
        return None, "T3's server-runtime.json could not be read"
    if not isinstance(doc, dict):
        return None, "T3's server-runtime.json could not be read"
    host, port = doc.get("host"), doc.get("port")
    if host not in LOOPBACK or type(port) is not int or not 0 < port < 65536:
        return None, "T3's server-runtime.json names no loopback port"
    version = doc.get("serverVersion")
    version = version if isinstance(version, str) and re.fullmatch(r"[!-~][ -~]{0,63}", version) else None
    return {"host": host, "port": port, "version": version, "started": _iso(doc.get("startedAt"))}, None


def _t3_origin(ctx):
    """(T3's loopback origin, its runtime info) while it answers, else (None, info or None, why)."""
    info, why = t3_runtime(ctx.environ)
    if info is None:
        return None, None, why
    if not ctx.connect(info["host"], info["port"]):
        return None, info, f"T3 does not answer on port {info['port']}"
    host = f"[{info['host']}]" if ":" in info["host"] else info["host"]
    return f"http://{host}:{info['port']}", info, None


def t3_server(ctx, options):
    """T3's health: up 1 and state ok with its version and uptime (or uptime_why), up 0 and state down with health
    (down and why) while it is not running or does not answer, else unknown with the reason (sources.t3_server)."""
    origin, info, why = _t3_origin(ctx)
    if origin is None:
        if info is None and not why.startswith("T3 is not running"):
            return None, why
        return {"up": 0, "state": "down", "health": f"down ({why})"}, None
    out = {"up": 1, "state": "ok"}
    if info["version"]:
        out["version"] = info["version"]
    if info["started"]:
        out["uptime"] = duration(ctx.now() - info["started"])
    else:
        out["uptime_why"] = "T3 did not say when it started"
    return out, None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuse every redirect: urllib would carry the Authorization header to wherever it points (sources.py)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "redirected", headers, fp)


def http_json(url, headers=None, timeout=HTTP_S):
    """(JSON value, None) for a GET on a loopback URL with no proxy and no redirects, else (None, why not); a reply
    that is not JSON is refused. No reason quotes a header (sources.http_json)."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or parts.hostname not in LOOPBACK:
        return None, "not a loopback http URL"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
    request = urllib.request.Request(url, headers=dict(headers or {}, Accept="application/json"))
    try:
        with opener.open(request, timeout=timeout) as reply:
            body = reply.read(BODY_MAX + 1)
    except urllib.error.HTTPError as e:
        return None, f"it answered HTTP {e.code}"
    except (OSError, ValueError) as e:
        return None, f"no answer ({type(e).__name__})"
    if len(body) > BODY_MAX:
        return None, "its answer is too long"
    try:
        return json.loads(body.decode("utf-8")), None
    except (UnicodeDecodeError, ValueError):
        return None, "its answer is not JSON"


def t3_shell(ctx, options, fetch=None):
    """T3's threads, projects and providers from its API with the owner's read token (the options' sealed_in, sealed
    in Settings, Monitor): connected with items (each thread), n, running, queued, waiting, projects and providers.
    Not connected, so the cards say why in their own words: connected false, t3 (whether T3 answers) and reason token
    (no token), refused (T3 answered 401 or 403) or unknown (T3 not answering, or its API failed) with why and unknown
    1; no count is given then. The token goes only in the Authorization header to T3's own loopback origin; nothing
    here quotes it (sources.t3_shell, threads_of; monitor.py gather, _unconnected)."""
    words = options.get("t3_words") or {}
    origin, _info, why = _t3_origin(ctx)
    token = ctx.secret(options["sealed_in"]) if options.get("sealed_in") else None
    if not token:
        return {"connected": False, "reason": "token", "t3": origin is not None}, None
    if origin is None:
        return {"connected": False, "reason": "unknown", "t3": False, "why": "T3 is not answering", "unknown": 1}, None
    value, why = (fetch or http_json)(origin + T3_SHELL, {"Authorization": f"Bearer {token}",
                                                          "x-t3-orchestration-protocol": T3_PROTOCOL})
    if why and ("HTTP 401" in why or "HTTP 403" in why):
        return {"connected": False, "reason": "refused", "t3": True}, None
    if not why and not (isinstance(value, dict) and isinstance(value.get("threads"), list)
                        and isinstance(value.get("projects"), list)):
        why = "answered in a shape this monitor does not read"
    if why:
        return {"connected": False, "reason": "unknown", "t3": True, "why": f"T3's API: {why}", "unknown": 1}, None
    now = ctx.now()
    titles = {p.get("id"): p.get("title") for p in value["projects"] if isinstance(p, dict)}
    items = []
    for t in value["threads"]:
        if not isinstance(t, dict) or not isinstance(t.get("id"), str):
            continue
        status = one_line(t["status"], 20) if isinstance(t.get("status"), str) else "unknown"
        pending = t.get("pendingRuntimeRequest")
        waiting = (isinstance(pending, dict) and pending.get("blocking") is not False) or status == "waiting"
        message = t.get("latestVisibleMessage") if isinstance(t.get("latestVisibleMessage"), dict) else {}
        times = [x for x in (_iso(message.get("updatedAt")), _iso(t.get("updatedAt"))) if x is not None]
        limit = _iso(t.get("usageLimitResetAt"))
        error = one_line(mask(t.get("lastError") or ""), 200)
        row = {"id": one_line(t["id"], 100), "title": one_line(t.get("title"), 120) or words.get("untitled", ""),
               "status": status, "waiting": waiting, "state": words.get("waiting", status) if waiting else status,
               "provider": one_line(t.get("providerInstanceId"), 40) or words.get("no_provider", ""),
               "alert": 1 if waiting or error else 0, "waits": 1 if waiting else 0, "view": True}
        project = one_line(titles.get(t.get("projectId")), 60)
        if project:
            row["project"] = project
        if times and status in RUNNING:
            row["idle_min"] = int((now - max(times)) // 60)
        if limit is not None and limit > now:
            row["limit_until"], row["limit_at"] = local_time(limit, now), limit
            row["limit_pct"] = 100  # At its limit: the provider-limit rule counts it as 100 (Synapse_Overlay gather).
        if error:
            row["error"] = error
        items.append(row)
    active = [p for p in value["projects"] if isinstance(p, dict) and not p.get("archivedAt")]
    out = {"connected": True, "items": items, "n": len(items), "projects": len(active),
           "running": sum(r["status"] in RUNNING and not r["waiting"] for r in items),
           "queued": sum(r["status"] == "queued" for r in items), "waiting": sum(r["waiting"] for r in items),
           "providers": _providers(items, words), "providers_n": len({r["provider"] for r in items})}
    for row in items:
        row.pop("limit_at", None)
    return out, None


def _providers(items, words):
    """The providers the threads use, any at its limit with when it resets (monitor.py providers_text)."""
    used = sorted({r["provider"] for r in items})
    if not used:
        return words.get("no_providers", "")
    limited = {}
    for r in items:
        if r.get("limit_at"):
            if r["limit_at"] >= limited.get(r["provider"], (0, ""))[0]:
                limited[r["provider"]] = (r["limit_at"], r["limit_until"])
    said = [fill_words(words.get("limited", "{provider}"), provider=p, until=limited[p][1]) if p in limited else p
            for p in used]
    return one_line(words.get("join", ", ").join(said), 300)


def fill_words(template, **fields):
    try:
        return template.format(**fields)
    except (KeyError, ValueError, IndexError):
        return template


def t3_machines(ctx, options):
    """The machines linked to this PC's T3 (`t3 environment list --json` through the T3 provider record's own command,
    run hidden): n, and names (the first names_max, joined) when there are any (sources.t3_machines)."""
    if ctx.providers is None:
        return None, "T3's command is not set up"
    record = ctx.providers.record(options.get("provider") or "")
    if record is None:
        return None, "T3's command is not set up"
    argv, run, why = ctx.providers.launch(record)
    if argv is None:  # Why in full is the provider's (Settings, T3 Code); the monitor says it as the overlay does.
        return None, "T3's command is not set up"
    code, out, err = run([*argv, "environment", "list", "--json"], "", record["fields"].get("timeout_s") or 30)
    if code is None:
        return None, one_line(err, 200)
    if code != 0:
        return None, f"t3 exited {code}" if isinstance(code, int) else "t3 gave no answer in time"
    try:
        found = json.loads(out)
    except ValueError:
        return None, "t3's answer is not JSON"
    if not isinstance(found, list):
        return None, "t3 answered in a shape this monitor does not read"
    names = [one_line(e.get("label") or e.get("name") or e.get("environmentId") or e.get("id"), 40) or "unnamed"
             for e in found if isinstance(e, dict)]
    value = {"n": len(names)}
    if names:
        value["names"] = ", ".join(names[:options.get("names_max", 6)])
    return value, None


# Stray processes (sources.stray, monitor.py _stray_check) -----------------------------------------------------------

STRAY_FIELDS = ["pid", "ppid", "name", "cmdline", "create_time"]


def pc_stray(ctx, options, iterate=None):
    """Processes named in the options' names, or the .exe of a service Synapse can run (run_exe), that are not
    Synapse's own process tree or a service it runs, newest first: items (pid, name, command masked, parent, started),
    n (how many matched) and at (when it was read). Only read: nothing is ended."""
    names = {n.lower() for n in options.get("names") or ()}
    try:
        services = [r for r in ctx.store.children("store.services") if r["kind"] == "service"]
    except Exception as e:  # noqa: BLE001 - a reader never raises.
        return None, f"the services could not be read ({type(e).__name__})"
    names |= {PureWindowsPath(r["fields"]["run_exe"]).name.lower() for r in services if r["fields"].get("run_exe")}
    held = {os.getpid()}
    try:
        held |= {p.pid for p in psutil.Process(os.getpid()).children(recursive=True)}
    except psutil.Error:
        pass
    if ctx.runner is not None:
        for r in services:
            try:
                pid = ctx.runner.health(r["id"]).get("pid")
            except Exception:  # noqa: BLE001 - a service the runner does not hold has no pid.
                pid = None
            if pid:
                held.add(pid)
    seen, found = {}, []
    try:
        for proc in (iterate or psutil.process_iter)(STRAY_FIELDS):
            info = proc.info
            seen[info.get("pid")] = (info.get("name") or "", info.get("create_time") or 0)
            if (info.get("name") or "").lower() in names and info.get("pid") not in held:
                found.append(info)
    except (OSError, psutil.Error) as e:
        return None, f"the process list could not be read ({type(e).__name__})"
    now, rows = ctx.now(), []
    words = options.get("stray_words") or {}
    for info in sorted(found, key=lambda i: i.get("create_time") or 0, reverse=True):
        parent = seen.get(info.get("ppid"))
        created = info.get("create_time") or 0
        rows.append({"pid": info["pid"], "name": one_line(info.get("name"), 60),
                     "command": one_line(mask(" ".join(info.get("cmdline") or [])), 300)
                     or words.get("no_command", ""),
                     "parent": (f"{one_line(parent[0], 60)} ({info['ppid']})" if parent and parent[1] <= created
                                else words.get("parent_gone", "")),
                     "started": local_time(created, now) if created else words.get("unknown", "")})
    return {"items": rows[:options.get("limit", 40)], "n": len(rows), "at": local_time(now, now)}, None


# Logs (sources.tail, level_of, mask; monitor.py _log_sources, _logs) ------------------------------------------------

LEVELS = ("debug", "info", "warning", "error")
LOG_OWNERS = ("owner", "synapse")  # Whose service records' log_file is read: an agent's never is (issue 169 item 2).


def log_file(record):
    """A service record's log_file, only when the owner or the HUD owns the record (an agent may name any path)."""
    return record["fields"].get("log_file") if record.get("owner") in LOG_OWNERS else None
SECRET_WORD = r"(?=[a-z0-9_-]*?(?:token|secret|passw(?:or)?d|api[_-]?key|auth))"  # The name holds a secret's word.
SECRET_VALUE = r"(?:[^\s\"'\\,;&]|\\(?![\"'])){4,}+"  # Up to a space, a quote or an escaped quote; a lone \ is kept.
MASKS = (  # (pattern, replacement): bearer and basic credentials, an Authorization header's other schemes, a URL's
    # password, --flag value and key=value secrets (quoted either way, or escaped), key-shaped strings, long runs.
    # A secret's name is taken whole and once (possessive), so a long run of names cannot backtrack (review A round 3).
    # A URL's scheme, a JWT and a long run are each tried once per run of their characters, from its start: a run's
    # later starts end where its first does, so trying each of them took time quadratic in the run (review B round 4).
    (re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}"), r"\1 ***"),
    (re.compile(r"(?i)\b((?:proxy-)?authorization\\?[\"']?\s*[=:]\s*\\?[\"']?[a-z][a-z0-9-]*\s+)" + SECRET_VALUE),
     r"\1***"),
    (re.compile(r"(?i)(?<![a-z0-9+.-])(?=[a-z0-9+.-]*?\b[a-z])([a-z0-9+.-]++://[^\s/:@]+):[^\s/@]+@"), r"\1:***@"),
    (re.compile(r"(?i)(?<![\w-])(--?" + SECRET_WORD + r"[a-z0-9_-]*+)(\s+(?!-)\\?[\"']?)" + SECRET_VALUE),
     r"\1\2***"),
    (re.compile(r"(?i)(?<![a-z0-9_-])(" + SECRET_WORD + r"[a-z0-9_-]++)(\\?[\"']?\s*[=:]\s*\\?[\"']?)" + SECRET_VALUE),
     r"\1\2***"),
    (re.compile(r"\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[abpr]|AKIA|AIza)[-_A-Za-z0-9]{12,}"), "***"),
    (re.compile(r"(?<![A-Za-z0-9_-])(?>([A-Za-z0-9_-]*?)\beyJ)[A-Za-z0-9_-]{6,}+\.[A-Za-z0-9_-]{6,}+\.[A-Za-z0-9_-]{6,}+"),
     r"\1***"),
    (re.compile(r"\b[0-9A-Fa-f]{32,}\b"), "***"),
    (re.compile(r"(?<![A-Za-z0-9+/_-])(?=[A-Za-z0-9+/_-]*[0-9])(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{32,}={0,2}"),
     "***"),
)
WORD_LEVELS = ((re.compile(r"(?i)\b(error|errors|failed|failure|exception|traceback|fatal|critical)\b"), "error"),
               (re.compile(r"(?i)\b(warn|warning|refused|denied|timed out)\b"), "warning"),
               (re.compile(r"(?i)\b(debug|trace)\b"), "debug"))


def mask(text):
    """text with strings that look like tokens or keys replaced by *** (sources.mask)."""
    for pattern, replacement in MASKS:
        text = pattern.sub(replacement, text)
    return text


def level_of(line):
    """A log line's level: its JSON level (or levelname) field when it has one, else from its words."""
    if line.startswith("{"):
        try:
            value = json.loads(line)
        except ValueError:
            value = None
        if isinstance(value, dict):
            named = str(value.get("level") or value.get("levelname") or "").lower()
            named = {"warn": "warning", "critical": "error", "fatal": "error", "trace": "debug"}.get(named, named)
            if named in LEVELS:
                return named
    for pattern, level in WORD_LEVELS:
        if pattern.search(line):
            return level
    return "info"


def tail(path, count, tail_bytes, line_max):
    """The last count lines of a log, masked and on one line each: (lines, None) or (None, why not). Opened
    read-only and read from its end; nothing is kept but the lines returned, and nothing is written."""
    try:
        with open(path, "rb") as f:
            size = f.seek(0, os.SEEK_END)
            f.seek(max(0, size - tail_bytes))
            data = f.read(tail_bytes)
    except FileNotFoundError:
        return None, "its log file is not there"
    except OSError as e:
        return None, f"its log file could not be read ({type(e).__name__})"
    lines = data.decode("utf-8", "replace").splitlines()
    if size > tail_bytes and lines:
        lines = lines[1:]  # The first line read is cut part-way.
    kept = [one_line(mask(line), line_max) for line in lines if line.strip()]
    return kept[-count:] if count else [], None


def synapse_logs(ctx, options):
    """The end of each log: Synapse's own (the options' own, files in the HUD's runtime folder) and the log_file of each
    service record the owner or the HUD owns, read-only and masked. sources: their names in order; items: each line read (source, text, level);
    unread: each source that could not be read (source, why)."""
    files = [(o["name"], (Path(ctx.runtime) / o["file"]) if ctx.runtime else None) for o in options.get("own") or ()]
    try:
        files += [(r["fields"].get("name") or r["id"], Path(log_file(r)))
                  for r in sorted(ctx.store.children("store.services"), key=lambda r: (r.get("order", 0), r["id"]))
                  if r["kind"] == "service" and log_file(r)]
    except Exception as e:  # noqa: BLE001 - a reader never raises.
        return None, f"the services could not be read ({type(e).__name__})"
    items, unread, names = [], [], []
    for name, path in files:
        if name in names:
            continue
        names.append(name)
        if path is None:
            unread.append({"source": name, "why": "no runtime folder"})
            continue
        lines, why = tail(path, options.get("read_lines", 200), options.get("tail_bytes", 64 * 1024),
                          options.get("line_max", 400))
        if lines is None:
            unread.append({"source": name, "why": why})
            continue
        items += [{"source": name, "text": line, "level": level_of(line)} for line in lines]
    return {"sources": names, "items": items, "unread": unread, "n": len(items)}, None


def synapse_alerts(ctx, options):
    """The stack monitor's open alerts (core/alerts.py): items {title, about}, n, and the first one's title and about
    (the Overview's Alerts tile)."""
    if ctx.alerts is None:
        return None, "alerts are not checked in this build"
    items = ctx.alerts.open_alerts()
    out = {"items": items, "n": len(items)}
    if items:
        out["first_title"], out["first_about"] = items[0]["title"], items[0]["about"]
    return out, None


def synapse_alert_rules(ctx, options):
    """The alert rules that are on (core/alerts.py): items {title, urgency (its word), limit}, n."""
    if ctx.alerts is None:
        return None, "alerts are not checked in this build"
    items = ctx.alerts.active_rules()
    return {"items": items, "n": len(items)}, None


READERS = {
    "pc.cpu": pc_cpu,
    "pc.ram": pc_ram,
    "pc.uptime": pc_uptime,
    "pc.disks": pc_disks,
    "pc.gpus": pc_gpus,
    "pc.stray": pc_stray,
    "synapse.agents": synapse_agents,
    "synapse.services": synapse_services,
    "synapse.logs": synapse_logs,
    "synapse.alerts": synapse_alerts,
    "synapse.alert_rules": synapse_alert_rules,
    "linked.hosts": linked_hosts,
    "linked.status": linked_status,
    "synapse.attention": synapse_attention,
    "t3.server": t3_server,
    "t3.shell": t3_shell,
    "t3.machines": t3_machines,
}


class Context:
    """What the readers read with: the store, the permissions (pending asks), when Synapse started, the clock, the
    environment, the connect check (tests give stand-ins for the clock and connect only) and the services runner
    (services_run.Runner, or None): the state of each service Synapse runs, and the linked hosts (linked.LinkedHosts,
    or None): what each linked host last answered. secret(key): a sealed secret's text for Synapse's own code (the T3
    read token), never shown; providers (service/providers.Providers, or None): the T3 command; runtime: the HUD's
    runtime folder (its own logs); alerts (core/alerts.Alerts, or None): the open alerts and the rules that are on."""

    def __init__(self, store, permissions=None, started=None, now=time.time, environ=None, connect=connects,
                 runner=None, linked=None, secret=None, providers=None, runtime=None, alerts=None):
        self.store, self.permissions, self.now, self.connect, self.runner = store, permissions, now, connect, runner
        self.linked, self.providers, self.runtime, self.alerts = linked, providers, runtime, alerts
        self.secret = secret or (lambda key: None)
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
