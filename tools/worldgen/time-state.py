# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
"""Measure saved checked sessions; save every phase before starting the next call."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
FLAGS = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
TRACE = Path(__file__).read_text(encoding='utf-8').splitlines()[0][2:]


def command(args, **kwargs):
    return subprocess.check_output(args, cwd=ROOT, text=True, creationflags=FLAGS, **kwargs).strip()


def save(path, data):
    pending = path.with_suffix('.next.json')
    pending.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    pending.replace(path)
    lines = [f'<!-- {TRACE} -->', '# Saved checked-session measurements', '',
             f"Base `{data['base_commit']}` with the source hashes in `{path.name}`; seed `cas-s4`. "
             f"Host `{data['host']}`, `{data['platform']}`, started `{data['utc_started']}`.", '',
             'Each observation uses a fresh release process with a counting allocator. The baseline is fully checked and saved, then dropped before restoration. '
             'The first check after restore uses the generator\'s change-ten, with check_only=false to allow advance; its ordered report must equal a full check. '
             'After advancing, a full audit must accept. Setup, serialization, compression and the audit are outside the three timed calls. '
             'Timing includes allocator instrumentation; a separate thread samples process resident memory every 1 ms. Heap peaks are exact live Rust allocation bytes, '
             'resident peaks are sampled working sets, and both include the baseline buffers and allocator retention. They are native measurements, not Fork linear-memory or fuel evidence.', '',
             'Sizes use gzip level 6 and Brotli quality 5, matching image-size.mjs. Restore rebuilds compiled schema patterns once and reconstructs persisted indexes and accepted phase results; '
             'it does not validate the world again. Advance materializes changed documents and updates reusable results without a full check; source/text indexes and dependency/label graphs '
             'still have world-sized work (see the compiler README). The check column is the complete first incremental call.', '',
             '| Capsules | Raw bytes | Gzip bytes | Brotli bytes | Restore s | Check s | Advance s |',
             '|---:|---:|---:|---:|---:|---:|---:|']
    complete = True
    for size in (2000, 10000, 50000):
        sizes = [r for r in data['sizes'] if r['capsules'] == size]
        groups = {p: [r for r in data['measurements'] if r['capsules'] == size and r['phase'] == p] for p in ('restore', 'check', 'advance')}
        if len(sizes) != 3 or any(len(g) != 3 for g in groups.values()):
            complete = False
            lines.append(f'| {size:,} | pending | pending | pending | pending | pending | pending |')
            continue
        numbers = [statistics.median(r[k] for r in sizes) for k in ('raw_bytes', 'gzip_bytes', 'brotli_bytes')]
        seconds = [statistics.median(r['seconds'] for r in groups[p]) for p in groups]
        lines.append(f'| {size:,} | ' + ' | '.join(str(int(n)) for n in numbers) + ' | ' + ' | '.join(f'{n:.6f}' for n in seconds) + ' |')
    lines += ['', 'Memory below is the median of three per-call peaks in MiB; each raw observation also retains the heap at entry.', '',
              '| Capsules | Phase | Peak live heap MiB | Peak resident MiB |', '|---:|---|---:|---:|']
    for size in (2000, 10000, 50000):
        for phase in ('restore', 'check', 'advance'):
            rows = [r for r in data['measurements'] if r['capsules'] == size and r['phase'] == phase]
            if len(rows) == 3:
                values = [statistics.median(r[k] for r in rows) / (1024 * 1024) for k in ('peak_heap_bytes', 'peak_resident_bytes')]
                lines.append(f'| {size:,} | {phase} | {values[0]:.3f} | {values[1]:.3f} |')
    target = [r['seconds'] for r in data['measurements'] if r['capsules'] == 50000 and r['phase'] == 'check']
    data['measurements_complete'] = complete
    lines += ['', f"50,000-capsule first-check gate: {'passed' if len(target) == 3 and statistics.median(target) < 0.5 else 'pending or unmet'} (median under 0.5 s).",
              '', f'Reproduce: `python -B tools/worldgen/time-state.py tools/worldgen/state-recheck.json`. Choose an unused output name; existing evidence is never overwritten. '
              'The driver prebuilds once, then runs calls sequentially, writes each completed phase atomically, and stops at the first failure. '
              'No other builds or tests should run during these observations. Source hashes identify the measured implementation, including uncommitted changes.', '']
    path.with_suffix('.md').write_text('\n'.join(lines), encoding='utf-8')
    # Include completion only after the markdown has been constructed.
    pending.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8'); pending.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        raise RuntimeError('Preserve existing evidence; choose a new output file')
    sources = [*sorted((ROOT / 'crates/capsule-compiler/src').glob('*.rs')),
               ROOT / 'crates/capsule-compiler/tests/state_memory.rs', ROOT / 'crates/capsule-compiler/Cargo.toml', ROOT / 'Cargo.lock',
               ROOT / 'tools/worldgen/generate.mjs', Path(__file__).resolve()]
    data = {'base_commit': command(['git', 'rev-parse', 'HEAD']), 'utc_started': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
            'host': platform.node(), 'platform': platform.platform(), 'rustc': command(['rustc', '--version']), 'node': command(['node', '--version']),
            'source_sha256': {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources},
            'measurements': [], 'sizes': [], 'status': 'building'}
    save(output, data)
    base = ['cargo', 'test', '--release', '--offline', '-p', 'capsule-compiler', '--test', 'state_memory']
    subprocess.run(base + ['--no-run'], cwd=ROOT, creationflags=FLAGS, check=True)
    data['status'] = 'measuring'; save(output, data)
    log_path = ROOT / 'temp' / (output.stem + '.log'); log_path.parent.mkdir(exist_ok=True)
    child = None
    try:
        with log_path.open('w', encoding='utf-8') as log:
            for size in (2000, 10000, 50000):
                for run in (1, 2, 3):
                    env = dict(os.environ, CAPC_STATE_SIZE=str(size), CAPC_STATE_RUN=str(run))
                    child = subprocess.Popen(base + ['state_phase_timings', '--', '--ignored', '--exact', '--nocapture', '--test-threads=1'],
                                             cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, creationflags=FLAGS)
                    for line in child.stdout:
                        log.write(line); log.flush()
                        if 'state-phase\t' in line:
                            row = json.loads(line.split('state-phase\t', 1)[1]); data['measurements'].append(row); save(output, data)
                            print(f"{size} run {run} {row['phase']}: {row['seconds']:.6f} s", flush=True)
                        elif 'state-begin\t' in line:
                            print(line.strip(), flush=True)
                        if 'panicked at' in line or 'test result: FAILED' in line or line.startswith('error:'):
                            raise RuntimeError(line.strip())
                    if child.wait() != 0:
                        raise RuntimeError(f'measurement failed: N={size}, run={run}; see {log_path}')
                    child = None
                    binary = ROOT / 'target' / f'state-timing-{size}' / 'state.bin'
                    js = "const fs=require('node:fs'),z=require('node:zlib'),c=require('node:crypto');const b=fs.readFileSync(process.argv[1]);console.log(JSON.stringify({raw_bytes:b.length,gzip_bytes:z.gzipSync(b,{level:6}).length,brotli_bytes:z.brotliCompressSync(b,{params:{[z.constants.BROTLI_PARAM_QUALITY]:5}}).length,sha256:c.createHash('sha256').update(b).digest('hex')}));"
                    counts = json.loads(command(['node', '-e', js, str(binary)]))
                    data['sizes'].append(dict(capsules=size, run=run, **counts)); save(output, data)
                checks = [r['seconds'] for r in data['measurements'] if r['capsules'] == size and r['phase'] == 'check']
                if size == 50000 and statistics.median(checks) >= 0.5:
                    raise RuntimeError('50,000-capsule first-check median must be under 0.5 s')
        data['status'] = 'passed'; save(output, data)
    except BaseException as error:
        if child is not None and child.poll() is None:
            child.terminate(); child.wait()
        data['status'] = 'failed'; data['failure'] = str(error); save(output, data)
        raise


if __name__ == '__main__':
    main()
