"""The one speech queue (REQ-0044; docs/reference/overlay-buttons/voice.md, The speech queue), ported from Synapse_Overlay's
voice/speech.py: everything the HUD says goes through Speech, one item after another.

An item is a text to read on one speaker. request() takes a route's speech request for a complete entry (REQ-0042,
when the HUD has routes and entries: entry is the entry itself), say() a plain sentence, attempt() a try from the Voice
page (Try it, Play alone, Hear it, a speaker's Test). Nothing is queued while Speak (voice_on) is off, and Speak turned
off however it was turned off (Settings, Mute, voice_set) stops everything at once (setting_changed()).

Two threads: the maker turns the next sentences into sound (engine.Engine.synth) at most AHEAD sentences ahead of the
one playing, carrying on into the next item, so a sentence is made while the one before plays; the player opens the
item's speaker (audio.DeviceOutput for pc-default and device:<name>, audio.PageOutput for a screen whose page plays
the same clips) and plays each sentence: the speaker's silence before it (its voice_speakers row's lead_first_ms
before an item's first sentence, lead_next_ms before the rest; a speaker not listed uses the first row), the sound at
voice_volume times that row's volume, then voice_pauses' sentence pause, and between_entries_s after the item. A
screen speaker no page of is showing now, a speaker Windows does not have, a headset switched off, a sentence that
cannot be made or speech rules that fail skip the item (said once per reason in the log) and the queue moves on.

stop() stops everything at once: the playing item is interrupted (its output closed, dropping what was buffered: heard
within one CHUNK_S piece) and every waiting item is dropped. A try cuts in: a try still playing or waiting is replaced,
the item playing pauses back to the front at the sentence it was in, the try is said, then the paused item carries on
from that sentence's start. now() says what is being said, with each word's time in the sentence playing (the
speaking panel and karaoke); tried() is the last try for the Voice page; clip() gives a screen's page a sentence as WAV.
Interruptions by the owner's input, arrivals, quiet times and the TV remote are REQ-0045's, not here.
"""
from __future__ import annotations

import itertools
import threading
import time
from collections import OrderedDict, deque

import numpy as np

from . import audio, rules
from .engine import RATE

AHEAD = 2  # Sentences made ahead of the one playing.
KEEP = 8  # Finished items kept for a page still fetching their clips.
SPEAKER = {"lead_first_ms": 150, "lead_next_ms": 0, "volume": 100, "sync_ms": 0}  # voice_speakers' row defaults.
SPEAK_OFF, NOTHING_TO_SAY = "speak_off", "nothing_to_say"  # Why attempt() refused: config.voice's words for each.


def chosen(entry, speak, reading):
    """(text, source, opening only) of entry that a route's read aloud (spoken, summary, all) asks to read."""
    if speak == "spoken" and entry.get("spoken"):
        return entry["spoken"], "spoken", False
    if speak in ("spoken", "summary") and entry.get("summary"):
        return entry["summary"], "summary", False
    return entry.get("text") or "", "text", speak != "all"


def speaker_row(values, speaker):
    """The voice_speakers row for speaker, else the first row (REQ-0044: speakers not listed use the first row), each
    field at its default where the row leaves it out."""
    rows = [r for r in values.get("voice_speakers") or () if isinstance(r, dict)]
    row = next((r for r in rows if r.get("speaker") == speaker), rows[0] if rows else {})
    return {**SPEAKER, **{k: v for k, v in row.items() if k in SPEAKER}}


def skip_kinds(reading):
    skip = reading.get("skip", ",".join(rules.KINDS))
    return tuple(k for k in (skip.split(",") if isinstance(skip, str) else skip) if k)


