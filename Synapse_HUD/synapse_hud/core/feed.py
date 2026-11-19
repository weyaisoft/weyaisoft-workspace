"""The input and output streams and the Feed (REQ-0041 to REQ-0043; docs/reference/overlay-buttons/feed.md), ported
from Synapse_Overlay's io_hub.py, io_router.py and feed.py. Its limits and words are config.feed's (feed_views.py).

Streams: two, input and output, held in memory only for io_keep minutes or until an entry's expires_at, each at most
config.feed's entries_most entries and bytes_most bytes of what was posted, the oldest first out. Synapse fills in id,
seq (the stream's running number), stream, from, posted and delivery. A client_id makes a post a retry: the same inputs answer
the first receipt, other inputs 409 client_id_conflict. An output entry naming in_reply_to must answer a held input
entry of the same caller in the same conversation (409 question_unavailable), as Training Assistant's quiz relies on;
without in_reply_to any output entry is taken, as the overlay takes it. A partial entry is changed only by its sender
(update, io_update) until it sends partial false; each change takes the stream's next running number, keeps its place
on screens and is routed again. read() (input_read, output_read) answers the entries after a running number that the
caller's grant lets it read, filtered by sender, kinds and conversation, waiting up to timeout_s, woken by every post
and update and at least every wait_tick_s; the grant is checked again each time it wakes. A reply holds at most
read_budget characters (at least one entry); after past the newest reads from the start.

Grants (io_grants): a row per principal with input_post, input_read, output_post, output_read, kinds (empty: any),
own_only and granted. No row (or more than one), or the switch off, is 403 no_grant; a kind outside the row's kinds is
too. widen() is what an Approve of io_access_request makes of a row: it never narrows one.

Routes (io_routes): top to bottom, a row that is on and matches adds its (target, pane) once; the first matching row
whose speak is not never names the speech, passed on once per entry when it is complete; stop ends the list. Who sent an
entry never decides where it goes. A route change places entries again on their next read.

What a place shows (view(), screen(), pc_view()): its screen layout's panes (feed_views.Library.pick), each entry placed
for its targets into the pane its route named when that pane's view takes it, else the first pane that does; each pane
keeps its view's newest keep. An answer carries the question it answers and the newest answer's pair is marked. Text
is cut at text_most characters (clipped, chars); links only http or https. The version is a digest of it all: a place
already holding it gets {layout, version, same}. Each entry a new version carries has "<place>/<view id>" added to
delivery.shown_on, and full() reads one whole (Full text; opened() sets delivery.opened_full)."""
from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timezone
from hashlib import sha256
import copy
import itertools
import json
import re
from secrets import token_hex
from threading import Condition, RLock
import time

from . import feed_views
from .tree import Tree

POST_STREAM = {"input_post": "input", "output_post": "output"}
READ_STREAM = {"input_read": "input", "output_read": "output"}
ACTIONS = ("input_post", "input_read", "output_post", "output_read")
SETTINGS = frozenset({"io_grants", "io_routes", "io_keep", "io_explanation_source", "io_quiz_controls",
                      "io_pc_layout", "io_my_views", "io_my_layouts"})
FILLED = ("id", "seq", "stream", "from", "posted", "delivery")
PUBLIC = ("id", "seq", "stream", "from", "posted", "kind", "text", "format", "summary", "spoken", "language",
          "conversation", "in_reply_to", "urgency", "partial", "links", "media", "expires_at", "options",
          "selected_options", "delivery")  # What a read shows; a poster's client_id stays its own.
PC = "pc"


class FeedError(ValueError):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code = status, code


def screen_target(name):
    return "screen:" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode("ascii")).hexdigest()


def words_in(value):
    return {word.strip() for word in (value or "").split(",") if word.strip()}


def dispatch(routes, entry):
    """({target: [pane]}, voice or None) for entry through the routes, top to bottom."""
    places, voice = {}, None
    for route in routes:
        if not route.get("on", True) or route["stream"] != entry["stream"]:
            continue
        if any(allowed and entry[key] not in allowed for key, allowed in (
                ("from", words_in(route.get("from"))), ("kind", words_in(route.get("kinds"))),
                ("urgency", words_in(route.get("urgency"))))):
            continue
        panes = places.setdefault(route["target"], [])
        if int(route.get("pane", 1)) not in panes:
            panes.append(int(route.get("pane", 1)))
        if voice is None and route.get("speak", "never") != "never":
            voice = (route["speak"], route.get("speaker", "pc-default"), route.get("when", "always"))
        if route.get("stop"):
            break
    return places, voice


