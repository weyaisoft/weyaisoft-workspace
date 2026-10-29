# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010
"""Run the native S4 harness offline; save each verified call before starting the next."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess
import threading
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SIZES = (50000, 2000, 10000)
FLAGS = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0


def command(args, **kwargs):
    return subprocess.run([str(a) for a in args], cwd=HERE, creationflags=FLAGS,
                          text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=True, **kwargs)


def digest(path, normalize=False):
    contents = Path(path).read_bytes()
    if normalize:
        contents = contents.replace(b'\r\n', b'\n')
    return hashlib.sha256(contents).hexdigest()


def save(path, data):
    pending = path.with_suffix('.next.json')
    pending.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    pending.replace(path)


def build_harness():
    result = command(['cargo', 'test', '--offline', '--release', '--test', 'spike', '--no-run', '--message-format=json'])
    executable = None
    for line in result.stdout.splitlines():
        if not line.startswith('{'):
            continue
        item = json.loads(line)
        if item.get('reason') == 'compiler-artifact' and item.get('target', {}).get('name') == 'spike':
            executable = item.get('executable') or executable
    if executable is None:
        raise RuntimeError('Cargo did not report the native spike test executable')
    return Path(executable)


def fixture(executable, size):
    directory = HERE / 'target' / f's4-world-{size}'
    if not directory.exists():
        command(['node', ROOT / 'tools/worldgen/generate.mjs', size, directory, 'cas-s4'])
    env = dict(os.environ, S4_WORLD=str(directory))
    command([executable, '--exact', 'export_fixture', '--ignored', '--nocapture', '--test-threads=1'], env=env)
    return directory


class ResidentMemory:
    """Sample call-only resident bytes; live Rust allocation peaks are also recorded by the harness."""
    def __init__(self, pid):
        self.pid = pid
        self.handle = None
        if os.name == 'nt':
            self.kernel = ctypes.WinDLL('kernel32', use_last_error=True)
            self.kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
            self.kernel.OpenProcess.restype = ctypes.c_void_p
            self.kernel.CloseHandle.argtypes = [ctypes.c_void_p]
            self.handle = self.kernel.OpenProcess(0x410, False, pid)
            if not self.handle:
                raise ctypes.WinError(ctypes.get_last_error())
            self.psapi = ctypes.WinDLL('psapi', use_last_error=True)
            self.psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
            self.psapi.GetProcessMemoryInfo.restype = ctypes.c_int

    def read(self):
        if os.name == 'nt':
            class Counters(ctypes.Structure):
                _fields_ = [('cb', ctypes.c_ulong), ('faults', ctypes.c_ulong)] + [
                    (name, ctypes.c_size_t) for name in ('peak', 'resident', 'paged_peak', 'paged',
                                                       'nonpaged_peak', 'nonpaged', 'pagefile', 'pagefile_peak')]
            counts = Counters()
            counts.cb = ctypes.sizeof(counts)
            if not self.psapi.GetProcessMemoryInfo(self.handle, ctypes.byref(counts), counts.cb):
                raise ctypes.WinError(ctypes.get_last_error())
            return counts.resident
        resident = int(Path(f'/proc/{self.pid}/statm').read_text().split()[1])
        return resident * os.sysconf('SC_PAGE_SIZE')

    def close(self):
        if self.handle:
            self.kernel.CloseHandle(self.handle)


def measure(executable, directory, kind, restart=False):
    env = dict(os.environ, S4_WORLD=str(directory), S4_KIND=kind, S4_RESTART='1' if restart else '0')
    child = subprocess.Popen([str(executable), '--exact', 'measure_call', '--ignored', '--nocapture', '--test-threads=1'],
                             cwd=HERE, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, creationflags=FLAGS)
    memory = ResidentMemory(child.pid)
    active, done = threading.Event(), threading.Event()
    peak, sampling_errors = [0], []

    def sample():
        while not done.wait(0.001):
            if active.is_set():
                try:
                    peak[0] = max(peak[0], memory.read())
                except (OSError, ValueError) as error:
                    sampling_errors.append(str(error))
                    break

    sampler = threading.Thread(target=sample, daemon=True)
    sampler.start()
    row, output = None, []
    try:
        for line in child.stdout:
            output.append(line)
            # libtest can prefix the begin marker with the test name.
            if 'S4_BEGIN' in line:
                active.set()
                peak[0] = max(peak[0], memory.read())
            elif line.startswith('S4_END\t'):
                peak[0] = max(peak[0], memory.read())
                active.clear()
                row = json.loads(line.split('\t', 1)[1])
            elif line.startswith('S4_CHECKPOINT\t'):
                row['checkpoint_seconds_after_commit'] = float(line.split('\t', 1)[1])
            elif 'FAILED' in line or 'panicked at' in line or line.startswith('error:'):
                raise RuntimeError(''.join(output))
        if child.wait() or row is None:
            raise RuntimeError('Native harness failed:\n' + ''.join(output))
        if sampling_errors:
            raise RuntimeError('Memory sampling failed: ' + '; '.join(sampling_errors))
        row['peak_resident_bytes_sampled'] = peak[0]
        row['rss_sampling_interval_seconds'] = 0.001
        return row
    finally:
        active.clear()
        done.set()
        sampler.join()
        memory.close()
        if child.poll() is None:
            child.terminate()
            child.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('results', type=Path)
    parser.add_argument('--warm-accepted-only', action='store_true',
                        help='Run only three warm accepted calls at 50000 capsules; not a full host-probe input.')
    args = parser.parse_args()
    sizes = (50000,) if args.warm_accepted_only else SIZES
    kinds = ('accepted',) if args.warm_accepted_only else ('accepted', 'refused')
    path = args.results.resolve()
    if path.exists():
        raise RuntimeError('Preserve prior measurements; choose a new results path')
    wasm = HERE / 'target/wasm32-unknown-unknown/release/capsule_store.wasm'
    if not wasm.is_file():
        raise RuntimeError('Build the release Wasm module first; see README.md')
    executable = build_harness()
    sources = [HERE / 'Cargo.toml', HERE / 'Cargo.lock', HERE / 'build.rs',
               *sorted((HERE / 'src').glob('*.rs')), HERE / 'tests/spike.rs', Path(__file__).resolve(),
               ROOT / 'tools/worldgen/generate.mjs', *sorted((ROOT / 'crates/capsule-compiler/src').rglob('*.rs'))]
    data = {
        'base_commit': command(['git', 'rev-parse', 'HEAD']).stdout.strip(),
        'utc_started': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'host': platform.node(), 'platform': platform.platform(),
        'rustc': command(['rustc', '-Vv']).stdout.strip(),
        'module_bytes': wasm.stat().st_size, 'module_sha256': digest(wasm), 'harness_sha256': digest(executable),
        'source_sha256': {p.relative_to(ROOT).as_posix(): digest(p) for p in sources},
        'source_normalization': 'Replace CRLF with LF; preserve every other byte.',
        'source_normalized_sha256': {p.relative_to(ROOT).as_posix(): digest(p, normalize=True) for p in sources},
        'measurement_scope': '50000 warm accepted only' if args.warm_accepted_only else 'full matrix',
        'method': 'Fresh native process and tables per observation, with a primed checked session outside timing. '
                  'Warm calls reuse that session; restart controls discard only the in-memory session before timing. '
                  'Checkpoint serialization and its atomic table write run after the accepted call, as the '
                  'module scheduled reducer does; their duration is reported separately. '
                  'Read/check/write spans use Instant; '
                  'cleanup is included in whole-call wall time. Rust heap peaks count live requested allocations, '
                  'including retained tables. RSS is sampled only between call markers at 1 ms; it includes '
                  'allocator overhead and stacks and may miss shorter peaks. Neither native measure is Wasm '
                  'linear memory or Fork fuel. Report equality and commit/refusal invariants run outside timing.',
        'limits': {'approx_cpu_seconds_per_reducer': 60, 'linear_memory_bytes_per_instance': 1073741824,
                   'announced_linear_memory_bytes_per_instance': 2147483648,
                   'announced_limit_status': 'future Fork build; not established by native measurements',
                   'module_size_cap': None, 'source': 'Fork owner answer to shared item 1, as quoted in ticket 550'},
        'native': [], 'fork': [], 'fork_status': 'not run; lead runs run-fork.py on build 94',
    }
    save(path, data)
    try:
        for size in sizes:
            directory = fixture(executable, size)
            inputs = {p.name: digest(p) for p in sorted(directory.glob('*.json')) if p.name != 'fixture.json'}
            for kind in kinds:
                for run in range(1, 4):
                    row = measure(executable, directory, kind)
                    row.update(size=size, kind=kind, run=run, mode='warm', input_sha256=inputs)
                    data['native'].append(row)
                    save(path, data)
                    print(json.dumps({k: row[k] for k in ('size', 'kind', 'run', 'wall_seconds', 'peak_resident_bytes_sampled')}), flush=True)
                if size == 50000 and kind == 'accepted':
                    median = statistics.median(r['wall_seconds'] for r in data['native']
                                              if r['size'] == size and r['kind'] == kind and r['mode'] == 'warm')
                    if median >= 0.5:
                        raise RuntimeError(f'warm accepted median {median:.6f}s exceeds the ticket\'s 0.5s target')
                if args.warm_accepted_only:
                    continue
                row = measure(executable, directory, kind, restart=True)
                row.update(size=size, kind=kind, run=1, mode='restart', input_sha256=inputs)
                data['native'].append(row)
                save(path, data)
                print(json.dumps({k: row[k] for k in ('size', 'kind', 'mode', 'wall_seconds')}), flush=True)
        for source in sources:
            name = source.relative_to(ROOT).as_posix()
            if digest(source, normalize=True) != data['source_normalized_sha256'][name]:
                raise RuntimeError(f'Source changed during measurements: {name}')
        data['native_complete'] = not args.warm_accepted_only
        if args.warm_accepted_only:
            data['warm_accepted_complete'] = True
        data['native_summary'] = [
            {'size': size, 'kind': kind,
             'median_wall_seconds': statistics.median(r['wall_seconds'] for r in data['native'] if r['size'] == size and r['kind'] == kind and r['mode'] == 'warm'),
             'median_peak_resident_bytes_sampled': statistics.median(r['peak_resident_bytes_sampled'] for r in data['native'] if r['size'] == size and r['kind'] == kind and r['mode'] == 'warm')}
            for size in sizes for kind in kinds]
        save(path, data)
    except Exception as error:
        data['native_failure'] = str(error)
        save(path, data)
        raise


if __name__ == '__main__':
    main()
