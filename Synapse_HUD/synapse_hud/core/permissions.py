"""Permissions, asks, grants and approval modes (ARC-0005, REQ-0008, BRN-0009), on the store; no window code.

Rules are data: each node's `permissions` list holds {who, what, answer} records shaped by the permission kind, and
the rules every node starts from sit on the permission defaults node (BASE, data/seed/stores/permissions.json).

Answering who may do what on a node: the rules on BASE and then on each node from the top down to the node are read.
BASE's answer (deny when none of its rules match, or when BASE is missing) is where every node starts. On one node, the most specific rule that matches the caller and the action wins (an exact 'what' over a wildcard over
'*', then an exact 'who' over a wildcard over 'everyone'; a tie goes to the stricter answer), so the defaults can ask by
default and still let some actions through at once. Down the tree the strictest answer so far stands (deny over ask
over allow): a child can tighten what it inherits but never loosen it, and a moved node gets no more than its new
parent allows. A rule below can never turn BASE's deny into ask or allow.

Ask: request() opens an ask for the owner, who answers on the trusted surface (IMP-0010). approve() takes only the owner's
answer and returns a grant once: a random token of which only the SHA-256 is kept, bound to the caller, the action, the
node as it was when asked (its id and the SHA-256 of its record, so after a move, an edit or with another node under
the same id it no longer fits) and the canonical-JSON SHA-256 of the inputs, lapsing after grant_lapse_s (5 minutes by
default, on a monotonic clock so a change to the PC's time cannot stretch it) and spent by its first matching use. A
call that does not match (another caller, action, node or inputs) is refused and does not spend it. Asks end
unanswered after ask_timeout_s. Both times are settings read from BASE only, so no subtree can stretch them.

A call that touches several nodes (request_all: a move's node and its new parent, a deleted subtree, what a render
draws) gets one ask per (action, node) that answers ask, in turn, never one ask standing for them all (issue 280):
each ask names its own action and node on the trusted surface and covers them plus what the grant it was opened with
already covered. A node's asking actions share one ask only when the ask's own words ({what}) say what the call does
in place of the line naming one action. A grant lets the call through only when what it covers is exactly what asks
now; when it covers part of it, it is spent into the next ask, so the owner's last Approve covers everything he was asked
about and nothing he was not. A grant from such a chain lapses no later than the first Approve's would have.

Approval modes, per caller: ask (the default) or bypass, in which an ask answer is allowed without asking (deny still
denies). Only the owner sets bypass; while it is on, standing_warnings() lists it, and closing the warning
(warning_closed) puts it back to ask. A request made with owner_says (setting bypass itself) is never let through by
bypass or by a rule's allow: only the owner's Approve answers it. The modes, with since when, are kept in the sealed
store.approvals (MODES_STATE), so they and their warnings come back after a restart; mode_listeners hear each change.

Service asks (Synapse_Overlay approvals.py, docs/reference/overlay-buttons/approvals.md): a service asking the owner to
approve one call of one of its own tools (approval_ask), or a button's or kept item's tool that answered needs_approval
(core/approvals.py). ask_service() puts one on the same trusted surface, bound to the service's name, the tool and the
inputs_sha256 the service gave; Approve gives a service grant (only its SHA-256 kept, apart from the permission grants),
handed once to whoever waits on the ask (ask_wait for the asking caller, wait_answer for a button's run), lapsing
after grant_lapse_s, and spent once by grant_redeem from the principal of that name with that tool and digest; a
mismatched redeem spends nothing. An ended service ask is kept for ask_wait until a grant from it would have lapsed.
Asks and grants live in memory: a restart ends pending asks and lapses every grant.
"""
from __future__ import annotations

import fnmatch
import hashlib
import re
import secrets
import threading
import time
from typing import NamedTuple

from .store import NotFound, StaleRevision, StoreError, content_hash, dumps
from .tree import Tree

