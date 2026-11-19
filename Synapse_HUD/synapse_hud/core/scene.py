"""The scene's pictures (REQ-0048; docs/reference/overlay-buttons/scene-capture.md, Synapse_Overlay scene.py capture and
snapshot): scene_capture, a real screen picture of the HUD as the owner sees it, and scene_snapshot, every HUD window
pictured by its own browser. Every number and word is config.scene_capture's (kind scene_capture).

Scene(store, runtime, modes) is made by the service; the window host (synapse_hud/host/host.py) sets scene.host when it
runs, so a service with no windows (--no-windows, the tests) refuses both. The tools (service/tools.py) check the
caller's permission on every dock first and pass only the docks the caller can see.

scene_capture is a screen capture under the capture modes (REQ-0046; issue 295 item 5): it runs only while the active
mode has one of config.scene_capture's captures (screen, region) switched on, confirmed through Modes.active as a
capturing service confirms it (mode_active), before any ask (tools.py), right before the windows are let in and again
right before the grab, so one turned off during the lift is not pictured. When none is on it refuses, naming
the mode and the captures it needs; when the mode cannot be confirmed (no modes here, the modes or their list missing
or refused, an error) it refuses too. scene_snapshot reads no screen (each window's own WebView2 draws its page), so it
is not a capture and runs in every mode. The override changes neither: REQ-0046 lets it keep captures, not run them.

capture(docks): the box round the docks that show (margin_px round them, cut to the monitors); the HUD's windows,
kept out of screen captures, are let in (host.capturable(True)), settle_s later the box is grabbed, and they are kept
out again (host.capturable(False)) whatever happened, the host itself ending the lift after lift_max_s if this never
comes back (a grab that hangs). The PNG goes in runtime/<folder>/scene-<UTC time>Z.png, the newest capture_keep kept.
snapshot(keys): host.snapshot into a new folder runtime/<folder>/snapshot-<UTC time>Z, the newest snapshot_keep kept.
"""
from __future__ import annotations

import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from .modes import ModeError

CONFIG = "config.scene_capture"


class SceneError(ValueError):
    """A picture refused or failed, in config.scene_capture's words."""


def _grab(box):
    from PIL import ImageGrab  # Here: only a capture needs it.
    return ImageGrab.grab(bbox=tuple(box), all_screens=True)


def _stamp(clock):
    """UTC names sort in time order across the clock change."""
    return datetime.fromtimestamp(clock(), timezone.utc).strftime("%Y%m%d-%H%M%S-%f") + "Z"


def _filled(text, values):
    """A hidden_why word with what its reason names filled in ({s}: a dock's auto_hide_s, {key}: its own key)."""
    for k, v in (values or {}).items():
        text = text.replace("{" + k + "}", str(v))
    return text


def prune(paths, keep, newest):
    """The oldest of paths (sorted by name, which is by time) beyond keep, never newest."""
    older = [p for p in sorted(paths) if p != newest]
    return older[:max(0, len(older) - (keep - 1))]


