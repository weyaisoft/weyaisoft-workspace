import codecs
import hashlib
import os
import re
from pathlib import Path


def page(data, offset, limit):
    if offset > len(data):
        raise ValueError("Offset is outside captured content")
    try:
        text = codecs.getincrementaldecoder("utf-8")().decode(data[offset:offset + limit], final=False)
    except UnicodeDecodeError:
        raise ValueError("Offset must be a UTF-8 character boundary") from None
    consumed = len(text.encode())
    if not consumed and offset < len(data):
        raise ValueError("Configured page budget cannot hold the next UTF-8 character")
    return {"text": text, "offset": offset,
            "next_offset": offset + consumed if offset + consumed < len(data) else None}


class Artifacts:
    def __init__(self, session_path, redactor, limit):
        self.root = Path(session_path) / "artifacts"
        self.root.mkdir(mode=0o700, exist_ok=True)
        self.redactor, self.limit = redactor, limit

    def put(self, text, coverage="complete"):
        data = self.redactor.text(text).encode()
        if len(data) > self.limit:
            data = codecs.getincrementaldecoder("utf-8")().decode(data[:self.limit], final=False).encode()
            coverage = "truncated"
        identity = hashlib.sha256(data).hexdigest()
        path = self.root / identity
        if not path.exists():
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd, "wb") as output:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
        return {"id": identity, "captured_bytes": len(data), "coverage": coverage}

    def read(self, identity, offset, limit):
        if not re.fullmatch("[a-f0-9]{64}", identity):
            raise ValueError("Invalid artifact identity")
        try:
            data = (self.root / identity).read_bytes()
        except FileNotFoundError:
            raise ValueError("Retained artifact is unavailable") from None
        if hashlib.sha256(data).hexdigest() != identity:
            raise ValueError("Retained artifact digest mismatch")
        return {"artifact_id": identity, "captured_bytes": len(data), "capture_scope": "retained_bytes_only",
                **page(data, offset, limit)}
