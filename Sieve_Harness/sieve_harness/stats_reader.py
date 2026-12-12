import hashlib
import os
import re
import stat
from datetime import datetime
from types import SimpleNamespace

from .contracts import BUDGET, COUNTED, DEVELOPMENT, EXTENSION, OBSERVATIONS, RUNTIME, Contracts, strict_json
from .privacy import canonical


SEGMENT = re.compile(r"segment-([0-9]{6,})\.jsonl")
PROJECTED = {
    "runtime.model.requested": "request_payload",
    "runtime.model.dispatched": "dispatch_payload",
    "runtime.model.responded": "response_payload",
    "runtime.tool.requested": "tool_request_payload",
    "runtime.tool.started": "tool_started_payload",
    "runtime.tool.finished": "tool_result_payload",
    "runtime.compaction.requested": "compaction_payload",
    "runtime.compaction.prepared": "compaction_payload",
    "runtime.compaction.failed": "compaction_payload",
    "runtime.compaction.committed": "compaction_commit_payload",
    "runtime.journal.recovered": "recovery_payload",
}


class StatsError(ValueError):
    pass


def _open_segment(name, directory):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise StatsError("Journal segment is not a regular file")
    return fd


def _read_prefix(fd, cutoff):
    chunks = []
    remaining = cutoff
    while remaining:
        chunk = os.read(fd, min(remaining, 65536))
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def _reference(event):
    return {key: event[key] for key in ("journal_id", "stream_id", "event_id")}


def _same_file(before, after):
    return (before.st_dev, before.st_ino) == (after.st_dev, after.st_ino)


def _validate(event, contracts):
    contracts.validate("event", event)
    kind, schema = event["event_type"], event["payload_schema"]
    binding = PROJECTED.get(kind)
    if binding is not None:
        allowed = {RUNTIME + binding, EXTENSION + binding}
        if kind in {"runtime.model.requested", "runtime.model.responded"}:
            allowed.add(BUDGET + binding)
        if schema not in allowed:
            raise StatsError("Journal record payload binding is unsupported")
    elif kind.startswith(("runtime.session.", "runtime.turn.")):
        if schema != RUNTIME + "lifecycle_payload":
            raise StatsError("Journal record payload binding is unsupported")
    elif kind == "runtime.context.budgeted" and schema not in {BUDGET + "budget_payload", COUNTED + "budget_payload"}:
        raise StatsError("Journal record payload binding is unsupported")
    elif kind == "runtime.context.restored" and schema != BUDGET + "restored_payload":
        raise StatsError("Journal record payload binding is unsupported")
    elif kind in {"runtime.context.counted", "runtime.context.count_compared"}:
        expected = "count_payload" if kind == "runtime.context.counted" else "comparison_payload"
        if schema != COUNTED + expected:
            raise StatsError("Journal record payload binding is unsupported")
    elif kind in {"runtime.operation.started", "runtime.operation.finished", "runtime.request.finished"}:
        expected = {"runtime.operation.started": "operation_started",
                    "runtime.operation.finished": "operation_finished",
                    "runtime.request.finished": "request_finished"}[kind]
        if schema != OBSERVATIONS + expected:
            raise StatsError("Journal record payload binding is unsupported")
    elif kind == "runtime.diagnostics.reported" and schema != OBSERVATIONS + "diagnostic_result":
        raise StatsError("Journal record payload binding is unsupported")
    elif kind in {"runtime.development.started", "runtime.development.finished"}:
        expected = "task_identity" if kind.endswith("started") else "handoff"
        if schema != DEVELOPMENT + expected:
            raise StatsError("Journal record payload binding is unsupported")
    contracts.validate(schema, event["payload"])
    if event["stream_id"] != "main":
        raise StatsError("Journal stream is unsupported")


