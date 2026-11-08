// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// Ticket 1548 acceptance tests for the per-capsule machine wiring (src/capsule-machines.ts) through the runtime wrapper
// (src/runtime.ts) against the built .wasm. Each hand-opened bar runs one instance of the machine its resolved
// behaviour.show_machine names, and each capsule whose behaviour.pop_out is on runs one instance of the machine its
// behaviour.pop_out_machine names (ticket 1546's settings and contracts: hidden/visible, docked/floating).
//   machineBindings(image) -> { show: {capsule: machine}, popOut: {capsule: machine} }
//   startCapsuleMachines(runtime, image, locale?) -> { draw(capsule), states(), state(capsule, kind), press(capsule, kind),
//     menuEntry(capsule, 'pop_out' | 'dock'), errors: {capsule: {show?, pop_out?}}, close() }, where kind is 'show' or
//     'pop_out' and states() is
//     { capsule: { show?, pop_out? } }, the shape window.capsuleMachines() returns.
// On the spec's base commit every test fails at import: src/capsule-machines.ts doesn't exist. Ticket 1599 now
// supplies named instances; the app must pass each capsule's id and read its state through that instance.
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { loadRuntime, RuntimeRefusal } from './src/runtime'
import { machineBindings, startCapsuleMachines } from './src/capsule-machines'
import { setFixed } from './src/fixtures/compiled'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const BOTTOM = 'cas.bar.bottom', SECOND = 'cas.bar.second', NOTES = 'cas.dock.notes', ACTIVITY = 'cas.dock.activity'
let runtime, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  if (!existsSync(modulePath)) throw Error(`The runtime module isn't built: ${modulePath} is missing.`)
  runtime = await loadRuntime(await readFile(modulePath))
})

// A capsule's own setting value, over its type and catalogue layers.
function own(image, id, key, value) {
  setFixed(image.capsules[id], key, value)
}
// CAS with a second hand-opened bar cloned from its bottom bar; neither names a machine, so both resolve to the default.
function twoBars() {
  const image = structuredClone(cas)
  const capsule = structuredClone(cas.capsules[BOTTOM])
  capsule.declaration.id = SECOND
  capsule.text = { ...capsule.text, title_key: `${SECOND}.title` }
  image.text['en-GB'][`${SECOND}.title`] = { ...image.text['en-GB'][cas.capsules[BOTTOM].text.title_key], text: 'Second bar' }
  image.capsules[SECOND] = capsule
  own(image, SECOND, 'layout.edge_order', 2)
  return image
}
function withMachines(image, run) {
  const machines = startCapsuleMachines(runtime, image)
  try {
    // These are the capsules the following wiring probes draw; undisplayed logic never starts instances.
    for (const id of [BOTTOM, SECOND, NOTES, ACTIVITY]) if (image.capsules[id]) machines.draw(id)
    return run(machines)
  } finally { machines.close() }
}

test('bindings come from each capsule\'s resolved settings: the catalogue defaults, and a capsule\'s own machine', () => {
  const { show, popOut } = machineBindings(cas)
  // CAS's bottom bar opens by hand and names no machine, so it takes machines.bar_show; its hover bar isn't bound.
  expect(show[BOTTOM]).toBe('machines.bar_show')
  expect(show['cas.bar.right']).toBeUndefined()
  // Pop-out is on by default; the app and its pages turn it off by type policy.
  expect(popOut[NOTES]).toBe('machines.pop_out')
  for (const id of ['cas.app', 'cas.pages.home']) expect(popOut[id]).toBeUndefined()
  const named = structuredClone(cas)
  own(named, BOTTOM, 'behaviour.show_machine', 'casmachines.bar')
  own(named, NOTES, 'behaviour.pop_out_machine', 'casmachines.popout')
  own(named, ACTIVITY, 'behaviour.pop_out', false)
  const rebound = machineBindings(named)
  expect(rebound.show[BOTTOM]).toBe('casmachines.bar')
  expect(rebound.popOut[NOTES]).toBe('casmachines.popout')
  expect(rebound.popOut[ACTIVITY]).toBeUndefined()
})

test('a bar and a pop-out capsule start in their contracts\' first states, read per capsule', () => withMachines(cas, machines => {
  expect(machines.errors).toEqual({})
  expect(machines.state(BOTTOM, 'show')).toBe('hidden')
  expect(machines.state(NOTES, 'pop_out')).toBe('docked')
  expect(machines.states()[BOTTOM]).toMatchObject({ show: 'hidden' })
  expect(machines.states()[NOTES]).toEqual({ pop_out: 'docked' })
}))

