"""The speaking panel and the Voice page's live parts (REQ-0044; docs/reference/overlay-buttons/voice.md, The speaking
panel and Stop, Voice page), ported from Synapse_Overlay's voice/panel.py and voice/cogpage.py. Every word, control,
dock and row they use is named by config.voice (kind voice_page); this only gives the data a record cannot hold and
carries out the clicks.

SpeakingPanel: the dock config.voice names (hud.voice, show when opened) opens beside its dock when an item starts
being said and closes when speech ends. Its two texts take the window host's values: where (the speaker in words and
which sentence of how many) and said (the sentence, TEXT_MOST characters at most). Its Stop is a button whose
behaviour runs voice.stop. The owner's x hides it until the next item starts.

VoicePage: the Settings rows config.voice names get their status line and controls (Registry.extras and acts):
Speak's state (ready, loads with the first sentence, or why it cannot load), Try it's Play (its sentence on its
speaker) and what the last try did, each voice row's Play alone, each pronunciation's Hear it, each speaker's Test (the
test sentence on that speaker), the model file's diagnostics (file and pin, word timing, versions) and the runtime's
recent sentence times. Each play is a try (Speech.attempt): it cuts in and is said in quiet hours and over video.
"""
from __future__ import annotations

import time
from importlib import metadata

from ..settings import SettingsError, shown_label
from . import audio, models, speech as speech_

CONFIG = "config.voice"
TEXT_MOST = 300  # The panel's sentence and a try's sentence.


def config(store):
    node = store.get(CONFIG)
    return node["fields"] if node is not None and node["kind"] == "voice_page" else None


def fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def where(words, speaker):
    """A speaker id in config.voice's words (Synapse_Overlay voice/panel.py where): pc-default and screen:<name> by
    their words, device:<name> by the name Windows gives it."""
    if speaker == audio.PC:
        return words["pc_default"]
    if speaker.startswith(audio.DEVICE):
        return speaker[len(audio.DEVICE):]
    if speaker.startswith(audio.SCREEN):
        return fill(words["screen"], name=speaker[len(audio.SCREEN):])
    return speaker


def _cut(text, most):
    return text if len(text) <= most else text[:most - 1] + "…"


def _version(name):
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return "not installed"


class SpeakingPanel:
    """view: behaviours.View (the panel opens and closes in it); redraw: called when its texts change."""

    def __init__(self, store, view, speech, redraw=lambda: None):
        self.store, self.view, self.speech, self.redraw = store, view, speech, redraw
        self.opened_for, self.hidden = None, None  # The item it was opened for; the item the owner closed it on.
        speech.on_change.append(self.changed)
        view.listeners.append(self._view_changed)

    def _cfg(self):
        return config(self.store)

    def values(self):
        """{node id: text} for the panel's where and said texts (the window host's view values)."""
        c = self._cfg()
        now = self.speech.now()
        if c is None or not now.get("item"):
            return {}
        line = fill(c["words"]["where_line"], where=where(c["words"], now["speaker"]), n=now["sentence"] + 1,
                    m=now["sentences"])
        return {c["where"]: line, c["said"]: _cut(now.get("text") or "", TEXT_MOST)}

    def changed(self):
        """Speech changed: open the panel for a new item, close it when speech ends, else draw its texts again."""
        c = self._cfg()
        if c is None:
            return
        item = self.speech.now().get("item")
        speaking = self.speech.now().get("speaking")
        if not speaking:
            self.hidden = None
        if item is None:
            if not speaking and self.opened_for is not None:
                self.opened_for = None
                self.view.close(c["panel"])
            self.redraw()
            return
        if item == self.hidden:
            return
        if self.opened_for is None:
            self.opened_for = item
            self.view.open(c["panel"], c["beside"])
        else:
            self.opened_for = item
            self.redraw()

    def _view_changed(self, view, raised):
        """The panel closed while it was open for an item and nothing here closed it: the owner's x (until the next item)."""
        c = self._cfg()
        if c is None or self.opened_for is None or view.is_open(c["panel"]):
            return
        self.hidden, self.opened_for = self.opened_for, None


