// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0043 REQ-0044 REQ-0045 REQ-0046 ARC-0020 ARC-0021 IMP-0024 IMP-0025 TST-0028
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
import { observe } from './src/signals'
import { setFixed } from './src/fixtures/compiled'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const SCRIPT = 'spatialbox.s'
let runtime, demo, cas
beforeAll(async () => {
  demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  if (!existsSync(modulePath)) throw Error(`The runtime module isn't built: ${modulePath} is missing.`)
  runtime = await loadRuntime(await readFile(modulePath))
})
function withSession(image, run) {
  const handed = []
  const machines = startCapsuleMachines(runtime, image, undefined, image, {}, { effects: effects => handed.push(...effects) })
  try { return run(machines, handed) } finally { machines.close() }
}
// The payload the renderer builds for one spatial capsule of the demo, measured at 1440 by 900.
// The box the renderer builds for the capsule spatialbox.s listens to (its trigger's from: itself).
function payload() {
  const image = structuredClone(demo)
  const id = SCRIPT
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
  expect(machines.raise('layout.box', built)).toBe(1)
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

// The CAS showcase's where-it-is capsule (packages/cas/frame/pages.showcase.where*): spatial awareness on, a script on
// layout.box that keeps the box reported for it, and a status line that gives that box. Built by the renderer's own
// payload builder, run by the built runtime.
const WHERE = 'cas.pages.showcase.where'
// Kept between visits, the capsule the where-it-is capsule names, is measured too when its box is given.
function whereBox(image, box, id = WHERE, kept) {
  const point = { x: 0, y: 0 }
  const drawn = (id, box) => ({ id, box, centre: point, corners: { topLeft: point, topRight: point, bottomRight: point, bottomLeft: point } })
  return layoutBoxes(image, [drawn(id, box), ...(kept ? [drawn('cas.pages.showcase.kept', kept)] : [])], { width: 1440, height: 900 })
    .find(payload => payload.capsule === id)
}
// A Gallery entry is drawn only where its home puts it: an order with no home places nothing (the signals showcase, UI
// check of goal 15d).
// A Gallery entry is one step below the Gallery and sits in its main host; a capsule inside an entry's panel (the
// Alerts buttons, PR 738) sits in that panel's children host.
test('every Gallery entry has its place in the Gallery', () => {
  const placed = Object.entries(cas.capsules).filter(([id, c]) => id.startsWith('cas.pages.showcase.') && c.declaration.values?.['placement.order'] !== undefined)
  const entries = placed.filter(([id]) => !id.slice('cas.pages.showcase.'.length).includes('.'))
  expect(entries.map(([id]) => id)).toEqual(expect.arrayContaining(['cas.pages.showcase.where', 'cas.pages.showcase.signals', 'cas.pages.showcase.alerts']))
  for (const [id, c] of entries) expect(c.declaration.home, id).toEqual({ capsule: 'cas.pages.showcase', host: 'main' })
  for (const [id, c] of placed.filter(entry => !entries.includes(entry))) {
    expect(c.declaration.home, id).toEqual({ capsule: id.slice(0, id.lastIndexOf('.')), host: 'children' })
  }
})
// BRN-0133: and its box as fractions of the window, rounded to two places, and where Kept between visits, the capsule it
// names, sits against it.
test('the showcase capsule that knows where it is shows its box, its share of the screen and where the capsule it names is, and follows them', () => {
  const machines = startCapsuleMachines(runtime, cas)
  const beside = (above, distance) => `Kept between visits: above ${above}, left of false, inside false, overlapping false, ${distance} px away`
  try {
    expect(cas.capsules[WHERE].declaration.values['behaviour.spatial']).toBe(true)
    machines.raise('layout.box', whereBox(cas, { x: 10, y: 20.5, width: 300, height: 48 }, WHERE, { x: 10, y: -43.5, width: 300, height: 48 }))
    expect(machines.scriptFailures).toEqual({})
    expect(machines.status(WHERE)).toBe(`At 10, 20.5 px, 300 × 48 px; 0.01, 0.02, 0.21 × 0.05 of the screen\n${beside(true, 16)}`)
    // A resize moves it: the next payload is what the line shows.
    machines.raise('layout.box', whereBox(cas, { x: 10, y: 20.5, width: 280, height: 64 }, WHERE, { x: 10, y: -43.5, width: 280, height: 48 }), true)
    expect(machines.status(WHERE)).toBe(`At 10, 20.5 px, 280 × 64 px; 0.01, 0.02, 0.19 × 0.07 of the screen\n${beside(true, 16)}`)
    // Kept between visits moved below it: the relation follows.
    machines.raise('layout.box', whereBox(cas, { x: 10, y: 20.5, width: 280, height: 64 }, WHERE, { x: 10, y: 100.5, width: 280, height: 48 }))
    expect(machines.status(WHERE)).toBe(`At 10, 20.5 px, 280 × 64 px; 0.01, 0.02, 0.19 × 0.07 of the screen\n${beside(false, 16)}`)
    // Another capsule's box leaves it alone.
    const other = structuredClone(cas)
    setFixed(other.capsules['cas.pages.showcase.kept'], 'behaviour.spatial', true)
    machines.raise('layout.box', whereBox(other, { x: 1, y: 2, width: 3, height: 4 }, 'cas.pages.showcase.kept'))
    expect(machines.status(WHERE)).toBe(`At 10, 20.5 px, 280 × 64 px; 0.01, 0.02, 0.19 × 0.07 of the screen\n${beside(false, 16)}`)
    expect(machines.scriptFailures).toEqual({})
  } finally { machines.close() }
})

// Causal chains across raised runs (decision host_raised_chains), on the CAS image, whose spatialbox.s starts on
// layout.box and whose dock has drag machines. The host below runs each script in the built runtime and, for spatialbox.s,
// records the chain raise handed it; its reply gives back the chain `back` says, as a run that moved something would.
function chaining(back) {
  const handed = []
  return { handed, open(...args) {
    const session = runtime.open(...args), run = session.run
    session.run = (script, trigger, inputs, chain, failedBefore) => {
      if (script !== SCRIPT) return run(script, trigger, inputs, chain, failedBefore)
      handed.push(chain)
      const reply = run(script, trigger, inputs, chain, failedBefore)
      return { ...reply, chain: reply.failure ? reply.chain : back(handed.length) }
    }
    return session
  } }
}
test("each raised run continues the chain its script last gave back for the capsule; a window resize or a person's event starts afresh", () => {
  const host = chaining(n => n === 5 ? null : { max_runs: 64, max_steps: 100000, runs: n, steps: 1, exhausted: false, tainted: false })
  // Here spatialbox.s listens to a second capsule too, so one script's chains are kept apart by capsule.
  const image = structuredClone(cas), start = image.capsules[`${SCRIPT}.start`]
  for (const op of [start.declaration.logic.op, start.execution.op]) op.from = [SCRIPT, 'cas.dock.activity']
  const machines = startCapsuleMachines(host, image)
  try {
    const built = payload(), other = { ...built, capsule: 'cas.dock.activity' }
    machines.raise('layout.box', built)
    machines.raise('layout.box', built)
    machines.raise('layout.box', other)
    machines.raise('layout.box', built, true)
    machines.raise('layout.box', built)
    machines.raise('layout.box', built)
    machines.raise('layout.box', built)
    machines.send('cas.dock.notes', 'drag', 'gesture.grab', true)
    machines.raise('layout.box', built)
    expect(machines.scriptFailures).toEqual({})
    expect(host.handed.map(chain => chain?.runs)).toEqual([
      undefined, // a first run starts its own chain
      1, // the next continues the one the first gave back
      undefined, // chains are kept by capsule
      undefined, // a window resize came first
      4,
      undefined, // the run before it gave back no chain: it changed nothing
      6,
      undefined, // a person's event to a machine came first
    ])
  } finally { machines.close() }
})
test('a chain at its run limit stops the next raised run in the runtime before its first step, and the runs it causes, until a fresh input', () => {
  const host = chaining(() => ({ max_runs: 2, max_steps: 100000, runs: 2, steps: 3, exhausted: false, tainted: false }))
  const machines = startCapsuleMachines(host, cas)
  try {
    const built = payload()
    machines.raise('layout.box', built)
    expect(machines.scriptFailures).toEqual({})
    machines.raise('layout.box', built)
    expect(machines.scriptFailures[built.capsule][SCRIPT]).toMatch(/chain_budget/)
    // The refused run is a failure the app shows (the capsule's status turns error), so it gives back its chain,
    // exhausted, and a run it causes is refused too (decision capsule_signals).
    machines.raise('layout.box', built)
    expect(host.handed[2]).toMatchObject({ runs: 2, exhausted: true })
    expect(machines.scriptFailures[built.capsule][SCRIPT]).toMatch(/chain_budget/)
    machines.raise('layout.box', built, true)
    expect(host.handed[3], 'a fresh input starts afresh').toBeUndefined()
    expect(machines.scriptFailures).toEqual({})
  } finally { machines.close() }
})
// Goal 15 (decision capsule_signals): a failure, or a success that clears one, changes the capsule's status signal, so
// the run that follows a failure the app shows is told so, and its success keeps the chain going though it changed
// nothing else; a capsule flipping its own status between error and ready therefore stops at its chain budget.
test('the run after a failure the app shows is told so, and its success keeps the chain going', () => {
  const told = [], handed = []
  const host = { open(...args) {
    const session = runtime.open(...args), run = session.run
    session.run = (script, trigger, inputs, chain, failedBefore) => {
      if (script !== SCRIPT) return run(script, trigger, inputs, chain, failedBefore)
      told.push(failedBefore ?? false)
      handed.push(chain)
      // The first run is handed a malformed chain, so it fails.
      return run(script, trigger, inputs, told.length === 1 ? { runs: 'one' } : chain, failedBefore)
    }
    return session
  } }
  const machines = startCapsuleMachines(host, cas)
  try {
    const built = payload()
    machines.raise('layout.box', built)
    expect(machines.scriptFailures[built.capsule][SCRIPT]).toMatch(/R_CHAIN/)
    machines.raise('layout.box', built)
    expect(machines.scriptFailures).toEqual({})
    machines.raise('layout.box', built)
    machines.raise('layout.box', built)
    expect(told).toEqual([false, true, false, false])
    expect(handed[2], 'the success that cleared the failure gave back its chain').toMatchObject({ runs: 1 })
    expect(handed[3], 'a success that changed nothing, after one, gives back none').toBeUndefined()
  } finally { machines.close() }
})
// Goal 15 (REQ-0044, decision capsule_signals): a capsule reacting to its own status signal, through the app's observer
// and the runtime, stops at its chain budget. The showcase's runs on signal.status are refused while it is ready (the
// payload is spoilt before the runtime sees it) and succeed while it is in error, so each run flips its status again; a
// refused run gives back no chain, so the app keeps the one it handed in.
test('a capsule whose runs flip its own status stops at its chain budget', () => {
  const ID = 'cas.pages.showcase.signals', FLIPS = 'cas.pages.showcase.signals.flips', handed = []
  const host = { open(...args) {
    const session = runtime.open(...args), run = session.run
    session.run = (script, trigger, inputs, chain, failedBefore) => {
      const payload = inputs?.[trigger]
      if (script !== FLIPS || payload?.capsule !== ID || !trigger.endsWith('.status')) return run(script, trigger, inputs, chain, failedBefore)
      handed.push(chain)
      return run(script, trigger, payload.value === 'ready' ? { [trigger]: { ...payload, value: 7 } } : inputs, chain, failedBefore)
    }
    return session
  } }
  // The example script signalseen.t takes an effect on every signal.status, so it would reach its own budget first.
  const image = structuredClone(cas)
  delete image.scripts['signalseen.t']
  const machines = startCapsuleMachines(host, image)
  try {
    const tracked = new Map(), on = new Map([[ID, ['status']]])
    const seen = id => ({ folded: false, focused: false, status: machines.scriptFailures[id] ? 'error' : 'ready' })
    const pass = () => observe(tracked, on, seen, { x: 0, y: 0, width: 1440, height: 900 }, (event, payload) => machines.raise(event, payload) > 0)
    expect(pass(), 'the first observation sets the baseline').toEqual([])
    // A person's input starts it: the run is refused, so the capsule's status turns error.
    machines.raise('signal.status', { capsule: ID, value: 'ready', signals: { status: 'ready' } }, true)
    expect(machines.scriptFailures[ID][FLIPS]).toMatch(/R_TRIGGER/)
    let passes = 0
    while (pass().length) if (++passes > 1000) throw Error('the capsule kept flipping its own status')
    expect(machines.scriptFailures[ID][FLIPS]).toMatch(/chain_budget/)
    const last = handed.at(-1), limit = last.max_runs
    expect(last).toMatchObject({ runs: limit, exhausted: false })
    // Each success spends one run and each refusal between them keeps the chain; the run the budget refuses is the last.
    expect(passes).toBe(2 * limit + 1)
  } finally { machines.close() }
})
test('a malformed chain is refused by the runtime and said on the capsule', () => {
  const host = chaining(() => ({ max_runs: 2, max_steps: 100000, runs: 3, steps: 3, exhausted: false, tainted: false }))
  const machines = startCapsuleMachines(host, cas)
  try {
    const built = payload()
    machines.raise('layout.box', built)
    machines.raise('layout.box', built)
    expect(machines.scriptFailures[built.capsule][SCRIPT]).toMatch(/R_CHAIN/)
  } finally { machines.close() }
})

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
    expect(machines.raise('layout.box', { capsule: SCRIPT })).toBe(1)
    expect(recorded).toEqual([lasting])
    expect(machines.scriptFailures).toEqual({})
  } finally { machines.close() }
})
test('an app effect handler that throws is said on the capsule apart from the script, which ran', () => {
  const effects = [{ action: 'notify', step: `${SCRIPT}.start`, arguments: {} }]
  const machines = startCapsuleMachines(standIn({ failure: null, effects }), demo, undefined, demo, {},
    { effects: () => { throw Error('no handler is listening') } })
  try {
    machines.raise('layout.box', { capsule: SCRIPT })
    expect(machines.scriptFailures[SCRIPT][SCRIPT]).toBe(`The app could not take the effects the script ${SCRIPT} asked for on layout.box: no handler is listening`)
  } finally { machines.close() }
})
