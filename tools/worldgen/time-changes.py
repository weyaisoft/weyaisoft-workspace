# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
"""Time full and incremental trials against held worlds; retain every completed run."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import statistics
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
FIVE = ('schema', 'trial.resolve', 'trial.types', 'trial.logic', 'trial.text')


def total(row):
    return sum(row['phases_seconds'].get(p, 0) for p in FIVE)


def save(path, data):
    temporary = path.with_suffix('.next.json')
    temporary.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)
    lines = ['<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->',
             f"# Held-world change-set checking at {data['base_commit'][:7]}", '',
             f"Base commit `{data['base_commit']}`, seed `cas-s4`; host `{data['host']}`, `{data['platform']}`. Started `{data['utc_started']}`. "
             'Source hashes and each observation are retained in the adjacent JSON. Before means the full trial reference path in the same release executable; '
             'after means the selective path. Both share snapshot plumbing, baseline caches and identical validation functions. The full reference retains the original whole-world phase traversal. '
             'These timings compare validation work, rather than claiming historical timings from a different binary.', '',
             'One immutable Session::with_world per size, warmed by a complete accepted check. The generator is unchanged; its change-ten file replaces ten capsules. '
             'Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. '
             'CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time includes private snapshot setup and every stage-two phase.', '',
             'Times are seconds. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. '
             'The five-phase median is the median of each run\'s summed five times, not the sum of separately rounded medians. '
             'Baseline resolve/setup, parse and stage-two checks remain separate from the five trial validation phases.', '',
             '| Capsules | Phase | Full reference median s | Incremental median s |', '|---:|---|---:|---:|']
    ratios = {}
    for n in (2000, 10000, 50000):
        groups = {mode: [e for e in data['measurements'] if e['capsules'] == n and e['mode'] == mode] for mode in ('full', 'incremental')}
        if not all(len(g) == 3 for g in groups.values()):
            lines.append(f'| {n:,} | incomplete ({len(groups["full"])} full / {len(groups["incremental"])} incremental) | pending | pending |')
            continue
        for p in (*FIVE, 'five phases combined', 'wall', 'baseline resolve/setup', 'family', 'catalogue', 'trial.policy', 'trial.acceptance', 'trial.confidentiality'):
            def value(e):
                if p == 'five phases combined': return total(e)
                if p == 'wall': return e['wall_seconds']
                return e['phases_seconds'].get('resolve' if p == 'baseline resolve/setup' else p, 0)
            medians = [statistics.median(value(e) for e in groups[mode]) for mode in ('full', 'incremental')]
            lines.append(f'| {n:,} | {p} | {medians[0]:.6f} | {medians[1]:.6f} |')
        ratios[n] = statistics.median(map(total, groups['incremental'])) / statistics.median(map(total, groups['full']))
        selected = groups['incremental'][0]['selected_capsules']
        lines.extend(['', f'N={n:,}: selective dependency closure {selected:,} capsules (including supporting nodes); five-phase ratio {ratios[n]:.4%}.', ''])
    lines += ['', '## Remaining full-world work', '',
              'Family, catalogue, policy, acceptance and confidentiality are unchanged stage-two checks. Snapshot table/node/text bookkeeping and the per-trial component child index still scale with world size. '
              'Port and provenance maps are cloned/merged in the types timing so the later full-world phases receive a complete view. '
              'Global catalogue value/type checks and standalone traces are retained in the per-capsule phases: their diagnostics may change when a referenced capsule changes. '
              'They are independent of the number of unrelated generated capsules. Text-key bookkeeping still scans the reference ledger, while selected capsule prose checks are incremental.', '',
              'Dependency selection uses reader edges for capsule-valued strings and type/catalogue defaults, plus bidirectional structural links for homes, wires, calls and writers. '
              'It intentionally includes support nodes and can include data/prose lookalikes; it does not interpret those as semantic references or alter diagnostics. '
              'Shared structural hubs can make the closure large. Replacements changing only revision and text reuse resolve/types/logic results and check the touched prose and affected text-key readers. '
              'Revision conflicts and stored-trace revisions are still checked independently. Invalid baselines and non-change-set extra documents use full checking. Full checking remains available for trial equivalence and no-input audits.', '',
              'Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. '
              'The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. '
              'The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.', '']
    path.with_suffix('.md').write_text('\n'.join(lines), encoding='utf-8')
    return ratios


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    path = args.output.resolve()
    if path.exists(): raise RuntimeError('Preserve existing evidence; choose a new output file')
    path.parent.mkdir(parents=True, exist_ok=True)
    flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
    git = lambda *a: subprocess.check_output(['git', *a], cwd=ROOT, text=True, creationflags=flags).strip()
    sources = [*sorted((ROOT / 'crates/capsule-compiler/src').glob('*.rs')), ROOT / 'crates/capsule-compiler/tests/incremental.rs', ROOT / 'tools/worldgen/generate.mjs', Path(__file__).resolve()]
    data = {'base_commit': git('rev-parse', 'HEAD'), 'utc_started': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
            'host': platform.node(), 'platform': platform.platform(), 'source_sha256': {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources}, 'measurements': []}
    save(path, data)
    env = dict(os.environ, CAPC_PROFILE='1')
    command = ['cargo', 'test', '--release', '--offline', '-p', 'capsule-compiler', '--test', 'incremental', 'held_baseline_phase_timings', '--', '--ignored', '--nocapture', '--test-threads=1']
    child = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, creationflags=flags)
    current = None
    try:
        log_path = ROOT / 'temp' / (path.stem + '.log')
        log_path.parent.mkdir(exist_ok=True)
        with log_path.open('w', encoding='utf-8') as log:
            for line in child.stdout:
                log.write(line); log.flush()
                match = re.search(r'\((target[^)]+incremental-[^)]+)\)', line)
                if match:
                    executable = ROOT / match[1]
                    data['harness_sha256'] = hashlib.sha256(executable.read_bytes()).hexdigest()
                if line.startswith('incremental-run\t'):
                    fields = line.strip().split('\t')
                    if fields[4] == 'begin':
                        current = {'capsules': int(fields[1]), 'mode': fields[2], 'run': int(fields[3]), 'phases_seconds': {}}
                    else:
                        assert current and [str(current['capsules']), current['mode'], str(current['run'])] == fields[1:4]
                        current['wall_seconds'] = float(fields[5])
                        directory = ROOT / f'target/held-timing-{current["capsules"]}'
                        current['input_sha256'] = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(directory.glob('*.json'))}
                        data['measurements'].append(current)
                        ratios = save(path, data)
                        print(json.dumps(current), flush=True)
                        current = None
                        if 50000 in ratios and ratios[50000] >= 0.10: raise RuntimeError('50,000-capsule five-phase target failed')
                elif line.startswith('capc-profile\t') and current:
                    _, phase, seconds = line.strip().split('\t')
                    current['phases_seconds'][phase] = current['phases_seconds'].get(phase, 0) + float(seconds)
                elif line.startswith('incremental-scope\t') and current:
                    current['selected_capsules'] = int(line.split('\t')[1])
                elif 'FAILED' in line or line.startswith('error:') or "panicked at" in line:
                    raise RuntimeError(line.strip())
            if child.wait(): raise RuntimeError(f'timing child exited {child.returncode}')
        assert len(data['measurements']) == 18
        data['complete'] = True
        save(path, data)
    except Exception as error:
        data['failure'] = str(error)
        save(path, data)
        raise
    finally:
        if child.poll() is None: child.terminate(); child.wait()


if __name__ == '__main__': main()
