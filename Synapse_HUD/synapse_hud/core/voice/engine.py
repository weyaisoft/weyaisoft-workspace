"""Kokoro in the HUD's process (REQ-0044; docs/reference/overlay-buttons/voice.md, Engine), ported from Synapse_Overlay's
voice/engine.py: one sentence of displayed words in, its sound and each word's time out.

Engine loads Kokoro when it is first asked for a sentence and keeps it warm: the voice_model setting's record (a
voice_model in store.voices) and the voices file it names, each checked against its pin first (a missing or different
file is a ModelError naming scripts/get_kokoro.py), opened with onnxruntime on the CPU provider only (no graphics card
is ever asked for), voice_runtime's threads for one operator and one between operators; a model without the duration
output is refused. A change of model or threads loads again at the next sentence. Nothing here starts a process:
espeak-ng is a library (espeakng-loader), misaki and spaCy run in this process, and spaCy's English model comes from
requirements.txt, never downloaded at run time (a missing one is a ModelError).

Each displayed word is turned into sounds on its own: its spoken form (rules.words) through misaki's British or
American lexicon with espeak-ng for words it does not know (or espeak-ng alone: voice_runtime's pronouncer), a
voice_pronunciation row first (its phonemes, or its plain respelling said instead), only the sounds the model knows
kept, cached. A sentence's sounds are those words' sounds joined by single spaces, so each word's span in them is
known; create_timed reports when each sound starts and ends, and map_timings gives each word the start of its first
sound and the end of its last. synth(words, settings) returns a Clip: 24 kHz mono float32 audio and [(word index,
start s, end s)] per spoken word. The voice is voice_voice: one voice, or up to four blended by weight.
"""
from __future__ import annotations

import threading
import time
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import models

RATE = 24_000
WARM = "Ready."
CACHE_MOST = 4000  # Words' sounds kept.
DEFAULT_VOICE = "bf_isabella"  # Kokoro's id of voice_voice's shipped default (voice.bf_isabella).
ENDS = ".!?…"
MADE_KEPT = 5  # Sentences whose making time the Voice page shows.


@dataclass
class Clip:
    audio: np.ndarray
    rate: int = RATE
    words: list = field(default_factory=list)  # [(word index, start s, end s)]

    @property
    def duration(self):
        return len(self.audio) / self.rate


def map_timings(spans, phonemes, timings):
    """[(word index, start, end)] from spans [(word index, first char, end char)] in phonemes and timings
    [(phoneme, start, end)] in the order the model spoke them. A timing is matched to the next character of phonemes
    that is its phoneme, so characters the model gave no time (a batch join's space) are skipped."""
    at, times = 0, [None] * len(phonemes)
    for ph, start, end in timings:
        while at < len(phonemes) and phonemes[at] != ph:
            at += 1
        if at >= len(phonemes):
            break
        times[at] = (start, end)
        at += 1
    out = []
    for index, first, last in spans:
        got = [times[k] for k in range(first, last) if times[k] is not None]
        if got:
            out.append((index, round(got[0][0], 3), round(max(t[1] for t in got), 3)))
    return out


def join(sounds):
    """(phonemes, spans) for [(word index, its sounds)]: the sounds joined by single spaces and each word's span in
    them; ends with a full stop when the last word ends without a sentence mark, so the voice falls at the end."""
    text, spans = "", []
    for index, ps in sounds:
        if not ps:
            continue
        if text:
            text += " "
        spans.append((index, len(text), len(text) + len(ps)))
        text += ps
    if text and text[-1] not in ENDS:
        text += "."
    return text, spans