class Item:
    def __init__(self, n, text, speaker, values, rule_set, source="text", opening=False, entry=None, asked=False):
        reading = values.get("voice_reading") or {}
        self.id, self.text, self.speaker, self.values, self.source, self.entry = f"sp-{n}", text, speaker, values, \
            source, entry
        self.asked = asked  # A try: cuts in; a newer try takes its place.
        self.words = rules.words(text, rule_set, skip=skip_kinds(reading), say_skipped=reading.get("say_skipped", True),
                                 normalise=reading.get("normalise", True))
        self.sentences = rules.sentences(self.words, rule_set)
        if opening:
            self.sentences = self.sentences[:max(1, int(reading.get("fallback_sentences", 2)))]
        self.adjust = speaker_row(values, speaker)
        self.gain = values.get("voice_volume", 80) / 100 * self.adjust["volume"] / 100
        self.clips, self.making, self.wavs = {}, set(), {}
        self.offset = 0  # Where in its entry's text this item's text starts (Read aloud from here).
        self.n, self.first_n, self.state, self.started, self.wall, self.lead = 0, 0, "queued", None, 0.0, 0.0
        self.asked_at, self.heard_at, self.begun = time.monotonic(), None, None

    def lead_for(self, n):
        """The silence before sentence n: the first one before the sentence it starts (or carries on) at."""
        return (self.adjust["lead_first_ms"] if n == self.first_n else self.adjust["lead_next_ms"]) / 1000

    def sound(self, n):
        """Sentence n as played: its lead silence and its sound at this item's gain."""
        clip = self.clips[n]
        lead = np.zeros(int(self.lead_for(n) * RATE), dtype=np.float32)
        return np.concatenate([lead, np.clip(clip.audio * self.gain, -1.0, 1.0).astype(np.float32)])


