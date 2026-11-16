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

Approval modes, per caller: ask (the default) or bypass, in which an ask answer is allowed without asking (deny still
denies). Only the owner sets bypass; while it is on, standing_warnings() lists it, and closing the warning
(warning_closed) puts it back to ask. Asks, grants and modes live in memory: a restart ends pending asks, lapses every
grant and starts every caller at ask.
"""
from __future__ import annotations

import fnmatch
import hashlib
import re
import secrets
import threading
import time
from typing import NamedTuple

from .store import NotFound, StoreError, content_hash, dumps
from .tree import Tree

BASE = "store.permissions"
OWNER = "owner"
STRICTNESS = {"allow": 0, "ask": 1, "deny": 2}
CALLER = re.compile(r"^(owner|(agent|provider|screen):[A-Za-z0-9][A-Za-z0-9._-]{0,127})$")
ACTION = re.compile(r"^(action|tool|capability):[a-z][a-z0-9_.]{0,63}$")
MODES = ("ask", "bypass")


class NotAllowed(StoreError):
    pass


class Decision(NamedTuple):
    answer: str  # allow, ask or deny
    source: str | None  # the node whose rule decided it; None when no rule matched
    rule: dict | None
    via: str | None = None  # "grant" or "bypass" when an ask answer was let through
    ask_id: str | None = None  # the ask opened for the owner, when answer is ask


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
    def __init__(self, store, clock=time.monotonic, token=lambda: secrets.token_urlsafe(32)):
        self.store, self.tree, self.clock, self.token = store, Tree(store), clock, token
        self.lock = threading.Lock()
        self.asks = {}  # ask_id -> {caller, action, node_id, node_sha256, inputs_sha256, expires}
        self.grants = {}  # SHA-256 of the token -> {caller, action, node_id, node_sha256, inputs_sha256, expires}
        self.modes = {}  # caller -> "bypass" (absent: ask)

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

    def request(self, caller, action, node_id, inputs, grant=None, words=None):
        """Whether caller may do action on node_id with these inputs now. An ask answer is let through by a matching
        grant (spending it) or by the caller's bypass mode; otherwise it opens an ask for the owner (Decision.ask_id).
        words: what the ask says on the trusted surface in place of its own lines ({"what", "where"}: a Disable says
        what Synapse will do), kept with the ask."""
        decision = self.resolve(caller, action, node_id)
        if decision.answer != "ask":
            return decision
        digest, node_digest = inputs_sha256(inputs), content_hash(self.store.get(node_id))
        if grant is not None and self._redeem(grant, caller, action, node_id, node_digest, digest):
            return decision._replace(answer="allow", via="grant")
        if self.approval_mode(caller) == "bypass":
            return decision._replace(answer="allow", via="bypass")
        ask_id = "ask-" + secrets.token_hex(8)
        # Read before the lock: the store is never read under it, as a delete holds the store's lock, then takes this.
        timeout = self._setting("ask_timeout_s")
        with self.lock:
            self._expire()
            self.asks[ask_id] = {"caller": caller, "action": action, "node_id": node_id, "node_sha256": node_digest,
                                 "inputs_sha256": digest, "expires": self.clock() + timeout,
                                 **({"words": dict(words)} if words else {})}
        return decision._replace(ask_id=ask_id)

    def pending(self):
        """The asks waiting for the owner, for the trusted surface: {ask_id: {caller, action, node_id, ...}}."""
        with self.lock:
            self._expire()
            return {k: dict(v) for k, v in self.asks.items()}

    # the owner's answers, from the trusted surface.

    def approve(self, ask_id, by):
        """the owner approves an ask: returns the grant token, this once. Nothing else ever returns or keeps it."""
        if by != OWNER:
            raise NotAllowed("only the owner answers an ask")
        lapse = self._setting("grant_lapse_s")  # Read before the lock, as in request().
        with self.lock:
            self._expire()
            ask = self.asks.pop(ask_id, None)
            if ask is None:
                raise NotFound(f"no pending ask {ask_id!r}")
            token = self.token()
            self.grants[_sha(token)] = {"caller": ask["caller"], "action": ask["action"], "node_id": ask["node_id"],
                                        "node_sha256": ask["node_sha256"], "inputs_sha256": ask["inputs_sha256"],
                                        "expires": self.clock() + lapse}
        return token

    def refuse(self, ask_id, by):
        """the owner denies or closes an ask."""
        if by != OWNER:
            raise NotAllowed("only the owner answers an ask")
        with self.lock:
            if self.asks.pop(ask_id, None) is None:
                raise NotFound(f"no pending ask {ask_id!r}")

    # Approval modes.

    def approval_mode(self, caller):
        with self.lock:
            return self.modes.get(caller, "ask")

    def set_approval_mode(self, caller, mode, by):
        """Set a caller's approval mode. bypass only from the owner; back to ask from anyone."""
        _check(caller, None)
        if mode not in MODES:
            raise NotAllowed(f"approval mode is one of {', '.join(MODES)}")
        if mode == "bypass" and by != OWNER:
            raise NotAllowed("only the owner turns bypass on")
        with self.lock:
            if mode == "bypass":
                self.modes[caller] = "bypass"
            else:
                self.modes.pop(caller, None)

    def standing_warnings(self):
        """The callers in bypass: each shows a standing warning while it is on."""
        with self.lock:
            return sorted(self.modes)

    def warning_closed(self, caller):
        """Closing a caller's bypass warning puts it back to ask."""
        with self.lock:
            self.modes.pop(caller, None)

    # Inside.

    def _redeem(self, token, caller, action, node_id, node_digest, digest):
        if not isinstance(token, str):
            return False
        key = _sha(token)
        with self.lock:
            self._expire()
            grant = self.grants.get(key)
            bound = (tuple(grant[k] for k in ("caller", "action", "node_id", "node_sha256", "inputs_sha256"))
                     if grant else None)
            if bound != (caller, action, node_id, node_digest, digest):
                return False  # A mismatched call does not spend it.
            del self.grants[key]
            return True

    def _expire(self):
        now = self.clock()
        for table in (self.asks, self.grants):
            for key in [k for k, v in table.items() if v["expires"] <= now]:
                del table[key]

    def _setting(self, name):
        return self.tree.settings(BASE)["values"][name]


def _check(caller, action):
    if not isinstance(caller, str) or not CALLER.match(caller):
        raise NotAllowed("caller is owner, agent:<id>, provider:<id> or screen:<id>")
    if action is not None and (not isinstance(action, str) or not ACTION.match(action)):
        raise NotAllowed("action is action:<name>, tool:<name> or capability:<name>")