class Scene:
    def __init__(self, store, runtime, modes=None, grab=None, clock=time.time, sleep=time.sleep):
        self.store, self.runtime, self.modes = store, Path(runtime), modes  # modes: core/modes.Modes, else refused.
        self.grab, self.clock, self.sleep = grab or _grab, clock, sleep
        self.host = None  # The window host, set when it runs.
        self.capture_lock = threading.Lock()  # One picture at a time: two would end each other's lift.
        self.snapshot_lock = threading.Lock()

    def config(self):
        return self.store.get(CONFIG)["fields"]

    def folder(self):
        return self.runtime / self.config()["folder"]

    def words(self, key, **values):
        out = self.config()["words"][key]
        for k, v in values.items():
            out = out.replace("{" + k + "}", str(v))
        return out

    def docks(self):
        """The host's docks [{key, rect, visible}]; SceneError when no window host runs."""
        if self.host is None:
            raise SceneError(self.words("no_host"))
        return self.host.scene_docks()

    def box(self, docks):
        """[left, top, right, bottom] round the docks that show, margin_px wider, cut to the monitors."""
        rects = [d["rect"] for d in docks if d["visible"]]
        if not docks:
            raise SceneError(self.words("nothing"))
        if not rects:
            raise SceneError(self.words("all_hidden"))
        m = self.config()["margin_px"]
        box = [min(r[0] for r in rects) - m, min(r[1] for r in rects) - m,
               max(r[0] + r[2] for r in rects) + m, max(r[1] + r[3] for r in rects) + m]
        areas = self.host.monitor_rects()
        if areas:  # Inside the monitors: nothing past them is pictured.
            box = [max(box[0], min(a[0] for a in areas)), max(box[1], min(a[1] for a in areas)),
                   min(box[2], max(a[0] + a[2] for a in areas)), min(box[3], max(a[1] + a[3] for a in areas))]
        if box[2] <= box[0] or box[3] <= box[1]:
            raise SceneError(self.words("off_monitors"))
        return box

    def mode_allows(self):
        """SceneError unless the active capture mode, confirmed now through Modes.active (as mode_active answers a
        capturing service), has one of config.scene_capture's captures switched on (on is always within allowed)."""
        c = self.config()
        try:
            if self.modes is None:
                raise ModeError(self.words("no_modes"))
            active = self.modes.active()
        except ModeError as e:
            raise SceneError(self.words("mode_unknown", reason=str(e)[:300])) from None
        except Exception as e:  # noqa: BLE001 - said by type only; not confirmed is refused, as services must.
            raise SceneError(self.words("mode_unknown", reason=type(e).__name__)) from None
        if not any(cap in active["captures_on"] for cap in c["captures"]):
            raise SceneError(self.words("mode_off", mode=active["name"],
                                        captures=c["words"]["captures_sep"].join(self.modes.label(cap)
                                                                                 for cap in c["captures"]),
                                        on=self.modes.labels(active["captures_on"])))

    def capture(self, docks):
        """{file, rect [x, y, width, height], docks [{key, rect, visible}], not_pictured, kept_out_again}."""
        if self.host is None:
            raise SceneError(self.words("no_host"))
        c = self.config()
        box = self.box(docks)
        with self.capture_lock:
            self.mode_allows()  # Before any window is let in, checked under the lock right before the lift.
            failed = []
            try:  # The lift inside: one that fails part way still ends in the windows kept out again.
                failed = self.host.capturable(True, c["answer_wait_s"], c["lift_max_s"])
                self.sleep(c["settle_s"])
                self.mode_allows()  # Again before the grab: a capture turned off during the lift is not pictured.
                try:
                    image = self.grab(box)
                except Exception as e:  # noqa: BLE001 - said by type only: a grab's text may carry anything.
                    raise SceneError(self.words("grab_failed", reason=type(e).__name__)) from None
            finally:
                restored = self.host.capturable(False, c["answer_wait_s"], c["lift_max_s"])
            folder = self.folder()
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / f"scene-{_stamp(self.clock)}.png"
            image.save(path, "PNG")
            for old in prune(folder.glob("scene-*.png"), c["capture_keep"], path):
                old.unlink(missing_ok=True)
        keys = {d["key"] for d in docks}
        hidden = [d["key"] for d in docks if not d["visible"]]
        return {"file": str(path.resolve()), "rect": [box[0], box[1], box[2] - box[0], box[3] - box[1]],
                "docks": sorted(docks, key=lambda d: d["key"]),
                "not_pictured": sorted(set(hidden) | (set(failed) & keys)), "kept_out_again": restored == []}

    def snapshot(self, keys):
        """{folder, windows}: each window the host pictured whose key is in keys (the docks the caller can see, and
        the menu and tooltip windows), front first, file made absolute and hidden_because worded."""
        if self.host is None:
            raise SceneError(self.words("no_snapshot_host"))
        c = self.config()
        folder = self.folder()
        with self.snapshot_lock:
            folder.mkdir(parents=True, exist_ok=True)
            here = folder / f"snapshot-{_stamp(self.clock)}"
            here.mkdir()
            windows = self.host.snapshot(here.resolve(), c["snapshot_wait_s"])
            if windows is None:
                shutil.rmtree(here, ignore_errors=True)
                raise SceneError(self.words("snapshot_no_answer"))
            for old in prune([p for p in folder.glob("snapshot-*Z") if p.is_dir()], c["snapshot_keep"], here):
                shutil.rmtree(old, ignore_errors=True)
        why = c["hidden_why"]
        out = []
        for w in windows:
            if w["key"] not in keys:
                if w["file"]:
                    (here / w["file"]).unlink(missing_ok=True)  # A window the caller may not see: not kept either.
                continue
            out.append({"key": w["key"], "file": str((here / w["file"]).resolve()) if w["file"] else None,
                        "rect": list(w["rect"]), "dpi": w["dpi"], "scale": w["scale"], "visible": w["visible"],
                        "hidden_because": _filled(why.get(w["why"], w["why"]), w.get("why_fill")) if w["why"] else "",
                        "collapsed": w["collapsed"], "z": w["z"], "size": w["size"], "page_size": w["page_size"],
                        "alpha": w["alpha"], "error": w["error"]})
        return {"folder": str(here.resolve()), "windows": out}
