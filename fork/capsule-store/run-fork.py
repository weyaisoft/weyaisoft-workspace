# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010
"""Lead-only local Fork probe. Never starts, stops, clears or deletes a server/database."""
import argparse
import importlib.util
import json
import re
import shutil
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

spec = importlib.util.spec_from_file_location('s4_measure', Path(__file__).with_name('measure.py'))
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)
DEFAULT_CLI = Path('E:/Fork/releases/v2.7.0-stopfast-build97-r1/bin/spacetimedb-cli.exe')
# Below build 94's default 1 MiB request-body limit, including JSON escaping.
DEFAULT_LOAD_BYTES = 512 * 1024
TIMER = re.compile(r'Timing span "s4/(read|check|write|total)": ([0-9]+(?:\.[0-9]+)?)(ns|µs|μs|us|ms|s)')
UNITS = {'ns': 1e-9, 'µs': 1e-6, 'μs': 1e-6, 'us': 1e-6, 'ms': 1e-3, 's': 1}


def parse_logs(records, expected_accepted):
    """Read every log block, and require the last invocation's complete timer/memory records."""
    messages = [r['message'] for r in records]
    begins = [i for i, m in enumerate(messages) if m.startswith('S4_BEGIN ')]
    if not begins:
        raise ValueError('no S4_BEGIN in module logs')
    messages = messages[begins[-1]:]
    ends = [m for m in messages if m.startswith('S4_END ')]
    if len(ends) != 1:
        raise ValueError('the last reducer did not complete; inspect its retained logs and HTTP error')
    end = json.loads(ends[0].split(' ', 1)[1])
    if end['accepted'] != expected_accepted:
        raise ValueError('module verdict differs from the native compiler')
    phases = {}
    memory = []
    for message in messages:
        matched = TIMER.fullmatch(message)
        if matched:
            phase, value, unit = matched.groups()
            if phase in phases:
                raise ValueError('duplicate timer in one invocation')
            phases[phase] = float(value) * UNITS[unit]
        elif message.startswith(('S4_MEMORY ', 'S4_BEGIN ', 'S4_END ')):
            memory.append(json.loads(message.split(' ', 1)[1])['linear_bytes'])
    # Warm sessions do no read/restore work; the cold path still reports its read span.
    required = {'check', 'total'} | ({'write'} if expected_accepted else set())
    if not required <= phases.keys():
        raise ValueError('missing module timing spans')
    return {'phases_seconds': phases, 'restored_or_rebuilt': 'read' in phases, 'peak_linear_memory_bytes': max(memory),
            'start_linear_memory_bytes': memory[0], 'completed_within_enforced_fuel_budget': True,
            'linear_memory_within_1gib': max(memory) <= 1073741824,
            'linear_memory_within_2gib': max(memory) <= 2147483648}


def request_body(args):
    return json.dumps(args).encode('utf-8')


def load_requests(documents, max_bytes=DEFAULT_LOAD_BYTES):
    """Bound the actual nested JSON wire body, keeping source names and order intact."""
    for name, text in documents:
        whole = [json.dumps([[name, text]]), False]
        if len(request_body(whole)) <= max_bytes:
            yield whole
            continue
        if not text:
            raise ValueError('load-byte limit cannot fit the source name')
        position, offset = 0, 0
        while position < len(text):
            def arguments(length):
                return [json.dumps({'name': name, 'offset': offset,
                                    'text': text[position:position + length],
                                    'last': position + length == len(text)}), False]
            low, high = 0, min(len(text) - position, max_bytes)
            while low < high:
                middle = (low + high + 1) // 2
                if len(request_body(arguments(middle))) <= max_bytes:
                    low = middle
                else:
                    high = middle - 1
            if not low:
                raise ValueError('load-byte limit cannot fit a source name and one character')
            yield arguments(low)
            offset += len(text[position:position + low].encode('utf-8'))
            position += low