def read_session(session_dir, contracts=None):
    contracts = contracts or Contracts()
    try:
        directory = os.open(session_dir, os.O_RDONLY | os.O_DIRECTORY)
    except OSError:
        raise StatsError("Session directory is unavailable") from None
    try:
        root_identity = os.fstat(directory)
        selected = []
        for name in sorted(os.listdir(directory), key=lambda x: int(SEGMENT.fullmatch(x)[1]) if SEGMENT.fullmatch(x) else -1):
            if not SEGMENT.fullmatch(name):
                continue
            metadata = os.stat(name, dir_fd=directory, follow_symlinks=False)
            if not stat.S_ISREG(metadata.st_mode):
                raise StatsError("Journal segment is not a regular file")
            selected.append((name, metadata))
        if not selected:
            raise StatsError("Session has no journal segments")
        captured = []
        for name, metadata in selected:
            fd = _open_segment(name, directory)
            try:
                if not _same_file(metadata, os.fstat(fd)):
                    raise StatsError("Segment source changed during read")
                data = _read_prefix(fd, metadata.st_size)
            finally:
                os.close(fd)
            if len(data) != metadata.st_size:
                raise StatsError("Segment source changed during read")
            captured.append((name, metadata, data))
        events, by_id, segments, warnings = [], {}, [], set()
        duplicates, sequence, partial_bytes = 0, 0, 0
        identity, recorded, pending_tail = None, None, None
        for name, metadata, data in captured:
            boundary = data.rfind(b"\n") + 1
            complete, tail = data[:boundary], data[boundary:]
            records = complete.split(b"\n")[:-1] if complete else []
            if pending_tail is not None and data:
                if not records:
                    raise StatsError("Partial segment lacks an explicit recovery boundary")
                first = strict_json(records[0].decode("utf-8"))
                payload = first.get("payload", {}) if isinstance(first, dict) else {}
                if (not isinstance(first, dict) or first.get("event_type") != "runtime.journal.recovered"
                        or not isinstance(payload, dict)
                        or (payload.get("previous_segment"), payload.get("partial_bytes"), payload.get("captured_sha256")) != pending_tail):
                    raise StatsError("Partial segment lacks an explicit recovery boundary")
                pending_tail = None
            for raw in records:
                event = strict_json(raw.decode("utf-8"))
                _validate(event, contracts)
                current = (event["journal_id"], event["session_id"], event["stream_id"])
                if identity is not None and current != identity:
                    raise StatsError("Journal identity is inconsistent")
                identity = current
                previous = by_id.get(event["event_id"])
                if previous is not None:
                    if canonical(previous) != canonical(event):
                        raise StatsError("Conflicting duplicate journal record")
                    duplicates += 1
                    continue
                if event["seq"] <= sequence:
                    raise StatsError("Journal sequence is not increasing")
                if event["seq"] != sequence + 1:
                    warnings.add("source_sequence_gap")
                sequence = event["seq"]
                stamp = datetime.fromisoformat(event["recorded_at"])
                if recorded is not None and stamp < recorded:
                    warnings.add("clock_discontinuity")
                recorded = stamp
                events.append(event)
                by_id[event["event_id"]] = event
            if tail:
                pending_tail = name, len(tail), hashlib.sha256(tail).hexdigest()
                partial_bytes += len(tail)
                warnings.add("partial_tail")
            segments.append({"name": name, "cutoff_bytes": metadata.st_size,
                             "complete_bytes": len(complete), "partial_bytes": len(tail),
                             "sha256": hashlib.sha256(data).hexdigest()})
        for name, metadata, data in captured:
            fd = _open_segment(name, directory)
            try:
                current = os.fstat(fd)
                if not _same_file(metadata, current) or current.st_size < metadata.st_size:
                    raise StatsError("Segment source changed during read")
                reread = _read_prefix(fd, metadata.st_size)
            finally:
                os.close(fd)
            if len(reread) != metadata.st_size or hashlib.sha256(reread).digest() != hashlib.sha256(data).digest():
                raise StatsError("Segment source changed during read")
        if not _same_file(root_identity, os.stat(session_dir)):
            raise StatsError("Session source changed during read")
        journal_id, session_id, stream_id = identity or (None, None, None)
        source = {"journal_id": journal_id, "session_id": session_id, "stream_id": stream_id,
                  "cutoff_kind": "per_segment_prefix", "segments": segments,
                  "event_count": len(events), "duplicate_event_count": duplicates,
                  "partial_tail_bytes": partial_bytes,
                  "first_event": _reference(events[0]) if events else None,
                  "last_event": _reference(events[-1]) if events else None}
        contracts.validate("urn:sieve-harness:metrics-report:1#/$defs/source", source)
        return SimpleNamespace(events=events, source=source, warnings=sorted(warnings))
    except StatsError:
        raise
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        raise StatsError("Journal evidence cannot be read or validated") from None
    finally:
        os.close(directory)
