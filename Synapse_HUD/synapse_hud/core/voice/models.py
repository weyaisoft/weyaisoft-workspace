"""Kokoro's model files (REQ-0044; docs/reference/overlay-buttons/voice.md, Model files): each pinned by size and SHA-256
in its store.voices record (voice_model: a model, voice_pack: the voices file), ported from Synapse_Overlay's
voice/models.py.

Each file sits in its own folder under runtime/models/kokoro, named by its record: <record id>/<file>. check() says
whether the file there is the pinned one (size first, so a wrong file is refused without hashing it), which the engine
asks before loading anything. fetch() downloads one file through a scratch file in its folder and keeps it only when it
is exactly the pinned size and digest and, for a model, has the duration output word timing needs (timed(), opened on
onnxruntime's CPU provider only); nothing is kept otherwise. The int8 export is not pinned: about eight times slower
on this PC.
"""
from __future__ import annotations

import hashlib
import os
import tempfile
import urllib.request
from pathlib import Path

CHUNK = 1 << 20
STORE = "store.voices"


class ModelError(Exception):
    """A model file is missing, not the pinned one, or cannot give word timing."""


def root(runtime):
    return Path(runtime) / "models" / "kokoro"


def path_of(folder, record):
    """Where a voice_model or voice_pack record's file sits under folder (runtime/models/kokoro)."""
    return Path(folder) / record["id"] / record["fields"]["file"]


def pins(records):
    """The voice_model and voice_pack records among records, by id."""
    return {r["id"]: r for r in records if r["kind"] in ("voice_model", "voice_pack")}


def digest(path):
    """(size, sha256 hex) of the file at path."""
    h, size = hashlib.sha256(), 0
    with open(path, "rb") as f:
        while chunk := f.read(CHUNK):
            size += len(chunk)
            h.update(chunk)
    return size, h.hexdigest()


def check(path, pin):
    """None when path is the pinned file ({size, sha256}), else why not (missing, its size, or its digest)."""
    path = Path(path)
    if not path.is_file():
        return f"{path.name} is not in {path.parent}; run scripts/get_kokoro.py"
    size = path.stat().st_size
    if size != pin["size"]:
        return f"{path.name} is {size} bytes, not the pinned {pin['size']}"
    _, sha = digest(path)
    if sha != pin["sha256"]:
        return f"{path.name} is not the pinned file (sha256 {sha[:16]}...)"
    return None


def timed(path):
    """Whether the ONNX model at path reports durations (the output word timing needs). CPU provider only."""
    import onnxruntime as rt
    options = rt.SessionOptions()
    options.intra_op_num_threads = 1
    options.log_severity_level = 3  # Errors only: the CPU kernels' constant-folding notes are not faults.
    session = rt.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
    return "duration" in {o.name for o in session.get_outputs()}


def fetch(folder, record, urlopen=urllib.request.urlopen, has_timings=timed):
    """Download a voice_model or voice_pack record's file into its own folder under folder; returns its path.
    ModelError when the download is not exactly the pinned file, or is a model without the duration output."""
    f = record["fields"]
    target = path_of(folder, record)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, scratch = tempfile.mkstemp(dir=target.parent, prefix=".kokoro-")
    try:
        h, size = hashlib.sha256(), 0
        with urlopen(f["url"], timeout=60) as reply, os.fdopen(fd, "wb") as out:
            while chunk := reply.read(CHUNK):
                size += len(chunk)
                if size > f["size"]:
                    raise ModelError(f"{f['file']} download is larger than the pinned {f['size']} bytes")
                h.update(chunk)
                out.write(chunk)
        if size != f["size"] or h.hexdigest() != f["sha256"]:
            raise ModelError(f"{f['file']} download is not the pinned file (size {size}, sha256 "
                             f"{h.hexdigest()[:16]}...)")
        if record["kind"] == "voice_model" and not has_timings(scratch):
            raise ModelError(f"{f['file']} reports no word timing (no duration output); refused")
        os.replace(scratch, target)
        return target
    finally:
        if os.path.exists(scratch):
            os.remove(scratch)
