"""edge.py (in the guest, run by C:/hud/app/.venv/Scripts/python.exe): one step of the crash recovery edge-case runs.

  ps                 every process that is the HUD, its watcher, a venv launcher of either, a VM test service or ssh:
                     pid, parent, role and command line
  kill ROLE          kill one process (TerminateProcess, as Stop-Process -Force): hud, hud-launcher, watcher or
                     watcher-launcher, found by command line and parent (a launcher is a venv pythonw.exe whose child
                     runs the same command); says so when there is none
  cfg FIELD VALUE    set one field of config.service through the store, as an edit would
  enable ID...       set enabled on service records through the store
  reset              kill every HUD, watcher and test service process and remove runtime/service.json (between runs)
"""
import json
import sys
import time

import psutil

APP = "C:/hud/app"
sys.path.insert(0, APP)


def table():
    out = {}
    for p in psutil.process_iter(["pid", "ppid", "name", "cmdline", "create_time"]):
        cmd = p.info["cmdline"] or []
        out[p.info["pid"]] = (p.info["ppid"], p.info["name"] or "", cmd, p.info["create_time"])
    return out


def kind(cmd):
    """hud, watcher, service <port> or None, from a command line."""
    for i, a in enumerate(cmd[:-1]):
        if a == "-m" and cmd[i + 1] == "synapse_hud":
            return "hud"
        if a == "-m" and cmd[i + 1] == "synapse_hud.supervisor":
            return "watcher"
        if a == "-c" and "s.bind(('127.0.0.1'," in cmd[i + 1]:
            return "service " + cmd[i + 1].split("s.bind(('127.0.0.1',")[1].split(")")[0]
    return None


def roles():
    t = table()
    out = []
    for pid, (ppid, name, cmd, _) in t.items():
        k = kind(cmd)
        if k is None:
            if name.lower() == "ssh.exe":
                out.append((pid, ppid, "ssh", " ".join(cmd)))
            continue
        child_same = any(c[0] == pid and kind(c[2]) == k for c in t.values())
        role = f"{k}-launcher" if child_same else k
        out.append((pid, ppid, role, " ".join(cmd)[:150]))
    return sorted(out, key=lambda r: (r[2], r[0]))


def in_job(pid):
    """'job' when the process is in a job object (IsProcessInJob), '-' when not, '?' when it cannot be asked."""
    import ctypes
    from ctypes import wintypes
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.restype, k.OpenProcess.argtypes = wintypes.HANDLE, [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    h = k.OpenProcess(0x1000, False, pid)
    if not h:
        return "?"
    try:
        r = wintypes.BOOL()
        return ("job" if r.value else "-") if k.IsProcessInJob(h, None, ctypes.byref(r)) else "?"
    finally:
        k.CloseHandle(h)


def ps():
    rows = roles()
    print(time.strftime("%H:%M:%S"), f"{len(rows)} processes")
    for pid, ppid, role, cmd in rows:
        print(f"  {pid:>6} parent {ppid:>6} {in_job(pid):<3} {role:<22} {cmd}")
    if not rows:
        print("  (none)")


def kill(role):
    found = [r for r in roles() if r[2] == role]
    if not found:
        print(f"no {role} process")
        return
    for pid, *_ in found:
        psutil.Process(pid).kill()
        print(time.strftime("%H:%M:%S"), f"killed {role} pid {pid}")


def store():
    from synapse_hud.core.store import Store
    return Store(f"{APP}/runtime/hud.db", assets=f"{APP}/runtime/assets")


def cfg(field, value):
    from synapse_hud.core.store import RecordInvalid
    s = store()
    c, value = s.get("config.service"), json.loads(value)
    try:
        s.update("config.service", {"fields": {**c["fields"], field: value}}, c["revision"])
        print(f"set {field} = {s.get('config.service')['fields'][field]}")
    except RecordInvalid as e:
        print(f"refused {field} = {value}: {e}")
    s.close()


def enable(*ids):
    s = store()
    for rid in ids:
        r = s.get(rid)
        s.update(rid, {"fields": {**r["fields"], "enabled": True}}, r["revision"])
        print(f"{rid} enabled")
    s.close()


def reset():
    for pid, _, role, _ in roles():
        if role != "ssh":
            try:
                psutil.Process(pid).kill()
            except psutil.Error:
                pass
    time.sleep(1)
    try:
        import os
        os.remove(f"{APP}/runtime/service.json")
    except OSError:
        pass
    print("reset: every HUD, watcher and test service process killed; service.json removed")
    ps()


if __name__ == "__main__":
    {"ps": ps, "kill": kill, "cfg": cfg, "enable": enable, "reset": reset}[sys.argv[1]](*sys.argv[2:])
