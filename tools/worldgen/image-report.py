# trace: BRN-0007 REQ-0024 REQ-0025 ARC-0011 ARC-0014 IMP-0009 IMP-0010
# trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
"""Render the tracked image experiment and native capacity evidence as Markdown."""
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
MIB = 2**20


def fit(pairs):
    n = len(pairs)
    mx, my = (sum(p[i] for p in pairs) / n for i in (0, 1))
    slope = sum((x - mx) * (y - my) for x, y in pairs) / sum((x - mx)**2 for x, _ in pairs)
    intercept = my - slope * mx
    errors = [y - intercept - slope * x for x, y in pairs]
    total = sum((y - my)**2 for _, y in pairs)
    return intercept, slope, 1 - sum(e * e for e in errors) / total if total else 1, max(map(abs, errors))


def crossing(curve, limit):
    return max(0, math.floor((limit - curve[0]) / curve[1]))


def table(headers, rows):
    return '\n'.join(['| ' + ' | '.join(headers) + ' |', '|' + '|'.join('---' for _ in headers) + '|'] +
                     ['| ' + ' | '.join(map(str, row)) + ' |' for row in rows]) + '\n'


def main():
    assert fit([(0, 3), (1, 5), (2, 7)])[:2] == (3, 2)
    native = json.loads((HERE / 'image-capacity-b72eb04.json').read_text(encoding='utf-8'))
    analyses = [json.loads((HERE / f'image-size-b72eb04-{n}.json').read_text(encoding='utf-8')) for n in (2000, 10000)]
    trials = native['measurements']
    by = {(e['capsules'], e['kind']): e for e in trials}
    sizes = sorted({e['capsules'] for e in trials})
    assert all((n, k) in by for n in sizes for k in ('check', 'emit'))
    for result in analyses:
        assert result['input_sha256'] == by[result['capsules'], 'emit']['image_sha256']
        assert sum(result['exclusive_bytes'].values()) == result['variants']['current']['bytes']
    curves = {k: fit([(n, by[n, k]['peak_working_set_bytes']) for n in sizes]) for k in ('check', 'emit')}
    current = fit([(n, by[n, 'emit']['image_bytes']) for n in sizes])
    combined = fit([(a['capsules'], a['apps']['largest']['d']['bytes']) for a in analyses])
    extra = fit([(by[n, 'emit']['image_bytes'], by[n, 'emit']['peak_working_set_bytes'] - by[n, 'check']['peak_working_set_bytes']) for n in sizes])
    optimistic = (curves['check'][0] + extra[0] + extra[1] * combined[0], curves['check'][1] + extra[1] * combined[1])
    encoded_only = (curves['emit'][0] - current[0] + combined[0], curves['emit'][1] - current[1] + combined[1])
    largest = analyses[-1]
    out = ['<!-- trace: BRN-0007 REQ-0024 REQ-0025 ARC-0011 ARC-0014 IMP-0009 IMP-0010 -->',
           '<!-- trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 -->',
           '# App image size and native capacity at b72eb04', '',
           f"Measured compiler `{native['commit']}`, release binary SHA-256 `{native['compiler_sha256']}`. "
           f"Seed `{native['seed']}`; host `{native['host']}`, `{native['platform']}`; native run began `{native['utc']}`. "
           'The original capacity JSON survived the interrupted ticket-423 turn. The retry reconstructed the analysis scripts '
           'and reran the JSON simulations against the retained, hash-checked images; native timings were not repeated.', '',
           f"At 10,000 capsules, source map entries occupy {100 * largest['exclusive_bytes']['source_map'] / largest['variants']['current']['bytes']:.1f}% "
           f"of the image. Default pooling saves {100 * (1 - largest['variants']['a']['bytes'] / largest['variants']['current']['bytes']):.1f}%. "
           f"Relative body tokens leave {largest['variants']['b_relative']['distinct_bodies']:,} distinct bodies and "
           f"grow the image by {100 * (largest['variants']['b_relative']['bytes'] / largest['variants']['current']['bytes'] - 1):.1f}%. "
           'Plain compression saves much more on this workload. Prefer measuring representative real apps before selecting a token format.', '',
           '## Byte breakdown', '',
           'UTF-8 canonical JSON bytes, including the final LF. Each byte belongs to one row. A child owns its key, colon and preceding comma; '
           'containers own braces. Source objects (and their keys) are charged to source_map, so all other rows exclude source-map bytes. '
           'Declarations are the capsules as written; other_compiled includes expanded text, renderer, capabilities and capsule framing. '
           'Setting policy/framing includes every off-policy entry, locks and layer containers. Residual pins are the pins map; '
           'graph/port/home rows also contain revision pins. No section is silently dropped.', '']
    keys = sorted(set().union(*(a['exclusive_bytes'] for a in analyses)))
    out.append(table(['Part (exclusive bytes)', '2,000 capsules', '10,000 capsules'],
                     [[k, *[f"{a['exclusive_bytes'].get(k, 0):,}" for a in analyses]] for k in keys] +
                     [['TOTAL', *[f"{a['variants']['current']['bytes']:,}" for a in analyses]],
                      ['Source entries (count, not bytes)', *[f"{a['source_entries']:,}" for a in analyses]]]))
    out += ['## Simulated formats', '',
            '(a) Store catalogue_default and type_default layers once per canonical type id/version and setting key. '
            'The existing declaration type selects the pool, so no new per-capsule pointer is charged. Equal defaults are asserted. '
            'The simulation restores all original layers exactly.', '',
            '(b) A body holds the compiled capsule plus its owned program/script/machine graph, before any personal setting is applied. '
            'Extract only declaration.id and declared/compiled home into each {id,location,token} instance; keep all other bytes, '
            'including text and provenance. The token is SHA-256 of canonical body JSON. The absolute trial keeps references unchanged. '
            'The relative trial changes semantic capsule references to {$relative:[up_count,suffix_segments]} from the dotted capsule id. '
            'It leaves catalogue/type names and JSON Pointer paths intact. Typed residual pins identify references inside user values; '
            'untyped prose and lookalike data are untouched. Every trial expands back to the exact input image, not merely equal declarations. '
            'These experimental hashes are not an implementation of the runtime fingerprint contract REQ-0044.', '',
            '(c) An app root has declaration.type.id=app. The closure follows compiled source/revision pins, residual pins and declared '
            'family, wire, flow, machine, trace and test references. Home edges run both ways to retain owned descendants and ancestors. '
            'Graphs stay with their owner; text entries stay if their keys occur in the selected capsule/graph strings. This deliberately '
            'conservative static closure does not model runtime subscription or dynamic value-dependent reachability.', '',
            '(d) Apply (a) and relative (b) independently to each image from (c). The table gives the largest app and the sum of all apps; '
            'the latter duplicates common dependencies. The whole-world (a)+(b) row isolates pooling from partitioning. '
            'Experimental JSON includes pool/instance/token framing and one LF; it is not claimed valid under the unchanged app-image schema.', '']
    rows = []
    for key, label in [('current', 'Current world'), ('a', '(a) pooled defaults'), ('b_absolute', '(b) absolute body refs'),
                       ('b_relative', '(b) relative body refs'), ('ab_world', '(a)+(b), whole world')]:
        rows.append([label, *[f"{a['variants'][key]['bytes']:,} / {a['variants'][key]['distinct_bodies']:,}" for a in analyses]])
    rows.extend([
        ['(c) largest app / bodies', *[f"{a['apps']['largest']['c']['bytes']:,} / {a['apps']['largest']['c']['distinct_bodies']:,}" for a in analyses]],
        ['(c) sum of all app bytes', *[f"{a['apps']['sum_c_bytes']:,}" for a in analyses]],
        ['(d) largest app / distinct bodies', *[f"{a['apps']['largest']['d']['bytes']:,} / {a['apps']['largest']['d']['distinct_bodies']:,}" for a in analyses]],
        ['(d) sum of all app bytes', *[f"{a['apps']['sum_d_bytes']:,}" for a in analyses]],
        ['App roots / union capsules / outside union', *[f"{a['apps']['count']} / {a['apps']['union_capsules']:,} / {a['apps']['outside_capsules']:,}" for a in analyses]]])
    out.append(table(['Variant (bytes / bodies where shown)', '2,000', '10,000'], rows))
    for a in analyses:
        app = a['apps']['largest']
        out.append(f"At N={a['capsules']:,}, largest app `{app['root']}` has {app['capsules']} capsules. Per-root sizes and distinct-body counts are in the corresponding tracked analysis JSON.")
    out += ['', 'The generator makes unique title keys and literal descriptions, and bodies retain their source provenance. '
            'Consequently every body is distinct in both measured worlds, even with relative references. A small synthetic regression '
            'does pool two truly equal relative bodies into one. Partitioning is responsible for most of (d)\'s apparent saving: '
            'capsules outside all app closures still need storage if the whole world must remain available.', '',
            '## Compression', '', 'Node built-in zlib: gzip level 6; Brotli quality 5; no custom dictionary. '
            'Each result compresses one complete canonical buffer. (d) means the largest app, not the entire world.', '']
    out.append(table(['Representation', 'N', 'Raw bytes', 'gzip bytes', 'Brotli bytes'],
                     [[label, a['capsules'], *[f"{v[k]:,}" for k in ('bytes', 'gzip', 'brotli')]]
                      for a in analyses for label, v in [('Current', a['variants']['current']), ('(d) largest app', a['apps']['largest']['d']),
                        ('(d) sum of separately compressed apps', {'bytes': a['apps']['sum_d_bytes'], 'gzip': a['apps']['sum_d_gzip'], 'brotli': a['apps']['sum_d_brotli']}),
                        ('(a)+(b) world', a['variants']['ab_world'])]]))
    out += ['## Native capacity', '',
            'One fresh hidden check and one fresh hidden emit per size, serially, including 20,000 and above. '
            'The unchanged time.py runner samples the Windows kernel PeakWorkingSetSize every 10 ms. '
            'Wall time includes load, check, emit construction/validation, encoding and disk output; world generation is outside the capc process. '
            'Filesystem caches are warm and other seats may share the machine. These single observations are not medians. '
            'Every capc call exited successfully; input hashes, composition and image hashes are retained in image-capacity-b72eb04.json.', '']
    out.append(table(['Capsules', 'Check s', 'Check MiB', 'Emit s', 'Emit MiB', 'Image bytes'],
                     [[f'{n:,}', f"{by[n, 'check']['wall_seconds']:.3f}", f"{by[n, 'check']['peak_working_set_bytes']/MIB:.2f}",
                       f"{by[n, 'emit']['wall_seconds']:.3f}", f"{by[n, 'emit']['peak_working_set_bytes']/MIB:.2f}", f"{by[n, 'emit']['image_bytes']:,}"] for n in sizes]))
    stop = native['stop']
    out += ['', f"Largest completed paired probe: {sizes[-1]:,} capsules. A {stop['next_capsules']:,}-capsule probe was not launched: "
            f"the conservative max(observed emit peak/N) forecast was {stop['estimated_emit_peak_bytes']/2**30:.2f} GiB, against "
            f"{stop['available_physical_bytes']/2**30:.2f} GiB free physical memory. Total physical memory was {stop['total_physical_bytes']/2**30:.2f} GiB. "
            'This is a shared-PC admission decision, not a measured hardware maximum or an OOM. The startup-heavy small-world ratio '
            'makes this stop conservative. No process was deliberately driven into swap/OOM.', '',
            'Ordinary least squares over all eight sizes: peak bytes = intercept + slope × capsule count. '
            'Memory is approximately linear here; wall time is visibly not. No fitted time curve is used for memory admission.', '']
    out.append(table(['Workload', 'Intercept bytes', 'Bytes/capsule', 'R²', 'Max absolute residual MiB'],
                     [[k, f'{v[0]:.2f}', f'{v[1]:.4f}', f'{v[2]:.8f}', f'{v[3]/MIB:.3f}'] for k, v in curves.items()]))
    out += ['', 'The counts below are integer floors of fitted crossings, not experimentally verified exact maxima. '
            'The largest directly observed counts below those budgets are shown separately. Check has no token-format saving in this experiment.', '']
    limits = [('Check, current or simulated (d)', curves['check'], 2**30, '1 GiB', 'check'),
              ('Emit, current', curves['emit'], 2**29, '512 MiB', 'emit'), ('Emit, current', curves['emit'], 2**30, '1 GiB', 'emit'),
              ('Emit (d), optimistic estimate', optimistic, 2**29, '512 MiB', None), ('Emit (d), optimistic estimate', optimistic, 2**30, '1 GiB', None),
              ('Emit (d), encoded-bytes-only estimate', encoded_only, 2**29, '512 MiB', None), ('Emit (d), encoded-bytes-only estimate', encoded_only, 2**30, '1 GiB', None)]
    out.append(table(['Model', 'Budget', 'Fitted capsule count', 'Largest observed below budget'],
                     [[name, label, f'{crossing(curve, limit):,}', f"{max(n for n in sizes if by[n, kind]['peak_working_set_bytes'] <= limit):,}" if kind else 'unmeasured simulation']
                      for name, curve, limit, label, kind in limits]))
    out += ['', 'For (d), only image sizes are simulated. Fit B(N), current encoded bytes, across the native observations; '
            'fit D(N), largest-app encoded bytes, through the two analyzed sizes. The optimistic model is '
            'C(N)+u+v×D(N), where C is full-world check memory and (u,v) fits observed (emit−check) peak against B. '
            f'Here u={extra[0]:.2f} bytes, v={extra[1]:.6f}; D(N)={combined[0]:.2f}+{combined[1]:.6f}×N bytes. '
            'It assumes all extra emit allocations shrink with the output; retained source-world and checker allocations may prevent that. '
            'The encoded-bytes-only model is E(N)−B(N)+D(N), retaining all other current emit memory. '
            f'B(N)={current[0]:.2f}+{current[1]:.6f}×N. These are sensitivity estimates, not bounds or measured token-emitter performance. '
            'The tiny largest-app slope reflects this generator\'s repeated fixed-size apps and should not be extrapolated to a single growing real app.', '',
            'The read-only Fork guide wiki/web/low-latency-apps.md states about 60 seconds CPU and 1 GiB module memory per call. '
            'Windows native working set is neither Wasm linear memory nor Fork reducer memory; no result here establishes Fork compliance. '
            '512 MiB is the requested comparison budget, not an asserted universal browser limit. Larger native checks also exceed the cited CPU duration in wall time.', '',
            '## Reproduction and limitations', '',
            'Build the recorded compiler commit in release mode offline. Then run:', '', '```powershell',
            'node tools/worldgen/image-size.test.mjs',
            '& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B tools/worldgen/capacity.py temp/image-capacity-repro',
            'node tools/worldgen/image-size.mjs temp/image-capacity-repro/image-2000.json tools/worldgen/image-size-b72eb04-2000.json',
            'node tools/worldgen/image-size.mjs temp/image-capacity-repro/image-10000.json tools/worldgen/image-size-b72eb04-10000.json',
            '& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B tools/worldgen/image-report.py', '```', '',
            'capacity.py saves after every successful child and on refusal/failure; --resume requires matching commit, binary, seed and host. '
            'It starts with 500, 1,000, 2,000, 5,000, 10,000, 20,000 and 50,000, then doubles while the prior measured peak-per-capsule '
            'forecast fits currently free physical and commit memory. It never edits compiler code or schemas. '
            'Report regeneration reads the tracked raw JSON, so it does not rerun capc.', '',
            'Worldgen repeats a small set of valid UI, settings, logic, script, machine and confidential-port templates, '
            'with unique ids/title keys and many disconnected copies. Its full type/profile mix is in each native composition record. '
            'Real apps may have more sharing, larger literal values, deeper dependency closures, more personal data, or one growing root. '
            'Compression benefits from synthetic repetition even when exact token bodies do not. The measurements support a format decision '
            'for this workload; they do not establish a product-wide maximum capsule count.', '']
    (HERE / 'image-size-b72eb04.md').write_text('\n'.join(out), encoding='utf-8')
    print('Report written; native pairs:', len(sizes), '; analyzed sizes:', [a['capsules'] for a in analyses])


if __name__ == '__main__':
    main()
