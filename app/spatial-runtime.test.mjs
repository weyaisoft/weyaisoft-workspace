// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0038 BRN-0039 REQ-0043 ARC-0020 IMP-0024 TST-0028
// @vitest-environment node
// Goal 14 (REQ-0043, ARC-0020): the layout.box payload the renderer builds (src/spatial.ts) reaches a script that starts
// on it through the runtime (src/capsule-machines.ts raise, the ABI's run op), against the built .wasm. The demo image
// carries examples/valid/spatial-layout-box.json, whose script spatialbox.s starts on layout.box with every payload port.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { loadRuntime } from './src/runtime'
import { startCapsuleMachines } from './src/capsule-machines'
import { layoutBoxes } from './src/spatial'
import { setFixed } from './src/fixtures/compiled'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const SCRIPT = 'spatialbox.s'
let runtime, demo
beforeAll(async () => {
  demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
  if (!existsSync(modulePath)) throw Error(`The runtime module isn't built: ${modulePath} is missing.`)
  runtime = await loadRuntime(await readFile(modulePath))
})
function withSession(image, run) {
  const handed = []
  const machines = startCapsuleMachines(runtime, image, undefined, image, {}, { effects: effects => handed.push(...effects) })
  try { return run(machines, handed) } finally { machines.close() }
}
// The payload the renderer builds for one spatial capsule of the demo, measured at 1440 by 900.
function payload() {
  const image = structuredClone(demo)
  const [id] = Object.keys(image.capsules)
  setFixed(image.capsules[id], 'behaviour.spatial', true)
  const [built] = layoutBoxes(image, [{ id, box: { x: 10, y: 20.5, width: 300, height: 100 }, centre: { x: 0, y: 0 },
    corners: { topLeft: { x: 0, y: 0 }, topRight: { x: 0, y: 0 }, bottomRight: { x: 0, y: 0 }, bottomLeft: { x: 0, y: 0 } } }],
  { width: 1440, height: 900 })
  return built
}

test('the demo carries a script that starts on layout.box', () => {
  expect(demo.scripts[SCRIPT]).toBeDefined()
  expect(demo.capsules[`${SCRIPT}.start`].declaration.logic.op).toMatchObject({ name: 'trigger', on: 'event', ref: 'layout.box' })
})

test('the payload the renderer builds runs the script from its trigger, with nothing to say on the capsule', () => withSession(demo, machines => {
  const built = payload()
  expect(built.box).toEqual({ x: '10', y: '20.5', width: '300', height: '100' })
  machines.raise('layout.box', built)
  expect(machines.scriptFailures).toEqual({})
}))

test('a payload the trigger\'s ports refuse is said on the capsule, by script, and the next good one clears it', () => withSession(demo, machines => {
  const built = payload(), bad = { ...built, box: { ...built.box, width: 300 } }
  machines.raise('layout.box', bad)
  expect(machines.scriptFailures[built.capsule][SCRIPT]).toMatch(/could not run on layout\.box: .*R_TRIGGER.*box/)
  machines.raise('layout.box', built)
  expect(machines.scriptFailures).toEqual({})
}))

test('an event no script starts on runs nothing and says nothing', () => withSession(demo, (machines, handed) => {
  machines.raise('state.changed', { capsule: 'anything' })
  expect(machines.scriptFailures).toEqual({})
  expect(handed).toEqual([])
}))

// What raise does with a run's reply, from a stand-in runtime whose session replies as the test says: a run that
// succeeds leaves its lasting values with the page, and an app effect handler that throws is said apart from the script.
function standIn(reply) {
  const session = { leftOut: {}, run: () => reply, close() {} }
  return { open: () => session }
}
test('a raised script\'s lasting values are kept by the page, as a machine run\'s are', () => {
  const recorded = [], lasting = [{ variable: 'spatialbox.seen', lifetime: 'device', value: '1' }]
  const keeper = { kept: () => [], forget() {}, record: values => recorded.push(values) }
  const machines = startCapsuleMachines(standIn({ failure: null, effects: [], lasting }), demo, undefined, demo, {}, { lasting: keeper })
  try {
    expect(machines.raise('layout.box', { capsule: 'anything' })).toBe(1)
    expect(recorded).toEqual([lasting])
    expect(machines.scriptFailures).toEqual({})
  } finally { machines.close() }
})
test('an app effect handler that throws is said on the capsule apart from the script, which ran', () => {
  const effects = [{ action: 'notify', step: `${SCRIPT}.start`, arguments: {} }]
  const machines = startCapsuleMachines(standIn({ failure: null, effects }), demo, undefined, demo, {},
    { effects: () => { throw Error('no handler is listening') } })
  try {
    machines.raise('layout.box', { capsule: 'anything' })
    expect(machines.scriptFailures.anything[SCRIPT]).toBe(`The app could not take the effects the script ${SCRIPT} asked for on layout.box: no handler is listening`)
  } finally { machines.close() }
})