BASE = "store.permissions"
OWNER = "owner"
STRICTNESS = {"allow": 0, "ask": 1, "deny": 2}
CALLER = re.compile(r"^(owner|(agent|provider|screen):[A-Za-z0-9][A-Za-z0-9._-]{0,127})$")
ACTION = re.compile(r"^(action|tool|capability):[a-z][a-z0-9_.]{0,63}$")
MODES = ("ask", "bypass")
MODES_STORE, MODES_STATE = "store.approvals", "state.approval_modes"  # Where the approval modes are kept.
SERVICE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")  # A service's name: a principal's, or a service record's.
TOOL = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$")  # A tool name (Synapse_Overlay approvals.TOOL).
SHA256 = re.compile(r"^[0-9a-f]{64}$")
GRANT = re.compile(r"^[A-Za-z0-9_-]{16,128}$")  # What a grant looks like; anything else is refused unrepeated.


class NotAllowed(StoreError):
    pass


class Decision(NamedTuple):
    answer: str  # allow, ask or deny
    source: str | None  # the node whose rule decided it; None when no rule matched
    rule: dict | None
    via: str | None = None  # "grant" or "bypass" when an ask answer was let through
    ask_id: str | None = None  # the ask opened for the owner, when answer is ask
    action: str | None = None  # request_all: the action and node this answer is for (an ask: the one it names)
    node_id: str | None = None
    passed: frozenset = frozenset()  # request_all: the nodes whose ask this allow let through (by grant or bypass)


def inputs_sha256(inputs):
    """The digest a grant is bound to: SHA-256 of the canonical JSON of the inputs (sorted keys, compact, UTF-8)."""
    return hashlib.sha256(dumps(inputs).encode("utf-8")).hexdigest()


