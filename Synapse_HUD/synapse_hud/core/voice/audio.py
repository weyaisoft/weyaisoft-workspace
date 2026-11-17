"""Speakers (REQ-0044; docs/reference/overlay-buttons/voice.md, Speakers), ported from Synapse_Overlay's voice/audio.py:
the boundary between the speech queue and anything that makes sound. Tests put their own outputs in its place.

A speaker id is pc-default (Windows' default output, usually the owner's headset), device:<name> (a Windows output by the
name Windows gives it) or screen:<name> (a screen's page plays the sound itself).

Devices go through SoundCard (WASAPI shared mode, in this process: no window, no focus change). COM is set up on each
thread that touches it (com()). devices() lists the outputs Windows has now, default first. DeviceOutput opens one for
the length of one item's speech and plays float32 audio in CHUNK_S pieces, so a stop is heard within one piece: when
stop() says so it returns at once and closing the output drops what is buffered. A device that is missing or fails (a
headset switched off) is a SpeakerError the queue says once and moves on from; never a crash.

PageOutput plays nothing here: it keeps time with each clip's length while the screen's page plays the same clips, and
a stop ends its wait at once.
"""
from __future__ import annotations

import ctypes
import io
import sys
import threading
import time
import wave

import numpy as np

_import_lock = threading.Lock()
CHUNK_S = 0.05  # Audio handed to Windows at a time: a stop is heard within this (plus the device's own buffer).
BUFFER_S = 0.1  # The WASAPI buffer asked for.
PAGE_LAG_S = 1.5  # How far a screen's page can be behind the PC: its state each second, then fetching the clip.
PC = "pc-default"
DEVICE = "device:"
SCREEN = "screen:"
_com = threading.local()


class SpeakerError(Exception):
    pass


def com():
    """COM for this thread (multithreaded), once. SoundCard itself is first imported on a thread of its own, since its
    import sets COM up and refuses a thread that already has it (SoundCard 0.4.6 reads S_FALSE as an error)."""
    if getattr(_com, "ready", False):
        return
    with _import_lock:
        if "soundcard" not in sys.modules:
            failed = []

            def load():
                try:
                    import soundcard  # noqa: F401
                except Exception as e:  # noqa: BLE001 - reported to the caller below.
                    failed.append(e)
            t = threading.Thread(target=load, name="soundcard-import", daemon=True)
            t.start()
            t.join()
            if failed:
                raise SpeakerError(f"SoundCard could not start: {type(failed[0]).__name__}: {failed[0]}"[:300])
    ctypes.windll.ole32.CoInitializeEx(None, 0)
    _com.ready = True


def devices():
    """[(name, is the default)] of Windows' outputs now, the default first. [] when Windows lists none."""
    com()
    import soundcard as sc
    try:
        default = sc.default_speaker().name
    except Exception:  # noqa: BLE001 - no default output (every device off) is a list without one.
        default = None
    names = [s.name for s in sc.all_speakers()]
    return [(n, n == default) for n in sorted(names, key=lambda n: n != default)]