class VoicePage:
    """registry: the window host's settings Registry; voice: service.Voice."""

    def __init__(self, store, registry, voice):
        self.store, self.registry, self.voice = store, registry, voice
        self.speech, self.engine = voice.speech, voice.engine
        self.versions = None
        c = config(store)
        if c is None:
            return
        s = c["settings"]
        registry.extras.update({s["state"]: self.state, s["try"]: self.try_line, s["diagnostics"]: self.diagnostics,
                                s["timings"]: self.timings, s["voice"]: self._row_act("voice"),
                                s["word"]: self._row_act("word"), s["speaker"]: self._row_act("speaker")})
        registry.acts.update({s["try"]: self.play_try, s["voice"]: self.play_alone, s["word"]: self.hear_it,
                              s["speaker"]: self.test})
        registry.speakers = voice.speakers

    def _cfg(self):
        return config(self.store) or {"words": {}, "states": {}, "acts": {}, "settings": {}}

    # What the rows say ---------------------------------------------------------------------------------------------
    def state(self, row):
        w = self._cfg()["words"]
        if self.engine.kokoro is not None:
            return {"status": {"state": "running", "text": w["ready"]}}
        if self.engine.failed:
            return {"status": {"state": "failed", "text": _cut(fill(w["not_ready"], reason=self.engine.failed), 160)}}
        return {"status": {"state": "stopped", "text": w["idle"]}}

    def try_line(self, row):
        c = self._cfg()
        w, act = c["words"], c["acts"]["try"]
        tried = self.speech.tried()
        if tried is None:
            return {"status": {"state": "stopped", "text": w["try_idle"]}, "acts": [dict(act)]}
        state = c["states"].get(tried["state"], tried["state"])
        said_where = where(w, tried["speaker"])
        text = fill(w["try_heard"], state=state, where=said_where, first=tried["first_s"], length=tried["length_s"]) \
            if tried["first_s"] is not None else fill(w["try_state"], state=state, where=said_where)
        look = {"speaking": "running", "queued": "starting", "paused": "starting", "skipped": "failed"}
        return {"status": {"state": look.get(tried["state"], "stopped"), "text": text}, "acts": [dict(act)]}

    def diagnostics(self, row):
        c, values = self._cfg(), self.voice.values()
        w = c["words"]
        model = values.get("voice_model")
        try:
            rec, pack = self.voice.pins(model)
        except models.ModelError as e:
            return {"status": {"state": "failed", "text": _cut(str(e), 160)}}
        loaded = self.engine.kokoro is not None and self.engine.loaded and self.engine.loaded[0] == model
        if self.versions is None:
            self.versions = {n: _version(n) for n in ("kokoro-onnx", "onnxruntime", "misaki")}
        voices = sum(1 for n in self.store.children(models.STORE) if n["kind"] == "voice")
        setting = self.registry.by_path("voice_language")  # Its labels word each language.
        labels = (setting["fields"].get("labels") or {}) if setting is not None else {}
        language = labels.get(str(values.get("voice_language")), str(values.get("voice_language") or ""))
        f = rec["fields"]
        text = fill(w["diagnostics"], file=f["file"], mb=f"{f['size'] / 1e6:.1f}", sha=f["sha256"][:12],
                    pin=w["pin_matched"] if loaded else w["pin_unchecked"],
                    timing=w["timing_present"] if loaded else w["timing_unchecked"], pack=pack["fields"]["file"],
                    voices=voices, kokoro=self.versions["kokoro-onnx"], onnxruntime=self.versions["onnxruntime"],
                    misaki=self.versions["misaki"], language=language)
        return {"status": {"state": "running" if loaded else "stopped", "text": text}}

    def timings(self, row):
        w = self._cfg()["words"]
        made = list(self.engine.made)
        if not made:
            return {"status": {"state": "stopped", "text": w["timings_none"]}}
        text = " · ".join(fill(w["timing"], at=time.strftime("%H:%M:%S", time.localtime(m["at"])), s=f"{m['s']:.2f}",
                               chars=m["chars"]) for m in made)
        return {"status": {"state": "running", "text": text}}

    def _row_act(self, which):
        return lambda row: {"acts": [dict(self._cfg()["acts"][which])]}

    # What the controls do ------------------------------------------------------------------------------------------
    def _try(self, text, speaker, change=None):
        if not str(text or "").strip():
            raise SettingsError(self._cfg()["words"]["nothing_typed"])
        got = self.speech.attempt(str(text)[:TEXT_MOST], speaker, change)
        if isinstance(got, str):  # Why not: Speak off and nothing to say in config.voice's words, else the rules'.
            raise SettingsError(self._cfg()["words"][got] if got in (speech_.SPEAK_OFF, speech_.NOTHING_TO_SAY)
                                else got)
        return "playing"

    def _row(self, which, index, label):
        """The row of the setting config.voice names for which, once index and label still name it."""
        node = self.store.get(self._cfg()["settings"][which])
        rows = self.registry.value(node) or []
        if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(rows) \
                or self.registry.row_name(node, rows[index]) != label:
            raise SettingsError(self._cfg()["words"]["stale_row"])
        return rows[index]

    def _offered(self, which, act, index=None, label=None):
        if act != self._cfg()["acts"][which]["id"]:
            raise SettingsError(f"no control {shown_label(str(act))[:40]} here")

    def _try_values(self):
        return self.voice.values().get("voice_try") or {}

    def play_try(self, index, label, act):
        self._offered("try", act)
        t = self._try_values()
        return self._try(t.get("sentence"), t.get("speaker") or audio.PC)

    def play_alone(self, index, label, act):
        self._offered("voice", act)
        voice = self._row("voice", index, label)["voice"]
        t = self._try_values()
        return self._try(t.get("sentence"), t.get("speaker") or audio.PC,
                         {"voice_voice": [{"voice": voice, "weight": 100}]})

    def hear_it(self, index, label, act):
        self._offered("word", act)
        return self._try(self._row("word", index, label)["word"], self._try_values().get("speaker") or audio.PC)

    def test(self, index, label, act):
        self._offered("speaker", act)
        speaker = self._row("speaker", index, label)["speaker"]
        return self._try(self.voice.values().get("voice_test"), speaker)
