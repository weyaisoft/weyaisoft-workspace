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
// REQ-0010 point 6 step 6 (evidence/BRN-0161/budget-measurements.md): with --set budgets it runs instead the budget cases
// the table test wrote with LIST_MEASURE_SET=budgets (budgets.json and each case's plan), each in a fresh instance, and
// records each call's time and how much the module's memory grew. It writes <cases>/budgets-wasm.json and fails the
// same way unless each case ends as the native run did.
// Issue 1004: with --open IMAGE it times only the open of that image (CAS's app/cas-image.json, say), as the budget
// cases time theirs: each repeat in a fresh instance, as the app opens it. It prints the median and each run.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback }
const wasm = arg('--wasm'), cases = arg('--cases'), repeats = Number(arg('--repeats', '3')), set = arg('--set', 'lists'), opened = arg('--open')
if (!wasm || !(cases || opened)) throw new Error('usage: node measure.mjs --wasm FILE (--cases DIR [--set budgets] | --open IMAGE) [--repeats N]')
const module = new WebAssembly.Module(readFileSync(wasm))
const AT = 1793059200000
const CEILINGS = [['logic.step_budget', 198568], ['logic.time_budget_ms', 10000], ['logic.memory_bytes', 79906987], ['logic.value_bytes', 39953648]]
const OWNERS = { map: 'qa.p.map', filter: 'qa.p.filter', reduce: 'qa.p.reduce', use_each_script: 'qa.outer', use_each_program: 'qa.p.each' }

// A fresh instance per run, as each native run has a fresh Session: memory a big run grew is given back.
function instance() {
  const { exports: api } = new WebAssembly.Instance(module, {})
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true })
  return (request) => {
    const bytes = encoder.encode(JSON.stringify(request)), pointer = api.capr_alloc(bytes.length)
    new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes)
    const before = api.memory.buffer.byteLength
    const started = performance.now()
    const result = api.capr_call(pointer, bytes.length)
    const ms = performance.now() - started
    const grown = api.memory.buffer.byteLength - before
    api.capr_free(pointer, bytes.length)
    try {
      const view = new DataView(api.memory.buffer), length = view.getUint32(result, true), status = view.getUint8(result + 4)
      const reply = JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, result + 5, length - 1)))
      if (status !== 0) throw new Error(`status ${status}: ${JSON.stringify(reply)}`)
      return { reply, ms, memory: api.memory.buffer.byteLength, grown }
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

if (opened) {
  const image = JSON.parse(readFileSync(opened, 'utf8'))
  const runs = Array.from({ length: repeats }, () => instance()({ op: 'open', image, locale: 'en-GB' }))
  const ms = runs.map(r => r.ms)
  console.log(JSON.stringify({ image: opened, image_bytes: readFileSync(opened).length, open_ms: [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)],
    open_runs: ms, open_grown_bytes: Math.max(...runs.map(r => r.grown)), left_out: Object.keys(runs[0].reply.left_out).length }))
  process.exit(0)
}
if (set === 'budgets') { budgets(); process.exit(0) }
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

