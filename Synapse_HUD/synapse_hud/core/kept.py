"""Kept items (REQ-0046), ported from Synapse_Overlay's settings_panel.py Kept items group
(docs/reference/overlay-buttons/capture-modes.md): Settings' live setting "kept", a row per service whose services
row has Keeps items on. No window code.

The kept items stay with the service that captured them; Synapse only calls its kept_list and kept_delete tools (as
the owner, through core/services.py) on threads of their own, checks each message against data/schemas/kept.v1.schema.json
and shows a reply that does not fit with the rule it broke, never acting on it. A service's row: its All line
(Refresh, Delete all, the last check's line), then each session newest first with Delete session, then its items with
Delete; every delete asks once on itself. After kept_delete the after-check's line says what is still there, and the
list is read again; a list that still has what it said it deleted is said as not done. Each line has a key, its own
identity (all, session:<id>, item:<id>): the page arms a Delete on that key, not on the line's place, and a click names
its line by its place, label, text and key as drawn, so a list that changed since cannot act on another line. The All
and session lines also carry seen, a digest of the item ids they would delete: the page arms on it too, so a reload
that changes those ids drops the arm, and a Delete whose seen is not the line's now is refused, so a second click never
deletes an item that came after the first. Before a session or All Delete is sent the list is read again, and one
whose ids are no longer those armed is not sent, so it never deletes an item the service kept after the list was drawn.
Deleting a mode never touches kept items. Every word is the setting record's (live_words).
"""
from __future__ import annotations

import hashlib
import json
import threading
from datetime import datetime, timezone
from pathlib import Path

from jsonschema import Draft202012Validator

from . import approvals
from .kinds import rule
from .permissions import OWNER

SCHEMA = json.loads((Path(__file__).resolve().parents[2] / "data" / "schemas" / "kept.v1.schema.json")
                    .read_text(encoding="utf-8"))
LIST_REPLY, DELETE_INPUTS, DELETE_REPLY = (Draft202012Validator({"$ref": f"#/$defs/{d}", "$defs": SCHEMA["$defs"]})
                                           for d in ("list_reply", "delete_inputs", "delete_reply"))
LABEL_MAX = 80


class KeptError(ValueError):
    pass


def fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def problem(validator, value):
    errors = sorted(validator.iter_errors(value), key=lambda e: list(map(str, e.absolute_path)))
    if not errors:
        return None
    where = "".join(f".{p}" for p in errors[0].absolute_path)
    return f"{where.lstrip('.') or 'reply'}: {rule(errors[0])}"


def _cut(text, most):
    text = str(text)
    return text if len(text) <= most else text[:most - 1] + "…"


def _stamp(item):
    try:
        return datetime.fromisoformat(item["time"].replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError, OverflowError, OSError):
        return 0.0


def _when(stamp):
    try:
        return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone().strftime("%d %b %H:%M")
    except (TypeError, ValueError, OverflowError, OSError, AttributeError):
        return str(stamp)[:40]


def sessions(items):
    """[(session id, its items oldest first)], the session kept last first."""
    by = {}
    for it in sorted(items, key=_stamp):
        by.setdefault(it["session"], []).append(it)
    return sorted(by.items(), key=lambda s: -_stamp(s[1][-1]))


def seen(items):
    """A digest of the item ids a session or All Delete covers, so a confirm acts only on the ids the owner armed."""
    ids = json.dumps(sorted(it["id"] for it in items), ensure_ascii=False)
    return hashlib.sha256(ids.encode("utf-8")).hexdigest()[:16]


def _matches(scope, ids, item):
    return scope == "all" or item["session" if scope == "session" else "id"] in ids


