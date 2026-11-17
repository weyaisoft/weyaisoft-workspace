"""The voice's running parts (REQ-0044): the engine, the speakers and the speech queue over the store, the named code
capabilities voice.say and voice.stop that behaviour records call (the speaking panel's Stop), and what voice_set
changes (Speak and Volume, as Synapse_Overlay's agent_tools.voice_set).

Voice(store, runtime) reads everything changeable from records: the model files' pins and the voices from
store.voices, the speech rules from store.speech_rules, every voice_* value from the HUD-wide settings on
store.settings (the Voice group). Its speakers' list is read on a thread of its own (audio.Devices); its queue runs
two threads (speech.Speech). start() and close() are the caller's.
"""
from __future__ import annotations

from ..settings import STORE as SETTINGS, Registry
from ..tree import Tree
from . import audio, models, rules
from .engine import Engine
from .speech import Speech

GROUP = "settings.voice"  # The Voice group's node: what voice_set is checked on.
VOICE_SET = {"on": "voice_on", "volume": "voice_volume"}  # voice_set's arguments and the settings they set.


class VoiceError(ValueError):
    pass


class Voice:
    """store: the HUD's store; runtime: its runtime folder (the model files under runtime/models/kokoro). outputs and
    read_devices: the audio boundary (tests put their own in its place); listening(speaker): whether a page plays
    that screen speaker now."""

    def __init__(self, store, runtime, emit=print, outputs=None, read_devices=audio.devices, listening=None,
                 engine=None):
        self.store, self.emit = store, emit
        self.tree = Tree(store)
        self.engine = engine or Engine(models.root(runtime), self.pins, self.voice_of, emit=emit)
        self.devices = audio.Devices(read=read_devices, emit=emit)
        self.speech = Speech(self.engine, self.values, lambda: rules.load(store), emit=emit,
                             listening=listening or (lambda speaker: False), outputs=outputs)
        store.listeners.append(self.speech.setting_changed)

    # What the engine and queue read --------------------------------------------------------------------------------
    def values(self):
        return self.tree.settings(SETTINGS)["values"] if self.store.get(SETTINGS) else {}

    def pins(self, model_id):
        """(voice_model record, its voice_pack record) for a model id; ModelError when either is not in the store."""
        rec = self.store.get(model_id) if isinstance(model_id, str) else None
        if rec is None or rec["kind"] != "voice_model" or rec["parent_id"] != models.STORE:
            raise models.ModelError(f"no voice model {str(model_id)[:60]} in {models.STORE}")
        pack = self.store.get(rec["fields"]["voices"])
        if pack is None or pack["kind"] != "voice_pack":
            raise models.ModelError(f"{model_id} names no voices file in {models.STORE}")
        return rec, pack

    def voice_of(self, voice_id):
        """Kokoro's id for a voice record id (voice.bf_isabella -> bf_isabella), or None."""
        rec = self.store.get(voice_id) if isinstance(voice_id, str) else None
        return rec["fields"]["voice"] if rec is not None and rec["kind"] == "voice" else None

    def speakers(self):
        return self.devices.names()

    # Running -------------------------------------------------------------------------------------------------------
    def start(self):
        self.speech.was_on = bool(self.values().get("voice_on", True))
        self.devices.start()
        self.speech.start()

    def close(self):
        self.speech.close()
        self.devices.close()

    # voice_set -----------------------------------------------------------------------------------------------------
    def set(self, wanted, by):
        """Speak and Volume at once through the settings' own checks (Registry.apply, as Settings writes them); Speak
        off stops what is being said (the store listener does, whoever turned it off). {set, on, volume}."""
        if not wanted or set(wanted) - set(VOICE_SET):
            raise VoiceError(f"name one or more of {', '.join(VOICE_SET)}")
        registry = Registry(self.store)
        for name, value in wanted.items():
            node = registry.by_path(VOICE_SET[name])
            if node is None:
                raise VoiceError(f"no setting {VOICE_SET[name]}")
            registry.apply(node["id"], {"op": "set", "value": value})
        if wanted.get("on") is False:
            self.speech.stop(f"voice_set by {by}")
        values = self.values()
        return {"set": dict(wanted), "on": bool(values.get("voice_on")), "volume": values.get("voice_volume")}


def capabilities(voice=None):
    """voice.say (a sentence on a speaker, through the one queue) and voice.stop (everything stops at once: the
    speaking panel's Stop). Without a voice both fail, saying the voice is not running."""
    from ..capabilities import Capability, CapabilityError

    def say(ctx):
        if voice is None:
            raise CapabilityError("the voice is not running")
        item = voice.speech.say(ctx.inputs["text"], ctx.inputs.get("speaker", audio.PC))
        ctx.report("done", result={"queued": item is not None})

    def stop(ctx):
        if voice is None:
            raise CapabilityError("the voice is not running")
        ctx.report("done", result=voice.speech.stop(f"{ctx.element['id']} by {ctx.caller}"))

    speaker = {"type": "string", "maxLength": 107,
               "pattern": "^(pc-default|device:[^\\x00-\\x20\\x7f][^\\x00-\\x1f\\x7f]*|screen:[a-z0-9-]+)$"}
    return [Capability("voice.say", "Says a sentence aloud through the one speech queue (after anything already "
                       "queued) on a speaker: pc-default, device:<Windows output> or screen:<name>. Nothing while "
                       "Speak is off.",
                       {"type": "object", "additionalProperties": False, "required": ["text"],
                        "properties": {"text": {"type": "string", "minLength": 1, "maxLength": 2000},
                                       "speaker": speaker}}, say),
            Capability("voice.stop", "Stops all speech at once: what is being said and everything waiting.",
                       {"type": "object", "additionalProperties": False, "properties": {}}, stop)]
