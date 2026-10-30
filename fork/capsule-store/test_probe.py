# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
"""Host-probe regressions; these never contact a Fork server or run its CLI."""
import importlib.util
import json
from pathlib import Path
import unittest
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('s4_fork', Path(__file__).with_name('run-fork.py'))
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class LogTests(unittest.TestCase):
    def records(self, accepted=True):
        return [{'message': m} for m in [
            'an unrelated log',
            'S4_BEGIN ' + json.dumps({'name': 'change-ten', 'linear_bytes': 65536}),
            'Timing span "s4/read": 12.5ms',
            'S4_MEMORY ' + json.dumps({'phase': 'read', 'linear_bytes': 131072}),
            'Timing span "s4/check": 1.5s',
            *(['Timing span "s4/write": 25µs'] if accepted else []),
            'Timing span "s4/total": 1.6s',
            'S4_END ' + json.dumps({'name': 'change-ten', 'accepted': accepted, 'linear_bytes': 196608})]]

    def test_reads_all_blocks_and_duration_units(self):
        row = probe.parse_logs(self.records(), True)
        self.assertEqual(row['peak_linear_memory_bytes'], 196608)
        self.assertEqual(row['phases_seconds']['read'], 0.0125)
        self.assertAlmostEqual(row['phases_seconds']['write'], 0.000025)
        self.assertEqual(row['phases_seconds']['total'], 1.6)

    def test_refusal_has_no_writes_and_uses_last_invocation(self):
        row = probe.parse_logs(self.records() + self.records(False), False)
        self.assertNotIn('write', row['phases_seconds'])

    def test_a_warm_call_needs_no_read_span_but_still_needs_its_check(self):
        records = [r for r in self.records() if 's4/read' not in r['message'] and '"phase": "read"' not in r['message']]
        row = probe.parse_logs(records, True)
        self.assertFalse(row['restored_or_rebuilt'])
        self.assertTrue(probe.parse_logs(self.records(), True)['restored_or_rebuilt'])
        with self.assertRaises(ValueError):
            probe.parse_logs([r for r in records if 's4/check' not in r['message']], True)

    def test_missing_or_duplicate_spans_and_traps_are_not_successes(self):
        for records in ([], self.records()[:-1], self.records() + [{'message': 'S4_BEGIN {}'}],
                        self.records() + [{'message': 'Timing span "s4/check": 1s'}],
                        [r for r in self.records() if 's4/total' not in r['message']]):
            with self.subTest(records=records), self.assertRaises(ValueError):
                probe.parse_logs(records, True)

    def test_verdict_mismatch_is_refused(self):
        with self.assertRaises(ValueError):
            probe.parse_logs(self.records(False), True)

    def test_reports_both_instance_memory_limits(self):
        records = self.records()
        records[-1]['message'] = 'S4_END ' + json.dumps({'accepted': True, 'linear_bytes': 1610612736})
        row = probe.parse_logs(records, True)
        self.assertFalse(row['linear_memory_within_1gib'])
        self.assertTrue(row['linear_memory_within_2gib'])


