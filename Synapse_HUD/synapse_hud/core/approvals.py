"""Approval modes, their standing warnings, the Approvals settings and a service tool's needs_approval round trip
(Synapse_Overlay approvals.py, settings.py and hub.py; docs/reference/overlay-buttons/approvals.md). No window code.

Every word, the warning's template and look, and the cuts are the config record config.approvals (data); how long
asks wait and grants last are the permission defaults' ask_timeout_s and grant_lapse_s (core/permissions.py).

Approval modes. Each caller is ask (the default) or bypass, kept in the sealed store.approvals across restarts
(Permissions.set_approval_mode). Only the owner sets bypass: from Settings' Approvals group (ApprovalsPage), where Bypass
is itself an ask on the trusted surface (behaviour.approval_bypass runs approvals.mode as the owner; config.approvals'
rules ask him; his Approve resumes it), or by approving an agent's approval_mode_request (service/tools.py). Ask applies
at once. While a caller is in bypass its standing warning (Warnings: a dock copied from the warning template, kept above
every other window) shows; the owner closing it with its x puts that caller back to ask. At start every caller stored as
bypass gets its warning again. A change the owner makes, or a warning closed, tells the caller with an approval_mode event
{mode, since, by}. As Synapse_Overlay's, bypass is only a mode the client reads (approval_mode_get, the approval_mode
event): it lets none of its asks through, permission asks and setup requests included, never answers a service ask
(approval_ask, needs_approval) and never sets bypass (owner_says).

The needs_approval round trip (call_approved): a service's tool, called for a button (tool.run) or a kept item's
delete, that answers {status: needs_approval, what, approval: {tool, inputs_sha256}} names the tool called and a
64-digit digest, else the call fails in config.approvals' words. The owner is asked on the trusted surface, bound to the
approval's own tool and digest (a tool may digest more than its inputs) and the service's name; on Approve the tool is
called again with its inputs and the grant, which must fit its input schema; answering needs_approval again fails.
Refused or lapsed, the call ends not approved. The service redeems the grant with grant_redeem under a token of the
same name. The service's words show only on the trusted surface, never in a run's events (services.py: nothing a
service sends reaches a run but what its tool's output schema declares).
"""
from __future__ import annotations

import hashlib
import json
import re
import threading

from .capabilities import Capability, CapabilityError
from .permissions import OWNER, MODES, NotAllowed
from .store import StoreError
from .tree import Tree

CONFIG = "config.approvals"
SHA256 = re.compile(r"^[0-9a-f]{64}$")
MODE_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["caller", "mode"],
               "properties": {"caller": {"type": "string", "minLength": 1, "maxLength": 140},
                              "mode": {"enum": list(MODES)}}}


class NeedsApproval(Exception):
    """A service's tool answered needs_approval: what (its words) and the approval's tool and inputs_sha256."""

    def __init__(self, what, tool, inputs_sha256):
        super().__init__("needs approval")
        self.what, self.tool, self.inputs_sha256 = what, tool, inputs_sha256


class NotApproved(Exception):
    """the owner did not approve it (his Refuse, or the ask lapsed): the reason in config.approvals' words."""


def config(store):
    node = store.get(CONFIG)
    if node is None:
        raise CapabilityError(f"there is no {CONFIG}")
    return node["fields"]


def fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def say(store, key, **values):
    return fill(config(store)["words"][key], **values)


def cut(text, most):
    text = str(text)
    return text if len(text) <= most else text[:most - 1] + "…"


def reason_words(store, reason):
    """A service ask's end reason (denied, expired) in config.approvals' words."""
    words = config(store)["words"]
    return words.get(f"reason_{reason}") or words["not_approved"]


