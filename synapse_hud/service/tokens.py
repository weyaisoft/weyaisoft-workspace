"""Principals and their tokens (ARC-0007, REQ-0052, REQ-0011): one token per agent, kept only as its SHA-256.

A principal is a record of the principal kind in store.principals with the id principal.<name>; it calls as owner
(principal_type owner) or <type>:<name>. issue() makes a random token, keeps only its SHA-256 and returns the token
this once; revoke() ends it at once. answer_to, given only at issue (by the owner, through scripts/hud_tokens.py), is the
one provider and thread or pane the owner's answers to this principal's asks may be sent to (service/providers.py). caller_for() finds the caller for an Authorization header: the SHA-256 of the
bearer token is compared with every live principal's in constant time (hmac.compare_digest), so neither a match nor
its place in the list shows in the timing. These work on the store directly, so scripts/hud_tokens.py works while the
service is stopped (SQLite WAL lets both open the database).
"""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timezone

from synapse_hud.core.store import NotFound, StoreError

STORE = "store.principals"
PREFIX = "principal."
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,117}$")
TYPES = ("owner", "agent", "provider", "screen")


def digest(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def caller_of(record):
    """The caller a principal record calls as: owner, or <type>:<name>."""
    kind = record["fields"]["principal_type"]
    return "owner" if kind == "owner" else f"{kind}:{record['id'][len(PREFIX):]}"


def caller_for(store, authorization):
    """The caller for an Authorization header carrying a live token, else None."""
    if not isinstance(authorization, str) or not authorization.startswith("Bearer "):
        return None
    token = authorization[len("Bearer "):]
    if not token or len(token) > 512:
        return None
    wanted = digest(token).encode("ascii")
    found = None
    for record in store.nodes("principal"):
        have = record["fields"].get("token_sha256") or ""
        same = hmac.compare_digest(have.encode("ascii", "replace"), wanted)
        if same and not record["fields"].get("revoked") and found is None:
            found = record
    return caller_of(found) if found is not None else None


def record_for(store, caller):
    """The live principal record a caller (owner or <type>:<name>) calls as, else None."""
    if not isinstance(caller, str):
        return None
    record = store.get(PREFIX + ("owner" if caller == "owner" else caller.partition(":")[2]))
    if record is None or record["kind"] != "principal" or record["fields"].get("revoked") or caller_of(record) != caller:
        return None
    return record


def issue(store, name, principal_type, token=None, now=None, answer_to=None):
    """Issue (or issue again) a principal's token; returns the token, which is never kept or shown again. answer_to
    ({provider, target} or None) replaces where the owner's answers to it may be sent."""
    if not isinstance(name, str) or not NAME.match(name):
        raise StoreError("a principal's name is letters, digits, dots, dashes and underscores (at most 118)")
    if principal_type not in TYPES:
        raise StoreError(f"a principal's type is one of {', '.join(TYPES)}")
    if principal_type == "owner" and name != "owner":
        raise StoreError("the owner's principal is named owner")
    token = token or secrets.token_urlsafe(32)
    issued = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    fields = {"principal_type": principal_type, "token_sha256": digest(token), "revoked": False, "issued": issued,
              "answer_to": answer_to}
    node_id = PREFIX + name
    current = store.get(node_id)
    if current is None:
        store.create({"id": node_id, "parent_id": STORE, "kind": "principal", "label": name,
                      "description": f"{principal_type} {name}.", "owner": "owner", "fields": fields})
    else:
        store.update(node_id, {"fields": fields}, current["revision"])
    return token


def revoke(store, name):
    current = store.get(PREFIX + str(name))
    if current is None or current["kind"] != "principal":
        raise NotFound(f"no principal {name!r}")
    store.update(current["id"], {"fields": {**current["fields"], "revoked": True}}, current["revision"])


def listing(store):
    """Every principal's name, type, caller, issue date and whether it is revoked; never a token or its hash."""
    return [{"name": r["id"][len(PREFIX):], "type": r["fields"]["principal_type"], "caller": caller_of(r),
             "issued": r["fields"].get("issued"), "revoked": bool(r["fields"].get("revoked"))}
            for r in store.nodes("principal")]
