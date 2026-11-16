"""Finding screens, ported from Synapse_Overlay's screens/discovery.py: every Android device adb can reach, without
the owner naming it.

step(), called about once a second, runs what is due (every interval below is the screen list's screens_timing, read
at each step; the shipped values are given):
- every 3 s (devices_s), `adb devices -l`: each device that has allowed this PC is grouped by its own serial
  (ro.serialno), so a phone on USB and Wi-Fi is one screen. Each transport's android_id is read with its serial (a read
  that gives nothing is tried again next pass). The screen's android_id is kept (ids: the screens service's known list)
  from its first sight, a USB transport's first; a network transport giving the serial with another android_id is
  another device claiming it, and is refused (said once), even while the screen is away. A USB transport with another
  android_id replaces the kept one (the owner plugged it in: a phone reset since, say). tunnel(serial), called by the
  screens service for a screen that shows something, gives each of its transports `adb reverse` for the service's port,
  so its pages reach only this PC's loopback; a screen that has shown nothing gets no tunnel. A new screen's kind
  (features, then smallest width), name (device_name, or the Bluetooth name when device_name is only the model code),
  cameras (back and front, from its features) and whether it has a touch screen are read once. A device listed as
  unauthorized is waiting, with the time it was first seen.
- every 5 s (wireless_s), wireless debugging: services adb has seen announced (adb mdns services) are connected, and a
  wireless transport offline on two passes in a row is disconnected (the phone's port changed, or it left).
- a waiting device is asked again 60 s (ask_again_s) after it was last asked (a network one: disconnect, then connect;
  a USB one: reconnect), until it allows this PC or goes away.
- every 60 s (slow_s), this PC's own /24 is checked for adb on port 5555; a range that is not private is refused and
  nothing is checked. A host that answers but does not connect is not asked again for 600 s (connect_backoff_s).
shutdown() removes the reverse tunnels it made. Every adb call goes through adb.Adb (hidden).
"""
from __future__ import annotations

import concurrent.futures as cf
import ipaddress
import re
import time

from . import adb as adbm

NAME = re.compile(r"[\x00-\x1f\x7f]")
SERIAL = re.compile(r"[A-Za-z0-9._-]{1,64}")


def clean_name(text, fallback):
    """A device's own name fit for the screens setting's row label: no control characters, at most 40."""
    text = NAME.sub("", text or "").strip()
    if text in ("", "null"):
        text = NAME.sub("", fallback or "").strip() or "Screen"
    return text[:40].strip()


class KeptIds:
    """The screens' android_ids, kept for this run only (the screens service keeps them in its known list)."""

    def __init__(self):
        self.kept = {}

    def get(self, serial):
        return self.kept.get(serial)

    def set(self, serial, android_id):
        self.kept[serial] = android_id