test('two bars naming the same machine keep separate state, each through its own instance', () => withMachines(twoBars(), machines => {
  expect(machineBindings(twoBars()).show).toMatchObject({ [BOTTOM]: 'machines.bar_show', [SECOND]: 'machines.bar_show' })
  expect(machines.errors).toEqual({})
  machines.press(BOTTOM, 'show')
  expect([machines.state(BOTTOM, 'show'), machines.state(SECOND, 'show')]).toEqual(['visible', 'hidden'])
  machines.press(SECOND, 'show')
  expect([machines.state(BOTTOM, 'show'), machines.state(SECOND, 'show')]).toEqual(['visible', 'visible'])
  machines.press(BOTTOM, 'show')
  expect([machines.state(BOTTOM, 'show'), machines.state(SECOND, 'show')]).toEqual(['hidden', 'visible'])
}))

// Ticket 2529: the pop-out machine moves on the menu's Pop out (menu.pop_out) and Dock (menu.dock), not on a press.
test('a pop-out round trip: the menu\'s Pop out floats a capsule, its Dock docks it, and its neighbour stays docked', () => withMachines(cas, machines => {
  // Dock on a docked capsule, Pop out on a floating one and a press either way take no transition.
  machines.menuEntry(NOTES, 'dock')
  machines.press(NOTES, 'pop_out')
  expect(machines.state(NOTES, 'pop_out')).toBe('docked')
  machines.menuEntry(NOTES, 'pop_out')
  expect(machines.state(NOTES, 'pop_out')).toBe('floating')
  expect(machines.state(ACTIVITY, 'pop_out')).toBe('docked')
  machines.menuEntry(NOTES, 'pop_out')
  machines.press(NOTES, 'pop_out')
  expect(machines.state(NOTES, 'pop_out')).toBe('floating')
  machines.menuEntry(NOTES, 'dock')
  expect(machines.state(NOTES, 'pop_out')).toBe('docked')
}))

test('a machine that fails to start, or breaks its contract\'s states, is that capsule\'s error alone, and its events are refused with no change', () => {
  for (const machine of ['machines.nowhere', 'casmachines.popout']) {
    const image = structuredClone(cas)
    own(image, BOTTOM, 'behaviour.show_machine', machine)
    withMachines(image, machines => {
      expect(Object.keys(machines.errors)).toEqual([BOTTOM])
      expect(machines.errors[BOTTOM].show).toEqual(expect.any(String))
      expect(machines.state(BOTTOM, 'show')).not.toBe('visible')
      const before = machines.states()
      expect(() => machines.press(BOTTOM, 'show')).toThrow()
      expect(machines.states()).toEqual(before)
      // Every other capsule still runs.
      machines.menuEntry(NOTES, 'pop_out')
      expect(machines.state(NOTES, 'pop_out')).toBe('floating')
    })
  }
})

test('an event for a capsule with no machine of that kind is refused and changes nothing', () => withMachines(cas, machines => {
  const before = machines.states()
  for (const call of [() => machines.press('cas.app', 'pop_out'), () => machines.menuEntry('cas.pages.home', 'pop_out'),
    () => machines.press('cas.bar.right', 'show')]) expect(call).toThrow()
  expect(machines.states()).toEqual(before)
}))

// Default-instance compatibility control: starting the same default instance twice is still refused after 1599.
// The per-capsule tests above exercise its named-instance support in one app session.
test('boundary control: a session refuses to start a machine twice', () => {
  const session = runtime.open(cas)
  try {
    expect(session.start('machines.pop_out').state).toBe('docked')
    let error
    try { session.start('machines.pop_out') } catch (caught) { error = caught }
    expect(error).toBeInstanceOf(RuntimeRefusal)
    expect(error.code).toBe('R_MACHINE')
    expect(error.message).toContain('already started')
  } finally { session.close() }
})

