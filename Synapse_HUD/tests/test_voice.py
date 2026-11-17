"""The voice (REQ-0044; docs/reference/overlay-buttons/voice.md): model files refused by size and hash or without word
timing, the speech rules, word timing for karaoke, the one queue (order, made ahead, Stop within one piece, a try
cutting in, Speak off), speakers (missing ones skipped, unlisted ones using the first row, leads and volume), Mute and
voice_set stopping speech, the Voice settings and the speaking panel.

Nothing here makes a sound: the queue plays to a recording output (the audio boundary substituted), the engine is a
stand-in except in RealKokoro, which synthesises to an array on the processor only when the pinned files are in this
checkout's runtime."""
import hashlib
import io
import json
import shutil
import tempfile
import time
import unittest
from pathlib import Path

import numpy as np

from synapse_hud.core.behaviours import Behaviours, View
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import Store
from synapse_hud.core.voice import audio, engine, models, rules
from synapse_hud.core.voice.engine import Clip, Engine
from synapse_hud.core.voice.panel import SpeakingPanel, VoicePage
from synapse_hud.core.voice.service import Voice
from synapse_hud.core.voice.speech import SPEAK_OFF, Speech, speaker_row
from synapse_hud.service.tools import Refused, Tools

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "data" / "seed"
RATE = engine.RATE
AGENT = "agent:test"


def seed_rules():
    return rules.compile_rules(json.loads((SEED / "voices" / "speech_rules.en-gb.json").read_text(encoding="utf-8")))


def defaults():
    kind = json.loads((SEED / "kinds" / "setting.json").read_text(encoding="utf-8"))
    return {k: v for k, v in kind["fields"]["default_settings"].items() if k.startswith("voice_")}


