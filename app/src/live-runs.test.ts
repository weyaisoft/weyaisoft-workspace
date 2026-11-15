// trace: BRN-0130 REQ-0036 ARC-0013
// BRN-0130 in the app (src/capsule-machines.ts): CAS's Run behaviour showcase run live with the runtime module built from
// crates/capsule-runtime-wasm. A press starts its script, which waits at a wait until the app's clock reaches it or the
// app hears the press it waits for; a press during a run is queued or dropped as on_retrigger says; a waiting run can be
// cancelled, its start undone; and a run past its step budget is refused. The clock and timers are the test's.
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import { startCapsuleMachines, type CapsuleMachines } from './capsule-machines'
import { readImage, type AppImage } from './image'
import { loadRuntime, type Effect, type Runtime } from './runtime'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const R = 'cas.pages.showcase.runs'
let runtime: Runtime, image: AppImage, handed: Effect[], machines: CapsuleMachines
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  runtime = await loadRuntime(await readFile(modulePath))
  image = await readImage(structuredClone(cas))
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_794_700_800_000)
  handed = []
  machines = startCapsuleMachines(runtime, image, 'en-GB', image, {}, { now: () => Date.now(), effects: effects => { handed.push(...effects) } })
})
afterEach(() => { machines.close(); vi.useRealTimers() })
// The app's clock moves on, and each timer fires at its time.
const pass = (ms: number) => { vi.advanceTimersByTime(ms) }
const states = (row: string) => machines.runs(`${R}.${row}.press`).map(run => run.waiting ? `waiting at ${run.waiting.step}` : 'queued')

test('a press starts its script live: it waits at its wait and finishes when the app\'s clock reaches it', () => {
  machines.pressed(`${R}.queue.press`)
  expect(states('queue')).toEqual([`waiting at ${R}.queue.script.hold`])
  expect(machines.status(`${R}.queue.line`)).toBe('No job has run yet.')
  pass(2999)
  expect(states('queue')).toHaveLength(1)
  pass(1)
  expect(states('queue')).toEqual([])
  expect(machines.status(`${R}.queue.line`)).toBe('A queued job finished.')
  expect(machines.count(`${R}.queue.line`)).toBe(1)
})

test('presses during a run are queued behind it or dropped, as each script\'s on_retrigger says', () => {
  for (let i = 0; i < 3; i++) { machines.pressed(`${R}.queue.press`); machines.pressed(`${R}.drop.press`) }
  expect(states('queue')).toEqual([`waiting at ${R}.queue.script.hold`, 'queued', 'queued'])
  expect(states('drop')).toEqual([`waiting at ${R}.drop.script.hold`])
  expect(machines.dropped(`${R}.drop.press`)).toBe(2)
  // Each queued job starts when the one before ends, and takes its own three seconds.
  pass(3000)
  expect(machines.count(`${R}.queue.line`)).toBe(1)
  expect(states('queue')).toEqual([`waiting at ${R}.queue.script.hold`, 'queued'])
  expect(machines.count(`${R}.drop.line`)).toBe(1)
  pass(6000)
  expect(machines.count(`${R}.queue.line`)).toBe(3)
  expect(machines.count(`${R}.drop.line`)).toBe(1)
})

test('a run waiting for a press goes on when the app hears it', () => {
  machines.pressed(`${R}.ask.press`)
  expect(states('ask')).toEqual([`waiting at ${R}.ask.script.hold`])
  pass(500)
  machines.pressed(`${R}.ask.answer`)
  expect(states('ask')).toEqual([])
  expect(machines.status(`${R}.ask.line`)).toBe('The answer came while the run waited.')
})

test('cancelling a waiting run undoes its start and ends it cancelled, writing nothing', () => {
  machines.pressed(`${R}.long.press`)
  expect(handed.map(effect => [effect.step, effect.compensation_of])).toEqual([[`${R}.long.script.begin`, null]])
  const [run] = machines.runs(`${R}.long.press`)
  pass(1000)
  machines.cancel(run.id)
  expect(machines.runs(`${R}.long.press`)).toEqual([])
  expect(handed.map(effect => [effect.step, effect.compensation_of])).toEqual([[`${R}.long.script.begin`, null], [`${R}.long.script.undo`, `${R}.long.script.begin`]])
  expect(machines.scriptFailures[`${R}.long.press`]?.[`${R}.long.script`]).toMatch(/cancelled by its owner \(cancelled\)$/)
  expect(machines.status(`${R}.long.line`)).toBe('No long job has run yet.')
  // Nothing wakes it later.
  pass(30_000)
  expect(handed).toHaveLength(2)
})

test('a run past its step budget is refused with step_budget', () => {
  machines.pressed(`${R}.heavy.press`)
  expect(machines.scriptFailures[`${R}.heavy.press`]?.[`${R}.heavy.script`]).toMatch(/more than its step budget of 4 nodes \(step_budget\)$/)
  expect(machines.status(`${R}.heavy.line`)).toBe('Not run yet.')
})
