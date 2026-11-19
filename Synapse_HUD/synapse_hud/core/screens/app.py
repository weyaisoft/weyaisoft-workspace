"""Synapse Screen on the screens, ported from Synapse_Overlay's screens/app.py: the install, the overlay permission and
the am calls.

A screen whose VIEW intent for an http URL finds no browser (Google TV resolves it to a BrowserStub, or nothing) uses
Synapse Screen, Synapse_Overlay's own app (its android/screen/); every other screen keeps its browser until the owner turns
its Full screen switch on (a browser cannot go full screen without a tap on the device; the app hides the bars when
told), and from then on, while the app is installed there, its page stays in the app. kind() asks once per run; an
unreadable reply is asked again a minute later and the screen is given nothing until then. ready() installs the app
when the screen has no copy or another build (its versionName names the build), replacing a copy signed with another
key, grants SYSTEM_ALERT_WINDOW with appops and checks it took; a failure is said once and tried again a minute later.
The APK is runtime/tools/synapse-screen.apk with synapse-screen.json beside it (package, version name, port, SHA-256);
it is installed only when its SHA-256 is the one recorded and it was built for this service's port, since the app
loads nothing but http://localhost:<that port>/. scripts/build_screen_app.py builds it from the HUD's android/screen/
for the tool server's port; until it is built there ready() says why and installs nothing.

pair and unpair (issue 335) start its NoticeService from adb's shell with the tailnet base, serial and device token,
or tell it to forget them. open_page, show, hide and hide_all are the am calls: ScreenActivity with the page's URL (one window, reused), and
OverlayService to show a panel at a corner or remove one or every panel. Every URL is http://localhost:<port> and a
path refused unless it is plain (PATH), so nothing in it can reach the device's shell; it goes in single quotes because
adb joins its arguments into one shell line. Every call goes through adb.Adb (hidden).
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

APP = "com.synapse.screen"
APK, INFO = "synapse-screen.apk", "synapse-screen.json"
CORNERS = ("top_left", "top_right", "bottom_left", "bottom_right")  # The corners Synapse Screen's intent takes.
PANEL = re.compile(r"[a-z0-9-]{1,32}")
PATH = re.compile(r"/(?!/)[A-Za-z0-9._~/-]{0,200}(\?[A-Za-z0-9._~=&%-]{0,300})?")
BASE = re.compile(r"http://[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{1,5}/")  # A paired app's tailnet base (issue 335).
SIZE_DP = (80, 2000)  # The least and most a panel's width or height may ask for, in dp.
RESOLVE = ("cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.VIEW", "-d",
           "http://localhost/")


class AppMissing(Exception):
    """The APK cannot be installed: why."""


def has_browser(text):
    """From `cmd package resolve-activity --brief` for an http VIEW: True (a browser or a chooser of several), False (no
    activity, or a stub such as Google TV's BrowserStub), None (unreadable: ask again)."""
    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    if any(line.startswith("No activity found") for line in lines):
        return False
    component = next((line for line in reversed(lines) if re.fullmatch(r"[\w.]+/[\w.$]+", line)), None)
    if component is None:
        return None
    return "stub" not in component.rsplit("/", 1)[1].casefold()


def installed_version(text):
    """The versionName `dumpsys package com.synapse.screen` reports, or None when it is not installed."""
    m = re.search(r"^\s*versionName=(.*)$", text or "", re.MULTILINE)
    return m.group(1).strip() if m else None


def apk(tools, port):
    """(path, version_name) of the built APK in tools; AppMissing with the reason when it is absent, not the file its
    record names, or built for another port."""
    path, info = Path(tools) / APK, Path(tools) / INFO
    try:
        record = json.loads(info.read_text(encoding="utf-8"))
        data = path.read_bytes()
    except FileNotFoundError:
        raise AppMissing("Synapse Screen is not built for Synapse_HUD") from None
    except (OSError, ValueError) as e:
        raise AppMissing(f"Synapse Screen's build cannot be read ({type(e).__name__})") from None
    if not (isinstance(record, dict) and record.get("package") == APP and type(record.get("port")) is int
            and isinstance(record.get("version_name"), str) and re.fullmatch(r"[ -~]{1,100}", record["version_name"])
            and isinstance(record.get("sha256"), str)):
        raise AppMissing("Synapse Screen's build record is not one this service reads")
    if hashlib.sha256(data).hexdigest() != record["sha256"]:
        raise AppMissing("Synapse Screen's APK is not the one its build recorded")
    if record["port"] != port:
        raise AppMissing(f"Synapse Screen was built for port {record['port']}, not this service's {port}")
    return path, record["version_name"]


def page_url(port, path):
    """http://localhost:<port><path> for a plain path, else ValueError."""
    if not isinstance(path, str) or not PATH.fullmatch(path):
        raise ValueError("a path is / then letters, digits and ._~/- with an optional query of those and =&%")
    return f"http://localhost:{port}{path}"


class ScreenApp:
    """Synapse Screen across the screens: adb (adb.Adb or a stand-in), tools (where the APK is), port (the service's),
    clock (seconds), timing() (screens_timing as the screen list has it now: app_retry_s, app_install_s) and emit
    (the log)."""

    def __init__(self, adb, tools, port, clock, timing, emit=print):
        self.adb, self.tools, self.port, self.clock = adb, Path(tools), port, clock
        self.timing, self.emit = timing, emit
        self.uses = {}  # serial -> "app" or "browser", once known
        self.asked = {}  # serial -> when its unreadable browser check may be asked again
        self.installed = set()  # Serials with this build installed and the overlay permission, this run.
        self.retry = {}  # serial -> when a failed install may be tried again
        self.problem = None  # Why the app could not be installed; None once it installs.

    def kind(self, serial, transport):
        """"app" or "browser" for the screen, or None while its browser check is unreadable."""
        if serial not in self.uses and self.clock() >= self.asked.get(serial, 0):
            found = has_browser(self.adb.shell(transport, *RESOLVE))
            if found is None:
                self.asked[serial] = self.clock() + self.timing()["app_retry_s"]
            elif found and installed_version(self.adb.shell(transport, "dumpsys", "package", APP)) is not None:
                self.uses[serial] = "app"  # Put there for full screen: its page stays in the app.
            else:
                self.uses[serial] = "browser" if found else "app"
                if not found:
                    self.emit({"screens": "no browser: uses Synapse Screen", "serial": serial})
        return self.uses.get(serial)

    def ready(self, serial, transport):
        """True when the screen has this build of the app with the overlay permission, installing it if need be."""
        if serial in self.installed:
            return True
        if self.clock() < self.retry.get(serial, 0):
            return False
        install_s = self.timing()["app_install_s"]
        try:
            path, version = apk(self.tools, self.port)
            if installed_version(self.adb.shell(transport, "dumpsys", "package", APP)) != version:
                out = self.adb("-s", transport, "install", "-r", str(path), timeout=install_s, both=True)
                if "INSTALL_FAILED_UPDATE_INCOMPATIBLE" in out:  # Another key's copy: replaced.
                    self.adb("-s", transport, "uninstall", APP, timeout=install_s, both=True)
                    out = self.adb("-s", transport, "install", "-r", str(path), timeout=install_s, both=True)
                if "Success" not in out:
                    last = (out.strip().splitlines() or ["no reply"])[-1]
                    raise AppMissing(f"Synapse Screen did not install on {serial}: {last[:120]}")
                self.emit({"screens": "Synapse Screen installed", "serial": serial, "version": version})
            self.adb.shell(transport, "appops", "set", APP, "SYSTEM_ALERT_WINDOW", "allow")
            if not re.search(r"SYSTEM_ALERT_WINDOW: allow\b",
                             self.adb.shell(transport, "appops", "get", APP, "SYSTEM_ALERT_WINDOW")):
                raise AppMissing(f"Synapse Screen was not given the overlay permission on {serial}")
        except AppMissing as e:
            self.retry[serial] = self.clock() + self.timing()["app_retry_s"]
            if str(e) != self.problem:
                self.problem = str(e)
                self.emit({"screens": "Synapse Screen not ready", "serial": serial, "reason": self.problem})
            return False
        self.installed.add(serial)
        self.problem = None
        return True

    def open_page(self, transport, url, full=True):
        """Show url in the app's one window (opening it again reuses that window), full screen (the status and
        navigation bars hidden, immersive) or with the bars. The app keeps the last one it was told."""
        self.adb.shell(transport, "am", "start", "-n", f"{APP}/.ScreenActivity", "-d", f"'{url}'", "--ez", "full",
                       "true" if full else "false")

    def show(self, transport, panel, url, corner, w, h):
        """Show (or move, or reload) the panel at corner, w by h dp, over whatever the screen is showing."""
        if not PANEL.fullmatch(panel) or corner not in CORNERS:
            raise ValueError("panel is 1 to 32 of a-z, 0-9 and -, and corner one of " + ", ".join(CORNERS))
        self.adb.shell(transport, "am", "start-foreground-service", "-n", f"{APP}/.OverlayService", "--es", "action",
                       "show", "--es", "id", panel, "--es", "url", f"'{url}'", "--es", "corner", corner,
                       "--ei", "w", int(w), "--ei", "h", int(h))

    def running(self, transport):
        """The app's process id on the screen, or "" when it is not running."""
        out = self.adb.shell(transport, "pidof", APP).strip()
        return out if re.fullmatch(r"\d{1,10}( \d{1,10})*", out) else ""

    def allowed(self, transport):
        """Whether the app has the overlay permission now (only read: nothing is given)."""
        return bool(re.search(r"SYSTEM_ALERT_WINDOW: allow\b",
                              self.adb.shell(transport, "appops", "get", APP, "SYSTEM_ALERT_WINDOW")))

    def permitted(self, serial, transport):
        """True when the app has the overlay permission; when it has been taken away, ready() gives it again."""
        if self.allowed(transport):
            return True
        self.emit({"screens": "overlay permission was off", "serial": serial})
        self.installed.discard(serial)
        self.retry.pop(serial, None)
        return self.ready(serial, transport)

    def pair(self, transport, base, serial, token):
        """Pair the app for Tailscale (issue 335): its NoticeService (started only from adb's shell: it needs DUMP) keeps
        base (http://<tailnet address>:<port>/), the serial and the device token in its private storage, asks base for
        the items sent to it and raises each as an Android notification. Notifications are allowed with pm grant
        (Android 13 and later need it). True only when am said it started the service and gave no error (am writes
        its errors to stderr, so both are read; an adb that failed or timed out gives nothing, which is not taken).
        The token goes only in the am call, never a log."""
        if not (isinstance(base, str) and BASE.fullmatch(base) and isinstance(serial, str)
                and re.fullmatch(r"[A-Za-z0-9._-]{1,64}", serial) and isinstance(token, str)
                and re.fullmatch(r"[0-9a-f]{64}", token)):
            raise ValueError("base is http://<IPv4>:<port>/, the serial adb's and the token 64 hex digits")
        self.adb.shell(transport, "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS")
        out = self.adb("-s", transport, "shell", "am", "start-foreground-service", "-n", f"{APP}/.NoticeService",
                       "--es", "action", "pair", "--es", "base", f"'{base}'", "--es", "s", serial, "--es", "t", token,
                       both=True)
        return "Starting service" in out and "Error" not in out and "Exception" not in out

    def unpair(self, transport):
        """Tell the app to forget its pairing, stop asking and clear what it raised."""
        self.adb.shell(transport, "am", "start-foreground-service", "-n", f"{APP}/.NoticeService", "--es", "action",
                       "unpair")

    def hide_all(self, transport):
        """Remove every panel from the screen, including any a run before this one drew."""
        self.adb.shell(transport, "am", "start-foreground-service", "-n", f"{APP}/.OverlayService", "--es", "action",
                       "stop")

    def hide(self, transport, panel):
        """Remove the panel from the screen."""
        if not PANEL.fullmatch(panel):
            raise ValueError("panel is 1 to 32 of a-z, 0-9 and -")
        self.adb.shell(transport, "am", "start-foreground-service", "-n", f"{APP}/.OverlayService", "--es", "action",
                       "stop", "--es", "id", panel)