def _sha(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _specificity(pattern, broadest):
    if pattern == broadest:
        return (0, 0)
    if "*" in pattern:
        return (1, len(pattern.replace("*", "")))
    return (2, len(pattern))


def _matches(rule, caller, action):
    who_ok = rule["who"] == "everyone" or fnmatch.fnmatchcase(caller, rule["who"])
    return who_ok and fnmatch.fnmatchcase(action, rule["what"])


def _node_rule(rules, caller, action):
    """The rule that decides on one node: the most specific match, a tie going to the stricter answer."""
    found = [r for r in rules if _matches(r, caller, action)]
    if not found:
        return None
    return max(found, key=lambda r: (_specificity(r["what"], "*"), _specificity(r["who"], "everyone"),
                                     STRICTNESS[r["answer"]]))


class Permissions:
    def __init__(self, store, clock=time.monotonic, token=lambda: secrets.token_urlsafe(32), wall=time.time):
        self.store, self.tree, self.clock, self.token, self.wall = store, Tree(store), clock, token, wall
        self.lock = threading.Lock()
        self.answered = threading.Condition(self.lock)  # Notified when a service ask ends.
        # ask_id -> {caller, action, node_id, node_sha256, inputs_sha256, covers, expires}; covers: the
        # (action, node_id, node_sha256) its Approve lets through, the ask's own node's among them. A service ask
        # (ask_service) has service, tool, inputs_sha256, asked_by and words instead of covers.
        self.asks = {}
        self.grants = {}  # SHA-256 of the token -> {caller, inputs_sha256, covers, expires}
        self.service_grants = {}  # SHA-256 of the token -> {service, tool, inputs_sha256, expires}
        # A service ask that ended: ask_id -> {asked_by, status, reason, grant: (token, expires) until handed over,
        # keep: until when ask_wait can still read it}
        self.ended = {}
        self.told = []  # (asked_by, ask_id, status, reason) to tell ask_listeners once the lock is let go
        self.ask_listeners = []  # Called with (asked_by, ask_id, status, reason) when an approval_ask ends.
        self.modes = {}  # caller -> "bypass" (absent: ask)
        self.since = {}  # caller -> when its mode was last set (the PC's clock), for every caller ever set
        self.mode_lock = threading.RLock()  # One mode change at a time, its store write included.
        self.mode_listeners = []  # Called with (caller, mode, since, by) after a caller's mode changed.
        self._load_modes()

    # Answers.

    def resolve(self, caller, action, node_id):
        """What the rules answer for caller doing action on node_id, and which node's rule decided it."""
        _check(caller, action)
        nodes = [n for n in self.tree.path(node_id) if n["id"] != BASE]
        base = self.store.get(BASE)
        rule = _node_rule(base["permissions"], caller, action) if base is not None else None
        if rule is None:
            return Decision("deny", None, None)  # Nothing below may loosen the defaults' deny.
        decision = Decision(rule["answer"], BASE, dict(rule))
        for node in nodes:
            rule = _node_rule(node["permissions"], caller, action)
            if rule is not None and STRICTNESS[rule["answer"]] > STRICTNESS[decision.answer]:
                decision = Decision(rule["answer"], node["id"], dict(rule))
        return decision

    def request(self, caller, action, node_id, inputs, grant=None, words=None, owner_says=False):
        """Whether caller may do action on node_id with these inputs now. An ask answer is let through by a matching
        grant (spending it) or by the caller's bypass mode; otherwise it opens an ask for the owner (Decision.ask_id).
        words: what the ask says on the trusted surface in place of its own lines ({"what", "where"}: a Disable says
        what Synapse will do), kept with the ask. owner_says: only his Approve lets it through (a rule's allow asks,
        bypass does not count)."""
        return self.request_all(caller, [action], [node_id], inputs, grant=grant, words=words,
                                owner_says=owner_says)

    def request_all(self, caller, actions, nodes, inputs, grant=None, words=None, owner_says=False):
        """request() for a call that does each of actions on each of nodes: the strictest answer stands (the first
        such pair names it). When that is ask, every node that asks needs the owner's Approve: a grant lets the call
        through only if it covers exactly the asking (action, node) pairs as they are now; otherwise the first pair
        it does not cover gets its own ask (the grant, if it covered part of them, spent into it, and the new grant
        lapsing no later than it would have)."""
        pairs = [(a, n) for a in dict.fromkeys(actions) for n in dict.fromkeys(nodes)]
        resolved = [(a, n, self.resolve(caller, a, n)) for a, n in pairs]
        if owner_says:  # Setting bypass: a rule's allow still asks him; only his Approve counts.
            resolved = [(a, n, d._replace(answer="ask") if d.answer == "allow" else d) for a, n, d in resolved]
        worst = max(STRICTNESS[d.answer] for _, _, d in resolved)
        action, node_id, decision = next(r for r in resolved if STRICTNESS[r[2].answer] == worst)
        if decision.answer != "ask":
            return decision._replace(action=action, node_id=node_id)
        asking = {}  # node id -> its asking actions, the nodes in the call's order
        for a, n, d in resolved:
            if d.answer == "ask":
                asking.setdefault(n, []).append(a)
        # Read before the lock: the store is never read under it, as a delete holds the store's lock, then takes this.
        hashes = {n: content_hash(self.store.get(n)) for n in asking}
        # One ask each, in the call's order. The trusted surface names one action ({action}), so a node's asking
        # actions share an ask only when the ask's own words say what the call does in that line's place.
        share = bool(words and words.get("what"))
        groups = [g for n, acts in asking.items()
                  for g in ([[(a, n, hashes[n]) for a in acts]] if share else [[(a, n, hashes[n])] for a in acts])]
        wanted = frozenset(p for g in groups for p in g)
        digest, timeout = inputs_sha256(inputs), self._setting("ask_timeout_s")
        with self.lock:
            self._expire()
            key = _sha(grant) if isinstance(grant, str) else None
            held = self.grants.get(key) if key else None
            if held is not None and not (held["caller"] == caller and held["inputs_sha256"] == digest
                                         and held["covers"] <= wanted):
                held = None  # A mismatched call does not spend it.
            if held is not None and held["covers"] == wanted:
                del self.grants[key]
                return decision._replace(answer="allow", via="grant", action=action, node_id=node_id,
                                         passed=frozenset(asking))
            if self.modes.get(caller) == "bypass" and not owner_says:
                return decision._replace(answer="allow", via="bypass", action=action, node_id=node_id,
                                         passed=frozenset(asking))
            carried, lapses = frozenset(), {}
            if held is not None:
                del self.grants[key]  # Spent into the next ask: that ask's Approve covers both.
                # The grant it gives lapses no later than this one would have: no Approve outlives grant_lapse_s.
                carried, lapses = held["covers"], {"lapses": held["expires"]}
            group = next(g for g in groups if not set(g) <= carried)
            action, node_id = group[0][0], group[0][1]
            ask_id = "ask-" + secrets.token_hex(8)
            self.asks[ask_id] = {"caller": caller, "action": action, "node_id": node_id,
                                 "node_sha256": hashes[node_id], "inputs_sha256": digest,
                                 "covers": carried | frozenset(group), **lapses,
                                 "expires": self.clock() + timeout, **({"words": dict(words)} if words else {})}
        decision = next(d for a, n, d in resolved if (a, n) == (action, node_id))
        return decision._replace(ask_id=ask_id, action=action, node_id=node_id)

    def pending(self):
        """The asks waiting for the owner, for the trusted surface: {ask_id: {caller, action, node_id, ...}}."""
        with self.lock:
            self._expire()
            out = {k: dict(v) for k, v in self.asks.items()}
        self._flush()
        return out

    # Service asks (approval_ask, a tool's needs_approval).

    def ask_service(self, service, tool, inputs_digest, words, timeout_s=None, asked_by=None, node_id=BASE):
        """Ask the owner on the trusted surface to approve one call of service's tool with the inputs whose canonical
        SHA-256 is inputs_digest; words: {what, where}, what the ask says. asked_by: the caller that may wait on it
        with ask_wait and hear its end (approval_ask's caller), or None for a run waiting with wait_answer. Returns
        {ask_id, expires_in_s}."""
        if not isinstance(service, str) or not SERVICE.fullmatch(service):
            raise NotAllowed("service is a name of letters, digits, '.', '_' or '-'")
        if not isinstance(tool, str) or not TOOL.fullmatch(tool):
            raise NotAllowed("tool must be a tool name (letters, digits, '_', '.' or '-', up to 100)")
        if not isinstance(inputs_digest, str) or not SHA256.fullmatch(inputs_digest):
            raise NotAllowed("inputs_sha256 must be 64 lower-case hex digits")
        if asked_by is not None:
            _check(asked_by, None)
        timeout = self._setting("ask_timeout_s") if timeout_s is None else timeout_s
        lapse = self._setting("grant_lapse_s")  # Read before the lock, as in request().
        with self.lock:
            self._expire()
            ask_id = "ask-" + secrets.token_hex(8)
            self.asks[ask_id] = {"caller": asked_by or f"service:{service}", "action": f"tool:{tool}",
                                 "node_id": node_id, "service": service, "tool": tool, "inputs_sha256": inputs_digest,
                                 "asked_by": asked_by, "words": dict(words), "lapse": lapse,
                                 "expires": self.clock() + timeout}
        self._flush()
        return {"ask_id": ask_id, "expires_in_s": timeout}

    def ask_wait(self, caller, ask_id, timeout_s):
        """The caller's own service ask, waiting up to timeout_s while it is pending: {ask_id, status (pending,
        approved or cancelled), reason (why it was cancelled: denied or expired), grant and grant_expires_in_s (when
        approved, the first reply only)}. Anyone else's ask, or none, is NotFound."""
        deadline = time.monotonic() + timeout_s
        with self.lock:
            while True:
                self._expire()
                entry, ended = self.asks.get(ask_id), self.ended.get(ask_id)
                if caller is None or (entry or ended or {}).get("asked_by") != caller:
                    raise NotFound(ask_id)
                left = deadline - time.monotonic()
                if ended is not None or left <= 0:
                    break
                self.answered.wait(min(left, 1.0))
            out = self._told_reply(ask_id, ended)
        self._flush()
        return out

    def wait_answer(self, ask_id):
        """For the run that opened a service ask (asked_by None): wait until the owner answers or it lapses, then
        (grant, None) once on Approve, else (None, the reason: denied or expired)."""
        with self.lock:
            while True:
                self._expire()
                ended = self.ended.get(ask_id)
                if ended is not None or ask_id not in self.asks:
                    break
                self.answered.wait(1.0)
            out = self._told_reply(ask_id, ended)
        self._flush()
        return (out["grant"], None) if out.get("grant") else (None, out.get("reason") or "expired")

    def _told_reply(self, ask_id, ended):
        out = {"ask_id": ask_id, "status": ended["status"] if ended else "pending"}
        if ended and ended["reason"]:
            out["reason"] = ended["reason"]
        if ended and ended["grant"]:
            grant, expires = ended["grant"]
            ended["grant"] = None  # Handed over once.
            out.update(grant=grant, grant_expires_in_s=max(0, round(expires - self.clock(), 3)))
        return out

    def redeem(self, caller, grant, tool, inputs_digest):
        """Spend a service grant on caller's own call of tool with these inputs: {granted: true} once, for the
        principal whose name the grant was issued to, before it lapses. Anything else is {granted: false} and spends
        nothing. A grant that does not look like one is refused without being repeated."""
        if not isinstance(grant, str) or not GRANT.fullmatch(grant):
            raise NotAllowed("grant: not a grant")
        if not isinstance(tool, str) or not TOOL.fullmatch(tool):
            raise NotAllowed("tool must be a tool name")
        if not isinstance(inputs_digest, str) or not SHA256.fullmatch(inputs_digest):
            raise NotAllowed("inputs_sha256 must be 64 lower-case hex digits")
        _check(caller, None)
        name = caller.partition(":")[2]
        with self.lock:
            self._expire()
            key = _sha(grant)
            held = self.service_grants.get(key)
            granted = (held is not None and caller != OWNER and not caller.startswith("screen:")
                       and held["service"] == name and held["tool"] == tool and held["inputs_sha256"] == inputs_digest)
            if granted:
                del self.service_grants[key]
        self._flush()
        return {"granted": granted}

    # the owner's answers, from the trusted surface.

    def approve(self, ask_id, by):
        """the owner approves an ask: returns the grant token, this once. Nothing else ever returns or keeps it. A service
        ask's grant is held for whoever waits on it (ask_wait or wait_answer) and handed over there once."""
        if by != OWNER:
            raise NotAllowed("only the owner answers an ask")
        lapse = self._setting("grant_lapse_s")  # Read before the lock, as in request().
        with self.lock:
            self._expire()
            ask = self.asks.pop(ask_id, None)
            if ask is None:
                raise NotFound(f"no pending ask {ask_id!r}")
            token = self.token()
            expires = min(self.clock() + lapse, ask.get("lapses", float("inf")))
            if "service" in ask:
                self.service_grants[_sha(token)] = {"service": ask["service"], "tool": ask["tool"],
                                                    "inputs_sha256": ask["inputs_sha256"], "expires": expires}
                self._end(ask_id, ask, "approved", None, grant=(token, expires))
            else:
                self.grants[_sha(token)] = {"caller": ask["caller"], "inputs_sha256": ask["inputs_sha256"],
                                            "covers": ask["covers"], "expires": expires}
        self._flush()
        return token

    def refuse(self, ask_id, by):
        """the owner denies or closes an ask."""
        if by != OWNER:
            raise NotAllowed("only the owner answers an ask")
        with self.lock:
            ask = self.asks.pop(ask_id, None)
            if ask is None:
                raise NotFound(f"no pending ask {ask_id!r}")
            if "service" in ask:
                self._end(ask_id, ask, "cancelled", "denied")
        self._flush()

    # Approval modes.

    def approval_mode(self, caller):
        with self.lock:
            return self.modes.get(caller, "ask")

    def approval_mode_info(self, caller):
        """{mode, since}: since is null for a caller whose mode was never set."""
        with self.lock:
            return {"mode": self.modes.get(caller, "ask"), "since": self.since.get(caller)}

    def approval_callers(self):
        """Every caller with a stored mode: {caller: {mode, since}}."""
        with self.lock:
            return {c: {"mode": self.modes.get(c, "ask"), "since": s} for c, s in self.since.items()}

    def set_approval_mode(self, caller, mode, by, quiet=False):
        """Set a caller's approval mode, kept across restarts. bypass only from the owner (his own choice, or his Approve
        on the trusted surface); back to ask from anyone. Returns whether it changed; a change tells mode_listeners
        (caller, mode, since, by, quiet): quiet when the caller asked for it itself and is answered directly."""
        _check(caller, None)
        if mode not in MODES:
            raise NotAllowed(f"approval mode is one of {', '.join(MODES)}")
        if mode == "bypass" and by != OWNER:
            raise NotAllowed("only the owner turns bypass on")
        with self.mode_lock:
            with self.lock:
                if self.modes.get(caller, "ask") == mode:
                    return False
                since = self.wall()
                kept = {c: {"mode": self.modes.get(c, "ask"), "since": s} for c, s in self.since.items()}
            kept[caller] = {"mode": mode, "since": since}
            self._save_modes(kept)  # Written first: refused, nothing changes.
            with self.lock:
                self.since[caller] = since
                if mode == "bypass":
                    self.modes[caller] = "bypass"
                else:
                    self.modes.pop(caller, None)
        for listener in list(self.mode_listeners):
            listener(caller, mode, since, by, quiet)
        return True

    def standing_warnings(self):
        """The callers in bypass: each shows a standing warning while it is on."""
        with self.lock:
            return sorted(self.modes)

    def warning_closed(self, caller, by=OWNER):
        """Closing a caller's bypass warning (the owner, or the host losing it: by "lost") puts it back to ask."""
        return self.set_approval_mode(caller, "ask", by)

    def _load_modes(self):
        node = self.store.get(MODES_STATE)
        rows = (node or {}).get("fields", {}).get("modes") or {}
        for caller, row in rows.items():
            if isinstance(caller, str) and CALLER.fullmatch(caller) and isinstance(row, dict) \
                    and row.get("mode") in MODES and isinstance(row.get("since"), (int, float)):
                self.since[caller] = row["since"]
                if row["mode"] == "bypass":
                    self.modes[caller] = "bypass"

    def _save_modes(self, kept):
        for _ in range(5):
            node = self.store.get(MODES_STATE)
            try:
                if node is None:
                    self.store.create({"id": MODES_STATE, "parent_id": MODES_STORE, "kind": "approval_modes",
                                       "label": "Approval modes",
                                       "description": "Each client's approval mode and since when; written only by "
                                                      "Synapse, bypass set only by the owner.",
                                       "order": 0, "owner": "synapse", "lifetime": None, "fields": {"modes": kept},
                                       "settings": {}, "permissions": []})
                else:
                    self.store.update(MODES_STATE, {"fields": {"modes": kept}}, node["revision"])
                return
            except StaleRevision:
                continue
            except StoreError:
                if node is None and self.store.get(MODES_STATE) is not None:
                    continue  # Made meanwhile: write over it.
                raise
        raise StoreError("the approval modes kept changing; nothing changed")

    # Inside.

    def _end(self, ask_id, ask, status, reason, grant=None):
        """A service ask ended (under the lock): kept for ask_wait until a grant from it would have lapsed, the
        waiters woken, and its asker told once the lock is let go."""
        self.ended[ask_id] = {"asked_by": ask["asked_by"], "status": status, "reason": reason, "grant": grant,
                              "keep": ask["expires"] + ask["lapse"]}
        if ask["asked_by"]:
            self.told.append((ask["asked_by"], ask_id, status, reason))
        self.answered.notify_all()

    def _flush(self):
        with self.lock:
            told, self.told = self.told, []
        for item in told:
            for listener in list(self.ask_listeners):
                listener(*item)

    def _expire(self):
        now = self.clock()
        for key in [k for k, v in self.asks.items() if v["expires"] <= now]:
            ask = self.asks.pop(key)
            if "service" in ask:
                self._end(key, ask, "cancelled", "expired")
        for table in (self.grants, self.service_grants):
            for key in [k for k, v in table.items() if v["expires"] <= now]:
                del table[key]
        for key in [k for k, v in self.ended.items() if v["keep"] <= now]:
            del self.ended[key]

    def _setting(self, name):
        return self.tree.settings(BASE)["values"][name]


def _check(caller, action):
    if not isinstance(caller, str) or not CALLER.match(caller):
        raise NotAllowed("caller is owner, agent:<id>, provider:<id> or screen:<id>")
    if action is not None and (not isinstance(action, str) or not ACTION.match(action)):
        raise NotAllowed("action is action:<name>, tool:<name> or capability:<name>")