def needs_approval(reply, tool, words):
    """The reply as a dict when it waits for the owner's approval (Synapse_Overlay hub.needs_approval), else None. A reply
    that says so but does not say what for, or whose approval does not name the tool called and a 64-digit digest, is a
    CapabilityError in words (config.approvals' words; a callable giving them, read only then)."""
    if isinstance(reply, str):
        try:
            reply = json.loads(reply)
        except ValueError:
            return None
    if not (isinstance(reply, dict) and reply.get("status") == "needs_approval"):
        return None
    words = words() if callable(words) else words
    if not reply.get("what"):
        raise CapabilityError(words["no_what"])
    approval = reply.get("approval")
    if not (isinstance(approval, dict) and approval.get("tool") == tool
            and isinstance(approval.get("inputs_sha256"), str) and SHA256.fullmatch(approval["inputs_sha256"])):
        raise CapabilityError(fill(words["bad_approval"], tool=tool))
    return reply


def call_approved(services, permissions, store, service, tool, inputs, owner=None, waiting=None, running=None):
    """services.call with the needs_approval round trip: (result, approved). waiting(ask_id) is called once the ask is
    up, running() before the second call. Raises NotApproved when the owner did not approve it."""
    try:
        return services.call(service, tool, inputs, owner=owner), False
    except NeedsApproval as e:
        need = e
    cfg = config(store)
    words, most = cfg["words"], cfg["limits"]
    if permissions is None:
        raise CapabilityError(words["cannot_ask"])
    record = next(iter(services.records(service) or []), None)
    asked = permissions.ask_service(service, need.tool, need.inputs_sha256,
                                    {"what": cut(need.what, most["what_max"]),
                                     "where": fill(words["service_where"], service=service, tool=need.tool)},
                                    node_id=record["id"] if record else CONFIG)
    if waiting is not None:
        waiting(asked["ask_id"])
    grant, reason = permissions.wait_answer(asked["ask_id"])
    if grant is None:
        raise NotApproved(reason_words(store, reason))
    from .services import input_problems  # Here: services.py imports this module for NeedsApproval.
    granted = {**inputs, "grant": grant}
    if input_problems(services.view(service, tool, owner=owner), granted):
        raise CapabilityError(fill(words["cannot_take"], tool=tool))
    if running is not None:
        running()
    try:
        return services.call(service, tool, granted, owner=owner), True
    except NeedsApproval:
        raise CapabilityError(words["still_needs"]) from None


# The standing bypass warnings -----------------------------------------------------------------------------------------

class Warnings:
    """A dock per caller in bypass, copied from config.approvals' warning template with {caller} filled in, opened in
    the view while bypass is on (kept above every other window by the template's keep_above), removed when it goes."""

    def __init__(self, store, permissions, view):
        self.store, self.permissions, self.view = store, permissions, view
        self.tree = Tree(store)
        self.lock = threading.Lock()  # One sync at a time: two would both make the same warning.

    def dock_id(self, caller):
        prefix = config(self.store)["warning"]["id_prefix"]
        return f"{prefix}.{hashlib.sha256(caller.encode('utf-8')).hexdigest()[:16]}"

    def caller_of(self, dock_id):
        """The caller in bypass whose warning dock_id is, or None."""
        return next((c for c in self.permissions.standing_warnings() if self.dock_id(c) == dock_id), None)

    def shown(self):
        """{dock id: caller} for each caller in bypass."""
        return {self.dock_id(c): c for c in self.permissions.standing_warnings()}

    def sync(self):
        """Every caller in bypass has its warning made and open; every other warning dock is removed."""
        with self.lock:
            self._sync()

    def _sync(self):
        warning = config(self.store)["warning"]
        want = self.shown()
        for node in self.store.children(None):
            if node["id"].startswith(warning["id_prefix"] + ".") and node["id"] not in want:
                self.view.close(node["id"])
                self._remove(node["id"])
        taken = set()  # Where the warnings still shown sit: a new one takes the first step none of them is on.
        for dock_id in want:
            node = self.store.get(dock_id)
            if node is not None:
                taken.add((node["settings"].get("placement") or {}).get("offset_y", 0))
        for dock_id, caller in sorted(want.items(), key=lambda kv: kv[1]):
            if self.store.get(dock_id) is None:
                self._make(dock_id, caller, warning, taken)
            if not self.view.is_open(dock_id):
                self.view.open(dock_id, beside=dock_id)

    def _make(self, dock_id, caller, warning, taken):
        with self.store.tx():
            self.tree.create_from_template(warning["template"], dock_id, None, "synapse",
                                           label=fill(warning["label"], caller=caller))
            for node in self.tree.subtree(dock_id):
                fields = _filled(node["fields"], caller)
                settings = node["settings"]
                if node["id"] == dock_id:  # Each further warning a free step lower, so none hides another.
                    place = dict((settings.get("placement") or {}))
                    y = free_step(place.get("offset_y", 0), taken, warning["step_y"])
                    taken.add(y)
                    place["offset_y"] = y
                    settings = {**settings, "placement": place}
                if fields != node["fields"] or settings != node["settings"]:
                    self.store.update(node["id"], {"fields": fields, "settings": settings}, node["revision"])

    def _remove(self, dock_id):
        for node in reversed(self.tree.subtree(dock_id)):
            try:
                self.store.delete(node["id"], node["revision"])
            except StoreError:
                pass  # Gone already, or changed: the next sync tries again.