class Speech:
    """engine: engine.Engine; values: callable giving the HUD-wide settings (Registry.look); rule_set: callable giving
    the compiled speech rules (rules.load over the store), RulesError when they fail; listening: callable(speaker) ->
    whether a page plays that screen speaker now; outputs: callable(speaker) -> an output (the audio boundary)."""

    def __init__(self, engine, values, rule_set, emit=print, listening=lambda speaker: False, outputs=None,
                 quiet=lambda: False, video=lambda: False):
        self.engine, self.values, self.rule_set, self.emit = engine, values, rule_set, emit
        self.listening, self.quiet, self.video = listening, quiet, video
        self.outputs = outputs or self._output
        self.cv = threading.Condition()
        self.pending, self.current, self.done = deque(), None, OrderedDict()
        self.gen, self.count, self.closed = 0, itertools.count(1), False
        self.said = set()  # Reasons already logged.
        self.threads = []
        self.on_change = []  # Callables told when what is being said changes (the speaking panel, the Voice page).
        # Called with (item, state, why) when an item's state changes (queued, speaking, paused, done, interrupted,
        # skipped): the Feed's delivery fields for the entry it reads.
        self.on_state = []
        self.last_try = None
        self.was_on = None  # Speak as last seen (setting_changed).

    # Start and stop ---------------------------------------------------------------------------------------------------
    def start(self):
        for name, run in (("voice-maker", self._maker), ("voice-player", self._player)):
            t = threading.Thread(target=run, name=name, daemon=True)
            t.start()
            self.threads.append(t)

    def close(self):
        self.stop("closing")
        with self.cv:
            self.closed = True
            self.cv.notify_all()
        for t in self.threads:
            t.join(5)

    def setting_changed(self):
        """A store listener: Speak turned off, however it was (Settings' Speak, Mute, voice_set), stops everything."""
        on = bool(self._settings().get("voice_on", True))
        was, self.was_on = self.was_on, on
        if was is not False and not on:  # Off the store's lock: the stop tells the panel and the window host.
            threading.Thread(target=self.stop, args=("Speak turned off",), daemon=True, name="voice-off").start()

    # What to say ------------------------------------------------------------------------------------------------------
    def _settings(self):
        return dict(self.values() or {})

    def _item(self, text, speaker, settings, **kw):
        """An Item, or None when the speech rules fail (said once: the voice reads nothing rather than code)."""
        try:
            return Item(next(self.count), text, speaker, settings, self.rule_set(), **kw)
        except rules.RulesError as e:
            self._say_once(str(e))
            return None

    def request(self, entry, speak="summary", speaker=audio.PC, when="always"):
        """A route's speech request for a complete entry (REQ-0042): queue what it says to read, where it says. None
        when nothing is queued (Speak off, its when holding it back, nothing to read, rules failing)."""
        settings = self._settings()
        if not settings.get("voice_on", True):
            return None
        urgent = entry.get("urgency") == "urgent"
        if not urgent and ((when == "not_quiet" and self.quiet()) or (when == "not_video" and self.video())):
            return None
        text, source, opening = chosen(entry, speak, settings.get("voice_reading") or {})
        item = self._item(text, speaker, settings, source=source, opening=opening, entry=entry.get("id"))
        return self._queue(item) if item is not None else None

    def read(self, entry, speaker=audio.PC, start=0):
        """A screen's Read aloud (Synapse_Overlay speech.py read): the entry's whole text from character start on,
        cutting in now (what is being said stops, why read). None when nothing is queued."""
        settings = self._settings()
        if not settings.get("voice_on", True):
            return None
        start = max(0, int(start))
        item = self._item(entry.get("text", "")[start:], speaker, settings, source="text", entry=entry.get("id"))
        if item is None:
            return None
        item.offset = start
        self.stop("read aloud", why="read")
        return self._queue(item)

    def say(self, text, speaker=audio.PC):
        """Queue a plain sentence at the end (nothing while Speak is off)."""
        settings = self._settings()
        if not settings.get("voice_on", True):
            return None
        item = self._item(text, speaker, settings, source="said")
        return self._queue(item) if item is not None else None

    def attempt(self, text, speaker=audio.PC, change=None):
        """A try from the Voice page: text said now on speaker with change (settings for it alone, one voice) over the
        settings. It replaces a try still playing or waiting, cuts in (the item playing pauses to the front at its
        sentence and carries on after) and is said in quiet hours and over video, as the owner asked for it. Returns the
        item, or why not as a string: SPEAK_OFF, NOTHING_TO_SAY (config.voice words them) or the rules' failure."""
        settings = {**self._settings(), **(change or {})}
        if not settings.get("voice_on", True):
            return SPEAK_OFF
        try:
            item = Item(next(self.count), text, speaker, settings, self.rule_set(), source="try", asked=True)
        except rules.RulesError as e:
            self._say_once(str(e))
            return str(e)
        if not item.sentences:
            return NOTHING_TO_SAY
        with self.cv:
            self.last_try = item
            for old in [p for p in self.pending if p.asked]:
                self.pending.remove(old)
            if self.current is not None and self.current.asked:
                self._halt(self.current)
            elif self.current is not None:
                self._shelve()
            self.pending.appendleft(item)
            self.cv.notify_all()
        self._changed()
        return item

    def tried(self):
        """The last try as the Voice page shows it, or None: {text, speaker, state, words [[word index, start, end]]
        over every sentence made (seconds from its sound's start), started (epoch seconds its sound began, after its
        lead and shifted by the speaker's sync_ms; None until it plays), first_s (from asking to its first sound),
        length_s, rate}."""
        with self.cv:
            item = self.last_try
            if item is None:
                return None
            words, at, length = [], 0.0, 0.0
            pause = float((item.values.get("voice_pauses") or {}).get("sentence_s", 0.25))
            for n in range(len(item.sentences)):
                clip = item.clips.get(n)
                if clip is None or isinstance(clip, Exception):
                    break
                lead = item.lead_for(n) if n else 0.0
                words += [[i, round(at + lead + s, 3), round(at + lead + e, 3)] for i, s, e in clip.words]
                at += lead + clip.duration + (pause if n + 1 < len(item.sentences) else 0.0)
                length += clip.duration
            started = None
            if item.heard_at is not None:
                started = round(item.heard_at + item.lead_for(item.first_n) + item.adjust["sync_ms"] / 1000, 3)
            return {"text": item.text, "speaker": item.speaker, "state": item.state, "words": words,
                    "said": [w["text"] for w in item.words], "started": started,
                    "first_s": None if item.begun is None else round(item.begun - item.asked_at, 2),
                    "length_s": round(length, 2), "rate": RATE}

    def _queue(self, item):
        if not item.sentences:
            return None
        with self.cv:
            self.pending.append(item)
            self.cv.notify_all()
        self._state(item, "queued")
        return item

    def _state(self, item, state, why=None):
        """Tell on_state an item's new state, with how far it got (characters of the text it reads)."""
        if item.entry is None:
            return
        for call in list(self.on_state):
            try:
                call(item, state, why)
            except Exception as e:  # noqa: BLE001 - a listener's fault never stops speech.
                self._say_once(f"a listener failed: {type(e).__name__}: {e}"[:300])

    # Under the lock: what a stop or a try does to the queue.
    def _shelve(self):
        """Pause the playing item: back to the front of the queue at the sentence it was in."""
        item = self.current
        self.gen += 1
        self.current = None
        item.state, item.started, item.first_n = "paused", None, item.n
        item.wavs.clear()  # Its first sentence now has the first silence before it.
        self.pending.appendleft(item)
        self.cv.notify_all()
        self._state(item, "paused")

    def _halt(self, item, why="stop"):
        self.gen += 1
        self.current = None
        item.state = "interrupted"
        self._keep(item)
        self.cv.notify_all()
        self._state(item, "interrupted", why)

    def stop(self, by="the PC's Stop", why="stop"):
        """Stop speaking now: the playing item is interrupted and every waiting one dropped. {"stopped": bool}. why:
        the reason an entry's delivery stops record (stop, or read when a Read aloud took over)."""
        with self.cv:
            playing, dropped = self.current, list(self.pending)
            self.pending.clear()
            if playing is None and not dropped:
                return {"stopped": False}
            if playing is not None:
                self._halt(playing, why)
            for item in dropped:
                item.state = "interrupted" if item.state == "paused" else "skipped"
                self._state(item, item.state, why if item.state == "interrupted" else None)
            self.gen += 1
            self.cv.notify_all()
        self.emit({"voice": "stopped", "by": by, "dropped": len(dropped)})
        self._changed()
        return {"stopped": True}

    # Threads ----------------------------------------------------------------------------------------------------------
    def _next_job(self):
        """(item, sentence) to make next, or None: the sentence playing if it is not made yet, then at most AHEAD
        sentences past it, into the next items."""
        ahead = 0
        for item in ([self.current] if self.current else []) + list(self.pending)[:AHEAD]:
            playing = item is self.current
            for n in range(item.n, len(item.sentences)):
                if n in item.clips or n in item.making:
                    ahead += not (playing and n == item.n)
                    continue
                return (item, n) if (playing and n == item.n) or ahead < AHEAD else None
        return None

    def _maker(self):
        while True:
            with self.cv:
                job = None if self.closed else self._next_job()
                while job is None and not self.closed:
                    self.cv.wait(0.5)
                    job = self._next_job()
                if self.closed:
                    return
                item, n = job
                item.making.add(n)
                gen = self.gen
            first, end = item.sentences[n]
            try:
                clip = self.engine.synth([(w["i"], w["say"]) for w in item.words[first:end]], item.values)
            except Exception as e:  # noqa: BLE001 - a sentence that cannot be made skips its item, said once.
                clip = e
                self._say_once(f"a sentence could not be made: {type(e).__name__}: {e}"[:300])
            with self.cv:
                item.making.discard(n)
                if gen == self.gen or item in self.pending or item is self.current:
                    item.clips[n] = clip
                self.cv.notify_all()

    def _player(self):
        while True:
            with self.cv:
                if self.closed:
                    return
                if self.current is None and self.pending:
                    self.current = self.pending.popleft()
                    self.cv.notify_all()  # The maker may make one more ahead now.
                item, gen = self.current, self.gen
                if item is None:
                    self.cv.wait(0.2)
            if item is not None:
                self._play(item, gen)

    def _play(self, item, gen):
        stop = lambda: self.gen != gen or self.closed  # noqa: E731
        try:
            if not audio.is_device(item.speaker) and not self.listening(item.speaker):
                raise audio.SpeakerError(f"no page of {item.speaker} is showing now")
            out = self.outputs(item.speaker)
        except audio.SpeakerError as e:
            self._say_once(str(e))
            self._finish(item, gen, "skipped")
            return
        try:
            item.state = "speaking"
            self._state(item, "speaking")
            pauses = item.values.get("voice_pauses") or {}
            while item.n < len(item.sentences):
                with self.cv:
                    while item.n not in item.clips and not stop():
                        self.cv.wait(0.2)
                    if stop():
                        return
                    clip = item.clips[item.n]
                if isinstance(clip, Exception):
                    self._finish(item, gen, "skipped")
                    return
                sound = item.sound(item.n)
                item.lead = item.lead_for(item.n)
                item.started, item.wall = time.monotonic(), time.time()
                if item.begun is None:  # A try's first words in.
                    item.begun, item.heard_at = item.started + item.lead, item.wall
                elif item.n == item.first_n:
                    item.heard_at = item.wall
                self._changed()
                out.play(sound, stop)
                if stop():
                    return
                pause = float(pauses.get("sentence_s", 0.25))
                if item.n + 1 < len(item.sentences) and pause:
                    out.play(np.zeros(int(pause * RATE), dtype=np.float32), stop)
                with self.cv:
                    if stop():
                        return
                    item.n += 1
                    self.cv.notify_all()
            out.drain(stop)
            if stop():
                return
            self._finish(item, gen, "done")
            between = float(pauses.get("between_entries_s", 0.75))
            if between:
                out.play(np.zeros(int(between * RATE), dtype=np.float32), stop)
        except audio.SpeakerError as e:
            self._say_once(str(e))
            self._finish(item, gen, "skipped")
        finally:
            out.close()

    def _output(self, speaker):
        return audio.DeviceOutput(speaker, RATE) if audio.is_device(speaker) else audio.PageOutput(speaker, RATE)

    def _finish(self, item, gen, state):
        with self.cv:
            if gen != self.gen or self.current is not item:
                return
            item.state = state
            self.current = None
            self._keep(item)
            self.cv.notify_all()
        self._state(item, state)
        self._changed()

    def _keep(self, item):
        self.done[item.id] = item
        while len(self.done) > KEEP:
            self.done.popitem(last=False)

    # Reporting --------------------------------------------------------------------------------------------------------
    def _say_once(self, reason):
        if reason not in self.said:
            self.said.add(reason)
            self.emit({"voice": "skipped", "reason": reason})

    def _changed(self):
        for call in list(self.on_change):
            try:
                call()
            except Exception as e:  # noqa: BLE001 - a listener's fault never stops speech.
                self._say_once(f"a listener failed: {type(e).__name__}: {e}"[:300])

    def now(self):
        """What is being said: {speaking, item, speaker, source, sentence, sentences, text (the sentence's words), started
        (epoch seconds its sound began, after its lead, plus the speaker's sync_ms), words [[index, start, end]]};
        just {speaking} between sentences or while nothing is."""
        with self.cv:
            item = self.current
            if item is None or item.started is None:
                return {"speaking": item is not None or bool(self.pending)}
            clip = item.clips.get(item.n)
            first, end = item.sentences[min(item.n, len(item.sentences) - 1)]
            return {"speaking": True, "item": item.id, "speaker": item.speaker, "source": item.source,
                    "asked": item.asked, "sentence": item.n, "sentences": len(item.sentences),
                    "text": " ".join(w["text"] for w in item.words[first:end]),
                    "started": round(item.wall + item.lead + item.adjust["sync_ms"] / 1000, 3),
                    "words": [list(w) for w in clip.words] if clip is not None and not isinstance(clip, Exception)
                    else []}

    def clip(self, item_id, n, speaker):
        """Sentence n of item item_id as WAV bytes, when speaker (a screen's) is its speaker; else None."""
        with self.cv:
            item = self.current if self.current is not None and self.current.id == item_id else self.done.get(item_id)
            if item is None or item.speaker != speaker or not isinstance(n, int) or isinstance(n, bool):
                return None
            clip = item.clips.get(n)
            if clip is None or isinstance(clip, Exception):
                return None
            if n not in item.wavs:
                item.wavs[n] = audio.wav(item.sound(n), RATE)
            return item.wavs[n]