def ordered_load_requests(batches, max_bytes=DEFAULT_LOAD_BYTES):
    """Transport the native loader's dependency batches without splitting a checked unit."""
    for sequence, documents in enumerate(batches):
        final = sequence + 1 == len(batches)
        envelope = {'sequence': sequence, 'total': len(batches), 'documents': documents}
        whole = [json.dumps(envelope), final]
        if len(request_body(whole)) <= max_bytes:
            yield whole
            continue
        text = json.dumps(documents)
        position, offset = 0, 0
        while position < len(text):
            def arguments(length):
                last = position + length == len(text)
                chunk = dict(sequence=sequence, total=len(batches), offset=offset,
                             text=text[position:position + length], last=last)
                return [json.dumps(chunk), final and last]
            low, high = 0, min(len(text) - position, max_bytes)
            while low < high:
                middle = (low + high + 1) // 2
                if len(request_body(arguments(middle))) <= max_bytes:
                    low = middle
                else:
                    high = middle - 1
            if not low:
                raise ValueError('load-byte limit cannot fit the numbered chunk header and one character')
            yield arguments(low)
            offset += len(text[position:position + low].encode('utf-8'))
            position += low


def request(server, route, args=None):
    payload = None if args is None else request_body(args)
    req = Request(server + route, data=payload, headers={'Content-Type': 'application/json'})
    try:
        response = urlopen(req, timeout=180)
    except HTTPError as error:
        response = error
    with response:
        # Do not retain auth/token headers which anonymous-auth middleware may add.
        return response.status, response.read().decode('utf-8'), {
            key: response.headers[key] for key in ('spacetime-energy-used', 'spacetime-execution-duration-micros')
            if key in response.headers}


def run(args):
    if not args.config_path.is_file():
        raise FileNotFoundError('provide a separate CLI config containing a token issued by this standalone')
    if args.max_load_bytes <= 0:
        raise ValueError('max-load-bytes must be positive')
    # The CLI may update its login/configuration. Never give it the operator's
    # source file, even when the caller accidentally selects their normal config.
    with tempfile.TemporaryDirectory(prefix='capsuleer-s4-cli-') as directory:
        isolated = Path(directory) / 'cli.toml'
        shutil.copyfile(args.config_path, isolated)
        run_isolated(args, isolated)