test('state names and machine ids are read through one contracts module, and 1519\'s table is gone', async () => {
  const sources = (await readdir('src')).filter(name => /\.tsx?$/.test(name) && !/\.test\./.test(name))
  for (const name of sources) {
    const text = await readFile(`src/${name}`, 'utf8')
    expect(text, name).not.toMatch(/BAR_MACHINES|casmachines\.|machines\.bar_show|machines\.pop_out/)
    if (name !== 'capsule-machines.ts') expect(text, name).not.toMatch(/['"](visible|docked|floating)['"]/)
  }
  const readme = await readFile('README.md', 'utf8')
  expect(readme).not.toContain('BAR_MACHINES')
  for (const words of ['behaviour.show_machine', 'behaviour.pop_out_machine', 'gesture.long_press']) expect(readme).toContain(words)
  // There is no pop-out window yet: the README says the floating state shows on the capsule.
  expect(readme).toMatch(/no pop-out window/i)
})

// lifecycle.runs_hidden (goal 2, TST-0013): a program the app reads (an output named status or count) with a timed rule
// (a cycle or timer) runs on a host clock each session reads, and the app evaluates it on each tick, at the clock's time.
// While its capsule, or a capsule it lives in, is hidden, its clock runs on when its lifecycle.runs_hidden resolves true,
// and stops when it resolves false, so it resumes where it paused. A new session (a store refresh's) goes on from the
// clock, so the count carries over. The Gallery's running capsule counts up once a second from a cycle.
const RUNNING = 'cas.pages.showcase.running', T0 = Date.parse('2026-11-08T09:00:00Z')
// A host clock the test moves by hand, and the program clocks every session in a run shares.
function host() {
  let at = T0
  return { now: () => at, move: ms => { at += ms }, clocks: new Map() }
}
// Opens the session for each image in turn, closing the last, as a store refresh replaces it.
function sessions(time) {
  let current
  return {
    open(image) { current?.close(); current = startCapsuleMachines(runtime, image, 'en-GB', cas, {}, time); return current },
    close() { current?.close() },
  }
}
const withShown = (image, id, shown) => { const copy = structuredClone(image); own(copy, id, 'placement.shown', shown); return copy }
const runsHidden = value => { const copy = structuredClone(cas); own(copy, RUNNING, 'lifecycle.runs_hidden', value); return copy }

test('a program with a timed rule runs on the host clock: each tick evaluates it at that time and says whether it changed', () => {
  const time = host(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  try {
    expect(machines.period()).toBe(1000)
    expect(machines.status(RUNNING)).toBe('Count: 0')
    time.move(999)
    expect(machines.tick()).toBe(false)
    expect(machines.status(RUNNING)).toBe('Count: 0')
    time.move(1)
    expect(machines.tick()).toBe(true)
    expect(machines.status(RUNNING)).toBe('Count: 1')
    // A program without a timed rule keeps the value its one evaluation gave.
    expect(machines.status('cas.pages.showcase.compact')).toBe('Two notes are waiting')
  } finally { machines.close() }
})

test('the Gallery\'s running capsule resolves runs_hidden true from its own value; a capsule\'s default is false', () => {
  expect(cas.capsules[RUNNING].settings['lifecycle.runs_hidden'].layers.own.value).toBe(true)
  const copy = structuredClone(cas)
  delete copy.capsules[RUNNING].settings['lifecycle.runs_hidden']
  const time = host(), run = sessions(time)
  try {
    run.open(copy)
    time.move(2000)
    run.open(withShown(copy, RUNNING, false))
    time.move(3000)
    expect(run.open(copy).status(RUNNING)).toBe('Count: 2')
  } finally { run.close() }
})

test('runs_hidden true: a hidden program keeps running, and restored it shows the count its clock reached', () => {
  const time = host(), run = sessions(time)
  try {
    expect(run.open(cas).status(RUNNING)).toBe('Count: 0')
    time.move(2000)
    const hidden = run.open(withShown(cas, RUNNING, false))
    // Hidden, nothing draws it, and it still runs: each tick evaluates it.
    expect(hidden.period()).toBe(1000)
    time.move(3000)
    expect(hidden.tick()).toBe(true)
    expect(run.open(cas).status(RUNNING)).toBe('Count: 5')
  } finally { run.close() }
})

test('runs_hidden false: a hidden program is paused, and restored it resumes from where it paused, not from nought', () => {
  const image = runsHidden(false), time = host(), run = sessions(time)
  try {
    run.open(image)
    time.move(2000)
    expect(run.open(image).status(RUNNING)).toBe('Count: 2')
    const hidden = run.open(withShown(image, RUNNING, false))
    expect(hidden.period()).toBeUndefined()
    time.move(3000)
    expect(hidden.tick()).toBe(false)
    const restored = run.open(image)
    expect(restored.status(RUNNING)).toBe('Count: 2')
    time.move(1000)
    expect(restored.tick()).toBe(true)
    expect(restored.status(RUNNING)).toBe('Count: 3')
  } finally { run.close() }
})

test('a program inside a hidden capsule is hidden too: runs_hidden false pauses it while its page is hidden', () => {
  const image = runsHidden(false), time = host(), run = sessions(time)
  try {
    run.open(image)
    time.move(1000)
    run.open(withShown(image, 'cas.pages.showcase', false))
    time.move(4000)
    expect(run.open(image).status(RUNNING)).toBe('Count: 1')
  } finally { run.close() }
})
