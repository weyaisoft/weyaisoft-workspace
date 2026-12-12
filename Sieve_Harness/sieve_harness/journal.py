import fcntl
import hashlib
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .contracts import RUNTIME, strict_json
from .privacy import canonical


class Journal:
    def __init__(self, state_dir, session_id, contracts, redactor):
        if not re.fullmatch(r"[A-Za-z0-9_-]+", session_id):
            raise ValueError("Invalid session identity")
        self.session_id = session_id
        self.journal_id = "journal-" + session_id
        self.contracts = contracts
        self.redactor = redactor
        state_root = Path(state_dir)
        state_root.mkdir(parents=True, mode=0o700, exist_ok=True)
        if state_root.stat().st_uid != os.getuid() or state_root.stat().st_mode & 0o077:
            raise ValueError("State directory must be private to its owner")
        self.path = state_root / session_id
        self.path.mkdir(parents=True, mode=0o700, exist_ok=True)
        if self.path.stat().st_mode & 0o077:
            raise ValueError("Session directory must be private to its owner")
        self.lock_fd = os.open(self.path / "writer.lock", os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(self.lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(self.lock_fd)
            raise ValueError("Session already has a writer") from None
        self.events = []
        self.by_id = {}
        self.duplicates = []
        self.sequence = 0
        self.fd = None
        self.failed = False
        try:
            segments = sorted(self.path.glob("segment-*.jsonl"))
            partial = None
            for segment in segments:
                lines = segment.read_bytes().splitlines(keepends=True)
                if partial and lines:
                    first = strict_json(lines[0].decode())
                    if first.get("event_type") != "runtime.journal.recovered" or first.get("payload", {}).get("previous_segment") != partial["previous_segment"]:
                        raise ValueError("Partial segment lacks an explicit recovery boundary")
                    partial = None
                for raw in lines:
                    if not raw.endswith(b"\n"):
                        partial = {"previous_segment": segment.name, "partial_bytes": len(raw),
                                   "captured_sha256": hashlib.sha256(raw).hexdigest()}
                        continue
                    event = strict_json(raw.decode())
                    self.validate_event(event)
                    previous = self.by_id.get(event["event_id"])
                    if previous:
                        if previous != event:
                            raise ValueError("Conflicting duplicate event identity")
                        self.duplicates.append(event["event_id"])
                        continue
                    if event["seq"] <= self.sequence:
                        raise ValueError("Journal sequence is not increasing")
                    self.sequence = event["seq"]
                    self.events.append(event)
                    self.by_id[event["event_id"]] = event
            number = int(segments[-1].stem.split("-")[-1]) if segments else 1
            if partial:
                number += 1
            self.fd = os.open(self.path / f"segment-{number:06d}.jsonl",
                              os.O_CREAT | os.O_WRONLY | os.O_APPEND, 0o600)
            directory = os.open(self.path, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
            if partial:
                self.append("runtime.journal.recovered", partial, "recovery_payload")
        except BaseException:
            self.close()
            raise

    def validate_event(self, event):
        self.contracts.validate("event", event)
        if event["journal_id"] != self.journal_id or event["session_id"] != self.session_id or event["stream_id"] != "main":
            raise ValueError("Journal identity does not match its source")
        self.contracts.validate(event["payload_schema"], event["payload"])

    def append(self, kind, payload, schema="lifecycle_payload", actor="harness", sources=(), derived=False, actor_id=None):
        if self.failed:
            raise OSError("Journal writer stopped after an uncertain persistence failure")
        safe = self.redactor.value(payload)
        event = {
            "schema_version": 1, "event_type": kind, "event_version": 1,
            "event_id": str(uuid.uuid4()), "journal_id": self.journal_id,
            "session_id": self.session_id, "stream_id": "main", "seq": self.sequence + 1,
            "recorded_at": datetime.now(timezone.utc).isoformat(),
            "producer": {"kind": "runtime", "id": "sieve-harness", "version": __version__},
            "actor": {"kind": actor, "id": actor_id or actor},
            "provenance": {"kind": "derived" if derived else "native", "attribution": "observed",
                           "sources": list(sources) if derived else []},
            "causes": list(sources), "coverage": "redacted" if safe != payload else "complete",
            "payload_schema": schema if schema.startswith("urn:") else RUNTIME + schema, "payload": safe,
        }
        self.validate_event(event)
        data = (canonical(event) + "\n").encode()
        try:
            offset = 0
            while offset < len(data):
                written = os.write(self.fd, data[offset:])
                if written <= 0:
                    raise OSError("Journal append made no progress")
                offset += written
            os.fsync(self.fd)
        except OSError:
            self.failed = True
            raise
        self.sequence = event["seq"]
        self.events.append(event)
        self.by_id[event["event_id"]] = event
        return event

    def reference(self, event):
        return {key: event[key] for key in ("journal_id", "stream_id", "event_id")}

    def lookup(self, reference):
        self.contracts.validate("event_ref", reference)
        if reference["journal_id"] != self.journal_id or reference["stream_id"] != "main":
            raise ValueError("Unknown source journal/stream")
        try:
            return self.by_id[reference["event_id"]]
        except KeyError:
            raise ValueError("Unknown source event") from None

    def source_span(self, span):
        self.contracts.validate("source_span", span)
        event = self.lookup(span["event"])
        payload = event["payload"]
        if payload.get("part_id") != span["part_id"]:
            raise ValueError("Unknown source part")
        data = payload["message"]["content"].encode()
        if hashlib.sha256(data).hexdigest() != span["captured_sha256"]:
            raise ValueError("Source content digest mismatch")
        if not 0 <= span["start_byte"] <= span["end_byte"] <= len(data):
            raise ValueError("Source span outside captured bytes")
        return data[span["start_byte"]:span["end_byte"]].decode("utf-8")

    def read_after(self, checkpoint):
        self.contracts.validate("checkpoint", checkpoint)
        event = self.lookup({key: checkpoint[key] for key in ("journal_id", "stream_id", "event_id")})
        if event["seq"] != checkpoint["seq"]:
            raise ValueError("Checkpoint sequence does not match event identity")
        return [item for item in self.events if item["seq"] > checkpoint["seq"]]

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
        if getattr(self, "lock_fd", None) is not None:
            os.close(self.lock_fd)
            self.lock_fd = None
