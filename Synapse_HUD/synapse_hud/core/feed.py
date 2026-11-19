"""In-memory questions and final answers for the screens' Feed (REQ-0041–0043)."""
from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timezone
from hashlib import sha256
from itertools import islice
import json
import re
from secrets import token_hex
from threading import RLock
import time

from .tree import Tree

POST_STREAM = {"input_post": "input", "output_post": "output"}
SETTINGS = frozenset({"io_grants", "io_routes", "io_keep", "io_split_qa", "io_explanation_source", "io_quiz_controls"})
ENTRY_LIMIT = 2000  # Per stream, as in Synapse_Overlay.
BYTE_LIMIT = 20_000_000  # Per stream, accounting for option labels and other posted text.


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
    targets, voice = set(), None
    for route in routes:
        if not route.get("on", True) or route["stream"] != entry["stream"]:
            continue
        if any(allowed and entry[key] not in allowed for key, allowed in (
                ("from", words_in(route.get("from"))), ("kind", words_in(route.get("kinds"))),
                ("urgency", words_in(route.get("urgency"))))):
            continue
        targets.add(route["target"])
        if voice is None and route.get("speak", "never") != "never":
            voice = (route["speak"], route.get("speaker", "pc-default"), route.get("when", "always"))
        if route.get("stop"):
            break
    return targets, voice


def routed_to(entry, targets, routes, version):
    return bool(entry["targets"] & targets and
                (entry["routes_version"] == version or dispatch(routes, entry)[0] & targets))