class Devices:
    """Windows' outputs as last read, on a thread of its own every EVERY_S (so the settings window's options never make
    a COM call on its thread): names() is [(name, default)], default first; [] until the first read or when it fails."""
    EVERY_S = 10

    def __init__(self, read=devices, emit=print):
        self.read, self.emit = read, emit
        self.found, self.failed = [], None
        self.stop = threading.Event()
        self.thread = None

    def start(self):
        self.thread = threading.Thread(target=self._run, name="voice-devices", daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        if self.thread is not None:
            self.thread.join(5)

    def _run(self):
        while not self.stop.is_set():
            self.refresh()
            self.stop.wait(self.EVERY_S)

    def refresh(self):
        try:
            self.found, self.failed = list(self.read()), None
        except Exception as e:  # noqa: BLE001 - said once per reason; the list keeps what was last read.
            said = f"{type(e).__name__}: {e}"[:300]
            if said != self.failed:
                self.failed = said
                self.emit({"voice": "audio devices not read", "reason": said})
        return self.found

    def names(self):
        return list(self.found)


def is_device(speaker):
    return speaker == PC or speaker.startswith(DEVICE)


def where(speaker):
    """A speaker id in words (Synapse_Overlay voice/panel.py where)."""
    if speaker == PC:
        return "This PC's default output"
    if speaker.startswith(DEVICE):
        return speaker[len(DEVICE):]
    if speaker.startswith(SCREEN):
        return "Screen " + speaker[len(SCREEN):]
    return speaker


def find(speaker):
    """The SoundCard speaker for pc-default or device:<name>; SpeakerError when Windows has no such output now."""
    com()
    import soundcard as sc
    try:
        if speaker == PC:
            return sc.default_speaker()
        name = speaker[len(DEVICE):]
        found = next((s for s in sc.all_speakers() if s.name == name), None)
    except Exception as e:  # noqa: BLE001 - Windows' audio service refusing is a missing speaker, said by the queue.
        raise SpeakerError(f"Windows gave no output for {speaker}: {type(e).__name__}: {e}"[:300]) from None
    if found is None:
        raise SpeakerError(f"no Windows output named {speaker[len(DEVICE):]} now")
    return found


class DeviceOutput:
    """One Windows output, open while one item is spoken. rate: the clips' sample rate."""

    def __init__(self, speaker, rate, finder=find):
        self.speaker, self.rate = speaker, rate
        try:
            device = finder(speaker)
            channels = [0, 1] if getattr(device, "channels", 1) >= 2 else [0]  # Front left and right of a 7.1 headset.
            self.player = device.player(samplerate=rate, channels=channels, blocksize=int(rate * BUFFER_S))
            self.player.__enter__()
        except SpeakerError:
            raise
        except Exception as e:  # noqa: BLE001 - a switched-off headset fails here: said, never raised further.
            raise SpeakerError(f"{speaker} could not be opened: {type(e).__name__}: {e}"[:300]) from None
        self.closed = False

    def play(self, audio, stop):
        """Play audio (float32 mono) unless stop() turns true; returns the seconds handed to Windows."""
        step, done = max(1, int(self.rate * CHUNK_S)), 0
        try:
            for at in range(0, len(audio), step):
                if stop():
                    break
                self.player.play(audio[at:at + step])
                done = at + step
        except Exception as e:  # noqa: BLE001 - the device went away mid-sentence.
            raise SpeakerError(f"{self.speaker} stopped playing: {type(e).__name__}: {e}"[:300]) from None
        return min(done, len(audio)) / self.rate

    def drain(self, stop):
        """Wait until what is buffered has played, unless stop() turns true."""
        end = time.monotonic() + BUFFER_S * 2
        while time.monotonic() < end and not stop():
            time.sleep(0.01)

    def close(self):
        if not self.closed:
            self.closed = True
            try:
                self.player.__exit__(None, None, None)  # Stops the stream: anything still buffered is dropped.
            except Exception:  # noqa: BLE001 - a device already gone has nothing left to stop.
                pass


class PageOutput:
    """A screen's page plays the clips; this keeps the queue in step by waiting each clip's length (the first clip's
    wait PAGE_LAG_S longer, so the page never misses its first sentence or has its last cut off)."""

    def __init__(self, speaker, rate, sleep=time.sleep, clock=time.monotonic):
        self.speaker, self.rate, self.sleep, self.clock = speaker, rate, sleep, clock
        self.begun = False

    def play(self, audio, stop):
        length = len(audio) / self.rate + (0.0 if self.begun else PAGE_LAG_S)
        self.begun = True
        end = self.clock() + length
        while not stop():
            left = end - self.clock()
            if left <= 0:
                return length
            self.sleep(min(left, CHUNK_S))
        return max(0.0, length - (end - self.clock()))

    def drain(self, stop):
        pass

    def close(self):
        pass


def wav(audio, rate):
    """16-bit PCM mono WAV bytes of float32 audio (what a page's <audio> plays)."""
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()
