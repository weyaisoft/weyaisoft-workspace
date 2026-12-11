// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// Ticket 1519 acceptance tests for the app's runtime wrapper (src/runtime.ts) against the .wasm module built from
// crates/capsule-runtime-wasm (ticket 1513): load, one session per image, start, events, state reads, refused calls
// and failed loads. On the base commit every test fails: src/runtime.ts doesn't exist.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { loadRuntime, RuntimeRefusal } from './src/runtime'

// Where cargo puts the module (`cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release`).
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const BAR = 'casmachines.bar', PRESS = 'gesture.press'
// The bar's closing transition is guarded by casmachines.bar.allowed (bound to event.target_matches).
const allowed = value => ({ [`${BAR}.allowed`]: { out: value } })

let runtime, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  if (!existsSync(modulePath)) throw Error(`The runtime module isn't built: ${modulePath} is missing.`)
  runtime = await loadRuntime(await readFile(modulePath))
})

// Refused with a coded RuntimeRefusal.
function refused(call, code) {
  let error
  try { call() } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(RuntimeRefusal)
  expect(error.code).toBe(code)
}

test('a session opened on the CAS image holds no machine state until a machine starts', () => {
  const session = runtime.open(cas)
  expect(session.state(BAR)).toBeUndefined()
})

test('start enters casmachines.bar in its initial state, which the session then reads', () => {
  const session = runtime.open(cas)
  const run = session.start(BAR)
  expect(run.failure ?? null).toBeNull()
  expect(run.state).toBe('hidden')
  expect(session.state(BAR)).toBe('hidden')
})

test('a press opens the bar; a press the guard refuses or leaves unknown keeps it open; one it allows closes it, twice over', () => {
  const session = runtime.open(cas)
  session.start(BAR)
  for (let round = 0; round < 2; round++) {
    const shown = session.event(BAR, PRESS, allowed(true))
    expect(shown.failure ?? null).toBeNull()
    expect(shown.state).toBe('visible')
    expect(session.state(BAR)).toBe('visible')
    // Exactly one transition per event: a true guard doesn't carry the same press on to hidden.
    expect(shown.transitions).toEqual([['hidden', 'visible']])

    for (const kept of [session.event(BAR, PRESS, allowed(false)), session.event(BAR, PRESS)]) {
      expect(kept.failure ?? null).toBeNull()
      expect(kept.state).toBe('visible')
      expect(kept.transitions).toEqual([])
    }
    expect(session.state(BAR)).toBe('visible')

    const hidden = session.event(BAR, PRESS, allowed(true))
    expect(hidden.failure ?? null).toBeNull()
    expect(hidden.state).toBe('hidden')
    expect(hidden.transitions).toEqual([['visible', 'hidden']])
    expect(session.state(BAR)).toBe('hidden')
  }
})

test('each session keeps its own machine state', () => {
  const first = runtime.open(cas), second = runtime.open(cas)
  first.start(BAR); second.start(BAR)
  first.event(BAR, PRESS, allowed(true))
  expect(first.state(BAR)).toBe('visible')
  expect(second.state(BAR)).toBe('hidden')
})

test('refused calls throw a coded RuntimeRefusal and change nothing', () => {
  const session = runtime.open(cas)
  refused(() => session.event(BAR, PRESS, allowed(true)), 'R_MACHINE')
  expect(session.state(BAR)).toBeUndefined()
  refused(() => session.start('casmachines.nothing'), 'R_MACHINE')
  session.start(BAR)
  refused(() => session.start(BAR), 'R_MACHINE')
  refused(() => session.event(BAR, 'gesture.nothing', allowed(true)), 'R_EVENT')
  expect(session.state(BAR)).toBe('hidden')
  // The refusals left the session working.
  expect(session.event(BAR, PRESS, allowed(true)).state).toBe('visible')
})

test('an image the runtime refuses is a RuntimeRefusal, not a session', () => {
  let error
  try { runtime.open({ capsules: 'not an image' }) } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(RuntimeRefusal)
})

// Goal 6 (REQ-0036): a program that reads a left-out variable is refused with its own report, and the module keeps
// working: a later call, in this session or another, still runs (it used to trap the instance on that read).
test('a refused program leaves the module running for the next call', () => {
  const broken = structuredClone(cas)
  delete broken.capsules['climate.max_humidity'].ports
  const session = runtime.open(broken)
  expect(session.leftOut['climate.guard']).toMatch(/^R_LEFT_OUT: program climate.guard uses climate.max_humidity, which was left out/)
  refused(() => session.evaluate('climate.guard'), 'R_LEFT_OUT')
  const damp = session.evaluate('monitor.damp', { 'cells.humidity': { value: '75' } })
  expect(damp.verdict).toEqual({ state: 'known', value: true })
  expect(runtime.open(cas).evaluate('climate.guard', { 'cells.humidity': { value: '75' } }).failure ?? null).toBeNull()
})

test('a module that fails to load rejects with a clear error', async () => {
  // Not WebAssembly at all, an HTTP failure, and valid WebAssembly that isn't the runtime (no exports).
  await expect(loadRuntime(new TextEncoder().encode('not wasm'))).rejects.toThrow()
  await expect(loadRuntime(new Response('missing', { status: 404 }))).rejects.toThrow(/404/)
  await expect(loadRuntime(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]))).rejects.toThrow()
})
