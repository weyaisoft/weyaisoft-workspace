// trace: REQ-0010 ARC-0007
// REQ-0010 point 6 step 2 (evidence/BRN-0161/list-measurements.md): the list cases crates/capsule-runtime/tests/
// list_measure.rs measured natively, run again in the browser's runtime, the WebAssembly module, through the same
// capr_call boundary the app's src/runtime.ts uses. Needs a module built with the measure feature, kept apart from the
// app's (README, Measurement):
//   cargo build -p capsule-runtime-wasm --features measure --target wasm32-unknown-unknown --release --offline --target-dir <dir>
//   node crates/capsule-runtime-wasm/measure.mjs --wasm <dir>/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm --cases <LIST_MEASURE_OUT>
// Each case's steps, byte figures and outcomes must equal the native run's (the two runtimes are the same code, given
// the same image and items); any difference is printed and the exit code is 1. Writes <cases>/wasm.json and
// <cases>/table.md.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback }
const wasm = arg('--wasm'), cases = arg('--cases'), repeats = Number(arg('--repeats', '3'))
if (!wasm || !cases) throw new Error('usage: node measure.mjs --wasm FILE --cases DIR [--repeats N]')
const module = new WebAssembly.Module(readFileSync(wasm))
const AT = 1793059200000
const CEILINGS = [['logic.step_budget', 1000000], ['logic.time_budget_ms', 60000], ['logic.memory_bytes', 268435456], ['logic.value_bytes', 16777216]]
const OWNERS = { map: 'qa.p.map', filter: 'qa.p.filter', reduce: 'qa.p.reduce', use_each_script: 'qa.outer', use_each_program: 'qa.p.each' }

// A fresh instance per run, as each native run has a fresh Session: memory a big run grew is given back.
function instance() {
  const { exports: api } = new WebAssembly.Instance(module, {})
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true })
  return (request) => {
    const bytes = encoder.encode(JSON.stringify(request)), pointer = api.capr_alloc(bytes.length)
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes)
    const started = performance.now()
    const result = api.capr_call(pointer, bytes.length)
    const ms = performance.now() - started
    api.capr_free(pointer, bytes.length)
    try {
      const view = new DataView(api.memory.buffer), length = view.getUint32(result, true), status = view.getUint8(result + 4)
      const reply = JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, result + 5, length - 1)))
      if (status !== 0) throw new Error(`status ${status}: ${JSON.stringify(reply)}`)
      return { reply, ms, memory: api.memory.buffer.byteLength }
    } finally { api.capr_free_result(result) }
  }
}

function run(op, image, list, budgets) {
  const call = instance(), owner = OWNERS[op]
  const { session } = call({ op: 'open', image, locale: 'en-GB', past_ceilings: true }).reply
  const inputs = { at: AT, ports: [op === 'use_each_script' ? ['qa.outer.call', 'item', list] : [owner, 'items', list]] }
  if (budgets === 'none') inputs.unbudgeted = true
  if (budgets === 'ceilings') inputs.stored = CEILINGS.map(([id, value]) => ['override', owner, id, value])
  const { reply, ms, memory } = op === 'use_each_script'
    ? call({ op: 'run', session, script: owner, trigger: 'qa.outer.go', inputs })
    : call({ op: 'evaluate', session, program: owner, inputs })
  const error = r => r && r.state === 'error' ? r.code : null
  const refused = error(reply.failure) ?? (op === 'use_each_script' ? null : error(reply.outputs?.out))
  const steps = op === 'use_each_script' ? reply.steps.length : reply.nodes
  return { refused, steps, peak_bytes: reply.measured.peak_bytes, largest_value: reply.measured.largest_value, ms, memory }
}

const native = JSON.parse(readFileSync(resolve(cases, 'native.json'), 'utf8'))
// Files for one item count at a time (the rows come count by count): the largest lists are 67 MB each.
const files = new Map()
let filesFor = null
const read = (n, path) => {
  if (filesFor !== n) { files.clear(); filesFor = n }
  if (!files.has(path)) files.set(path, JSON.parse(readFileSync(resolve(cases, path), 'utf8')))
  return files.get(path)
}
const rows = [], mismatches = []
for (const row of native) {
  const image = read(row.n, `images/${row.op}-${row.n}.json`)
  const list = read(row.n, `items/${row.shape}-${row.n}.json`)
  const runs = Array.from({ length: repeats }, () => run(row.op, image, list, 'none'))
  const ceilings = run(row.op, image, list, 'ceilings'), defaults = run(row.op, image, list, 'defaults')
  const ms = runs.map(r => r.ms).sort((a, b) => a - b)
  const wasmRow = { op: row.op, shape: row.shape, n: row.n, refused: runs[0].refused, steps: runs[0].steps, peak_bytes: runs[0].peak_bytes,
    largest_value: runs[0].largest_value, ms: ms[Math.floor(ms.length / 2)], ms_runs: runs.map(r => r.ms),
    memory_bytes: Math.max(...runs.map(r => r.memory)), at_ceilings: ceilings.refused, at_defaults: defaults.refused }
  for (const key of ['refused', 'steps', 'peak_bytes', 'largest_value', 'at_ceilings', 'at_defaults']) {
    if (wasmRow[key] !== row[key]) mismatches.push(`${row.op} ${row.shape} x${row.n}: ${key} native ${row[key]} wasm ${wasmRow[key]}`)
  }
  for (const r of runs) if (r.steps !== runs[0].steps || r.peak_bytes !== runs[0].peak_bytes) mismatches.push(`${row.op} ${row.shape} x${row.n}: repeats differ`)
  console.log(JSON.stringify(wasmRow))
  rows.push(wasmRow)
}
writeFileSync(resolve(cases, 'wasm.json'), JSON.stringify(rows, null, 2))

const mib = b => (b / 1048576).toFixed(b < 1048576 ? 3 : 1)
const outcome = r => r ?? 'finished'
const lines = ['| Op | Items | Item | Steps | Peak memory (MiB) | Largest value (MiB) | Native ms | Browser ms | At ceilings | At defaults |',
  '|---|---:|---|---:|---:|---:|---:|---:|---|---|']
for (const [i, w] of rows.entries()) {
  const n = native[i]
  lines.push(`| ${w.op} | ${w.n.toLocaleString('en-GB')} | ${w.shape} | ${w.steps.toLocaleString('en-GB')} | ${mib(w.peak_bytes)} | ${mib(w.largest_value)} | ` +
    `${n.ms.toFixed(1)} | ${w.ms.toFixed(1)} | ${outcome(w.at_ceilings)} | ${outcome(w.at_defaults)} |`)
}
writeFileSync(resolve(cases, 'table.md'), lines.join('\n') + '\n')
console.log(lines.join('\n'))
if (mismatches.length) { console.error(mismatches.join('\n')); process.exit(1) }
console.log(`PASS ${rows.length} cases: the browser's runtime counted the same steps, bytes and outcomes as the native one`)
