"""Capture modes, Synapse's mode state and the override (REQ-0046), ported from Synapse_Overlay's settings.py modes
(docs/reference/overlay-buttons/capture-modes.md). No window code.

A mode is a record of the mode kind in store.modes: its name, the captures it allows, its keep rules and locked. The
modes' words, the captures with their labels, the shipped modes and the fallback (Off) are the mode list record
(hud.modes); every word below comes from it. Shipped modes are read first, then the owner's in id order; one that fails
its kind's schema, takes a shipped mode's id, is shipped but not locked, or takes a name already taken (ignoring case)
is refused with the reason, listed and never used. A copy holds its whole definition; copied_from is for the record.

Synapse's state is the mode state record (state.modes), made at the first read and written only here: the active
mode, the captures on (always within what that mode allows), the hidden shipped modes, the override and a version
every change raises. Switching to a mode turns on every capture it allows. A missing or refused active mode falls back
to Off whenever the modes are read.

Who does what: the owner's clicks in Settings (ModesPage) switch, toggle a capture, rename, lock, hide and show at once;
a capture the active mode does not list, Unlock, Delete and the override on ask him first on the trusted surface (the
capability mode.ask, run as his through behaviour.mode_ask, whose element's rules ask him; on his Approve the run goes
on and the change is made then, its rules checked again). Agents read with mode_active and modes_list and ask with
mode_request (service/tools.py): a switch adding nothing applies at once, anything else asks. No agent approves,
locks, unlocks, renames or turns the override on.
"""
from __future__ import annotations

import re
import threading
import time
from datetime import datetime, timezone

from .capabilities import NODE_ID, Capability, CapabilityError
from .permissions import OWNER
from .store import RecordInvalid, StaleRevision, StoreError

STORE, LIST, STATE = "store.modes", "hud.modes", "state.modes"
SHIPPED_OWNER = "synapse"
REQUEST_ACTS = ("switch", "hide", "delete")  # mode_request (Synapse_Overlay settings.ACTIONS)
ASK_ACTS = ("capture_on", "unlock", "delete", "override_on")  # The changes the owner is asked about first.
ASK_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["act"],
              "properties": {"act": {"enum": list(ASK_ACTS)}, "mode": NODE_ID,
                             "capture": {"type": "string", "pattern": "^[a-z][a-z_]{0,31}$"}}}


class ModeError(ValueError):
    """A mode change refused, in the mode list's words."""


def fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def _slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")[:56] or "mode"


