// trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 TST-0007 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 BRN-0022 BRN-0028 REQ-0007 REQ-0011 REQ-0012 REQ-0014
// Runs capc's check and emit as WebAssembly (Node's built-in WebAssembly API) and as native capc, on the valid corpus
// and on tools/worldgen worlds; checks the two give identical verdicts and image bytes; times both; and writes the
// tracked results file. Usage, from the repository root, after both release builds:
//   cargo build -p capsule-compiler-wasm --target wasm32-unknown-unknown --release --offline
//   cargo build -p capsule-compiler --bin capc --release --offline
//   node crates/capsule-compiler-wasm/harness.mjs [--runs 3] [--sizes 500,2000,10000] [--parity 500,2000]
//     [--wasm PATH] [--capc PATH] [--out PATH] [--native-only]
// --native-only times native capc alone, for a host without the wasm32-unknown-unknown target; the wasm columns
// then read "not run". Children start hidden; worlds are written under the system temporary directory.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeWorld } from '../../tools/worldgen/generate.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, '../..'), SCHEMAS = join(ROOT, 'capsuleer-schemas')
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] }
const list = text => text.split(',').filter(Boolean).map(Number)
const RUNS = Number(option('runs', '3')), SIZES = list(option('sizes', '500,2000,10000')), PARITY = list(option('parity', '500,2000'))
const NATIVE_ONLY = process.argv.includes('--native-only')
const WASM = resolve(option('wasm', join(ROOT, 'target/wasm32-unknown-unknown/release/capsule_compiler_wasm.wasm')))
const CAPC = resolve(option('capc', join(ROOT, 'target/release', platform() === 'win32' ? 'capc.exe' : 'capc')))
const OUT = resolve(option('out', join(HERE, 'results.md')))
// The Fork's limits for one reducer call (its wiki/web/low-latency-apps.md): about 60 s of CPU and 1 GiB.
const FORK_CPU_S = 60, FORK_MEMORY_MIB = 1024

const sorted = dir => readdirSync(dir).filter(f => f.endsWith('.json')).sort()
const text = path => readFileSync(path, 'utf8')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const MiB = bytes => bytes / 1048576

// The documents capc reads before its inputs, in its order and under its names (paths under the schemas root).
const schemaSet = sorted(join(SCHEMAS, 'schemas')).map(f => [f, text(join(SCHEMAS, 'schemas', f))])
const baseline = [
  ...['settings', 'setting-ledger', 'text.en-GB', 'core'].map(n => join(SCHEMAS, 'catalogue', `${n}.json`)),
  ...sorted(join(SCHEMAS, 'themes')).map(f => join(SCHEMAS, 'themes', f)),
  ...sorted(join(SCHEMAS, 'examples/valid')).map(f => join(SCHEMAS, 'examples/valid', f)),
].map(p => [p, text(p)])
const request = inputs => Buffer.from(JSON.stringify({ schemas: schemaSet, index: text(join(SCHEMAS, 'schemas/index.json')), baseline, inputs: inputs.map(p => [p, text(p)]) }))

// One call on a fresh instance, so its memory is that call's alone: the status, payload, call time and the linear
// memory's final size, which is its peak (wasm memory only grows).
function wasmCall(module, entry, bytes) {
  const { exports } = new WebAssembly.Instance(module, {})
  const ptr = exports.capc_alloc(bytes.length)
  new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes)
  const start = process.hrtime.bigint()
  const out = exports[entry](ptr, bytes.length)
  const seconds = Number(process.hrtime.bigint() - start) / 1e9
  const view = new DataView(exports.memory.buffer)
  const length = view.getUint32(out, true), status = view.getUint8(out + 4)
  const payload = Buffer.from(new Uint8Array(exports.memory.buffer, out + 5, length - 1))
  exports.capc_free_result(out)
  exports.capc_free(ptr, bytes.length)
  return { status, payload, seconds, peak: exports.memory.buffer.byteLength }
}

// One fresh native process, timed by wall clock; refusals are capc's JSON lines, the image its output file.
function nativeCall(workload, inputs, scratch) {
  const image = join(scratch, 'native-image.json')
  rmSync(image, { force: true })
  const args = workload === 'emit' ? ['emit', '--output', image, '--schemas', SCHEMAS, ...inputs] : ['check', '--schemas', SCHEMAS, ...inputs]
  const start = process.hrtime.bigint()
  const run = spawnSync(CAPC, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 30 })
  const seconds = Number(process.hrtime.bigint() - start) / 1e9
  assert.ifError(run.error)
  assert([0, 1].includes(run.status), `capc ${workload} failed to run: ${run.stderr}`)
  const refusals = run.stdout.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
  return { accepted: run.status === 0, refusals, seconds, image: workload === 'emit' && run.status === 0 ? readFileSync(image) : null }
}

