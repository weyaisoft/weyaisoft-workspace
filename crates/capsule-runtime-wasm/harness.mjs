// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
// Ticket 1513 acceptance harness; contract and native parity tests are in tests/abi.rs.
// cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline
// node crates/capsule-runtime-wasm/harness.mjs [--wasm FILE]
// Expected before implementation: the module does not exist. No app/schema/source files are written.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const option = process.argv.indexOf('--wasm')
const wasm = option >= 0 ? process.argv[option + 1] : resolve(process.env.CARGO_TARGET_DIR || resolve(ROOT, 'target'), 'wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm')
const module = new WebAssembly.Module(readFileSync(wasm))
assert.deepEqual(WebAssembly.Module.imports(module), [], 'the runtime must import nothing, including WASI')
const { exports: api } = new WebAssembly.Instance(module, {})
assert(api.memory instanceof WebAssembly.Memory)
for (const name of ['capr_alloc', 'capr_free', 'capr_call', 'capr_free_result']) assert.equal(typeof api[name], 'function', name)
function raw(bytes) {
  const request = api.capr_alloc(bytes.length)
  new Uint8Array(api.memory.buffer, request, bytes.length).set(bytes)
  const result = api.capr_call(request, bytes.length)
  api.capr_free(request, bytes.length)
  try {
    // Calls can grow memory: views are made after the call, never retained across it.
    const view = new DataView(api.memory.buffer)
    const length = view.getUint32(result, true)
    assert(length >= 1, 'capc-compatible length includes the status')
    const status = view.getUint8(result + 4)
    const payload = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(api.memory.buffer, result + 5, length - 1))
    const json = JSON.parse(payload)
    assert(json && typeof json === 'object' && !Array.isArray(json), 'each call returns one JSON object')
    return { status, json }
  } finally { api.capr_free_result(result) }
}
const call = object => raw(Buffer.from(JSON.stringify(object)))
function ok(object) {
  const answer = call(object)
  assert.equal(answer.status, 0, JSON.stringify(answer.json))
  return answer.json
}
function error(answer, status) {
  assert.equal(answer.status, status, JSON.stringify(answer.json))
  assert.equal(typeof answer.json.code, 'string')
  assert(answer.json.code.length)
  assert.equal(typeof answer.json.reason, 'string')
  assert(answer.json.reason.length)
}
const image = JSON.parse(readFileSync(resolve(ROOT, 'app/cas-image.json'), 'utf8'))
const session = ok({ op: 'open', image, locale: 'en-GB' }).session
assert(Number.isSafeInteger(session) && session > 0)
const AT = 1793059200000, machine = 'casmachines.bar'
const start = ok({ op: 'start_machine', session, machine, inputs: { at: AT } })
assert.equal(start.state, 'hidden')
assert.equal(start.failure, null)
assert.deepEqual(start.actions, [`${machine}.reset`])
assert.deepEqual(start.variables[`${machine}.value`], { state: 'known', value: 'hidden' })
for (const [from, to] of [['hidden', 'visible'], ['visible', 'hidden']]) {
  const run = ok({ op: 'machine_event', session, machine, event: 'gesture.press',
    inputs: { at: AT, ports: [[`${machine}.allowed`, 'out', true]] } })
  assert.equal(run.failure, null)
  assert.equal(run.state, to)
  assert.deepEqual(run.transitions, [[from, to]])
  assert.deepEqual(run.variables[`${machine}.value`], { state: 'known', value: to })
  assert.equal(ok({ op: 'inspect', session }).machines[machine].state, to)
}
console.log('PASS wasm CAS bar: initial hidden, press visible, press hidden; state and locals persist')
const run = ok({ op: 'run', session, script: 'alerts.log', trigger: 'alerts.log.start', inputs: { at: AT } })
assert.equal(run.failure, null)
assert.deepEqual(run.steps, ['alerts.log.start', 'alerts.log.end'])
assert.deepEqual(run.outputs.logged, { state: 'known', value: true })
console.log('PASS wasm script: native trigger/return behavior')
const evaluated = ok({ op: 'evaluate', session, program: 'climate.guard', inputs: { at: AT } })
assert.equal(evaluated.program, 'climate.guard')
assert(evaluated.values && Object.keys(evaluated.values).length)
const before = ok({ op: 'inspect', session })
error(call({ op: 'machine_event', session, machine: 'missing.machine', event: 'gesture.press' }), 1)
error(call({ op: 'evaluate', session, program: 'missing.program' }), 1)
for (const bytes of [Buffer.alloc(0), Buffer.from('{'), Buffer.from('[]'), Buffer.from([255])]) error(raw(bytes), 2)
assert.deepEqual(ok({ op: 'inspect', session }), before, 'refusals and malformed requests preserve the session')
const other = ok({ op: 'open', image, locale: 'en-GB' }).session
assert.notEqual(other, session)
assert.deepEqual(ok({ op: 'inspect', session: other }), { shared: {}, machines: {}, lasting: [] })
assert.deepEqual(ok({ op: 'inspect', session }), before, 'opening another session preserves this one')
console.log('PASS wasm evaluation, refused calls, malformed UTF-8/JSON, and independent sessions')