class Discovery:
    """adb: an adb.Adb (or stand-in). port: the tool server's loopback port. clock: seconds. local_ips and probe: the
    network check's address finder and port test (stand-ins in tests). ids: where each screen's android_id is kept
    (get(serial), set(serial, android_id)); KeptIds when None. timing() -> screens_timing as the screen list has it."""

    def __init__(self, adb, port, clock=time.time, local_ips=adbm.own_ips, probe=adbm.port_open, emit=print,
                 ids=None, *, timing):
        self.adb, self.port, self.clock, self.local_ips, self.probe, self.emit = adb, port, clock, local_ips, probe, emit
        self.timing = timing
        self.kept = ids or KeptIds()
        self.devices = {}  # serial -> {serial, transport, transports, model, kind, name, cameras, touch}
        self.waiting = {}  # transport -> {transport, since, asked}
        self.serials = {}  # transport -> serial (read once per transport)
        self.ids = {}  # transport -> android_id (read with its serial)
        self.refused = set()  # Transports claiming a serial another device has (said once)
        self.backoff = {}  # host:port -> when the network check may connect to it again
        self.tunnelled = set()
        self.offline_before = set()
        self.listed = []
        self.due = {"devices": 0.0, "wireless": 0.0, "slow": 0.0}
        self.scanned = None  # The /24 last checked, or why none was.

    def step(self):
        """Run what is due. Returns True when the screens or waiting devices changed."""
        now, changed, t = self.clock(), False, self.timing()
        if now >= self.due["devices"]:
            self.due["devices"] = now + t["devices_s"]
            changed = self.devices_pass()
        if now >= self.due["wireless"]:
            self.due["wireless"] = now + t["wireless_s"]
            self.wireless_pass()
        if now >= self.due["slow"]:
            self.due["slow"] = now + t["slow_s"]
            self.scan()
        return changed

    # Passes ----------------------------------------------------------------------------------------------------------
    def devices_pass(self):
        self.listed = adbm.parse_devices(self.adb("devices", "-l"))
        now, found, live, waiting, claims = self.clock(), {}, set(), {}, []
        for transport, state, props in self.listed:
            if state == "unauthorized":
                was = self.waiting.get(transport)
                waiting[transport] = was or {"transport": transport, "since": now, "asked": now}
                continue
            if state != "device":
                continue
            live.add(transport)
            serial = self.serials.get(transport)
            if serial is None:
                serial = self.adb.shell(transport, "getprop", "ro.serialno").strip() or transport
                if not SERIAL.fullmatch(serial):
                    continue  # Not a serial the screens setting can hold.
                android_id = self.adb.shell(transport, "settings", "get", "secure", "android_id").strip()
                if not android_id:
                    continue  # Not read (adb gave nothing): tried again next pass, never compared or kept.
                self.serials[transport], self.ids[transport] = serial, android_id
            claims.append((transport, serial, props))
        for transport in set(self.serials) - live:
            self.serials.pop(transport, None)
            self.ids.pop(transport, None)
        self.tunnelled &= live
        self.refused &= live
        owners = {serial: self._owner(serial, claims) for serial in {s for _, s, _ in claims}}
        for transport, serial, props in claims:
            if self.ids[transport] != owners[serial]:  # Another device giving this screen's serial.
                if transport not in self.refused:
                    self.refused.add(transport)
                    self.emit({"screens": "refused", "transport": transport, "serial": serial,
                               "reason": "another device already has this serial"})
                continue
            self.refused.discard(transport)
            d = found.setdefault(serial, {"serial": serial, "transports": [], "model": props.get("model", "")})
            d["transports"].append(transport)
            if "transport" not in d or adbm.wireless(d["transport"]):  # USB is preferred for commands.
                d["transport"] = transport
        for serial, d in found.items():
            d["transports"].sort()
            old = self.devices.get(serial)
            if old is not None:
                d.update(kind=old["kind"], name=old["name"], cameras=old["cameras"], touch=old.get("touch", False))
            else:
                d.update(self._describe(d["transport"], d["model"]))
                self.emit({"screens": "found", "serial": serial, "kind": d["kind"], "name": d["name"]})
        for serial in set(self.devices) - set(found):
            self.emit({"screens": "gone", "serial": serial})
        for transport in set(waiting) - set(self.waiting):
            self.emit({"screens": "waiting", "transport": transport})
        changed = ({s: (d["transports"], d["name"]) for s, d in found.items()}
                   != {s: (d["transports"], d["name"]) for s, d in self.devices.items()}
                   or set(waiting) != set(self.waiting))
        self.devices, self.waiting = found, waiting
        self._ask_again(now)
        return changed

    def _owner(self, serial, claims):
        """The android_id serial's transports must give: the kept one, unless a USB transport gives another (the owner
        plugged it in); with none kept, a USB transport's, else the first listed. A new or replaced one is kept."""
        usb = [self.ids[t] for t, s, _ in claims if s == serial and not adbm.wireless(t)]
        kept = self.kept.get(serial)
        if kept is not None and (kept in usb or not usb):
            return kept
        owner = usb[0] if usb else next(self.ids[t] for t, s, _ in claims if s == serial)
        self.kept.set(serial, owner)
        if kept is not None:
            self.emit({"screens": "identity replaced", "serial": serial, "reason": "another android_id over USB"})
        return owner

    def tunnel(self, serial):
        """adb reverse for the service's port on each of serial's transports that has none yet (a screen showing
        something: its pages and panels reach this PC's loopback through it)."""
        for transport in (self.devices.get(serial) or {}).get("transports", ()):
            if transport not in self.tunnelled:
                self.adb("-s", transport, "reverse", f"tcp:{self.port}", f"tcp:{self.port}")
                self.tunnelled.add(transport)

    def _ask_again(self, now):
        wait = self.timing()["ask_again_s"]
        for transport, w in self.waiting.items():  # A TV that was asleep, say, shows the prompt now.
            if now - w["asked"] < wait:
                continue
            if adbm.wireless(transport):
                self.adb("disconnect", transport)
                self.adb("connect", transport, timeout=12)
            else:
                self.adb("-s", transport, "reconnect")
            w["asked"] = now

    def _describe(self, transport, model):
        features = self.adb.shell(transport, "pm", "list", "features")
        size = self.adb.shell(transport, "wm", "size")
        density = self.adb.shell(transport, "wm", "density")
        return {"kind": adbm.kind_of(features, size, density),
                "name": clean_name(self._own_name(transport, model), model.replace("_", " ")),
                "cameras": adbm.camera_positions(features),
                "touch": adbm.touch_screen(features)}

    def _own_name(self, transport, model):
        """device_name, or the Bluetooth name when device_name is unset or only the model code (a Fire HD 10's is
        KFMAWI; its Bluetooth name is "Fire Tablet"). "" when neither says more than the model."""
        codes = {"", "null", model.casefold(), model.replace("_", " ").casefold()}
        for where, key in (("global", "device_name"), ("secure", "bluetooth_name")):
            name = NAME.sub("", self.adb.shell(transport, "settings", "get", where, key)).strip()
            if name.casefold() not in codes:
                return name
        return ""

    def wireless_pass(self):
        listed = adbm.parse_devices(self.adb("devices"))
        known = {t for t, _, _ in listed}
        offline = {t for t, state, _ in listed if state == "offline" and adbm.wireless(t)}
        for transport in offline & self.offline_before:
            self.adb("disconnect", transport)
            self.emit({"screens": "dropped offline", "transport": transport})
        self.offline_before = offline - self.offline_before
        for hostport in adbm.parse_mdns(self.adb("mdns", "services")):
            if hostport not in known:
                self.adb("connect", hostport, timeout=12)

    def scan(self):
        """Check this PC's own private /24s (adb.own_ips: its own adapters', never a VPN's) for adb on port 5555
        and connect what answers. Returns the hosts checked."""
        ips = self.local_ips()
        nets = {}
        for ip in ips:
            hosts = adbm.private_hosts(ip)
            if hosts:
                nets.setdefault(f"{hosts[0].rsplit('.', 1)[0]}.0/24", set(hosts))
        mine = set(ips)
        hosts = sorted({h for hs in nets.values() for h in hs} - mine, key=ipaddress.ip_address)
        if not hosts:
            self.scanned = f"refused: {', '.join(ips)} not on a private network" if ips else "refused: no network"
            return []
        self.scanned = ", ".join(nets)
        known = {t for t, _, _ in self.listed}
        with cf.ThreadPoolExecutor(64) as pool:
            answered = [h for h, ok in zip(hosts, pool.map(self.probe, hosts)) if ok]
        for host in answered:
            hostport = f"{host}:{adbm.ADB_PORT}"
            if hostport in known or self.clock() < self.backoff.get(hostport, 0):
                continue
            if "connected to" in self.adb("connect", hostport, timeout=12):  # Also "already connected to".
                self.backoff.pop(hostport, None)
            else:  # Not adb, or adb that would not connect: not waited on again for a while.
                self.backoff[hostport] = self.clock() + self.timing()["connect_backoff_s"]
        return hosts

    def shutdown(self):
        """Remove the reverse tunnels this run made."""
        for transport in sorted(self.tunnelled):
            self.adb("-s", transport, "reverse", "--remove", f"tcp:{self.port}")
        self.tunnelled.clear()