class Modes:
    def __init__(self, store, clock=time.time):
        self.store, self.clock = store, clock
        self.lock = threading.RLock()
        self.changed = threading.Condition()
        self.listeners = []  # callables run after the state or a mode changed (the window host's redraw)
        self._listening = False

    # The mode list record --------------------------------------------------------------------------------------------

    def config(self):
        node = self.store.get(LIST)
        if node is None or node["kind"] != "mode_list":
            raise ModeError(f"no {LIST}")
        return node["fields"]

    def say(self, key, **values):
        return fill(self.config()["words"][key], **values)

    def capture_ids(self):
        return [c["id"] for c in self.config()["captures"]]

    def label(self, capture):
        return next((c["label"] for c in self.config()["captures"] if c["id"] == capture), capture)

    def labels(self, captures):
        w = self.config()["words"]
        return w["list_sep"].join(self.label(c) for c in self.capture_ids() if c in captures) or w["none"]

    def keeps(self, keep):
        w = self.config()["words"]
        return w["list_sep"].join(keep) or w["nothing"]

    # Reading the modes -----------------------------------------------------------------------------------------------

    def is_shipped(self, rec):
        return rec["id"] in self.config()["shipped"] and rec["owner"] == SHIPPED_OWNER

    def read(self):
        """({mode id: record} of the modes in use, [{mode_id, reason}] of those refused), shipped first."""
        shipped = self.config()["shipped"]
        recs = [n for n in self.store.children(STORE) if n["kind"] == "mode"]
        recs.sort(key=lambda n: (n["id"] not in shipped, shipped.index(n["id"]) if n["id"] in shipped else 0, n["id"]))
        modes, refused = {}, []
        for rec in recs:
            why = self._problem(rec, modes)
            if why:
                refused.append({"mode_id": rec["id"], "reason": why})
            else:
                modes[rec["id"]] = rec
        return modes, refused

    def _problem(self, rec, modes):
        errors = self.store.kinds.errors(rec, quote=False)
        if errors:
            return self.say("bad_record", reason=errors[0][:300])
        f = rec["fields"]
        if rec["id"] in self.config()["shipped"] and rec["owner"] != SHIPPED_OWNER:
            return self.say("shipped_id", id=rec["id"])
        if self.is_shipped(rec) and not f["locked"]:
            return self.say("shipped_unlocked")
        taken = next((m["fields"]["name"] for m in modes.values()
                      if m["fields"]["name"].casefold() == f["name"].casefold()), None)
        return self.say("taken", name=f["name"], taken=taken) if taken else None

    def _modes(self):
        """The modes in use, the fallback among them, or ModeError."""
        modes, _ = self.read()
        fallback = self.config()["fallback"]
        if fallback not in modes or not self.is_shipped(modes[fallback]):
            raise ModeError(self.say("no_off", mode=fallback))
        return modes

    def mode(self, mode_id, modes=None):
        modes = modes if modes is not None else self._modes()
        if not isinstance(mode_id, str) or mode_id not in modes:
            raise ModeError(self.say("no_mode", mode=str(mode_id)[:64]))
        return modes[mode_id]

    def _own(self, mode_id, modes, why):
        """One of the owner's modes, for what only those allow; why names the refusal's words."""
        rec = self.mode(mode_id, modes)
        if self.is_shipped(rec):
            raise ModeError(self.say(why, mode=rec["fields"]["name"]))
        return rec

    # The state -------------------------------------------------------------------------------------------------------

    def _stored(self):
        node = self.store.get(STATE)
        if node is None:
            return None, {"active": self.config()["fallback"], "on": [], "hidden": [], "override_on": False,
                          "override_since": None, "version": 0}
        return node, dict(node["fields"])

    def state(self, modes=None):
        """The state, settled: the active mode one in use (else the fallback), captures on within what it allows,
        hidden only shipped modes other than the fallback. Written (version raised) when settling changed it."""
        with self.lock:
            modes = modes if modes is not None else self._modes()
            node, f = self._stored()
            fallback = self.config()["fallback"]
            active = f["active"] if f["active"] in modes else fallback
            fixed = {**f, "active": active, "on": self._within(modes, active, f["on"]),
                     "hidden": [h for h in f["hidden"] if h in modes and self.is_shipped(modes[h]) and h != fallback]}
            if node is None or fixed != f:
                fixed = self._write_state(fixed, bump=node is not None)
            return fixed

    def _within(self, modes, mode_id, on):
        allowed = modes[mode_id]["fields"]["captures"]
        return [c for c in self.capture_ids() if c in on and c in allowed]

    def _write_state(self, fields, bump=True, force=False):
        """Store the state (made when missing), the version raised unless this is its first write; nothing is
        written when nothing but the version would change, unless force (the active mode itself changed)."""
        for _ in range(5):
            node = self.store.get(STATE)
            if node is not None and not force and all(node["fields"].get(k) == v for k, v in fields.items()
                                                      if k != "version"):
                return dict(node["fields"])
            new = {**fields, "version": (node["fields"]["version"] + 1) if node else fields.get("version", 0)}
            if not bump and node is None:
                new["version"] = 0
            try:
                if node is None:
                    self.store.create({"id": STATE, "parent_id": STORE, "kind": "mode_state", "label": "Mode state",
                                       "description": "Synapse's capture mode state; written only by Synapse.",
                                       "order": 0, "owner": SHIPPED_OWNER, "lifetime": None, "fields": new,
                                       "settings": {}, "permissions": []})
                else:
                    self.store.update(STATE, {"fields": new}, node["revision"])
            except StaleRevision:
                continue
            except StoreError as e:
                if self.store.get(STATE) is not None and node is None:
                    continue  # Made meanwhile by another thread: write over it.
                raise ModeError(str(e)[:300]) from None
            self._notify()
            return new
        raise ModeError("the mode state kept changing; nothing changed")

    def _set(self, modes, active, on, **more):
        f = self.state(modes)
        return self._write_state({**f, "active": active, "on": self._within(modes, active, on), **more})

    def _notify(self):
        with self.changed:
            self.changed.notify_all()
        for listener in list(self.listeners):
            listener()

    def _wake(self):
        with self.changed:
            self.changed.notify_all()

    # What agents read ------------------------------------------------------------------------------------------------

    def active(self, after_version=None, timeout_s=0):
        """{mode_id, name, version, captures_allowed, captures_on, keep, override_on}; with after_version, waits up
        to timeout_s for the version to pass it, then answers with what is there (Synapse_Overlay mode_active)."""
        if not self._listening:
            self.store.listeners.append(self._wake)
            self._listening = True
        deadline = time.monotonic() + (timeout_s if after_version is not None else 0)
        while True:
            seen = self.store.generation
            with self.lock:
                modes = self._modes()
                f = self.state(modes)
            left = deadline - time.monotonic()
            if after_version is None or f["version"] > after_version or left <= 0:
                break
            with self.changed:
                if self.store.generation == seen:
                    self.changed.wait(min(left, 1.0))
        mode = modes[f["active"]]["fields"]
        return {"mode_id": f["active"], "name": mode["name"], "version": f["version"],
                "captures_allowed": [c for c in self.capture_ids() if c in mode["captures"]],
                "captures_on": list(f["on"]), "keep": list(mode["keep"]), "override_on": f["override_on"]}

    def listing(self):
        """Every mode (shipped first, the fallback leading, then the owner's by name) with shipped and hidden, and every
        refused one with the reason (Synapse_Overlay modes_list)."""
        with self.lock:
            modes, refused = self.read()
            f = self.state(self._modes())
        fallback = self.config()["fallback"]
        order = sorted(modes.values(), key=lambda m: (not self.is_shipped(m), m["id"] != fallback,
                                                      m["fields"]["name"].casefold()))
        return {"modes": [{"mode_id": m["id"], **m["fields"], "shipped": self.is_shipped(m),
                           "hidden": m["id"] in f["hidden"]} for m in order], "refused": refused}

    def allows(self, capture):
        """Whether capture is on in the active mode; a mode state that cannot be read allows nothing (the cameras' gate,
        as Synapse_Overlay's Cameras.allowed: the gate must never be what keeps a camera on)."""
        try:
            return capture in self.active()["captures_on"]
        except Exception:  # noqa: BLE001 - fail closed.
            return False

    # Changes that apply at once --------------------------------------------------------------------------------------

    def switch(self, mode_id):
        """Make mode_id active with every capture it allows on; a hidden one is refused."""
        with self.lock:
            modes = self._modes()
            rec = self._switchable(mode_id, modes)
            self._set(modes, mode_id, rec["fields"]["captures"])

    def _switchable(self, mode_id, modes):
        rec = self.mode(mode_id, modes)
        if mode_id in self.state(modes)["hidden"]:
            raise ModeError(self.say("hidden_mode", mode=rec["fields"]["name"]))
        return rec

    def capture_set(self, capture, on):
        """Toggle a capture of the active mode: off, or on for one it allows, applies at once ("applied"); on for one
        it does not allow is "ask": the owner is asked first (ask_words capture_on)."""
        if capture not in self.capture_ids():
            raise ModeError(self.say("capture_unknown", list=", ".join(self.capture_ids())))
        if not isinstance(on, bool):
            raise ModeError(self.say("on_off"))
        with self.lock:
            modes = self._modes()
            f = self.state(modes)
            mode = modes[f["active"]]["fields"]
            if on and capture not in mode["captures"]:
                return "ask"
            self._set(modes, f["active"], [c for c in f["on"] if c != capture] + ([capture] if on else []))
            return "applied"

    def rename(self, mode_id, name):
        with self.lock:
            modes = self._modes()
            rec = self._own(mode_id, modes, "locked_edit")
            if rec["fields"]["locked"]:
                raise ModeError(self.say("locked_edit", mode=rec["fields"]["name"]))
            self._save(rec, {**rec["fields"], "name": name}, modes)

    def lock_mode(self, mode_id):
        with self.lock:
            modes = self._modes()
            rec = self._own(mode_id, modes, "shipped_lock")
            if not rec["fields"]["locked"]:
                self._save(rec, {**rec["fields"], "locked": True}, modes)

    def hide(self, mode_id):
        """Hide a shipped mode other than the fallback, switching to the fallback first when it is active."""
        with self.lock:
            modes = self._modes()
            self._hideable(mode_id, modes)
            f = self.state(modes)
            hidden = f["hidden"] + ([mode_id] if mode_id not in f["hidden"] else [])
            if f["active"] == mode_id:
                self._set(modes, self.config()["fallback"], [], hidden=hidden)
            else:
                self._write_state({**f, "hidden": hidden})

    def show(self, mode_id):
        with self.lock:
            modes = self._modes()
            self.mode(mode_id, modes)
            f = self.state(modes)
            if mode_id in f["hidden"]:
                self._write_state({**f, "hidden": [h for h in f["hidden"] if h != mode_id]})

    def _hideable(self, mode_id, modes):
        rec = self.mode(mode_id, modes)
        name = rec["fields"]["name"]
        if mode_id == self.config()["fallback"]:
            raise ModeError(self.say("off_hide", mode=name))
        if not self.is_shipped(rec):
            raise ModeError(self.say("own_hide", mode=name))
        return rec

    def override_now(self, on):
        """The override on or off now (on only after the owner's Approve, through mode.ask), the version raised."""
        with self.lock:
            modes = self._modes()
            f = self.state(modes)
            if f["override_on"] != bool(on):
                self._write_state({**f, "override_on": bool(on), "override_since": self.clock() if on else None})

    # Changes the owner is asked about first ------------------------------------------------------------------------------

    def ask_problems(self, act, mode_id=None, capture=None):
        """Why act cannot be asked for now (checked before the ask and again on Approve), else []."""
        try:
            with self.lock:
                modes = self._modes()
                if act == "capture_on":
                    rec = self.mode(mode_id, modes)
                    if capture not in self.capture_ids():
                        raise ModeError(self.say("capture_unknown", list=", ".join(self.capture_ids())))
                    if capture in rec["fields"]["captures"]:
                        raise ModeError(self.say("not_offered", mode=rec["fields"]["name"], act=act))
                elif act == "unlock":
                    rec = self._own(mode_id, modes, "shipped_lock")
                    if not rec["fields"]["locked"]:
                        raise ModeError(self.say("not_offered", mode=rec["fields"]["name"], act=act))
                elif act == "delete":
                    self._own(mode_id, modes, "shipped_delete")
                elif act == "override_on":
                    if self.state(modes)["override_on"]:
                        raise ModeError(self.say("not_offered", mode="override", act=act))
        except ModeError as e:
            return [str(e)]
        return []

    def plan(self, source_id, capture, modes=None):
        """What turning on capture outside source_id does: (captures, keep, the matching mode's id or None, the new
        mode's name or None)."""
        modes = modes if modes is not None else self._modes()
        doc = self.mode(source_id, modes)["fields"]
        captures = [c for c in self.capture_ids() if c in doc["captures"] or c == capture]
        match = self._match(modes, captures, doc["keep"])
        name = None if match else self._free_name(modes, doc["name"], self.say("copy_suffix",
                                                                                capture=self.label(capture)))
        return captures, list(doc["keep"]), match, name

    def _match(self, modes, captures, keep):
        """the owner's unlocked mode with exactly these captures and keep rules, by name, if any."""
        return next((m["id"] for m in sorted(modes.values(), key=lambda m: m["fields"]["name"].casefold())
                     if not self.is_shipped(m) and not m["fields"]["locked"]
                     and set(m["fields"]["captures"]) == set(captures) and set(m["fields"]["keep"]) == set(keep)),
                    None)

    def _free_name(self, modes, base, suffix):
        taken = {m["fields"]["name"].casefold() for m in modes.values()}
        n = 1
        while True:
            tail = suffix + (self.say("copy_number", n=n) if n > 1 else "")
            name = base[:80 - len(tail)].rstrip() + tail
            if name.casefold() not in taken:
                return name
            n += 1

    def binds(self, act, mode_id=None, capture=None):
        """What an ask names beyond its inputs: changed by Approve, the run fails (Behaviours.resume)."""
        try:
            with self.lock:
                modes = self._modes()
                if act == "capture_on":
                    captures, keep, match, name = self.plan(mode_id, capture, modes)
                    return [mode_id, captures, sorted(keep), match, name]
                if act in ("unlock", "delete"):
                    rec = self.mode(mode_id, modes)
                    return [mode_id, rec["revision"], self.state(modes)["active"] == mode_id]
        except ModeError:
            return None
        return None

    def ask_words(self, act, mode_id=None, capture=None):
        """The ask's own words on the trusted surface ({what, where})."""
        with self.lock:
            modes = self._modes()
            where = self.say("ask_where")
            if act == "override_on":
                return {"what": self.say("ask_override"), "where": where}
            rec = self.mode(mode_id, modes)
            name = rec["fields"]["name"]
            if act == "capture_on":
                captures, keep, match, new = self.plan(mode_id, capture, modes)
                key, shown = ("ask_match", modes[match]["fields"]["name"]) if match else ("ask_copy", new)
                return {"what": self.say(key, capture=self.label(capture), mode=name, name=shown,
                                         captures=self.labels(captures), keeps=self.keeps(keep)), "where": where}
            if act == "unlock":
                return {"what": self.say("ask_unlock", mode=name), "where": where}
            return {"what": self.delete_words(rec, modes), "where": where}

    def delete_words(self, rec, modes):
        active = self.state(modes)["active"] == rec["id"]
        return self.say("ask_delete", mode=rec["fields"]["name"],
                        locked=self.say("locked" if rec["fields"]["locked"] else "not_locked"),
                        active=self.say("if_active") if active else "")

    def apply_ask(self, act, mode_id=None, capture=None):
        """the owner approved act: made now, its rules checked again. {result: applied|deleted|still_there, ...}."""
        problems = self.ask_problems(act, mode_id, capture)
        if problems:
            raise ModeError(problems[0])
        if act == "capture_on":
            return self.copy_on(mode_id, capture)
        if act == "unlock":
            with self.lock:
                modes = self._modes()
                rec = self._own(mode_id, modes, "shipped_lock")
                self._save(rec, {**rec["fields"], "locked": False}, modes)
            return {"result": "applied", "mode_id": mode_id}
        if act == "delete":
            return self.delete_now(mode_id)
        self.override_now(True)
        return {"result": "applied"}

    def copy_on(self, source_id, capture):
        """Use the matching mode, or copy source_id with capture added, and switch there with what is on now plus
        capture; source_id stays as it is (Synapse_Overlay _copy_on)."""
        with self.lock:
            modes = self._modes()
            src = self.mode(source_id, modes)
            captures, keep, target, name = self.plan(source_id, capture, modes)
            if target is None:
                target = self._free_id(name)
                order = max([m["order"] for m in modes.values()] or [0]) + 1
                fields = {"name": name, "captures": captures, "keep": keep, "locked": False,
                          "copied_from": source_id}
                try:
                    self.store.create({"id": target, "parent_id": STORE, "kind": "mode", "label": name,
                                       "description": self.say("copied", mode=src["fields"]["name"]),
                                       "order": order, "owner": OWNER, "lifetime": None, "fields": fields,
                                       "settings": {}, "permissions": []})
                except RecordInvalid as e:
                    raise ModeError(self.say("bad_record", reason=e.errors[0][:300])) from None
                modes = self._modes()
                if target not in modes:  # Refused once read (cannot happen with a free name, but never switch to it).
                    gone = self.store.get(target)
                    if gone is not None:
                        self.store.delete(target, gone["revision"])
                    raise ModeError(self.say("taken", name=name, taken=name))
            f = self.state(modes)
            self._set(modes, target, f["on"] + [capture])
            return {"result": "applied", "mode_id": target}

    def _free_id(self, name):
        base, n = f"mode.{_slug(name)}", 1
        while self.store.get(base if n == 1 else f"{base}-{n}") is not None:
            n += 1
        return base if n == 1 else f"{base}-{n}"

    def delete_now(self, mode_id):
        """Delete one of the owner's modes (the fallback active first when it is active), then check it is gone and no
        longer listed. Kept items are the services' and are never touched."""
        with self.lock:
            modes = self._modes()
            rec = self._own(mode_id, modes, "shipped_delete")
            if self.state(modes)["active"] == mode_id:
                self._set(modes, self.config()["fallback"], [])
            reason = None
            try:
                self.store.delete(mode_id, self.store.get(mode_id)["revision"])
            except (StoreError, TypeError) as e:
                reason = str(e)[:200]
            self._notify()
            listed = mode_id in self.read()[0]
            if self.store.get(mode_id) is not None or listed:
                return {"result": "still_there", "mode_id": mode_id, "name": rec["fields"]["name"],
                        "reason": reason or self.say("still_listed")}
            return {"result": "deleted", "mode_id": mode_id, "name": rec["fields"]["name"]}

    def _save(self, rec, fields, modes):
        """Write one of the owner's modes, its name unique ignoring case; a refused one changes nothing."""
        taken = next((m["fields"]["name"] for i, m in modes.items()
                      if i != rec["id"] and m["fields"]["name"].casefold() == str(fields["name"]).casefold()), None)
        if taken:
            raise ModeError(self.say("taken", name=fields["name"], taken=taken))
        try:
            self.store.update(rec["id"], {"fields": fields, "label": fields["name"]}, rec["revision"])
        except RecordInvalid as e:
            raise ModeError(self.say("bad_record", reason=e.errors[0][:300])) from None
        except StaleRevision:
            raise ModeError(self.say("list_changed")) from None
        f = self.state()
        if f["active"] == rec["id"]:
            self._write_state(f, force=True)  # The active mode changed: the version is raised.
        else:
            self._notify()

    # Agents' requests (mode_request) ---------------------------------------------------------------------------------

    def widens(self, mode_id):
        """What a switch to mode_id would add: (captures it turns on that are off now, keep labels the active mode
        does not have, the active mode's name)."""
        with self.lock:
            modes = self._modes()
            rec = self._switchable(mode_id, modes)
            f = self.state(modes)
            active = modes[f["active"]]["fields"]
            return ([c for c in rec["fields"]["captures"] if c not in f["on"]],
                    [k for k in rec["fields"]["keep"] if k not in active["keep"]], active["name"])

    def request(self, act, mode_id):
        """An agent's request: (None, None) when a switch applied at once; else (the ask's words, what it names) for
        the tools layer to ask the owner with, the grant bound to what it names."""
        with self.lock:
            modes = self._modes()
            rec = self.mode(mode_id, modes)
            name = rec["fields"]["name"]
            where = self.say("ask_where")
            if act == "switch":
                beyond, kept, active = self.widens(mode_id)
                if not beyond and not kept:
                    self.switch(mode_id)
                    return None, None
                what = self.say("ask_switch", mode=name,
                                turns=self.say("ask_turns_on", captures=self.labels(beyond)) if beyond else "",
                                keeps=self.say("ask_keeps_more", keeps=self.keeps(kept), active=active) if kept else "")
                return {"what": what, "where": where}, {"beyond": beyond, "kept": kept}
            active = self.state(modes)["active"] == mode_id
            if act == "hide":
                self._hideable(mode_id, modes)
                return ({"what": self.say("ask_hide", mode=name, active=self.say("if_active") if active else ""),
                         "where": where}, {"mode": [mode_id, rec["revision"], active]})
            self._own(mode_id, modes, "shipped_delete")
            return {"what": self.delete_words(rec, modes), "where": where}, {"mode": [mode_id, rec["revision"],
                                                                                       active]}

    def grant_apply(self, act, mode_id, named):
        """After the owner's Approve of an agent's request (the grant matched what it named): made now, a switch only if
        it still adds nothing beyond what the ask named. The lock is held from that check to the switch, so a capture
        the owner turns off meanwhile is either seen by the check or turned off after the switch."""
        if act == "switch":
            with self.lock:
                beyond, kept, _ = self.widens(mode_id)
                extra = [c for c in beyond if c not in named["beyond"]]
                extra_kept = [k for k in kept if k not in named["kept"]]
                if extra or extra_kept:
                    what = " and ".join(([self.labels(extra)] if extra else []) + ([self.keeps(extra_kept)]
                                                                                     if extra_kept else []))
                    raise ModeError(self.say("changed", what=self.say("changed_switch", what=what)))
                self.switch(mode_id)
                return {"result": "applied", **self.active()}
        if act == "hide":
            self.hide(mode_id)
            return {"result": "applied", **self.active()}
        return self.delete_now(mode_id)


