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
    def __init__(self, store, clock=time.monotonic, token=lambda: secrets.token_urlsafe(32)):
        self.store, self.tree, self.clock, self.token = store, Tree(store), clock, token
        self.lock = threading.Lock()
        # ask_id -> {caller, action, node_id, node_sha256, inputs_sha256, covers, expires}; covers: the
        # (action, node_id, node_sha256) its Approve lets through, the ask's own node's among them.
        self.asks = {}
        self.grants = {}  # SHA-256 of the token -> {caller, inputs_sha256, covers, expires}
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
        return self.request_all(caller, [action], [node_id], inputs, grant=grant, words=words)

    def request_all(self, caller, actions, nodes, inputs, grant=None, words=None, always=False):
        """request() for a call that does each of actions on each of nodes: the strictest answer stands (the first
        such pair names it). When that is ask, every node that asks needs the owner's Approve: a grant lets the call
        through only if it covers exactly the asking (action, node) pairs as they are now; otherwise the first pair
        it does not cover gets its own ask (the grant, if it covered part of them, spent into it, and the new grant
        lapsing no later than it would have). always: every pair the rules do not deny asks, and bypass lets none
        through (a change only the owner's Approve may make: io_access_request)."""
        pairs = [(a, n) for a in dict.fromkeys(actions) for n in dict.fromkeys(nodes)]
        resolved = [(a, n, self.resolve(caller, a, n)) for a, n in pairs]
        worst = max(STRICTNESS[d.answer] for _, _, d in resolved)
        if always and worst < STRICTNESS["deny"]:
            resolved = [(a, n, d._replace(answer="ask")) for a, n, d in resolved]
            worst = STRICTNESS["ask"]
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
            if self.modes.get(caller) == "bypass" and not always:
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
            self.grants[_sha(token)] = {"caller": ask["caller"], "inputs_sha256": ask["inputs_sha256"],
                                        "covers": ask["covers"],
                                        "expires": min(self.clock() + lapse, ask.get("lapses", float("inf")))}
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