def placed(entry, targets, routes, version):
    """The panes entry was routed to among targets (the routes as they are now), [] when none."""
    places = entry["places"] if entry["routes_version"] == version else dispatch(routes, entry)[0]
    out = []
    for target in targets:
        out += [p for p in places.get(target, ()) if p not in out]
    return out


def routed_to(entry, targets, routes, version):
    return bool(placed(entry, targets, routes, version))


# Grants ---------------------------------------------------------------------------------------------------------------
def grant_of(grants, who):
    """who's row in io_grants, or None (none, or more than one)."""
    rows = [row for row in grants if row.get("principal") == who]
    return rows[0] if len(rows) == 1 else None


def kinds_of(grant):
    """The kinds a grant allows as a tuple; empty means any."""
    return tuple(k for k in str(grant.get("kinds") or "").split(",") if k)


def check(grants, who, action, words, kind=None):
    """who's grant if it allows action (and kind, when given), else FeedError 403 no_grant in config.feed's words."""
    grant = grant_of(grants, who)
    if grant is None or grant.get(action) is not True:
        raise FeedError(403, "no_grant", feed_views.fill(words["no_grant"], who=who, action=words["act_" + action]))
    allowed = kinds_of(grant)
    if kind is not None and allowed and kind not in allowed:
        raise FeedError(403, "no_grant", feed_views.fill(words["kind_grant"], who=who, kinds=", ".join(allowed),
                                                         kind=kind))
    return grant


def widen(grant, who, request, kinds):
    """The row an Approve of request makes: grant (or a new row for who) with request's switches turned on, its kinds
    added and own_only kept only if both have it. None when grant already allows all of it. request: {action: bool,
    kinds: [kind], own_only: bool}; kinds: every kind, in order. granted is left as it was (the caller dates it)."""
    wanted = tuple(k for k in kinds if k in (request.get("kinds") or ()))
    if grant is None:
        new = {"principal": who, **{a: False for a in ACTIONS}, "kinds": "", "own_only": bool(request.get("own_only"))}
        have = None
    else:
        new = {**{a: False for a in ACTIONS}, "kinds": "", "own_only": False, **grant}
        have = kinds_of(grant)
    for action in ACTIONS:
        if request.get(action):
            new[action] = True
    if have is None:
        new["kinds"] = ",".join(wanted)
    elif have and wanted:
        new["kinds"] = ",".join(k for k in kinds if k in have or k in wanted)
    else:
        new["kinds"] = ""  # Any kind already, or now.
    if grant is not None:
        new["own_only"] = bool(grant.get("own_only")) and bool(request.get("own_only"))
    before = None if grant is None else {**{a: False for a in ACTIONS}, "kinds": "", "own_only": False, **grant}
    return None if new == before else new


def _says(row, words, kinds, whole=False):
    acts = [words["act_" + a] for a in ACTIONS if row.get(a)]
    text = ", ".join(acts[:-1]) + words["and"] + acts[-1] if len(acts) > 1 else acts[0]
    asked = row.get("kinds") or ()
    named = [k for k in kinds if k in (asked.split(",") if isinstance(asked, str) else asked)]
    text += feed_views.fill(words["only_kinds"], kinds=", ".join(named)) if named else words["any_kind"] if whole \
        else ""
    return text + (words["own_only"] if row.get("own_only") else words["every"] if whole else "")


def ask_words(who, request, grant, words, kinds):
    """What the owner reads on the ask: who wants what and, when it has a row already, all that row would then allow."""
    if grant is None:
        return feed_views.fill(words["asks"], who=who, what=_says(request, words, kinds))
    return feed_views.fill(words["asks_more"], who=who, what=_says(request, words, kinds),
                           all=_says(widen(grant, who, request, kinds) or grant, words, kinds, True))


def _when(text):
    expiry = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if expiry.tzinfo is None:
        raise ValueError
    return (expiry - datetime(1970, 1, 1, tzinfo=timezone.utc)).total_seconds()