def free_step(y, taken, step):
    """The first of y, y + step, y + 2 step ... that no shown warning sits on; with step 0 (warnings stacked), y."""
    while step and y in taken:
        y += step
    return y


def _filled(value, caller):
    if isinstance(value, str):
        return value.replace("{caller}", caller)
    if isinstance(value, dict):
        return {k: _filled(v, caller) for k, v in value.items()}
    if isinstance(value, list):
        return [_filled(v, caller) for v in value]
    return value


# Settings, Approvals --------------------------------------------------------------------------------------------------

class ApprovalsPage:
    """The settings registry's live setting "approvals" (Synapse_Overlay settings_panel.py _approval_rows): one Ask or
    Bypass choice per client (every principal with a live token but the owner, plus any caller with a stored mode), those
    in bypass first, then by name. Ask applies at once; Bypass runs behaviour.approval_bypass as the owner, so the trusted
    surface asks him first."""

    BEHAVIOUR = "behaviour.approval_bypass"

    def __init__(self, store, permissions, behaviours=None):
        self.store, self.permissions, self.behaviours = store, permissions, behaviours

    def callers(self):
        from synapse_hud.service.tokens import caller_of  # Here: service imports core, never the other way at load.
        live = {caller_of(p) for p in self.store.children("store.principals") if p["kind"] == "principal"
                and not p["fields"].get("revoked") and p["fields"].get("token_sha256")}
        stored = self.permissions.approval_callers()
        names = (live | set(stored)) - {OWNER}
        return sorted(names, key=lambda c: (self.permissions.approval_mode(c) != "bypass", c.casefold(), c))

    def rows(self, setting):
        f, words = setting["fields"], setting["fields"]["live_words"]
        callers = self.callers()
        if not callers:
            return [{"setting": setting["id"], "label": f["title"], "kind": "items", "items": [],
                     "help": fill(words["none"], help=words["help"])}]
        options = [{"id": m, "label": words[m]} for m in MODES]
        rows = [{"setting": setting["id"], "field": c, "kind": "choice", "label": cut(c, 80),
                 "value": self.permissions.approval_mode(c), "options": [dict(o) for o in options]} for c in callers]
        rows[0]["help"] = words["help"]
        return rows

    def apply(self, setting, message):
        words = setting["fields"]["live_words"]
        caller, mode = message.get("field"), message.get("value")
        if message.get("op") != "set" or caller not in self.callers():
            raise ValueError(words["list_changed"])
        if mode not in MODES:
            raise ValueError(fill(words["one_of"], modes=", ".join(MODES)))
        if mode == "ask":
            self.permissions.set_approval_mode(caller, mode, OWNER)
            return "saved"
        if self.permissions.approval_mode(caller) == "bypass":  # Written again by nobody: his x after this read
            return "saved"  # stands, as approval_mode_request's; bypass is written only after his Approve.
        if self.behaviours is None:
            raise ValueError(words["cannot_ask"])
        run = self.behaviours.run(OWNER, self.BEHAVIOUR, given={"caller": caller, "mode": "bypass"})
        if run.get("state") == "failed":
            raise ValueError(str(run.get("error") or "")[:300])
        return "asked" if run.get("state") == "waiting" else "saved"