const worlds = new Map()
function world(size, scratch) {
  if (size === 0) return { inputs: [], capsules: null }
  if (!worlds.has(size)) worlds.set(size, written(size, scratch))
  return worlds.get(size)
}
function written(size, scratch) {
  const dir = join(scratch, `world-${size}`)
  writeWorld(dir, size)
  // The written manifest lists the world's input files; pass only those, as generate.mjs's README says.
  const manifest = JSON.parse(text(join(dir, 'manifest.json')))
  return { inputs: manifest.inputs.map(f => join(dir, f)), capsules: manifest.capsules }
}

const commit = (() => { const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', windowsHide: true }); return r.status === 0 ? r.stdout.trim() : 'unknown' })()
assert(existsSync(CAPC), `build native capc first: ${CAPC}`)
let module = null, moduleBytes = 0, compileSeconds = 0
if (!NATIVE_ONLY) {
  assert(existsSync(WASM), `build the wasm module first: ${WASM}`)
  const bytes = readFileSync(WASM)
  moduleBytes = bytes.length
  const start = process.hrtime.bigint()
  module = new WebAssembly.Module(bytes)
  compileSeconds = Number(process.hrtime.bigint() - start) / 1e9
}

// Made just before the try whose finally removes it, so a failed check above leaves nothing in temp (issue 642).
const scratch = mkdtempSync(join(tmpdir(), 'capc-wasm-'))
try {
  // Parity: the same verdicts and refusals for check, and the same image bytes for emit.
  const parity = []
  for (const size of [0, ...PARITY]) {
    const { inputs } = world(size, scratch)
    const label = size === 0 ? 'valid corpus' : `${size} capsules`
    const native = { check: nativeCall('check', inputs, scratch), emit: nativeCall('emit', inputs, scratch) }
    assert(native.check.accepted && native.emit.accepted, `${label}: native capc refuses this world`)
    const row = { label, image: native.emit.image.length, hash: sha256(native.emit.image) }
    if (!NATIVE_ONLY) {
      const bytes = request(inputs)
      const check = wasmCall(module, 'capc_check', bytes), emit = wasmCall(module, 'capc_emit', bytes)
      const report = JSON.parse(check.payload)
      assert.equal(check.status, 0, `${label}: wasm check refuses: ${check.payload}`)
      assert.deepEqual(report.refusals, native.check.refusals, `${label}: wasm and native refusals differ`)
      assert.equal(emit.status, 0, `${label}: wasm emit refuses: ${emit.payload.slice(0, 2000)}`)
      assert(emit.payload.equals(native.emit.image), `${label}: wasm image (${emit.payload.length} bytes, ${sha256(emit.payload)}) differs from native's (${row.image}, ${row.hash})`)
    }
    parity.push(row)
    console.log(`parity ${label}: ${NATIVE_ONLY ? 'native only' : 'identical verdicts and image bytes'} (${row.image} image bytes)`)
  }

  // Timings: three runs each, serially, median wall (native process) and call (wasm instance) time.
  const rows = []
  for (const size of SIZES) {
    const { inputs, capsules } = world(size, scratch)
    assert.equal(capsules, size)
    const bytes = NATIVE_ONLY ? null : request(inputs)
    for (const workload of ['check', 'emit']) {
      const native = [], wasm = [], peaks = []
      let image = null
      for (let run = 0; run < RUNS; run++) {
        const n = nativeCall(workload, inputs, scratch)
        assert(n.accepted, `native ${workload} refuses the ${size}-capsule world`)
        native.push(n.seconds)
        image = n.image
        if (!NATIVE_ONLY) {
          const w = wasmCall(module, `capc_${workload}`, bytes)
          assert.equal(w.status, 0, `wasm ${workload} refuses the ${size}-capsule world`)
          if (workload === 'emit') assert(w.payload.equals(image), `wasm and native images differ at ${size} capsules`)
          wasm.push(w.seconds)
          peaks.push(w.peak)
        }
      }
      rows.push({ size, workload, native: median(native), wasm: NATIVE_ONLY ? null : median(wasm), peak: NATIVE_ONLY ? null : Math.max(...peaks), image: image?.length ?? null, request: bytes?.length ?? null })
      console.log(`${size} ${workload}: native ${median(native).toFixed(3)} s${NATIVE_ONLY ? '' : `, wasm ${median(wasm).toFixed(3)} s, peak ${MiB(Math.max(...peaks)).toFixed(1)} MiB`}`)
    }
  }

  const fork = r => r.wasm === null ? 'not run' : r.wasm > FORK_CPU_S || MiB(r.peak) > FORK_MEMORY_MIB
    ? `exceeds ${[r.wasm > FORK_CPU_S && 'CPU', MiB(r.peak) > FORK_MEMORY_MIB && 'memory'].filter(Boolean).join(' and ')}` : 'fits'
  const cell = (x, f) => x === null ? 'not run' : f(x)
  const lines = [
    '<!-- trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 -->',
    `# capc as WebAssembly: check and emit${NATIVE_ONLY ? ' (native half only)' : ''}`,
    '',
    `Written by \`node crates/capsule-compiler-wasm/harness.mjs${process.argv.slice(2).length ? ' ' + process.argv.slice(2).join(' ') : ''}\`.`,
    '',
    `- Commit: \`${commit}\`; host: ${platform()} ${release()} ${arch()}, ${cpus()[0]?.model ?? 'unknown CPU'}; Node ${process.version}.`,
    `- Native: \`${CAPC.replace(ROOT, '.')}\`, SHA-256 \`${sha256(readFileSync(CAPC))}\`.`,
    NATIVE_ONLY
      ? '- WebAssembly: not run here (`--native-only`): this host has no wasm32-unknown-unknown target.'
      : `- WebAssembly: \`${WASM.replace(ROOT, '.')}\`, ${moduleBytes} bytes (${MiB(moduleBytes).toFixed(1)} MiB), SHA-256 \`${sha256(readFileSync(WASM))}\`; compiled by Node in ${compileSeconds.toFixed(3)} s.`,
    `- Worlds: tools/worldgen \`generate.mjs\`, seed \`cas-s4\`; each size includes the installed baseline.`,
    '',
    '## Parity',
    '',
    NATIVE_ONLY ? 'Not checked: the wasm module wasn\'t run.' : 'For each world, wasm check gives native capc\'s verdict and refusals, and wasm emit gives its image byte for byte.',
    '',
    '| World | Image bytes | Image SHA-256 |',
    '|---|---:|---|',
    ...parity.map(p => `| ${p.label} | ${p.image} | \`${p.hash}\` |`),
    '',
    '## Timings',
    '',
    `Each row is ${RUNS} runs, serially; the median. Native is a fresh capc process's wall time (loading the schemas and`,
    'baseline from disk, checking and, for emit, writing the image). WebAssembly is one call on a fresh instance in Node',
    '(the module compiled once beforehand): the request already in its memory, checking and, for emit, building the',
    'image bytes. Peak memory is the instance\'s linear memory after the call - wasm memory only grows, so that is its',
    'peak, the request and result included. Native memory isn\'t measured here; see tools/worldgen/results-5bfe832.md.',
    '',
    '| Capsules | Workload | Native median s | Wasm median s | Wasm / native | Wasm peak MiB | Request MiB | Image bytes | Fork reducer call |',
    '|---:|---|---:|---:|---:|---:|---:|---:|---|',
    ...rows.map(r => `| ${r.size.toLocaleString('en-GB')} | ${r.workload} | ${r.native.toFixed(3)} | ${cell(r.wasm, x => x.toFixed(3))} | ${cell(r.wasm, x => (x / r.native).toFixed(2))} | ${cell(r.peak, x => MiB(x).toFixed(1))} | ${cell(r.request, x => MiB(x).toFixed(1))} | ${r.image ?? '—'} | ${fork(r)} |`),
    '',
    '## The Fork\'s limits',
    '',
    `A reducer call has about ${FORK_CPU_S} s of CPU and ${FORK_MEMORY_MIB / 1024} GiB. The module runs single-threaded, so its wall time`,
    'bounds its CPU time from above; "fits" means both the median call and the peak memory are inside those limits.',
    ...rows.filter(r => r.wasm !== null).map(r => `- ${r.size.toLocaleString('en-GB')} capsules, ${r.workload}: ${r.wasm.toFixed(1)} s and ${MiB(r.peak).toFixed(0)} MiB - ${fork(r)}${fork(r) === 'fits' ? ` (${(100 * r.wasm / FORK_CPU_S).toFixed(0)}% of the CPU, ${(100 * MiB(r.peak) / FORK_MEMORY_MIB).toFixed(0)}% of the memory)` : ''}.`),
    ...(NATIVE_ONLY ? ['Not assessed: the wasm module wasn\'t run on this host.'] : []),
    '',
  ]
  writeFileSync(OUT, lines.join('\n'))
  console.log(`wrote ${OUT}`)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