// The budget cases (REQ-0010 point 6 step 6): each row's plan, run as its kind says, compared with the native run.
function budgets() {
  const rows = JSON.parse(readFileSync(resolve(cases, 'budgets.json'), 'utf8')).filter(r => r.plan)
  const cache = new Map()
  const load = (path, text) => {
    if (!cache.has(path)) {
      if (cache.size > 4) cache.clear()
      const body = readFileSync(resolve(cases, path), 'utf8')
      cache.set(path, text ? body : JSON.parse(body))
    }
    return cache.get(path)
  }
  // A plan's values name the files they come from: {$file} a JSON value, {$text} a text.
  const filled = v => Array.isArray(v) ? v.map(filled)
    : v && typeof v === 'object'
      ? (v.$file ? load(v.$file) : v.$text ? load(v.$text, true) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x)])))
      : v
  const sorted = v => Array.isArray(v) ? v.map(sorted)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v
  const code = r => r && r.state === 'error' ? r.code : null
  const count = (reports, state) => reports.filter(r => r.state === state).length
  function once(plan) {
    const call = instance(), image = load(plan.image), inputs = filled(plan.inputs)
    // A plan whose image needs no measurement loader says past_ceilings false, and is opened as the app opens it.
    const opened = call({ op: 'open', image, locale: 'en-GB', past_ceilings: plan.past_ceilings !== false })
    const { session } = opened.reply
    const timed = result => ({ ...result, open_ms: opened.ms, open_grown: opened.grown })
    if (plan.kind === 'evaluate' || plan.kind === 'run') {
      inputs.unbudgeted = true
      const { reply, ms, grown } = plan.kind === 'run'
        ? call({ op: 'run', session, script: plan.script, trigger: plan.trigger, inputs })
        : call({ op: 'evaluate', session, program: plan.program, inputs })
      const refused = code(reply.failure) ?? (plan.kind === 'run' ? null : code(reply.outputs?.out))
      const steps = plan.kind === 'run' ? reply.steps.length : reply.nodes
      return timed({ check: { refused, steps, peak_bytes: reply.measured.peak_bytes, largest_value: reply.measured.largest_value }, ms, grown })
    }
    if (plan.kind === 'chain') {
      let chain = null, finished = 0, last = null, ms = 0, grown = 0
      for (let i = 0; i < plan.n; i++) {
        const r = call({ op: 'run', session, script: plan.script, trigger: plan.trigger, inputs, ...(chain ? { chain } : {}) })
        last = code(r.reply.failure)
        if (last === null) finished++
        chain = r.reply.chain
        ms += r.ms
        grown += r.grown
      }
      return timed({ check: { finished, last }, ms, grown })
    }
    if (plan.kind === 'queue') {
      const live = () => call({ op: 'live_run', session, script: plan.script, trigger: plan.trigger, inputs, tag: 'qa.button' })
      const first = live().reply.reports
      const reports = []
      let ms = 0, grown = 0
      for (let i = 0; i < plan.n; i++) {
        const r = live()
        reports.push(...r.reply.reports)
        ms += r.ms
        grown += r.grown
      }
      let finished = 0, drain_ms = 0, left = 0
      for (let k = 1; k <= plan.n + 1; k++) {
        const r = call({ op: 'live_time', session, at: AT + k })
        finished += count(r.reply.reports, 'finished')
        drain_ms += r.ms
        left = r.reply.runs.length
      }
      const check = { first: count(first, 'waiting'), queued: count(reports, 'queued'), dropped: count(reports, 'dropped'), finished, left }
      return timed({ check, ms, drain_ms, grown })
    }
    if (plan.kind === 'wait') {
      call({ op: 'live_run', session, script: plan.script, trigger: plan.trigger, inputs, tag: 'qa.button' })
      let ms = 0, last_ms = 0, grown = 0, report = null
      for (let k = 1; k <= plan.n; k++) {
        const r = call({ op: 'live_event', session, event: plan.event, at: AT + 10 * k, payload: plan.payload })
        ms += r.ms
        last_ms = r.ms
        grown += r.grown
        report = r.reply.reports.at(-1)
      }
      return timed({ check: { state: report.state, failure: code(report.run?.failure), events: plan.n }, ms, last_ms, grown })
    }
    throw new Error('no plan kind ' + plan.kind)
  }
  const out = [], mismatches = []
  for (const row of rows) {
    const plan = JSON.parse(readFileSync(resolve(cases, row.plan), 'utf8'))
    const runs = Array.from({ length: repeats }, () => once(plan))
    const median = key => {
      const v = runs.map(r => r[key]).filter(x => x !== undefined).sort((a, b) => a - b)
      return v.length ? v[Math.floor(v.length / 2)] : undefined
    }
    const result = { case: row.case, op: row.op, shape: row.shape, size: row.size, check: runs[0].check, ms: median('ms'),
      ms_runs: runs.map(r => r.ms), drain_ms: median('drain_ms'), last_ms: median('last_ms'), grown_bytes: Math.max(...runs.map(r => r.grown)),
      open_ms: median('open_ms'), open_grown_bytes: Math.max(...runs.map(r => r.open_grown)) }
    const want = JSON.stringify(sorted(plan.check))
    for (const r of runs) {
      const got = JSON.stringify(sorted(r.check))
      if (got !== want) mismatches.push(row.plan + ': native ' + want + ' wasm ' + got)
    }
    console.log(JSON.stringify(result))
    out.push(result)
  }
  writeFileSync(resolve(cases, 'budgets-wasm.json'), JSON.stringify(out, null, 2))
  if (mismatches.length) { console.error(mismatches.join('\n')); process.exit(1) }
  console.log('PASS ' + out.length + " budget cases: the browser's runtime ended each as the native one did")
}