class Feed:
    def __init__(self, store, speak=None, emit=lambda event: None, clock=time.time):
        self.store, self.tree = store, Tree(store)
        self.speak, self.emit, self.clock = speak, emit, clock
        self.lock = RLock()
        self.entries = {"input": OrderedDict(), "output": OrderedDict()}
        self.seq = dict.fromkeys(self.entries, 0)
        self.bytes = dict.fromkeys(self.entries, 0)
        self.keys = {}
        self.listeners = []  # Run after an entry is posted or the Feed is cleared (the window host's redraw).

    def _values(self):
        return self.tree.settings("store.settings")["values"]

    @staticmethod
    def _permitted(grants, caller, stream):
        matches = [row for row in grants if row["principal"] == caller]
        return len(matches) == 1 and bool(matches[0].get(f"{stream}_post"))

    def permissions_for(self, caller):
        grants = self._values()["io_grants"]
        answers = {tool: "allow" if self._permitted(grants, caller, stream) else "deny"
                   for tool, stream in POST_STREAM.items()}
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

    def post(self, stream, caller, args):
        with self.store.lock, self.lock:
            values, now = self._values(), self.clock()
            if not self._permitted(values["io_grants"], caller, stream):
                raise FeedError(403, "no_grant", "the owner must grant this principal permission to post on this stream")
            self._prune(now, values["io_keep"])
            try:
                encoded = json.dumps(args, sort_keys=True, ensure_ascii=False).encode("utf-8")
            except UnicodeEncodeError:
                raise FeedError(400, "bad_text", "Feed entries must use valid Unicode") from None
            fingerprint_of = sha256(encoded).hexdigest()
            key = (caller, stream, args["client_id"]) if "client_id" in args else None
            if key in self.keys:
                entry = self.entries[stream][self.keys[key]]
                if entry["fingerprint"] != fingerprint_of:
                    raise FeedError(409, "client_id_conflict", "client_id is already bound to different inputs")
                return dict(entry["receipt"])
            selected = None
            size = len(encoded)
            if stream == "output":
                question = self.entries["input"].get(args["in_reply_to"])
                if (question is None or question["from"] != caller or
                        question["conversation"] != args["conversation"]):
                    raise FeedError(409, "question_unavailable", "use a held question of yours in the same conversation")
                options = {opt["id"]: opt for opt in question.get("options", [])}
                selected_ids = args.get("selected_options", [])
                if not set(selected_ids) <= options.keys():
                    raise FeedError(400, "bad_options", "selected_options must name options on the linked question")
                selected = [options[option] for option in selected_ids]
                # An answer keeps these labels even after the question leaves the input stream.
                size += len(json.dumps({"selected": selected}, ensure_ascii=False).encode("utf-8"))
            else:
                options = [opt["id"] for opt in args.get("options", [])]
                if len(set(options)) != len(options):
                    raise FeedError(400, "bad_options", "question option IDs must be unique")
            if size > BYTE_LIMIT:
                raise FeedError(413, "entry_too_large", "the entry exceeds the stream's memory budget")
            expires = float("inf")
            if "expires_at" in args:
                try:
                    expiry = datetime.fromisoformat(args["expires_at"].replace("Z", "+00:00"))
                    if expiry.tzinfo is None:
                        raise ValueError
                    expires = (expiry - datetime(1970, 1, 1, tzinfo=timezone.utc)).total_seconds()
                except (ValueError, OverflowError):
                    raise FeedError(400, "bad_expiry", "expires_at must be an ISO date and time with a timezone") from None
                if expires <= now:
                    raise FeedError(400, "bad_expiry", "expires_at must be in the future")
            self.seq[stream] += 1
            entry_id = "io-" + token_hex(8)
            receipt = {"id": entry_id, "seq": self.seq[stream], "stream": stream}
            entry = {**args, **receipt, "receipt": receipt, "from": caller, "at": now, "expires": expires,
                     "key": key, "fingerprint": fingerprint_of, "size": size,
                     "urgency": args.get("urgency", "needs_you")}
            if selected is not None:
                entry["selected"] = selected
            entry["routes_version"] = fingerprint(values["io_routes"])
            entry["targets"], voice = dispatch(values["io_routes"], entry)
            self.entries[stream][entry_id] = entry
            self.bytes[stream] += entry["size"]
            if key is not None:
                self.keys[key] = entry_id
            while len(self.entries[stream]) > ENTRY_LIMIT or self.bytes[stream] > BYTE_LIMIT:
                self._drop(stream, next(iter(self.entries[stream])))
        self._changed()
        if voice and self.speak is not None:
            try:
                self.speak(entry, *voice)
            except Exception as error:
                self.emit({"feed_speech": type(error).__name__})
        return dict(receipt)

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

    def screen(self, name, kind, same_name=False, version=None):
        with self.store.lock, self.lock:
            values = self._values()
            self._prune(self.clock(), values["io_keep"])
            # A named route must address exactly one configured screen.
            targets = {kind} if same_name else {kind, screen_target(name)}
            routes = values["io_routes"]
            routes_version = fingerprint(routes)
            panes = []
            for pane in values["io_split_qa"]:
                stream = pane["stream"]
                entries = list(islice((entry for entry in reversed(self.entries[stream].values())
                                       if routed_to(entry, targets, routes, routes_version)), pane["keep"]))
                panes.append({"title": pane["title"], "share": pane["share"], "stream": stream,
                              "entries": [self._shown(entry) for entry in reversed(entries)]})
            question_ids = {entry["id"] for pane in panes if pane["stream"] == "input" for entry in pane["entries"]}
            for pane in panes:
                for entry in pane["entries"]:
                    if entry.get("in_reply_to") not in question_ids:
                        entry.pop("in_reply_to", None)
            current = fingerprint(panes)
            reply = {"layout": "split-qa", "version": current}
            if current != version:
                reply["panes"] = panes
            return reply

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
            targets = {screen_target(name)}
            question = next((entry for entry in reversed(self.entries["input"].values())
                             if entry["from"] == publisher and routed_to(entry, targets, routes, version)), None)
            if question is None:
                return None
            answer = next((entry for entry in reversed(self.entries["output"].values())
                           if entry["from"] == publisher and entry["in_reply_to"] == question["id"]
                           and routed_to(entry, targets, routes, version)), None)
            service, qid = source.get("service"), question.get("client_id")
            rid = answer.get("client_id") if answer else None
            key = fingerprint([service, question["id"], answer["id"]]) if service and qid and rid else None
            return {"question": question["text"], "answered": answer is not None, "key": key,
                    "service": service, "question_id": qid, "request_id": rid,
                    "answer_id": answer["id"] if answer is not None else None}

    @staticmethod
    def _shown(entry):
        # Only fields used by this renderer cross the screen boundary.
        visible = ("id", "text", "options", "summary", "in_reply_to", "selected")
        return {key: entry[key] for key in visible if key in entry}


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
            line["seen"] = seen  # The entries Clear covers: a press after they change is refused, and its question dropped.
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