# The capability the owner's Bypass runs ---------------------------------------------------------------------------------

def capabilities():
    """approvals.mode: sets a caller's approval mode for the owner, after his Approve on the trusted surface; refused for
    anyone else and for a run his Approve did not let through (a rule's allow never sets bypass). Only the approvals
    kind (config.approvals) may use it; its words are that record's."""
    def check(inputs, element=None):
        caller = inputs.get("caller")
        try:
            from .permissions import _check
            _check(caller, None)
        except NotAllowed as e:
            return [str(e)]
        if caller == OWNER:
            return ["the owner is never asked, so has no approval mode"]
        return []

    def run(ctx):
        permissions = ctx.behaviours.permissions
        approved = (ctx.behaviours.runs.get(ctx.run_id) or {}).get("via") == "grant"
        if ctx.caller != OWNER or not approved:
            raise CapabilityError("only the owner's Approve on the trusted surface sets an approval mode here")
        try:
            permissions.set_approval_mode(ctx.inputs["caller"], ctx.inputs["mode"], OWNER)
        except (NotAllowed, StoreError) as e:
            raise CapabilityError(str(e)[:300]) from None
        ctx.report("done", result={"caller": ctx.inputs["caller"],
                                   **permissions.approval_mode_info(ctx.inputs["caller"])})

    def words(inputs, element):
        said = ((element or {}).get("fields") or {}).get("words") or {}
        if not said.get("bypass_ask"):
            return None
        return {"what": fill(said["bypass_ask"], caller=inputs.get("caller")), "where": said.get("bypass_where", "")}

    return [Capability("approvals.mode", "Sets a client's approval mode for the owner once he approves it on the trusted "
                       "surface (Settings, Approvals: Bypass asks him first).", MODE_SCHEMA, run,
                       prepare=lambda ctx: check(ctx.inputs), asks=words, before_ask=check,
                       binds=lambda inputs, element: [inputs.get("caller"), inputs.get("mode")])]


# Wiring ---------------------------------------------------------------------------------------------------------------

class Approvals:
    """What the service runs for approvals: the warnings kept in step with the modes, the approval_mode event to a
    client when the owner changes its mode (or its warning goes), and the ask event when a service's own ask ends."""

    def __init__(self, store, permissions, behaviours):
        self.store, self.permissions, self.behaviours = store, permissions, behaviours
        self.warnings = Warnings(store, permissions, behaviours.view)
        self.page = ApprovalsPage(store, permissions, behaviours)
        self.listeners = []  # Called after a mode changed (the window host's redraw).
        permissions.mode_listeners.append(self._mode_changed)
        permissions.ask_listeners.append(self._ask_ended)

    def start(self):
        """At service start: each caller stored as bypass gets its standing warning again."""
        self.warnings.sync()

    def warning_closed(self, dock_id, by=OWNER):
        """the owner closed a warning with its x (or the host lost it: by "lost"): its caller goes back to ask. Returns
        the caller, or None when dock_id is no warning."""
        caller = self.warnings.caller_of(dock_id)
        if caller is None:
            return None
        self.permissions.warning_closed(caller, by)
        return caller

    def _mode_changed(self, caller, mode, since, by, quiet):
        if not quiet:
            self.behaviours.events.post(caller, {"type": "approval_mode", "mode": mode, "since": since,
                                                 "by": "lost" if by == "lost" else "owner"})
        self.warnings.sync()
        for listener in list(self.listeners):
            listener()

    def _ask_ended(self, asked_by, ask_id, status, reason):
        event = {"type": "ask", "ask_id": ask_id, "status": status}
        if reason:
            event["reason"] = reason_words(self.store, reason)
        self.behaviours.events.post(asked_by, event)
