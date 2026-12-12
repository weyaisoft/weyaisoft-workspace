import copy
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sieve_harness.contracts import Contracts, RUNTIME
from sieve_harness.journal import Journal
from sieve_harness.privacy import Redactor, canonical
from sieve_harness.stats_reader import StatsError, read_session


class StatsReaderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.contracts = Contracts()
        self.writer = Journal(self.root / "state", "synthetic-session", self.contracts, Redactor())
        self.addCleanup(self.writer.close)
        self.session = self.writer.path
        self.first = self.writer.append("runtime.session.started", {}, "lifecycle_payload")
        self.segment = self.session / "segment-000001.jsonl"

    def test_projected_event_cannot_substitute_an_unrelated_valid_schema(self):
        self.writer.append("runtime.model.responded", {}, "lifecycle_payload")
        with self.assertRaisesRegex(StatsError, "payload binding"):
            read_session(self.session)

    def test_partial_followed_by_nonempty_unrecovered_storage_is_rejected(self):
        self.writer.close()
        with self.segment.open("ab") as target:
            target.write(b'{"incomplete":')
        (self.session / "segment-000002.jsonl").write_bytes(b'{"later":')
        with self.assertRaisesRegex(StatsError, "recovery boundary"):
            read_session(self.session)

    def test_identical_replacement_is_still_a_changed_source(self):
        from sieve_harness import stats_reader
        original = stats_reader._read_prefix
        replaced = False

        def replace(fd, cutoff):
            nonlocal replaced
            data = original(fd, cutoff)
            if not replaced:
                replaced = True
                replacement = self.session / "replacement"
                replacement.write_bytes(self.segment.read_bytes())
                os.replace(replacement, self.segment)
            return data

        with patch.object(stats_reader, "_read_prefix", replace):
            with self.assertRaisesRegex(StatsError, "source changed"):
                read_session(self.session)

    def test_empty_source_and_numeric_segment_order(self):
        self.writer.close()
        self.segment.write_bytes(b"")
        snapshot = read_session(self.session)
        self.assertEqual(snapshot.events, [])
        self.assertIsNone(snapshot.source["journal_id"])
        self.assertEqual(snapshot.source["event_count"], 0)
        self.segment.unlink()
        (self.session / "segment-999999.jsonl").write_text(canonical(self.first) + "\n")
        second = copy.deepcopy(self.first)
        second.update(event_id="second", seq=2)
        (self.session / "segment-1000000.jsonl").write_text(canonical(second) + "\n")
        self.assertEqual([e["seq"] for e in read_session(self.session).events], [1, 2])

    def test_duplicate_conflict_sequence_and_clock_quality(self):
        self.writer.close()
        second = copy.deepcopy(self.first)
        second.update(event_id="second", seq=3, recorded_at="2000-01-01T00:00:00+00:00")
        self.segment.write_text(canonical(self.first) + "\n" + canonical(self.first) + "\n" + canonical(second) + "\n")
        snapshot = read_session(self.session)
        self.assertEqual((snapshot.source["event_count"], snapshot.source["duplicate_event_count"]), (2, 1))
        self.assertEqual(set(snapshot.warnings), {"clock_discontinuity", "source_sequence_gap"})
        changed = copy.deepcopy(self.first)
        changed["payload"]["reason"] = "synthetic-private-content"
        with self.segment.open("a") as target:
            target.write(canonical(changed) + "\n")
        with self.assertRaisesRegex(StatsError, "Conflicting duplicate"):
            read_session(self.session)

    def test_partial_tail_explicit_recovery_preserves_original_bytes(self):
        self.writer.close()
        tail = b'{"incomplete":'
        with self.segment.open("ab") as target:
            target.write(tail)
        before = self.segment.read_bytes()
        snapshot = read_session(self.session)
        self.assertEqual(snapshot.source["partial_tail_bytes"], len(tail))
        self.assertEqual(snapshot.source["segments"][0]["sha256"], hashlib.sha256(before).hexdigest())
        resumed = Journal(self.root / "state", "synthetic-session", self.contracts, Redactor())
        self.addCleanup(resumed.close)
        self.assertEqual(len(read_session(self.session).events), 2)
        self.assertEqual(self.segment.read_bytes(), before)
        recovery = self.session / "segment-000002.jsonl"
        event = json.loads(recovery.read_text())
        event["payload"]["captured_sha256"] = "0" * 64
        recovery.write_text(canonical(event) + "\n")
        with self.assertRaisesRegex(StatsError, "recovery boundary"):
            read_session(self.session)

    def test_captured_cutoff_accepts_later_append_without_reading_new_tail(self):
        from sieve_harness import stats_reader
        original = stats_reader._read_prefix
        appended = False
        before = self.segment.read_bytes()

        def append(fd, cutoff):
            nonlocal appended
            data = original(fd, cutoff)
            if not appended:
                appended = True
                with self.segment.open("ab") as target:
                    target.write(b'{"growing":')
            return data

        with patch.object(stats_reader, "_read_prefix", append):
            snapshot = read_session(self.session)
        self.assertEqual(snapshot.source["segments"][0]["cutoff_bytes"], len(before))
        self.assertEqual(snapshot.source["partial_tail_bytes"], 0)
        self.assertGreater(self.segment.stat().st_size, len(before))

    def test_observed_truncation_or_prefix_mutation_is_rejected(self):
        from sieve_harness import stats_reader
        original = stats_reader._read_prefix
        before = self.segment.read_bytes()
        for replacement in (b"", before.replace(b"started", b"resumed")):
            self.segment.write_bytes(before)
            changed = False

            def mutate(fd, cutoff):
                nonlocal changed
                data = original(fd, cutoff)
                if not changed:
                    changed = True
                    self.segment.write_bytes(replacement)
                return data

            with patch.object(stats_reader, "_read_prefix", mutate):
                with self.assertRaisesRegex(StatsError, "source changed"):
                    read_session(self.session)

    def test_symlink_fifo_invalid_schema_and_identity_fail_safely(self):
        self.writer.close()
        before = self.segment.read_bytes()
        self.segment.unlink()
        self.segment.symlink_to(self.root / "absent")
        with self.assertRaisesRegex(StatsError, "regular file"):
            read_session(self.session)
        self.segment.unlink()
        os.mkfifo(self.segment)
        with self.assertRaisesRegex(StatsError, "regular file"):
            read_session(self.session)
        self.segment.unlink()
        event = copy.deepcopy(self.first)
        event["payload_schema"] = "urn:unsupported:1"
        self.segment.write_text(canonical(event) + "\n")
        with self.assertRaises(StatsError):
            read_session(self.session)
        event = copy.deepcopy(self.first)
        event.update(event_id="second", seq=2, session_id="other-session")
        self.segment.write_bytes(before + (canonical(event) + "\n").encode())
        with self.assertRaisesRegex(StatsError, "identity"):
            read_session(self.session)