class Engine:
    """folder: runtime/models/kokoro. pins: callable(model record id) -> (model record, voices record), or ModelError.
    voice_of: callable(voice record id) -> Kokoro's voice id or None. make_session, make_kokoro, make_g2p: stand-ins
    for tests."""

    def __init__(self, folder, pins, voice_of, emit=print, make_session=None, make_kokoro=None, make_g2p=None):
        self.folder, self.pins, self.voice_of, self.emit = Path(folder), pins, voice_of, emit
        self.lock = threading.Lock()
        self.kokoro, self.loaded = None, None  # Kokoro and the (model id, threads) it was loaded with.
        self.g2p = {}  # (pronouncer, lang) -> callable(text) -> phonemes
        self.cache = OrderedDict()
        self.make_session = make_session or self._session
        self.make_kokoro = make_kokoro or self._kokoro
        self.make_g2p = make_g2p or self._g2p
        self.failed = None  # Why it last could not load (the Voice page's state).
        self.made = deque(maxlen=MADE_KEPT)  # The last sentences made: when, what, characters, seconds to make.

    # Loading ----------------------------------------------------------------------------------------------------------
    def problem(self, model):
        """Why Kokoro cannot load model (a record or file missing, or not the pinned one), or None. Reads the files."""
        try:
            rec, pack = self.pins(model)
        except models.ModelError as e:
            return str(e)
        for r in (rec, pack):
            why = models.check(models.path_of(self.folder, r), r["fields"])
            if why:
                return why
        return None

    def _session(self, path, threads):
        import onnxruntime as rt
        options = rt.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        options.log_severity_level = 3
        return rt.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])

    def _kokoro(self, session, voices):
        from kokoro_onnx import Kokoro
        return Kokoro.from_session(session, str(voices))

    def _g2p(self, pronouncer, lang):
        british = lang == "en-gb"
        if pronouncer == "espeak":
            from misaki import espeak
            fallback = espeak.EspeakFallback(british=british)
            return lambda text: "".join(fallback(_Word(text))[0] or "")
        import spacy
        if not spacy.util.is_package("en_core_web_sm"):  # misaki would download it in a child process: never.
            raise models.ModelError("spaCy's en_core_web_sm is not installed; run pip install -r requirements.txt")
        from misaki import en, espeak
        g2p = en.G2P(trf=False, british=british, fallback=espeak.EspeakFallback(british=british))
        return lambda text: g2p(text)[0]

    def load(self, model, threads=8):
        """Kokoro for model (a voice_model record id) and threads, loaded and warmed if it is not already."""
        with self.lock:
            if self.kokoro is not None and self.loaded == (model, threads):
                return self.kokoro
            why = self.problem(model)
            if why:
                self.failed = why
                raise models.ModelError(why)
            rec, pack = self.pins(model)
            kokoro = self.make_kokoro(self.make_session(models.path_of(self.folder, rec), threads),
                                      models.path_of(self.folder, pack))
            if not getattr(kokoro, "has_timings", False):
                self.failed = f"{rec['fields']['file']} reports no word timing"
                raise models.ModelError(f"{rec['fields']['file']} reports no word timing; run scripts/get_kokoro.py "
                                        f"--force")
            self.kokoro, self.loaded, self.failed = kokoro, (model, threads), None
            self.cache.clear()
            kokoro.create_timed(WARM, DEFAULT_VOICE, lang="en-gb")  # Warm: the first sentence comes quickly.
            self.emit({"voice": "Kokoro loaded", "model": model, "threads": threads})
            return kokoro

    # Words to sounds --------------------------------------------------------------------------------------------------
    def sounds(self, spoken, settings):
        """One displayed word's spoken form as the model's sounds (phonemes), only the sounds it knows."""
        runtime = settings.get("voice_runtime") or {}
        pronouncer, lang = runtime.get("pronouncer", "misaki"), settings.get("voice_language", "en-gb")
        override = _override(spoken, settings.get("voice_pronunciation") or [])
        key = (pronouncer, lang, spoken, override)
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key]
        if override and override[0] == "phonemes":
            ps = override[1]
        else:
            text = override[1] if override else spoken
            make = self.g2p.get((pronouncer, lang))
            if make is None:
                make = self.g2p[(pronouncer, lang)] = self.make_g2p(pronouncer, lang)
            ps = make(text)
        vocab = self.kokoro.tokenizer.vocab
        ps = " ".join("".join(c for c in ps if c in vocab or c.isspace()).split())
        self.cache[key] = ps
        while len(self.cache) > CACHE_MOST:
            self.cache.popitem(last=False)
        return ps

    def style(self, parts):
        """voice_voice's style table: one voice's, or several summed by weight. Voices the model lacks are left out."""
        voices = self.kokoro.voices
        known = []
        for p in parts or ():
            vid = self.voice_of(p.get("voice"))
            if vid in voices:
                known.append((vid, p.get("weight", 100)))
        if not known:
            return voices[DEFAULT_VOICE]
        if len(known) == 1:
            return voices[known[0][0]]
        total = sum(w for _, w in known)
        return sum(voices[v] * (w / total) for v, w in known).astype(np.float32)

    def synth(self, words, settings):
        """A Clip for words [(word index, spoken form)] (one sentence), with settings the voice_* values."""
        runtime = settings.get("voice_runtime") or {}
        kokoro = self.load(settings.get("voice_model"), int(runtime.get("threads", 8)))
        with self.lock:  # One sentence at a time: misaki and espeak-ng are not thread-safe.
            phonemes, spans = join([(i, self.sounds(s, settings)) for i, s in words if s])
            if not phonemes:
                return Clip(np.zeros(0, dtype=np.float32))
            pauses = settings.get("voice_pauses") or {}
            began = time.perf_counter()
            audio, rate, timings = kokoro.create_timed(
                phonemes, self.style(settings.get("voice_voice")), speed=float(settings.get("voice_speed", 1.0)),
                lang=settings.get("voice_language", "en-gb"), is_phonemes=True, trim=True,
                sentence_pause=float(pauses.get("sentence_s", 0.25)), clause_pause=float(pauses.get("clause_s", 0.1)),
                continuous=bool(settings.get("voice_flow", False)))
            said = " ".join(s for _, s in words if s)
            self.made.append({"at": time.time(), "said": said, "chars": len(said),
                              "s": round(time.perf_counter() - began, 3)})
        return Clip(np.asarray(audio, dtype=np.float32), rate,
                    map_timings(spans, phonemes, [(t.phoneme, t.start, t.end) for t in timings]))


class _Word:  # What misaki's espeak fallback reads from a token.
    def __init__(self, text):
        self.text = text


def _override(spoken, rows):
    """("phonemes", ps) or ("say", respelling) from voice_pronunciation rows for a spoken word, or None. The word is
    matched without its leading brackets and trailing punctuation, ignoring case unless the row says match_case."""
    lead = spoken[:len(spoken) - len(spoken.lstrip("([{\"'“‘"))]
    rest = spoken[len(lead):]
    core = rest.rstrip(".,;:!?…)]}\"'”’")
    trail = rest[len(core):]
    for row in rows:
        word = row.get("word") or ""
        if word and (core == word if row.get("match_case") else core.lower() == word.lower()):
            if row.get("phonemes"):
                return ("phonemes", lead + row["phonemes"] + trail)
            if row.get("say_as"):
                return ("say", lead + row["say_as"].replace("-", "").lower() + trail)
    return None