class ModesPage:
    """The Modes and captures group's rows and the owner's clicks on them (Synapse_Overlay settings_panel.py), as the
    settings registry's live settings "modes", "captures" and "override". Asking changes run behaviour.mode_ask as
    the owner, so the trusted surface asks him and his Approve makes the change (Behaviours.resume)."""

    BEHAVIOUR = "behaviour.mode_ask"

    def __init__(self, modes, behaviours=None, clock=time.time):
        self.modes, self.behaviours, self.clock = modes, behaviours, clock
        self.last_run = None  # The last asking run started here (its ask id), for the host's notice.

    def rows(self, setting):
        live, f = setting["fields"]["live"], setting["fields"]
        try:
            if live == "modes":
                return [self._modes_row(setting)]
            if live == "captures":
                return self._capture_rows(setting)
            if live == "override":
                return [self._override_row(setting)]
        except ModeError as e:
            return [{"setting": setting["id"], "label": f["title"], "kind": "items", "items": [],
                     "help": str(e)}]
        return []

    def _modes_row(self, setting):
        m, cfg = self.modes, self.modes.config()
        w, icons = cfg["words"], cfg["icons"]
        listing, active = m.listing(), m.active()
        items = []
        for doc in listing["modes"]:
            is_active, hidden = doc["mode_id"] == active["mode_id"], doc["hidden"]
            text = ([w["active"]] if is_active else []) + [m.say("captures", list=m.labels(doc["captures"])),
                                                           m.say("keeps", list=m.keeps(doc["keep"]))]
            item = {"label": doc["name"], "text": " · ".join(text + ([w["hidden"]] if hidden else []))}
            acts = [] if is_active or hidden else [{"id": "use", "label": w["use"], "icon": icons["use"]}]
            if doc["shipped"]:
                item["icon"] = icons["locked"]
                if doc["mode_id"] != cfg["fallback"]:
                    acts.append({"id": "show", "label": w["show"], "icon": icons["show"]} if hidden else
                                {"id": "hide", "label": w["hide"], "icon": icons["hide"]})
            else:
                if doc["locked"]:
                    item["icon"] = icons["locked"]
                    acts.append({"id": "unlock", "label": w["unlock"], "icon": icons["unlock"]})
                else:
                    acts.append({"id": "lock", "label": w["lock"], "icon": icons["lock"]})
                    item["fields"] = [{"name": "name", "label": w["name"], "kind": "value", "value": doc["name"]}]
                acts.append({"id": "delete", "label": w["delete"], "icon": icons["delete"]})
            if is_active:
                item["current"] = True
            if acts:
                item["acts"] = acts
            items.append(item)
        row = {"setting": setting["id"], "label": setting["fields"]["title"], "kind": "items", "items": items}
        if setting["fields"].get("help"):
            row["help"] = setting["fields"]["help"]
        if listing["refused"]:
            row["status"] = {"state": "failed", "text": "; ".join(f"{r['mode_id']}: {r['reason']}"
                                                                  for r in listing["refused"])[:300]}
        return row

    def _capture_rows(self, setting):
        m, active = self.modes, self.modes.active()
        rows = []
        for c in m.capture_ids():
            row = {"setting": setting["id"], "field": c, "kind": "toggle", "label": m.label(c),
                   "value": c in active["captures_on"]}
            if c not in active["captures_allowed"]:
                row["help"] = m.say("not_in_mode")
            rows.append(row)
        return rows

    def _override_row(self, setting):
        f = self.modes.state()
        words, since = setting["fields"]["live_words"], ""
        if f["override_on"] and f["override_since"]:
            when = datetime.fromtimestamp(f["override_since"], timezone.utc).astimezone().strftime("%d %b %H:%M")
            since = fill(words["since"], time=when)
        return {"setting": setting["id"], "kind": "toggle", "label": setting["fields"]["title"],
                "value": f["override_on"], "help": since + (setting["fields"].get("help") or "")}

    # the owner's clicks (the registry checks they come from a row it drew) ----------------------------------------------

    def apply(self, setting, message):
        live, op, m = setting["fields"]["live"], message.get("op"), self.modes
        if live == "captures" and op == "set":
            capture, on = message.get("field"), message.get("value")
            if m.capture_set(capture, on) == "ask":
                return self._ask("capture_on", mode=m.active()["mode_id"], capture=capture)
            return "saved"
        if live == "override" and op == "set" and "field" not in message:
            on = message.get("value")
            if not isinstance(on, bool):
                raise ModeError(m.say("on_off"))
            if on and not m.state()["override_on"]:
                return self._ask("override_on")
            m.override_now(on)
            return "saved"
        if live == "modes" and op in ("run", "edit"):
            mode_id = self._named(setting, message)
            if op == "edit":
                fields = message.get("fields")
                if not isinstance(fields, dict) or set(fields) != {"name"}:
                    raise ModeError(m.say("rename_only"))
                m.rename(mode_id, fields["name"])
                return "saved"
            return self._act(mode_id, message.get("act"))
        raise ModeError(m.say("list_changed"))

    def _named(self, setting, message):
        """The mode the clicked line names, if the group as it is now has that line at that place with that label."""
        listing = self.modes.listing()["modes"]
        row, label = message.get("row"), message.get("label")
        if type(row) is not int or not 0 <= row < len(listing) or listing[row]["name"] != label:
            raise ModeError(self.modes.say("list_changed"))
        return listing[row]["mode_id"]

    def _act(self, mode_id, act):
        m = self.modes
        if act == "use":
            m.switch(mode_id)
        elif act == "hide":
            m.hide(mode_id)
        elif act == "show":
            m.show(mode_id)
        elif act == "lock":
            m.lock_mode(mode_id)
        elif act in ("unlock", "delete"):
            return self._ask(act, mode=mode_id)
        else:
            raise ModeError(m.say("not_offered", mode=mode_id, act=str(act)[:40]))
        return "saved"

    def _ask(self, act, **inputs):
        """Run behaviour.mode_ask as the owner with this change: its element's rules ask him on the trusted surface."""
        problems = self.modes.ask_problems(act, inputs.get("mode"), inputs.get("capture"))
        if problems:
            raise ModeError(problems[0])
        if self.behaviours is None:
            raise ModeError(self.modes.say("not_offered", mode=inputs.get("mode") or "override", act=act))
        run = self.behaviours.run(OWNER, self.BEHAVIOUR, given={"act": act, **inputs})
        self.last_run = run
        if run.get("state") == "failed":
            raise ModeError(str(run.get("error") or "")[:300])
        return "asked" if run.get("state") == "waiting" else "saved"


def capabilities(modes=None):
    """mode.ask: a change the owner is asked about first (ASK_ACTS), made on his Approve with its rules checked again."""
    def need():
        if modes is None:
            raise CapabilityError("modes are not kept here")
        return modes

    def args(inputs):
        return inputs.get("act"), inputs.get("mode"), inputs.get("capture")

    def problems(inputs, element=None):
        if modes is None:
            return ["modes are not kept here"]
        return modes.ask_problems(*args(inputs))

    def run(ctx):
        try:
            done = need().apply_ask(*args(ctx.inputs))
        except ModeError as e:
            raise CapabilityError(str(e)) from None
        ctx.report("done", result=done)

    return [Capability("mode.ask", "Makes a capture mode change the owner approved on the trusted surface: a capture "
                       "the active mode does not list (copied into a new mode, or the matching one used), Unlock, "
                       "Delete or the override on (REQ-0046).", ASK_SCHEMA, run,
                       prepare=lambda ctx: problems(ctx.inputs),
                       asks=lambda inputs, element: need().ask_words(*args(inputs)),
                       before_ask=problems,
                       binds=lambda inputs, element: need().binds(*args(inputs)))]