def until(test, timeout=5.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if test():
            return True
        time.sleep(0.005)
    return False


def seeded(case):
    tmp = Path(tempfile.mkdtemp(prefix="hud-voice-"))
    case.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
    store = Store(tmp / "hud.db", assets=tmp / "assets")
    case.addCleanup(store.close)
    store.load_seed()
    return store, tmp


class FakeEngine:
    """Each sentence: 0.2 s of sound per word, each word timed in turn; records when each sentence was made."""

    def __init__(self, fail=None):
        self.made, self.fail = [], fail
        self.kokoro, self.failed, self.loaded = None, None, None

    def synth(self, words, settings):
        if self.fail and any(self.fail in s for _, s in words):
            raise RuntimeError("cannot make this one")
        self.made.append((time.monotonic(), [s for _, s in words], settings.get("voice_voice")))
        return Clip(np.full(int(0.2 * RATE * len(words)), 0.5, dtype=np.float32), RATE,
                    [(i, round(k * 0.2, 3), round(k * 0.2 + 0.15, 3)) for k, (i, _) in enumerate(words)])


class RecordingOutput:
    """The audio boundary in tests: takes CHUNK_S pieces, checking stop() before each, about 5 ms a piece."""

    def __init__(self, speaker, log, pace=0.005):
        self.speaker, self.log, self.pace = speaker, log, pace
        self.pieces, self.closed = [], False

    def play(self, sound, stop):
        step = int(RATE * audio.CHUNK_S)
        for at in range(0, len(sound), step):
            if stop():
                break
            self.pieces.append(sound[at:at + step])
            self.log.append((self.speaker, len(self.pieces)))
            time.sleep(self.pace)
        return 0.0

    def drain(self, stop):
        pass

    def close(self):
        self.closed = True


class QueueBase(unittest.TestCase):
    def make(self, values=None, engine_=None, missing=()):
        self.values = {**defaults(), "voice_on": True, **(values or {})}
        self.log, self.outs, self.said = [], [], []
        self.engine = engine_ or FakeEngine()

        def outputs(speaker):
            if speaker in missing:
                raise audio.SpeakerError(f"no Windows output named {speaker} now")
            out = RecordingOutput(speaker, self.log)
            self.outs.append(out)
            return out
        self.speech = Speech(self.engine, lambda: self.values, seed_rules, emit=self.said.append, outputs=outputs)
        self.speech.start()
        self.addCleanup(self.speech.close)
        return self.speech


# Model files -----------------------------------------------------------------------------------------------------------

class ModelPins(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-voice-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.body = b"kokoro" * 1000
        self.rec = {"id": "voice_model.test", "kind": "voice_model",
                    "fields": {"file": "m.onnx", "url": "https://example.invalid/m.onnx", "size": len(self.body),
                               "sha256": hashlib.sha256(self.body).hexdigest()}}

    @staticmethod
    def opener(body):
        return lambda url, timeout: io.BytesIO(body)

    def test_a_file_of_another_size_is_refused_before_it_is_hashed(self):
        path = models.path_of(self.tmp, self.rec)
        path.parent.mkdir(parents=True)
        path.write_bytes(self.body + b"x")
        called = []
        real, models.digest = models.digest, lambda p: called.append(p) or (0, "")
        self.addCleanup(setattr, models, "digest", real)
        why = models.check(path, self.rec["fields"])
        self.assertEqual(why, f"m.onnx is {len(self.body) + 1} bytes, not the pinned {len(self.body)}")
        self.assertEqual(called, [])

    def test_a_file_of_the_right_size_but_another_hash_is_refused(self):
        path = models.path_of(self.tmp, self.rec)
        path.parent.mkdir(parents=True)
        path.write_bytes(b"x" * len(self.body))
        self.assertIn("is not the pinned file (sha256", models.check(path, self.rec["fields"]))
        path.write_bytes(self.body)
        self.assertIsNone(models.check(path, self.rec["fields"]))

    def test_a_download_is_kept_only_when_it_is_exactly_the_pinned_file(self):
        with self.assertRaisesRegex(models.ModelError, "larger than the pinned"):
            models.fetch(self.tmp, self.rec, urlopen=self.opener(self.body + b"!"), has_timings=lambda p: True)
        with self.assertRaisesRegex(models.ModelError, "not the pinned file"):
            models.fetch(self.tmp, self.rec, urlopen=self.opener(self.body[:-1] + b"!"), has_timings=lambda p: True)
        self.assertEqual(list(models.path_of(self.tmp, self.rec).parent.iterdir()), [])  # No scratch left.
        got = models.fetch(self.tmp, self.rec, urlopen=self.opener(self.body), has_timings=lambda p: True)
        self.assertEqual((got.parent.name, got.read_bytes()), ("voice_model.test", self.body))

    def test_a_model_without_word_timing_is_refused(self):
        with self.assertRaisesRegex(models.ModelError, "reports no word timing"):
            models.fetch(self.tmp, self.rec, urlopen=self.opener(self.body), has_timings=lambda p: False)
        self.assertFalse(models.path_of(self.tmp, self.rec).exists())
        pack = {**self.rec, "id": "voice_pack.test", "kind": "voice_pack"}  # The voices file has no outputs.
        self.assertTrue(models.fetch(self.tmp, pack, urlopen=self.opener(self.body),
                                     has_timings=lambda p: False).exists())

    def test_the_engine_loads_nothing_unless_the_pinned_files_are_there_and_timed(self):
        model, pack = dict(self.rec), {**self.rec, "id": "voice_pack.test", "kind": "voice_pack"}
        loaded = []

        class Kokoro:
            has_timings = False

            def create_timed(self, *a, **k):
                loaded.append("warm")
        eng = Engine(self.tmp, lambda m: (model, pack), lambda v: None, emit=lambda line: None,
                     make_session=lambda path, threads: loaded.append(path), make_kokoro=lambda s, v: Kokoro())
        with self.assertRaisesRegex(models.ModelError, "is not in"):
            eng.load("voice_model.test")
        self.assertEqual(loaded, [])
        self.assertIn("is not in", eng.failed)
        for r in (model, pack):
            p = models.path_of(self.tmp, r)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(self.body)
        with self.assertRaisesRegex(models.ModelError, "reports no word timing"):
            eng.load("voice_model.test")
        self.assertIsNone(eng.kokoro)
        Kokoro.has_timings = True
        self.assertIsNotNone(eng.load("voice_model.test", threads=2))
        self.assertEqual((eng.loaded, eng.failed, loaded[-1]), (("voice_model.test", 2), None, "warm"))

    def test_the_shipped_pins_are_the_releases_files(self):
        """The three pinned files, each with the release's own size and SHA-256 (GitHub API, 2026-11-17)."""
        recs = [json.loads(p.read_text(encoding="utf-8")) for p in (SEED / "voices").glob("voice_*.*.json")]
        got = {r["fields"]["file"]: (r["fields"]["size"], r["fields"]["sha256"][:12]) for r in recs}
        self.assertEqual(got, {"kokoro-v1.0.onnx": (325505369, "beb0d1848dee"),
                               "kokoro-v1.0.fp16.onnx": (163527961, "f3a290d384fb"),
                               "voices-v1.0.bin": (28214398, "bca610b8308e")})


# Speech rules ----------------------------------------------------------------------------------------------------------

class SpeechRules(unittest.TestCase):
    def setUp(self):
        self.r = seed_rules()

    def said(self, text, **kw):
        return [(w["text"], w["say"]) for w in rules.words(text, self.r, **kw)]

    def test_a_sum_a_date_and_a_time_are_each_one_displayed_word(self):
        self.assertEqual(self.said("Paid £4.50 on 12/11/2026 at 14:00, e.g. 3x faster."), [
            ("Paid", "Paid"), ("£4.50", "four pounds fifty"), ("on", "on"),
            ("12/11/2026", "the twelfth of November twenty twenty-six"), ("at", "at"), ("14:00,", "fourteen hundred,"),
            ("e.g.", "for example"), ("3x", "three times"), ("faster.", "faster.")])

    def test_code_and_links_are_never_read_and_a_skipped_block_says_so_once(self):
        got = self.said("Run this:\n```\npip install x\nmore\n```\nSee https://example.com now.")
        self.assertEqual([s for _, s in got if s], ["Run", "this:", "There's code on screen.", "See", "now."])
        quiet = self.said("Run:\n```\nx y\n```", say_skipped=False)
        self.assertEqual([s for _, s in quiet if s], ["Run:"])

    def test_a_sentence_never_ends_at_an_abbreviation_or_inside_brackets_and_a_short_one_joins_the_next(self):
        ws = rules.words("Use it (e.g. the v1.0 file. Then go). Next one here. Ok. And the last.", self.r)
        got = [" ".join(w["text"] for w in ws[a:b]) for a, b in rules.sentences(ws, self.r)]
        self.assertEqual(got, ["Use it (e.g. the v1.0 file. Then go).", "Next one here.", "Ok. And the last."])

    def test_rules_whose_pattern_does_not_compile_are_refused_and_nothing_is_read(self):
        rec = json.loads((SEED / "voices" / "speech_rules.en-gb.json").read_text(encoding="utf-8"))
        rec["fields"]["skip"]["code"].append({"pattern": "([unclosed"})
        rec["revision"] = 99
        with self.assertRaisesRegex(rules.RulesError, "a pattern does not compile"):
            rules.compile_rules(rec)
        said, made = [], []
        speech = Speech(FakeEngine(), lambda: {**defaults(), "voice_on": True}, lambda: rules.compile_rules(rec),
                        emit=said.append, outputs=lambda s: made.append(s))
        self.assertIsNone(speech.say("Read this."))
        self.assertIn("a pattern does not compile", speech.attempt("Read this."))
        self.assertEqual((list(speech.pending), made), ([], []))
        self.assertEqual(said[0]["voice"], "skipped")
        self.assertIn("speech rules refused", said[0]["reason"])


# Word timing for karaoke -----------------------------------------------------------------------------------------------

class WordTiming(unittest.TestCase):
    def test_each_word_takes_its_first_sound_start_and_last_sound_end_skipping_untimed_join_spaces(self):
        phonemes, spans = engine.join([(0, "ab"), (3, ""), (4, "cd")])
        self.assertEqual((phonemes, spans), ("ab cd.", [(0, 0, 2), (4, 3, 5)]))
        timings = [("a", 0.0, 0.1), ("b", 0.1, 0.25), ("c", 0.3, 0.4), ("d", 0.4, 0.55), (".", 0.55, 0.6)]
        self.assertEqual(engine.map_timings(spans, phonemes, timings), [(0, 0.0, 0.25), (4, 0.3, 0.55)])

    def test_synth_times_every_displayed_word_with_the_blend_and_pronunciations(self):
        voices = {"bf_isabella": np.ones((2, 2), np.float32), "bm_george": np.zeros((2, 2), np.float32)}
        asked = {}

        class Tok:
            vocab = set("abcdefghijklmnopqrstuvwxyzˈ .")

        class Kokoro:
            has_timings, tokenizer = True, Tok()

            def __init__(self):
                self.voices = voices

            def create_timed(self, phonemes, style, **kw):
                if phonemes == engine.WARM:
                    return np.zeros(1), RATE, []
                asked.update(phonemes=phonemes, style=style, **kw)
                return np.zeros(RATE), RATE, [type("T", (), {"phoneme": c, "start": k * 0.1, "end": k * 0.1 + 0.1})()
                                              for k, c in enumerate(phonemes) if c != " "]
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        rec = {"id": "voice_model.t", "kind": "voice_model", "fields": {"file": "m", "size": 1, "sha256": "0" * 64}}
        eng = Engine(tmp, lambda m: (rec, rec), {"voice.bf_isabella": "bf_isabella",
                                                 "voice.bm_george": "bm_george"}.get, emit=lambda line: None,
                     make_session=lambda p, t: None, make_kokoro=lambda s, v: Kokoro(),
                     make_g2p=lambda pronouncer, lang: lambda text: text.lower())
        eng.problem = lambda model: None
        settings = {**defaults(), "voice_voice": [{"voice": "voice.bf_isabella", "weight": 75},
                                                  {"voice": "voice.bm_george", "weight": 25}],
                    "voice_pronunciation": [{"word": "Synapse", "say_as": "SIGH-naps"}], "voice_speed": 1.25}
        clip = eng.synth([(0, "Synapse"), (1, ""), (2, "said"), (3, "hi.")], settings)
        self.assertEqual(asked["phonemes"], "sighnaps said hi.")
        self.assertEqual([w[0] for w in clip.words], [0, 2, 3])  # The silent word has no time.
        self.assertEqual(clip.words[0][1], 0.0)
        self.assertTrue(all(a[2] <= b[1] for a, b in zip(clip.words, clip.words[1:])))
        np.testing.assert_allclose(asked["style"], np.full((2, 2), 0.75))
        self.assertEqual((asked["speed"], asked["lang"], asked["is_phonemes"]), (1.25, "en-gb", True))


# The queue -------------------------------------------------------------------------------------------------------------

class SpeechQueue(QueueBase):
    def test_items_are_said_one_after_another_in_the_order_asked(self):
        s = self.make()
        s.say("First item here.")
        s.say("Second item here.")
        self.assertTrue(until(lambda: len(self.outs) == 2 and s.current is None and not s.pending))
        self.assertEqual([m[1] for m in self.engine.made], [["First", "item", "here."], ["Second", "item", "here."]])
        self.assertEqual([o.speaker for o in self.outs], ["pc-default", "pc-default"])
        self.assertTrue(until(lambda: all(o.closed for o in self.outs)))

    def test_the_next_sentence_is_made_while_one_plays(self):
        s = self.make()
        s.say("One sentence of words here. Then a second sentence. And a third one now.")
        self.assertTrue(until(lambda: self.outs and self.outs[0].pieces))
        self.assertTrue(until(lambda: len(self.engine.made) >= 2))
        first_still_playing = s.current is not None and s.current.n == 0
        self.assertTrue(first_still_playing)  # The second sentence was made while the first played.
        self.assertTrue(until(lambda: s.current is None and not s.pending, 10))
        self.assertEqual(len(self.engine.made), 3)

    def test_stop_stops_everything_within_one_piece_and_drops_what_waits(self):
        s = self.make()
        s.say("A long first sentence with plenty of words in it to play for a while.")
        s.say("Waiting item that never plays.")
        self.assertTrue(until(lambda: self.outs and len(self.outs[0].pieces) >= 3))
        self.assertEqual(s.stop("test")["stopped"], True)
        at_stop = len(self.outs[0].pieces)
        time.sleep(0.1)
        self.assertLessEqual(len(self.outs[0].pieces) - at_stop, 1)
        self.assertEqual((s.current, list(s.pending), len(self.outs)), (None, [], 1))
        self.assertEqual(s.stop("again"), {"stopped": False})

    def test_speak_off_however_set_stops_what_is_said_and_nothing_new_is_queued(self):
        s = self.make()
        s.setting_changed()
        s.say("Something long being said now while Speak goes off for good.")
        self.assertTrue(until(lambda: self.outs and len(self.outs[0].pieces) >= 2))
        self.values["voice_on"] = False
        s.setting_changed()
        self.assertTrue(until(lambda: s.current is None))
        self.assertIsNone(s.say("Not this."))
        self.assertIsNone(s.request({"id": "e1", "text": "Nor this."}, "all"))
        self.assertEqual(s.attempt("Nor a try."), SPEAK_OFF)
        self.assertEqual(list(s.pending), [])
        self.assertTrue(any(line.get("by") == "Speak turned off" for line in self.said))

    def test_a_try_cuts_in_and_the_paused_item_carries_on_from_its_sentence(self):
        s = self.make()
        s.say("The answer starts here now. Its second sentence follows on.")
        self.assertTrue(until(lambda: self.outs and len(self.outs[0].pieces) >= 2))
        item = s.attempt("Try this voice now.", change={"voice_voice": [{"voice": "voice.bm_george", "weight": 100}]})
        self.assertEqual(item.source, "try")
        self.assertTrue(until(lambda: s.current is not None and s.current.asked))
        self.assertTrue(until(lambda: s.current is not None and not s.current.asked, 10))
        self.assertTrue(until(lambda: s.current is None and not s.pending, 10))
        tries = [m for m in self.engine.made if m[1][0] == "Try"]
        self.assertEqual([m[2] for m in tries], [[{"voice": "voice.bm_george", "weight": 100}]])
        self.assertEqual([m[1][0] for m in self.engine.made if m[1][0] != "Try"], ["The", "Its"])  # Kept, not remade.
        self.assertEqual([o.speaker for o in self.outs], ["pc-default"] * 3)
        self.assertEqual(s.tried()["state"], "done")

    def test_a_newer_try_replaces_one_still_playing(self):
        s = self.make()
        s.attempt("The first try is fairly long and keeps on going for a good while yet.")
        self.assertTrue(until(lambda: self.outs and self.outs[0].pieces))
        s.attempt("The second try.")
        self.assertTrue(until(lambda: s.current is None and not s.pending, 10))
        self.assertEqual(s.tried()["text"], "The second try.")
        self.assertEqual(len(self.outs), 2)
        self.assertLess(sum(len(p) for p in self.outs[0].pieces), int(0.2 * RATE * 15))  # Cut short.


class Speakers(QueueBase):
    def test_a_missing_speaker_or_a_screen_with_no_page_skips_the_item_said_once(self):
        s = self.make(missing=("device:Gone",))
        s.say("To a gone device.", "device:Gone")
        s.say("To it again.", "device:Gone")
        s.say("To a screen.", "screen:fire-hd-10")
        s.say("Then the default.")
        self.assertTrue(until(lambda: s.current is None and not s.pending and len(self.outs) == 1))
        reasons = [line["reason"] for line in self.said if line.get("voice") == "skipped"]
        self.assertEqual(reasons, ["no Windows output named device:Gone now",
                                   "no page of screen:fire-hd-10 is showing now"])
        self.assertEqual(self.outs[0].speaker, "pc-default")

    def test_a_sentence_that_cannot_be_made_skips_its_item_and_the_queue_goes_on(self):
        s = self.make(engine_=FakeEngine(fail="broken"))
        s.say("This is broken now.")
        s.say("This one is fine.")
        self.assertTrue(until(lambda: s.current is None and not s.pending and len(self.outs) == 2, 10))
        self.assertEqual(self.outs[0].pieces, [])
        self.assertTrue(self.outs[1].pieces)
        self.assertTrue(any("could not be made" in line.get("reason", "") for line in self.said))

    def test_each_speaker_has_its_silences_and_volume_and_an_unlisted_one_uses_the_first_row(self):
        rows = [{"speaker": "device:Headset", "lead_first_ms": 300, "lead_next_ms": 100, "volume": 50},
                {"speaker": "pc-default", "lead_first_ms": 0}]
        values = {"voice_speakers": rows, "voice_volume": 80}
        self.assertEqual(speaker_row(values, "device:TV")["lead_first_ms"], 300)
        self.assertEqual(speaker_row(values, "pc-default")["volume"], 100)
        s = self.make(values=values)
        s.say("First sentence goes here. Second sentence after it.", "device:Other")
        self.assertTrue(until(lambda: s.current is None and not s.pending, 10))
        sound = np.concatenate(self.outs[0].pieces)
        lead_first = int(0.3 * RATE)
        self.assertEqual(float(np.abs(sound[:lead_first]).max()), 0.0)
        self.assertAlmostEqual(float(sound[lead_first + 10]), 0.5 * 0.8 * 0.5, places=5)  # Volume 80% of row 50%.
        quiet = np.flatnonzero(sound == 0)
        gaps = np.split(quiet, np.flatnonzero(np.diff(quiet) != 1) + 1)
        # Before the first sentence its lead; between sentences the pause (0.25 s) and the next lead (0.1 s).
        self.assertEqual([len(g) for g in gaps[:2]], [lead_first, int(0.25 * RATE) + int(0.1 * RATE)])


class MuteAndVoiceSet(unittest.TestCase):
    def setUp(self):
        self.store, tmp = seeded(self)
        self.outs = []

        def outputs(speaker):
            out = RecordingOutput(speaker, [])
            self.outs.append(out)
            return out
        self.voice = Voice(self.store, tmp, emit=lambda line: None, outputs=outputs, read_devices=lambda: [],
                           engine=FakeEngine())
        self.voice.start()
        self.addCleanup(self.voice.close)
        self.perms = Permissions(self.store)
        self.behaviours = Behaviours(self.store, self.perms, framework_registry(voice=self.voice))

    def speaking(self):
        self.voice.speech.say("A long sentence being said while something turns the voice off now.")
        self.assertTrue(until(lambda: self.outs and len(self.outs[-1].pieces) >= 2))

    def test_mute_stops_what_is_being_said(self):
        self.speaking()
        run = self.behaviours.run(OWNER, "hud.notifications.voice")
        self.assertEqual(run["state"], "done", run)
        self.assertFalse(Registry(self.store).look()["voice_on"])
        self.assertTrue(until(lambda: self.voice.speech.current is None))
        self.assertIsNone(self.voice.speech.say("Nothing while muted."))

    def test_voice_set_sets_speak_and_volume_at_once_and_off_stops_speech(self):
        tools = Tools(self.store, self.perms, self.behaviours, voice=self.voice)
        got = tools.call(AGENT, "voice_set", {"volume": 55})
        self.assertEqual(got, {"answer": "allow", "set": {"volume": 55}, "on": True, "volume": 55})
        self.speaking()
        got = tools.call(AGENT, "voice_set", {"on": False})
        self.assertEqual((got["on"], got["volume"]), (False, 55))
        self.assertTrue(until(lambda: self.voice.speech.current is None))
        for bad in ({"volume": 7}, {"volume": 52}, {}):
            with self.assertRaises(Refused):
                tools.call(AGENT, "voice_set", bad)
        self.assertEqual(Registry(self.store).look()["voice_volume"], 55)

    def test_the_speaking_panels_stop_button_stops_everything(self):
        self.speaking()
        run = self.behaviours.run(OWNER, "hud.voice.stop")
        self.assertEqual(run["state"], "done", run)
        self.assertTrue(until(lambda: self.voice.speech.current is None))


class VoiceSettings(unittest.TestCase):
    def setUp(self):
        self.store, tmp = seeded(self)
        self.reg = Registry(self.store)
        self.voice = Voice(self.store, tmp, emit=lambda line: None, read_devices=lambda: [("Headset (Virtuoso)", True)],
                           engine=FakeEngine(), outputs=lambda s: RecordingOutput(s, []))
        self.voice.devices.refresh()
        self.page = VoicePage(self.store, self.reg, self.voice)

    def rows(self):
        g = next(g for g in self.reg.page()["groups"] if g["id"] == "settings.voice")
        return {r["label"]: r for r in g["rows"]}

    def test_speed_takes_steps_of_005_and_refuses_beyond_its_range(self):
        self.reg.apply("setting.voice_speed", {"op": "set", "value": 1.15})
        self.assertEqual(self.reg.look()["voice_speed"], 1.15)
        for bad in (2.05, 1.12):
            with self.assertRaises(SettingsError):
                self.reg.apply("setting.voice_speed", {"op": "set", "value": bad})
        self.assertEqual(self.reg.look()["voice_speed"], 1.15)

    def test_speakers_and_languages_are_worded_by_the_records(self):
        """Review A: the speakers' words (Try it's line, the speaking panel's where) are config.voice's and the
        diagnostics' language is the Language setting's label, so changing the records changes what is said."""
        c = self.store.get("config.voice")
        words = {**c["fields"]["words"], "pc_default": "The headset", "screen": "Tablet {name}"}
        self.store.update(c["id"], {"fields": {**c["fields"], "words": words}}, c["revision"])
        lang = self.store.get("setting.voice_language")
        self.store.update(lang["id"], {"fields": {**lang["fields"], "labels": {"en-gb": "UK English",
                                                                               "en-us": "US English"}}},
                          lang["revision"])
        self.voice.speech.attempt("A try on the den's screen.", "screen:den")
        self.assertEqual(self.page.try_line(None)["status"]["text"], "Waiting on Tablet den")
        self.voice.speech.attempt("A try here.", "pc-default")
        self.assertEqual(self.page.try_line(None)["status"]["text"], "Waiting on The headset")
        self.assertIn("(UK English)", self.page.diagnostics(None)["status"]["text"])

    def test_a_refused_try_is_worded_by_the_records(self):
        """Review B: Try it's refusals (nothing in the sentence to say, Speak off) are config.voice's words, as the
        rest of the page's are, so changing the record changes what the owner is told."""
        c = self.store.get("config.voice")
        words = {**c["fields"]["words"], "nothing_to_say": "No words in that", "speak_off": "Voice is muted"}
        self.store.update(c["id"], {"fields": {**c["fields"], "words": words}}, c["revision"])
        self.reg.apply("setting.voice_try", {"op": "set", "field": "sentence", "value": "..."})
        with self.assertRaisesRegex(SettingsError, "^No words in that$"):
            self.reg.apply("setting.voice_try", {"op": "run", "act": "play"})
        self.reg.apply("setting.voice_on", {"op": "set", "value": False})
        with self.assertRaisesRegex(SettingsError, "^Voice is muted$"):
            self.reg.apply("setting.voice_try", {"op": "run", "act": "play"})

    def test_the_voices_and_model_come_from_the_store_and_rows_are_named_by_them(self):
        rows = self.rows()
        voice = rows["Voice"]
        self.assertEqual(voice["rows"][0]["label"], "Isabella (British, female, C)")
        options = next(f for f in voice["fields"] if f["name"] == "voice")["options"]
        self.assertEqual(len(options), 28)  # The English voices of the 54.
        self.assertEqual([o["label"] for o in rows["Model file"]["options"]], ["Full", "Half size"])
        speakers = next(f for f in rows["Speakers"]["fields"] if f["name"] == "speaker")["options"]
        self.assertEqual(speakers, [{"id": "pc-default", "label": "This PC's default output"},
                                    {"id": "device:Headset (Virtuoso)", "label": "Headset (Virtuoso)"}])
        self.assertEqual(rows["Speakers"]["rows"][0]["label"], "This PC's default output")

    def test_play_alone_hear_it_and_test_are_tries_on_their_rows(self):
        rows = self.rows()
        self.assertEqual(rows["Voice"]["rows"][0]["acts"], [{"id": "play", "label": "Play alone", "icon": "icon.start"}])
        self.assertEqual(rows["Try it: Sentence"]["acts"][0]["label"], "Play")
        self.assertEqual(rows["Speak"]["status"], {"state": "stopped", "text": "Loads with the first sentence"})
        self.reg.apply("setting.voice_voice", {"op": "run", "row": 0, "label": "Isabella (British, female, C)",
                                               "act": "play"})
        self.assertEqual(self.voice.speech.last_try.values["voice_voice"], [{"voice": "voice.bf_isabella",
                                                                             "weight": 100}])
        self.reg.apply("setting.voice_pronunciation", {"op": "run", "row": 0, "label": "Synapse", "act": "hear"})
        self.assertEqual(self.voice.speech.last_try.text, "Synapse")
        self.reg.apply("setting.voice_speakers", {"op": "run", "row": 0, "label": "This PC's default output",
                                                  "act": "test"})
        self.assertEqual(self.voice.speech.last_try.text, "Testing this speaker: one, two, three, four, five.")
        self.reg.apply("setting.voice_try", {"op": "run", "act": "play"})
        self.assertEqual(self.voice.speech.last_try.text, "Morning. The build finished and two tests need a look.")
        with self.assertRaisesRegex(SettingsError, "row 1 is not Emma now"):
            self.reg.apply("setting.voice_voice", {"op": "run", "row": 0, "label": "Emma", "act": "play"})


    def test_the_settings_window_draws_the_voice_rows_live_status_and_speakers(self):
        """What the window host hands the settings window: each setting's own status read now (a try changes it, so
        the kept model is built again) and Windows' outputs as the speakers' options."""
        from synapse_hud.core.drawing import Models
        models_ = Models(self.store)
        view = {"row_extras": dict(self.reg.extras), "speakers": self.voice.speakers()}

        def rows():
            page = models_.model("hud.settings", view)["settings"]
            return {r["label"]: r for r in next(g for g in page["groups"] if g["id"] == "settings.voice")["rows"]}
        got = rows()
        self.assertEqual(got["Speak"]["status"]["text"], "Loads with the first sentence")
        self.assertEqual([o["id"] for o in got["Try it: Speaker"]["options"]],
                         ["pc-default", "device:Headset (Virtuoso)"])
        self.assertEqual(got["Try it: Sentence"]["status"]["text"], "Press play to hear it.")
        self.voice.speech.attempt("A try.")
        self.assertEqual(rows()["Try it: Sentence"]["status"]["text"], "Waiting on This PC's default output")


class SpeakingPanelTests(QueueBase):
    def test_the_panel_opens_while_speech_plays_saying_what_and_where_and_its_x_hides_it_until_the_next_item(self):
        store, _ = seeded(self)
        view = View()
        s = self.make()
        panel = SpeakingPanel(store, view, s)
        s.say("The first item is being said. And it has a second sentence.")
        self.assertTrue(until(lambda: view.is_open("hud.voice")))
        self.assertTrue(until(lambda: panel.values().get("hud.voice.said") == "The first item is being said."))
        self.assertEqual(panel.values()["hud.voice.where"], "This PC's default output · sentence 1 of 2")
        view.close("hud.voice")  # the owner's x.
        s.say("The next item.")
        self.assertTrue(until(lambda: panel.values().get("hud.voice.said") == "And it has a second sentence."))
        self.assertFalse(view.is_open("hud.voice"))
        self.assertTrue(until(lambda: view.is_open("hud.voice"), 10))  # The next item opens it again.
        self.assertTrue(until(lambda: not view.is_open("hud.voice"), 10))  # Speech ended: it closes.


class RealKokoro(unittest.TestCase):
    """The pinned model on the processor, to an array only; skipped when the files are not in this checkout."""

    def test_the_pinned_model_times_every_displayed_word(self):
        store, _ = seeded(self)
        voice = Voice(store, ROOT / "runtime", emit=lambda line: None, read_devices=lambda: [])
        if voice.engine.problem("voice_model.fp32"):
            self.skipTest("the pinned Kokoro files are not in this checkout's runtime (scripts/get_kokoro.py)")
        r = rules.load(store)
        ws = rules.words("Synapse paid £4.50 on 12/11/2026.", r)
        clip = voice.engine.synth([(w["i"], w["say"]) for w in ws],
                                  {**voice.values(), "voice_runtime": {"threads": 4, "pronouncer": "misaki"}})
        self.assertEqual([w[0] for w in clip.words], [0, 1, 2, 3, 4])
        self.assertTrue(all(a[2] <= b[1] + 0.05 for a, b in zip(clip.words, clip.words[1:])))
        self.assertGreater(clip.duration, clip.words[-1][2])
        self.assertEqual(voice.engine.kokoro.sess.get_providers(), ["CPUExecutionProvider"])


if __name__ == "__main__":
    unittest.main()