def run_isolated(args, config_path):
    def cli(*arguments, **kwargs):
        return native.command([args.cli, '--config-path', config_path, *arguments], **kwargs)

    server = args.server.rstrip('/')
    address = urlparse(server)
    if address.scheme != 'http' or address.hostname not in ('localhost', '127.0.0.1', '::1') or address.path not in ('', '/'):
        raise ValueError('use an existing local standalone URL, for example http://127.0.0.1:3000')
    if not args.cli.is_file():
        raise FileNotFoundError(f'Fork CLI not found: {args.cli}')
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', args.prefix):
        raise ValueError('prefix must contain lowercase letters, digits and hyphens')
    path = args.results.resolve()
    data = json.loads(path.read_text(encoding='utf-8'))
    if not (data.get('native_complete') or data.get('load_complete')):
        raise ValueError('complete the native measurements before the host probe')
    native.command(['cargo', 'build', '--release', '--offline', '--target', 'wasm32-unknown-unknown'])
    wasm = native.HERE / 'target/wasm32-unknown-unknown/release/capsule_store.wasm'
    executable = native.build_harness()
    provenance = {'cli': str(args.cli), 'cli_sha256': native.digest(args.cli),
                  'cli_version': cli('--version').stdout.strip(),
                  'module_sha256': native.digest(wasm), 'module_bytes': wasm.stat().st_size,
                  'base_commit': native.command(['git', 'rev-parse', 'HEAD']).stdout.strip(),
                  'server': server, 'linear_memory_limit_bytes': args.memory_limit_gib * 1073741824,
                  'max_load_request_bytes': args.max_load_bytes}
    try:
        sizes = (args.capsules,) if getattr(args, 'capsules', None) is not None else native.SIZES
        for size in sizes:
            directory = native.fixture(executable, size)
            fixture = json.loads((directory / 'fixture.json').read_text(encoding='utf-8'))
            for run in range(1, 4):
                database = f'{args.prefix}-{size}-r{run}'
                route = '/v1/database/' + quote(database, safe='')
                status, _, _ = request(server, route + '/identity')
                if status != 404:
                    raise RuntimeError(f'refusing to publish over {database}: identity lookup returned {status}')
                cli('publish', '--no-config', '--server', server,
                    '--bin-path', wasm, '--yes=skip-login', database)
                for batch in ordered_load_requests(fixture['load_batches'], args.max_load_bytes):
                    started = time.perf_counter()
                    status, body, headers = request(server, route + '/call/load_world_batch',
                                              batch)
                    wire = json.loads(batch[0])
                    data.setdefault('fork_load', []).append(dict(database=database,size=size,run=run,
                        sequence=wire['sequence'],offset=wire.get('offset'),finish=batch[1],
                        http_status=status,response_body=body,execution_headers=headers,
                        client_wall_seconds=time.perf_counter()-started))
                    native.save(path,data)
                    if status != 200:
                        raise RuntimeError(f'loading {database} failed ({status}): {body}')
                # The refusal leaves revision zero intact, so both probes see the same held world.
                for kind in ('refused', 'accepted'):
                    started = time.perf_counter()
                    status, body, headers = request(server, route + '/call/apply_change_set',
                                                     ['change-ten', fixture[kind]])
                    row = dict(provenance, size=size, run=run, kind=kind, database=database,
                               utc=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
                               http_status=status, client_wall_seconds=time.perf_counter()-started,
                               response_body=body, execution_headers=headers)
                    # Append even failures before inspecting them; a fuel/memory trap is evidence.
                    data.setdefault('fork', []).append(row)
                    native.save(path, data)
                    logs = cli('logs', '--no-config', '--server', server,
                               '--format', 'json', '--yes', database, encoding='utf-8').stdout
                    records = [json.loads(line) for line in logs.splitlines() if line.strip()]
                    row['module_logs'] = records
                    native.save(path, data)
                    if kind == 'refused':
                        if status != 530 or json.loads(body) != fixture['expected']['refused']:
                            raise RuntimeError('host refusal differs from the complete native compiler report')
                    elif status != 200:
                        raise RuntimeError(f'host did not commit ({status}): {body}')
                    row.update(parse_logs(records, kind == 'accepted'))
                    row['linear_memory_within_selected_limit'] = row['peak_linear_memory_bytes'] <= provenance['linear_memory_limit_bytes']
                    if not row['linear_memory_within_selected_limit']:
                        raise RuntimeError('module linear-memory observation exceeds the quoted instance limit')
                    row['verified'] = True
                    native.save(path, data)
                    print(json.dumps({k: row[k] for k in ('database', 'kind', 'peak_linear_memory_bytes', 'phases_seconds')}), flush=True)
        data['fork_status'] = 'all selected world sizes completed; see per-call fuel, memory and timings'
        native.save(path, data)
    except Exception as error:
        data['fork_status'] = 'stopped at first failure'
        data['fork_failure'] = str(error)
        native.save(path, data)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('results', type=Path)
    parser.add_argument('--server', default='http://127.0.0.1:3000')
    parser.add_argument('--cli', type=Path, default=DEFAULT_CLI)
    parser.add_argument('--config-path', type=Path, required=True,
                        help='CLI config with a token issued by the selected server; a temporary copy is used')
    parser.add_argument('--max-load-bytes', type=int, default=DEFAULT_LOAD_BYTES,
                        help='maximum serialized HTTP body for a load request (default: 512 KiB)')
    parser.add_argument('--memory-limit-gib', type=int, choices=(1, 2), default=2,
                        help='instance limit enforced by the selected build (default: build 97, 2 GiB)')
    parser.add_argument('--capsules', type=int, help='probe only this world size')
    parser.add_argument('--prefix', required=True, help='unused database prefix; prior databases are preserved')
    run(parser.parse_args())


if __name__ == '__main__':
    main()