class Feed:
    def __init__(self, store, speak=None, emit=lambda event: None, clock=time.time):
        self.store, self.tree = store, Tree(store)
        self.speak, self.emit, self.clock = speak, emit, clock
        self.reader = None  # Read aloud: callable(entry, speaker, start) (voice/speech.py Speech.read).
        self.lock = RLock()
        self.cond = Condition(self.lock)  # Woken by every post and update (a waiting read).
        self.entries = {"input": OrderedDict(), "output": OrderedDict()}
        self.seq = dict.fromkeys(self.entries, 0)
        self.bytes = dict.fromkeys(self.entries, 0)
        self.keys = {}
        self.order = itertools.count(1)  # Each entry's place in the order it was first placed (an update keeps it).
        self.listeners = []  # Run after an entry is posted, changed or the Feed is cleared (the window host's redraw).
        self.on_place = []  # Called with (targets, new) after an entry is placed or changed (the PC feed panel).

    def _values(self):
        return self.tree.settings("store.settings")["values"]

    def _cfg(self):
        cfg = feed_views.config(self.store)
        if cfg is None:
            raise FeedError(501, "no_capability", "the Feed's config record is not here")
        return cfg

    def _kinds(self):
        return tuple(self.store.kinds.by_name["feed"]["fields"]["schema"]["$defs"]["filter"]["properties"]["kind"]
                     ["items"]["enum"])

    def grant(self, caller, action, kind=None):
        """caller's io_grants row when it allows action (and kind), else FeedError 403 no_grant."""
        return check(self._values()["io_grants"], caller, action, self._cfg()["words"], kind)

    def permissions_for(self, caller):
        grants = self._values()["io_grants"]
        row = grant_of(grants, caller) or {}
        answers = {name: "allow" if row.get(name) is True else "deny" for name in ACTIONS}
        answers["io_update"] = "allow" if row.get("input_post") is True or row.get("output_post") is True else "deny"
        answers["io_access_request"] = "ask"  # Always asked on the trusted surface, whatever the rules say.
        answers["feed_clear"] = "allow"  # Only the caller's own entries go, so clear() needs no grant and never asks.
        return answers

    def _drop(self, stream, entry_id):
        entry = self.entries[stream].pop(entry_id)
        self.bytes[stream] -= entry["size"]
        if entry["key"] is not None:
            del self.keys[entry["key"]]

    def _prune(self, now, keep):
        for stream, entries in self.entries.items():
            for entry_id, entry in list(entries.items()):
                if now >= min(entry["expires"], entry["at"] + keep * 60):
                    self._drop(stream, entry_id)

    @staticmethod
    def _expires(args, now):
        if "expires_at" not in args:
            return float("inf")
        try:
            expires = _when(args["expires_at"])
        except (ValueError, OverflowError):
            raise FeedError(400, "bad_expiry", "expires_at must be an ISO date and time with a timezone") from None
        if expires <= now:
            raise FeedError(400, "bad_expiry", "expires_at must be in the future")
        return expires

    @staticmethod
    def _encoded(args):
        try:
            return json.dumps(args, sort_keys=True, ensure_ascii=False).encode("utf-8")
        except UnicodeEncodeError:
            raise FeedError(400, "bad_text", "Feed entries must use valid Unicode") from None

    def post(self, stream, caller, args):
        filled = sorted(set(args) & set(FILLED))
        if filled:
            raise FeedError(400, "bad_args", f"{filled[0]} is set by Synapse")
        with self.store.lock, self.lock:
            values, now, cfg = self._values(), self.clock(), self._cfg()
            check(values["io_grants"], caller, f"{stream}_post", cfg["words"], args.get("kind"))
            self._prune(now, values["io_keep"])
            encoded = self._encoded(args)
            fingerprint_of = sha256(encoded).hexdigest()
            key = (caller, stream, args["client_id"]) if "client_id" in args else None
            if key in self.keys:
                entry = self.entries[stream][self.keys[key]]
                if entry["fingerprint"] != fingerprint_of:
                    raise FeedError(409, "client_id_conflict", "client_id is already bound to different inputs")
                return dict(entry["receipt"])
            selected = None
            size = len(encoded)
            if stream == "output" and "in_reply_to" in args:
                question = self.entries["input"].get(args["in_reply_to"])
                if (question is None or question["from"] != caller or
                        question.get("conversation") != args.get("conversation")):
                    raise FeedError(409, "question_unavailable",
                                    "use a held question of yours in the same conversation")
                options = {opt["id"]: opt for opt in question.get("options", [])}
                selected_ids = args.get("selected_options", [])
                if not set(selected_ids) <= options.keys():
                    raise FeedError(400, "bad_options", "selected_options must name options on the linked question")
                selected = [options[option] for option in selected_ids]
                # An answer keeps these labels even after the question leaves the input stream.
                size += len(json.dumps({"selected": selected}, ensure_ascii=False).encode("utf-8"))
            elif stream == "output" and args.get("selected_options"):
                raise FeedError(400, "bad_options", cfg["words"]["no_question"])
            elif stream == "input":
                options = [opt["id"] for opt in args.get("options", [])]
                if len(set(options)) != len(options):
                    raise FeedError(400, "bad_options", "question option IDs must be unique")
            limits = cfg["limits"]
            if size > limits["bytes_most"]:
                raise FeedError(413, "entry_too_large", "the entry exceeds the stream's memory budget")
            expires = self._expires(args, now)
            self.seq[stream] += 1
            entry_id = "io-" + token_hex(8)
            receipt = {"id": entry_id, "seq": self.seq[stream], "stream": stream}
            posted = datetime.fromtimestamp(now, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
            entry = {**args, **receipt, "args": dict(args), "receipt": receipt, "from": caller, "at": now,
                     "expires": expires, "key": key, "fingerprint": fingerprint_of, "size": size, "posted": posted,
                     "urgency": args.get("urgency", "needs_you"), "n": next(self.order), "voiced": False,
                     "delivery": {"shown_on": [], "spoken": "no", "spoken_to": 0, "opened_full": False}}
            if selected is not None:
                entry["selected"] = selected
            entry["routes_version"] = fingerprint(values["io_routes"])
            entry["places"], entry["voice"] = dispatch(values["io_routes"], entry)
            entry["targets"] = set(entry["places"])
            self.entries[stream][entry_id] = entry
            self.bytes[stream] += entry["size"]
            if key is not None:
                self.keys[key] = entry_id
            while (len(self.entries[stream]) > limits["entries_most"]
                   or self.bytes[stream] > limits["bytes_most"]):
                self._drop(stream, next(iter(self.entries[stream])))
            self.cond.notify_all()
        self._changed()
        self._placed(entry["targets"], entry["targets"])
        self._voice(entry)
        return dict(receipt)

    def update(self, caller, entry_id, fields):
        """Change caller's own partial entry (io_update): {id, seq, stream, partial}."""
        with self.store.lock, self.lock:
            values, now, cfg = self._values(), self.clock(), self._cfg()
            words = cfg["words"]
            self._prune(now, values["io_keep"])
            stream = next((s for s, held in self.entries.items() if entry_id in held
                           and held[entry_id]["from"] == caller), None)
            if stream is None:
                raise FeedError(404, "not_found", feed_views.fill(words["not_yours"], id=str(entry_id)[:40]))
            entry = self.entries[stream][entry_id]
            check(values["io_grants"], caller, f"{stream}_post", words, entry["kind"])
            if not entry.get("partial"):
                raise FeedError(409, "final", feed_views.fill(words["final"], id=entry_id))
            args = {**entry["args"], **fields}
            expires = self._expires(fields, now) if "expires_at" in fields else entry["expires"]
            size = len(self._encoded(args)) + (len(json.dumps({"selected": entry["selected"]}, ensure_ascii=False)
                                                   .encode("utf-8")) if "selected" in entry else 0)
            limits = cfg["limits"]
            if size > limits["bytes_most"]:
                raise FeedError(413, "entry_too_large", "the entry exceeds the stream's memory budget")
            had = set(entry["targets"])
            entry.update(fields)
            entry["args"], entry["expires"] = args, expires
            self.bytes[stream] += size - entry["size"]
            entry["size"] = size
            self.seq[stream] += 1
            entry["seq"] = self.seq[stream]
            self.entries[stream].move_to_end(entry_id)
            entry["routes_version"] = fingerprint(values["io_routes"])
            entry["places"], entry["voice"] = dispatch(values["io_routes"], entry)
            entry["targets"] = set(entry["places"])
            while (len(self.entries[stream]) > limits["entries_most"]
                   or self.bytes[stream] > limits["bytes_most"]):
                self._drop(stream, next(iter(self.entries[stream])))
            self.cond.notify_all()
            reply = {"id": entry_id, "seq": entry["seq"], "stream": stream, "partial": bool(entry.get("partial"))}
        self._changed()
        self._placed(had | entry["targets"], entry["targets"] - had)
        self._voice(entry)
        return reply

    def _voice(self, entry):
        """A routed entry's speech, once, when it is complete."""
        if not entry["voice"] or entry.get("partial") or self.speak is None:
            return
        with self.lock:
            if entry["voiced"]:
                return
            entry["voiced"] = True
        try:
            self.speak(entry, *entry["voice"])
        except Exception as error:
            self.emit({"feed_speech": type(error).__name__})

    def _placed(self, targets, new):
        for call in list(self.on_place):
            try:
                call(set(targets), bool(new))
            except Exception as error:  # noqa: BLE001 - a listener's fault never undoes the post.
                self.emit({"io": "listener failed", "error": type(error).__name__})

    # Reading ----------------------------------------------------------------------------------------------------------
    def read(self, stream, caller, after=0, sender=None, kinds=None, conversation=None, timeout_s=0):
        """The entries of stream after running number after that caller may read: {entries, last_seq, more}."""
        cfg = self._cfg()
        limits = cfg["limits"]
        deadline = time.monotonic() + float(timeout_s or 0)
        while True:
            values = self._values()  # The grant read again each time the read wakes.
            grant = check(values["io_grants"], caller, f"{stream}_read", cfg["words"])
            with self.cond:
                self._prune(self.clock(), values["io_keep"])
                start = 0 if after > self.seq[stream] else after
                found = self._matching(stream, caller, grant, start, sender, kinds, conversation)
                head = self.seq[stream]
                left = deadline - time.monotonic()
                if found or left <= 0:
                    break
                self.cond.wait(min(left, float(limits["wait_tick_s"])))
        out, used = [], 0
        for entry in found:
            used += len(json.dumps(entry, ensure_ascii=False))
            if out and used > limits["read_budget"]:
                return {"entries": out, "last_seq": out[-1]["seq"], "more": True}
            out.append(entry)
        return {"entries": out, "last_seq": head, "more": False}

    def _matching(self, stream, who, grant, after, sender, kinds, conversation):
        allowed = kinds_of(grant)
        mine_ids, mine_talks = set(), set()
        if grant.get("own_only"):
            for held in self.entries.values():
                for e in held.values():
                    if e["from"] == who:
                        mine_ids.add(e["id"])
                        if "conversation" in e:
                            mine_talks.add(e["conversation"])
        out = []
        for e in sorted(self.entries[stream].values(), key=lambda x: x["seq"]):
            if (e["seq"] <= after or (sender is not None and e["from"] != sender)
                    or (kinds and e["kind"] not in kinds) or (allowed and e["kind"] not in allowed)
                    or (conversation is not None and e.get("conversation") != conversation)):
                continue
            if grant.get("own_only") and not (e["from"] == who or e.get("in_reply_to") in mine_ids
                                              or e.get("conversation") in mine_talks):
                continue
            out.append(self.public(e))
        return out

    @staticmethod
    def public(entry):
        """An entry as a read shows it."""
        out = {k: copy.deepcopy(entry[k]) for k in PUBLIC if k in entry}
        out.setdefault("format", "plain")
        out.setdefault("partial", False)
        return out

    # Clearing ---------------------------------------------------------------------------------------------------------
    def clear(self, caller):
        """Remove every entry caller posted, in both streams (feed_clear): others' entries stay. A cleared entry's
        client_id is free again, and screens see the change on their next read."""
        with self.store.lock, self.lock:
            self._prune(self.clock(), self._values()["io_keep"])  # Entries already out of date are not counted.
            cleared = {}
            for stream, entries in self.entries.items():
                mine = [entry_id for entry_id, entry in entries.items() if entry["from"] == caller]
                for entry_id in mine:
                    self._drop(stream, entry_id)
                cleared[stream] = len(mine)
        self._changed()  # The Settings count is drawn again.
        return {"cleared": cleared}

    def _changed(self):
        for listener in list(self.listeners):
            listener()

    def held(self, seen=False):
        """{"input": n, "output": m}: how many entries each stream holds now, out-of-date ones gone first. With seen,
        also the fingerprint of their ids, which clear_all(expect=...) checks."""
        with self.store.lock, self.lock:
            self._prune(self.clock(), self._values()["io_keep"])
            counts = {stream: len(entries) for stream, entries in self.entries.items()}
            return (counts, self._ids_seen()) if seen else counts

    def _ids_seen(self):
        return fingerprint({stream: list(entries) for stream, entries in self.entries.items()})

    def clear_all(self, expect=None):
        """the owner's Clear: empty both streams, whoever posted the entries. Their client_ids are free again, and screens
        see the empty Feed on their next read. With expect (held(seen=True)'s fingerprint), only when the Feed still
        holds exactly those entries; None when it does not, and nothing is cleared."""
        with self.store.lock, self.lock:
            if expect is not None and self._ids_seen() != expect:
                cleared = None
            else:
                cleared = {stream: len(entries) for stream, entries in self.entries.items()}
                for stream, entries in self.entries.items():
                    for entry_id in list(entries):
                        self._drop(stream, entry_id)
        self._changed()  # Cleared, or changed since it was shown: either way the row is drawn again.
        return None if cleared is None else {"cleared": cleared}

    # Delivery ---------------------------------------------------------------------------------------------------------
    def _held(self, entry_id):
        return next((held[entry_id] for held in self.entries.values() if entry_id in held), None)

    def deliver(self, entry_id, fields):
        """Fill in what happened to an entry (spoken, spoken_to, stops, opened_full): not a change of it, so no new
        running number and no new routing. False when it is no longer held."""
        with self.lock:
            entry = self._held(entry_id)
            if entry is None:
                return False
            delivery = dict(entry["delivery"])
            for k, v in fields.items():
                if k == "stops":
                    delivery["stops"] = (delivery.get("stops", []) + list(v))[-20:]
                else:
                    delivery[k] = v
            entry["delivery"] = delivery
            return True

    def spoken(self, entry_id, state, spoken_to=None, why=None):
        """The voice's state for an entry it reads (Speech.on_state)."""
        fields = {"spoken": state}
        if spoken_to is not None:
            fields["spoken_to"] = max(0, int(spoken_to))
        if why is not None:
            fields["stops"] = [{"why": why, "at": fields.get("spoken_to", 0)}]
        return self.deliver(entry_id, fields)

    def opened(self, entry_id):
        """the owner opened an entry's Full text."""
        return self.deliver(entry_id, {"opened_full": True})

    # What a place shows -----------------------------------------------------------------------------------------------
    def _targets(self, name, kind, same_name):
        # A named route must address exactly one configured screen.
        return [kind] if same_name else [screen_target(name), kind]

    def _build(self, targets, kind, layout_id):
        cfg = self._cfg()
        lib = feed_views.library(self.store)
        chosen, views, note = lib.pick(layout_id, kind)
        listed, refused = feed_views.styles(self.store)
        if refused:
            note = "; ".join(x for x in (note, refused) if x)[:cfg["limits"]["note_most"]]
        if chosen is None or not listed:
            return {"layout": None, "label": None, "arrangement": None, "now_speaking": "none",
                    "note": note or cfg["words"]["none_to_use"], "panes": [], "styles": {}}
        panes, used = [], {}
        for p in chosen["panes"]:
            view = feed_views.full_view(self.store, views[p["view"]])
            style = listed.get(view["style"]) or next(iter(listed.values()))  # Gone since: the first listed.
            view["style"] = style["id"]
            used[style["id"]] = {"label": style["label"], "template": f"/screen/views/{style['template']}",
                                 "css": f"/screen/views/{style['css']}"}
            panes.append({"view": view, "title": view["label"], "stream": view["stream"], "share": p.get("share", 50),
                          "filter": p.get("filter", {}), "entries": []})
        limits = cfg["limits"]
        with self.store.lock, self.lock:
            values = self._values()
            self._prune(self.clock(), values["io_keep"])
            routes = values["io_routes"]
            version = fingerprint(routes)
            found = []
            for held in self.entries.values():
                for e in held.values():
                    wanted = placed(e, targets, routes, version)
                    if wanted:
                        found.append((e, wanted))
            found.sort(key=lambda x: x[0]["n"])
            for e, wanted in found[-limits["placed_most"]:]:
                hit = set()
                for pane in wanted:
                    n = pane - 1
                    if not (0 <= n < len(panes) and _takes(panes[n], e)):
                        n = next((i for i, p in enumerate(panes) if _takes(p, e)), None)
                    if n is not None:
                        hit.add(n)
                for n in sorted(hit):
                    panes[n]["entries"].append(e)
            for p in panes:
                p["entries"] = p["entries"][-p["view"]["keep"]:]
            shown = {e["id"]: e for p in panes for e in p["entries"]}
            answers = sorted((e for e in shown.values() if e["stream"] == "output" and e.get("in_reply_to")),
                             key=lambda e: e["n"])
            answered = {e["in_reply_to"] for e in answers}
            pair = answers[-1] if answers else None
            for p in panes:
                out = []
                for e in p["entries"]:
                    q = self.entries["input"].get(e.get("in_reply_to")) if e["stream"] == "output" else None
                    question = {"id": q["id"], "from": q["from"], "text": q["text"][:limits["question_most"]],
                                "clipped": len(q["text"]) > limits["question_most"]} if q else None
                    paired = pair is not None and (e is pair or e["id"] == pair["in_reply_to"])
                    out.append(_shape(e, question, e["id"] in answered, paired, limits["text_most"]))
                p["entries"] = out
        return {"layout": chosen["id"], "label": chosen["label"], "arrangement": chosen["arrangement"],
                "now_speaking": chosen.get("now_speaking", "bar"), "note": note, "panes": panes, "styles": used}

    def view(self, targets, kind, layout_id, version=None, where=None):
        """What a place shows; version: what it holds already; where: the place (screen:<name> or pc), added with each
        pane's view to the delivery.shown_on of the entries a new version carries."""
        out = self._build(targets, kind, layout_id)
        current = sha256(json.dumps(out, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:20]
        if version == current:
            return {"layout": out["layout"], "version": current, "same": True}
        if where:
            with self.lock:
                for p in out["panes"]:
                    for e in p["entries"]:
                        held = self._held(e["id"])
                        place = f"{where}/{p['view']['id']}"
                        if held is not None and place not in held["delivery"]["shown_on"]:
                            held["delivery"] = {**held["delivery"],
                                                "shown_on": [*held["delivery"]["shown_on"], place]}
        return {**out, "version": current}

    def screen(self, name, kind, same_name=False, version=None, layout_id=None, where=False):
        """A screen's Feed tab: the screen named name of kind (tablet, phone, tv or None), the layout its row names;
        same_name: another screen has its name, so only routes to its kind reach it. where: its delivery is recorded."""
        targets = self._targets(name, kind, same_name)
        return self.view(targets, kind or "tablet", layout_id, version, targets[0] if where else None)

    def screen_full(self, name, kind, entry_id, same_name=False):
        return self.full(self._targets(name, kind, same_name), entry_id)

    def pc_view(self):
        return self.view([PC], PC, self._values().get("io_pc_layout"), where=PC)

    def full(self, targets, entry_id):
        """The whole entry entry_id when it is placed for any of targets, else None (Full text)."""
        with self.store.lock, self.lock:
            values = self._values()
            self._prune(self.clock(), values["io_keep"])
            e = self._held(entry_id) if isinstance(entry_id, str) else None
            routes = values["io_routes"]
            if e is None or not placed(e, targets, routes, fingerprint(routes)):
                return None
            q = self.entries["input"].get(e.get("in_reply_to")) if e["stream"] == "output" else None
            question = {"id": q["id"], "from": q["from"], "text": q["text"], "clipped": False} if q else None
            return {**_shape(e, question, False, False, len(e["text"])), "voice": e["voice"]}

    def read_aloud(self, name, kind, entry_id, start=0, same_name=False):
        """A screen's Read aloud of one entry its Feed shows: the whole text from character start, on the speaker its
        route gave it (else this PC's default output). FeedError when it is not shown there or start is not in it."""
        found = self.screen_full(name, kind, entry_id, same_name)
        if found is None:
            raise FeedError(404, "not_found", "no such entry on this screen")
        if isinstance(start, bool) or not isinstance(start, int) or not 0 <= start < max(1, found["chars"]):
            raise FeedError(400, "bad_args", "from is a character of the entry's text")
        if self.reader is None:
            raise FeedError(409, "refused", "the voice is off")
        speaker = (found["voice"] or (None, "pc-default"))[1]
        return self.reader({"id": found["id"], "text": found["text"], "conversation": found["conversation"],
                            "urgency": found["urgency"]}, speaker, start)

    def quiz_selection(self, name):
        """Resolve the latest question and its answer on this screen's named route, for the configured TA publisher."""
        with self.store.lock, self.lock:
            values = self._values()
            source = values["io_explanation_source"]
            publisher = source.get("publisher")
            if not publisher:
                return None
            self._prune(self.clock(), values["io_keep"])
            routes = values["io_routes"]
            version = fingerprint(routes)
            targets = [screen_target(name)]
            question = next((entry for entry in reversed(self.entries["input"].values())
                             if entry["from"] == publisher and routed_to(entry, targets, routes, version)), None)
            if question is None:
                return None
            answer = next((entry for entry in reversed(self.entries["output"].values())
                           if entry["from"] == publisher and entry.get("in_reply_to") == question["id"]
                           and routed_to(entry, targets, routes, version)), None)
            service, qid = source.get("service"), question.get("client_id")
            rid = answer.get("client_id") if answer else None
            key = fingerprint([service, question["id"], answer["id"]]) if service and qid and rid else None
            return {"question": question["text"], "answered": answer is not None, "key": key,
                    "service": service, "question_id": qid, "request_id": rid,
                    "answer_id": answer["id"] if answer is not None else None}


def _takes(pane, entry):
    view, f = pane["view"], pane["filter"]
    return ((view["stream"] in ("both", entry["stream"])) and (view["show"]["partial"] or not entry.get("partial"))
            and (not f.get("from") or entry["from"] in f["from"]) and (not f.get("kind") or entry["kind"] in f["kind"]))


def _shape(e, question, answered, paired, text_most):
    """An entry as a page draws it: its text cut at text_most (clipped, chars), only http or https links."""
    text = e["text"]
    out = {"id": e["id"], "stream": e["stream"], "from": e["from"], "kind": e["kind"], "posted": e["posted"],
           "text": text[:text_most], "clipped": len(text) > text_most, "chars": len(text),
           "format": e.get("format", "plain"), "summary": e.get("summary", ""),
           "spoken": (e.get("spoken") or "")[:text_most], "partial": bool(e.get("partial")),
           "urgency": e.get("urgency", "needs_you"), "conversation": e.get("conversation"),
           "in_reply_to": e.get("in_reply_to"), "question": question, "answered": answered, "paired": paired,
           "links": [{"label": x["label"], "url": x["url"]} for x in e.get("links", ()) if feed_views.web(x["url"])]}
    for key in ("options", "selected"):
        if key in e:
            out[key] = copy.deepcopy(e[key])
    return out


class FeedClearPage:
    """Settings' Clear the Feed row (live "feed_clear"): how many questions and answers the Feed holds, and Clear, which
    empties both streams whoever posted them. Only the owner's real click in the settings window reaches apply()."""

    def __init__(self, feed_of):
        self.feed_of = feed_of  # -> the running Feed, or None while there is none

    def rows(self, setting):
        words = setting["fields"]["live_words"]
        row = {"setting": setting["id"], "label": setting["fields"]["title"], "kind": "items", "items": []}
        feed = self.feed_of()
        if feed is None:
            return [{**row, "help": words["off"]}]
        held, seen = feed.held(seen=True)
        line = {"label": words["all"], "text": _fill(words["count"], **held), "key": "all"}
        if any(held.values()):
            line["seen"] = seen  # The entries Clear covers: a press after they change is refused, its question dropped.
            line["acts"] = [{"id": "clear", "label": words["clear"], "icon": words["icon_clear"], "sure": True}]
        return [{**row, "items": [line]}]

    def apply(self, setting, message):
        words = setting["fields"]["live_words"]
        feed = self.feed_of()
        if feed is None or message.get("op") != "run" or message.get("act") != "clear" or message.get("key") != "all":
            raise ValueError(words["not_offered"])
        if not isinstance(message.get("seen"), str) or feed.clear_all(expect=message["seen"]) is None:
            raise ValueError(words["not_offered"])  # Entries came or went since he pressed Clear the first time.
        return "saved"


def _fill(text, **values):
    for key, value in values.items():
        text = text.replace("{" + key + "}", str(value))
    return text