def _kept_before(item, when):
    """A kept item's time at or before when; one without a zone or not a date counts as before."""
    try:
        kept = datetime.fromisoformat(item["time"].replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return True
    return kept.tzinfo is None or kept <= when


class Kept:
    def __init__(self, store, services=None, spawn=None, now=None):
        self.store, self.services = store, services
        self.permissions = None  # core/permissions.py, set by the service: a tool's needs_approval asks the owner.
        self.state = {}  # service -> {"items": list or None, "status": {state, text} or None, "busy": bool}
        self.lock = threading.RLock()
        self.listeners = []  # callables run after a call finished (the window host's redraw)
        self.spawn = spawn or (lambda work: threading.Thread(target=work, daemon=True, name="kept").start())
        self.now = now or (lambda: datetime.now().astimezone().strftime("%H:%M"))

    def services_kept(self):
        """The services whose services row has Keeps items on, in the rows' order."""
        rows = [n for n in self.store.children("store.services") if n["kind"] == "service"]
        return [r["fields"]["name"] for r in rows if r["fields"].get("kept") is True]

    # The rows ---------------------------------------------------------------------------------------------------------

    def rows(self, setting):
        words = setting["fields"]["live_words"]
        names = self.services_kept()
        if not names:
            return [{"setting": setting["id"], "label": setting["fields"]["title"], "kind": "items", "items": [],
                     "help": words["none"]}]
        out = []
        for name in names:
            with self.lock:
                fresh = name not in self.state
                state = self.state.setdefault(name, {"items": None, "status": None, "busy": False})
            if fresh:  # First drawn: asked for its items now, as the overlay's cog asks on opening.
                self._start(name, self._fetch, name)
            out.append(self._row(setting, name, words))
        return out

    def lines(self, name, words):
        """[(line, (scope, id))] as the row shows them."""
        with self.lock:
            state = dict(self.state.get(name) or {"items": None, "status": None, "busy": False})
        items = state["items"]
        groups = sessions(items or [])
        said = (words["loading"] if state["busy"] else words["not_loaded"] if items is None else
                fill(words["count"], items=len(items), sessions=len(groups)))
        head = {"label": words["all"], "text": said, "key": "all",
                "acts": [{"id": "refresh", "label": words["refresh"], "icon": words["icon_refresh"]}]}
        if items:
            head["seen"] = seen(items)
            head["acts"].append({"id": "delete", "label": words["delete_all"], "icon": words["icon_delete"],
                                 "sure": True})
        if state["status"]:
            head["status"] = state["status"]
        out = [(head, ("all", None))]
        for sid, its in groups:
            modes = ", ".join(dict.fromkeys(it["mode"] for it in its))
            label = fill(words["session"], id=sid)
            if len(label) > LABEL_MAX:  # Its start and 8 hex of its hash, so two long ids never look the same.
                tail = "…#" + hashlib.sha256(sid.encode("utf-8")).hexdigest()[:8]
                label = label[:LABEL_MAX - len(tail)] + tail
            text = fill(words["session_text"], items=len(its), id=sid, modes=modes, start=_when(its[0]["time"]),
                        end=_when(its[-1]["time"]))
            out.append(({"label": label, "text": _cut(text, 300), "key": "session:" + sid, "seen": seen(its),
                         "acts": [{"id": "delete", "label": words["delete_session"], "icon": words["icon_delete"],
                                   "sure": True}]}, ("session", sid)))
            for it in its:
                label = it.get("label") or it.get("kind") or it["id"]
                text = fill(words["item_text"], kind=it.get("kind", "item"), mode=it["mode"], time=_when(it["time"]),
                            id=it["id"])
                out.append(({"label": _cut(label, LABEL_MAX), "text": _cut(text, 300), "key": "item:" + it["id"],
                             "acts": [{"id": "delete", "label": words["delete"], "icon": words["icon_delete"],
                                       "sure": True}]}, ("item", it["id"])))
        return out

    def _row(self, setting, name, words):
        return {"setting": setting["id"], "field": name, "label": _cut(name, LABEL_MAX), "kind": "items",
                "items": [line for line, _ in self.lines(name, words)]}

    # the owner's clicks --------------------------------------------------------------------------------------------------

    def apply(self, setting, message):
        words = setting["fields"]["live_words"]
        name = message.get("field")
        if message.get("op") != "run" or name not in self.services_kept():
            raise KeptError(words["list_changed"])
        lines = self.lines(name, words)
        row, label, text = message.get("row"), message.get("label"), message.get("text")
        if type(row) is not int or not 0 <= row < len(lines) or lines[row][0]["label"] != label \
                or lines[row][0].get("text", "") != text or lines[row][0]["key"] != message.get("key"):
            raise KeptError(words["list_changed"])
        with self.lock:
            if self.state[name]["busy"]:
                raise KeptError(fill(words["busy"], service=name))
        scope, ref = lines[row][1]
        act = message.get("act")
        if act == "refresh" and scope == "all":
            self._start(name, self._fetch, name)
            return "running"
        if act != "delete":
            raise KeptError(fill(words["not_offered"], act=str(act)[:40]))
        if lines[row][0].get("seen") != message.get("seen"):  # Its ids changed since he armed it: issue 295 item 11.
            raise KeptError(words["list_changed"])
        what = fill(words[f"what_{scope}"], id=ref or "")
        self._start(name, self._delete, name, scope, [] if scope == "all" else [ref], what, message.get("seen"))
        return "running"

    # Calls on threads of their own -------------------------------------------------------------------------------------

    def _start(self, name, target, *args):
        with self.lock:
            self.state.setdefault(name, {"items": None, "status": None, "busy": False})["busy"] = True

        def work():
            try:
                target(*args)
            except Exception as e:  # noqa: BLE001 - whatever went wrong is the line's status, never a crash.
                with self.lock:
                    self.state[name]["status"] = {"state": "failed", "text": _cut(f"{self.now()}: {e}", 300)}
            finally:
                with self.lock:
                    self.state[name]["busy"] = False
                for listener in list(self.listeners):
                    listener()
        self.spawn(work)

    def _call(self, name, tool, inputs):
        """The service's tool, as the owner; one that answers needs_approval asks him on the trusted surface first, as a
        button's does (core/approvals.py call_approved), and is not done unless he approves it."""
        if self.services is None:
            raise KeptError("no services are set up")
        try:
            reply, _ = approvals.call_approved(self.services, self.permissions, self.store, name, tool, inputs,
                                               owner=OWNER)
        except approvals.NotApproved as e:
            raise KeptError(approvals.say(self.store, "not_approved_because", reason=e)) from None
        if isinstance(reply, str):
            try:
                reply = json.loads(reply)
            except ValueError:
                raise KeptError(f"its {tool} reply is not JSON") from None
        return reply

    def _fetch(self, name):
        try:
            reply = self._call(name, "kept_list", {})
            why = problem(LIST_REPLY, reply)
            if why:
                raise KeptError(f"its kept_list reply does not fit kept.v1: {why}")
            ids = [i["id"] for i in reply["items"]]
            if len(set(ids)) != len(ids):
                raise KeptError("its kept_list reply uses an item id twice")
        except BaseException:
            with self.lock:
                self.state[name]["items"] = None  # Never act on a list it could not give.
            raise
        with self.lock:
            self.state[name]["items"] = reply["items"]

    def _delete(self, name, scope, ids, what, armed=None):
        inputs = {"scope": scope, "ids": ids}
        why = problem(DELETE_INPUTS, inputs)
        if why:
            raise KeptError(f"cannot send that: {why}")
        if scope != "item":  # The list read again first: the service may have kept more since it was drawn.
            self._fetch(name)
            with self.lock:
                now = [it for it in self.state[name]["items"] if _matches(scope, ids, it)]
            if seen(now) != armed:
                raise KeptError(self._words()["list_changed"])
        sent = datetime.now(timezone.utc)
        reply = self._call(name, "kept_delete", inputs)
        why = problem(DELETE_REPLY, reply)
        if why:
            raise KeptError(f"its kept_delete reply does not fit kept.v1: {why}")
        deleted, remaining = reply["deleted"], reply["remaining"]
        words = self._words()
        if not reply["checked"]:
            state, said = "failed", fill(words["unchecked"], n=deleted, what=what)
        elif remaining:
            state, said = "failed", fill(words["remaining"], n=deleted, what=what, left=remaining)
        else:
            state, said = "done", fill(words["none_left"], n=deleted, what=what)
        if reply.get("detail"):
            said += f". {reply['detail']}"
        try:
            self._fetch(name)
        except Exception as e:  # noqa: BLE001 - the delete's own line stays; the list is not known.
            state, said = "failed", f"{said}. {fill(words['relist_failed'], reason=e)}"
        else:
            with self.lock:
                left = sum(1 for it in self.state[name]["items"] or []
                           if _matches(scope, ids, it) and _kept_before(it, sent))
            if state == "done" and left:
                state, said = "failed", fill(words["disagrees"], left=left, n=deleted, what=what)
        with self.lock:
            self.state[name]["status"] = {"state": state, "text": _cut(f"{self.now()}: {said}", 300)}

    def _words(self):
        node = next((s for s in self.store.nodes("setting") if s["fields"].get("live") == "kept"), None)
        return node["fields"]["live_words"] if node else {}