class TransportTests(unittest.TestCase):
    def test_ordered_batches_survive_chunking_and_only_the_last_batch_seals(self):
        batches = [[('first', '雪🙂' * 800), ('cycle-peer', 'peer')], [('last', 'end')]]
        rebuilt, pending, offset = [], '', 0
        calls = list(probe.ordered_load_requests(batches, 400))
        for index, (wire, finish) in enumerate(calls):
            self.assertLessEqual(len(probe.request_body([wire, finish])), 400)
            item = json.loads(wire)
            self.assertEqual(item['sequence'], len(rebuilt))
            self.assertEqual(item['total'], len(batches))
            self.assertEqual(finish, index + 1 == len(calls))
            if 'documents' in item:
                self.assertFalse(pending)
                rebuilt.append(item['documents'])
            else:
                self.assertEqual(item['offset'], offset)
                pending += item['text']
                offset += len(item['text'].encode('utf-8'))
                if item['last']:
                    rebuilt.append(json.loads(pending))
                    pending, offset = '', 0
        self.assertEqual(rebuilt, [[list(d) for d in batch] for batch in batches])
        with self.assertRaises(ValueError):
            list(probe.ordered_load_requests(batches, 1))

    def test_nested_wire_size_and_utf8_offsets_preserve_sources_and_order(self):
        documents = [('small.json', '{}'), ('雪-source.json', ('"\\\n雪🙂' * 1000)), ('last.json', '[]')]
        calls = list(probe.load_requests(documents, 400))
        rebuilt, pending, offset = [], '', 0
        for arguments in calls:
            self.assertLessEqual(len(probe.request_body(arguments)), 400)
            self.assertFalse(arguments[1])
            batch = json.loads(arguments[0])
            if isinstance(batch, list):
                self.assertFalse(pending)
                rebuilt.extend(batch)
                continue
            self.assertEqual(batch['name'], documents[len(rebuilt)][0])
            self.assertEqual(batch['offset'], offset)
            pending += batch['text']
            offset += len(batch['text'].encode('utf-8'))
            if batch['last']:
                rebuilt.append([batch['name'], pending])
                pending, offset = '', 0
        self.assertEqual(rebuilt, [list(d) for d in documents])
        self.assertGreater(len(calls), len(documents))

    def test_unusable_limit_does_not_silently_drop_a_source(self):
        for text in ('', 'x'):
            with self.subTest(text=text), self.assertRaises(ValueError):
                list(probe.load_requests([('a-long-source-name', text)], 1))

    def test_every_cli_call_uses_a_disposable_config_and_preserves_the_original(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            original = root / 'operator.toml'
            original.write_text('test configuration', encoding='utf-8')
            cli_file = root / 'cli.exe'
            cli_file.touch()
            wasm = root / 'target/wasm32-unknown-unknown/release/capsule_store.wasm'
            wasm.parent.mkdir(parents=True)
            wasm.write_bytes(b'test module')
            results = root / 'results.json'
            results.write_text(json.dumps({'native_complete': True}), encoding='utf-8')
            fixture = {'documents': [('source.json', '"\\雪🙂' * 1000)],
                       'accepted': '{}', 'refused': '{}', 'expected': {'refused': {'refusals': ['test']}}}
            fixture['load_batches'] = [fixture['documents']]
            (root / 'fixture.json').write_text(json.dumps(fixture), encoding='utf-8')
            args = SimpleNamespace(config_path=original, cli=cli_file, results=results,
                                   server='http://127.0.0.1:3299', prefix='test',
                                   max_load_bytes=400, memory_limit_gib=2, capsules=2000)
            cli_calls, loads, accepted = [], [], [True]

            def command(arguments, **kwargs):
                if arguments[0] != cli_file:
                    return SimpleNamespace(stdout='test')
                self.assertEqual(arguments[1], '--config-path')
                config = Path(arguments[2])
                self.assertNotEqual(config, original)
                self.assertTrue(config.is_file())
                config.write_text('CLI updated its copy', encoding='utf-8')
                cli_calls.append(arguments)
                if 'logs' in arguments:
                    records = LogTests().records(accepted[0])
                    records[-1]['message'] = 'S4_END ' + json.dumps({'accepted': accepted[0], 'linear_bytes': 1610612736})
                    return SimpleNamespace(stdout='\n'.join(json.dumps(r) for r in records))
                return SimpleNamespace(stdout='test version')

            def request(server, route, arguments=None):
                if route.endswith('/identity'):
                    return 404, '', {}
                if route.endswith('/call/load_world_batch'):
                    self.assertLessEqual(len(probe.request_body(arguments)), args.max_load_bytes)
                    loads.append(arguments)
                    return 200, '', {}
                # The probe calls refused first, accepted second in each database.
                accepted[0] = not accepted[0]
                return (200, '', {}) if accepted[0] else (530, json.dumps(fixture['expected']['refused']), {})

            with patch.object(probe.native, 'HERE', root), patch.object(probe.native, 'SIZES', (2000,10000)), \
                 patch.object(probe.native, 'command', side_effect=command), \
                 patch.object(probe.native, 'build_harness', return_value=Path('unused')), \
                 patch.object(probe.native, 'fixture', return_value=root), \
                 patch('builtins.print'), \
                 patch.object(probe, 'request', side_effect=request):
                probe.run(args)
            self.assertEqual(original.read_text(encoding='utf-8'), 'test configuration')
            self.assertFalse(Path(cli_calls[0][2]).exists())
            self.assertEqual(len(cli_calls), 10)  # version, three publishes and six logs
            self.assertTrue(loads)
            data = json.loads(results.read_text(encoding='utf-8'))
            self.assertEqual(len(data['fork']), 6)
            self.assertTrue(all(r['verified'] and r['linear_memory_within_selected_limit'] for r in data['fork']))


if __name__ == '__main__':
    unittest.main()
