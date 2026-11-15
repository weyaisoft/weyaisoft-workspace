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
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { loadRuntime, RuntimeRefusal } from './src/runtime'
import { machineBindings, startCapsuleMachines, timedPrograms } from './src/capsule-machines'
import { setFixed } from './src/fixtures/compiled'
import { LastingHost } from './src/lasting'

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
  // CAS's bottom bar names its own machine (goal 12d: it counts its openings in each lifetime); its hover bar isn't bound.
  expect(show[BOTTOM]).toBe('cas.machines.bar_count')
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
  expect(machineBindings(twoBars()).show).toMatchObject({ [BOTTOM]: 'cas.machines.bar_count', [SECOND]: 'cas.machines.bar_count' })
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
    // signals.ts names goal 15's visible signal (REQ-0044), which is not a machine state; it reads no machine.
    if (name !== 'capsule-machines.ts' && name !== 'signals.ts') expect(text, name).not.toMatch(/['"](visible|docked|floating|resting|dragging|settled|choosing)['"]/)
  }
  const readme = await readFile('README.md', 'utf8')
  expect(readme).not.toContain('BAR_MACHINES')
  for (const words of ['behaviour.show_machine', 'behaviour.pop_out_machine', 'gesture.long_press']) expect(readme).toContain(words)
  // There is no pop-out window yet: the README says the floating state shows on the capsule.
  expect(readme).toMatch(/no pop-out window/i)
})

// Goal 12 (decision drag_and_layout_machines): a capsule's drag machine and the app root's layout-switch machine are the
// ones behaviour.drag_machine and behaviour.layout_machine name, started the first time an event reaches them. The guard
// reads `allowed` (the host's event.target_matches): a let-go over no offered place, or a switch with nothing to apply,
// changes nothing, and a cancel always comes back.
const APP = 'cas.app'
test('a drag runs on its capsule\'s own instance: a grab drags, a refused let-go keeps dragging, a cancel or a let-go rests', () => withMachines(cas, machines => {
  expect(machines.state(NOTES, 'drag')).toBeUndefined()
  expect(machines.send(NOTES, 'drag', 'gesture.grab', false)).toEqual({ from: 'resting', to: 'resting' })
  expect(machines.send(NOTES, 'drag', 'gesture.grab', true)).toEqual({ from: 'resting', to: 'dragging' })
  expect(machines.state(ACTIVITY, 'drag')).toBeUndefined()
  expect(machines.send(ACTIVITY, 'drag', 'gesture.cancel', true)).toEqual({ from: 'resting', to: 'resting' })
  expect(machines.send(NOTES, 'drag', 'gesture.drag', false)).toEqual({ from: 'dragging', to: 'dragging' })
  expect(machines.send(NOTES, 'drag', 'gesture.cancel', true)).toEqual({ from: 'dragging', to: 'resting' })
  machines.send(NOTES, 'drag', 'gesture.grab', true)
  expect(machines.states()[NOTES]).toMatchObject({ drag: 'dragging' })
  expect(machines.send(NOTES, 'drag', 'gesture.drag', true)).toEqual({ from: 'dragging', to: 'resting' })
  expect(machines.states()[NOTES]).toMatchObject({ drag: 'resting' })
}))

test('the layout switch runs on the app root: hold chooses, a let-go with nothing to apply keeps choosing, apply or cancel settles', () => withMachines(cas, machines => {
  expect(machines.send(APP, 'layout', 'layout.apply', true)).toEqual({ from: 'settled', to: 'settled' })
  expect(machines.send(APP, 'layout', 'layout.hold', true)).toEqual({ from: 'settled', to: 'choosing' })
  expect(machines.send(APP, 'layout', 'layout.apply', false)).toEqual({ from: 'choosing', to: 'choosing' })
  expect(machines.send(APP, 'layout', 'layout.cancel', true)).toEqual({ from: 'choosing', to: 'settled' })
  machines.send(APP, 'layout', 'layout.hold', true)
  expect(machines.send(APP, 'layout', 'layout.apply', true)).toEqual({ from: 'choosing', to: 'settled' })
}))

test('a refresh keeps a drag and a held switch where they were; a new session with nothing to restore starts at rest', () => {
  const kept = startCapsuleMachines(runtime, cas, undefined, cas, { [NOTES]: { drag: 'dragging' }, [APP]: { layout: 'choosing' } })
  try {
    expect([kept.state(NOTES, 'drag'), kept.state(APP, 'layout')]).toEqual(['dragging', 'choosing'])
    expect(kept.send(NOTES, 'drag', 'gesture.cancel', true)).toEqual({ from: 'dragging', to: 'resting' })
  } finally { kept.close() }
  const fresh = startCapsuleMachines(runtime, cas)
  try {
    expect(fresh.send(NOTES, 'drag', 'gesture.cancel', true)).toEqual({ from: 'resting', to: 'resting' })
    expect(fresh.send(APP, 'layout', 'layout.cancel', true)).toEqual({ from: 'settled', to: 'settled' })
  } finally { fresh.close() }
})

// Goal 13 (REQ-0041): every machine run is traced, so one that fails says where and why and keeps its trace. Here the
// host leaves out the capsule the pop-out machine's open step reads, so Pop out fails at that step; the machine still runs,
// and its next run that succeeds clears the failure.
test('a capsule whose machine run fails says which step failed and why, keeps the trace, and clears it on a run that works', () => {
  let broken = true
  const open = 'machines.pop_out.open'
  const host = { ...runtime, open(...given) {
    const session = runtime.open(...given)
    return { ...session, event(machine, event, inputs, instance, trace) {
      const { [open]: _, ...rest } = inputs ?? {}
      return session.event(machine, event, broken ? rest : inputs, instance, trace)
    } }
  } }
  const machines = startCapsuleMachines(host, cas)
  try {
    machines.draw(NOTES)
    expect(machines.state(NOTES, 'pop_out')).toBe('docked')
    expect(() => machines.menuEntry(NOTES, 'pop_out')).toThrow(/^The capsule machine failed at machines\.pop_out\.open: .+ \(unknown_input\)$/)
    const failure = machines.failures[NOTES].pop_out
    expect(failure.trace.target.capsule).toBe('machines.pop_out')
    expect(failure.trace.run_id).toMatch(/^cas\.run\.\d+$/)
    const last = failure.trace.steps.at(-1)
    expect([last.capsule, last.error_code]).toEqual([open, 'unknown_input'])
    expect(machines.errors[NOTES]?.pop_out).toBeUndefined()
    expect(machines.state(NOTES, 'pop_out')).toBe('docked')
    broken = false
    machines.menuEntry(NOTES, 'pop_out')
    expect(machines.state(NOTES, 'pop_out')).toBe('floating')
    expect(machines.failures[NOTES].pop_out).toBeUndefined()
  } finally { machines.close() }
})

test('a failed machine run a secret decided says so and shows neither where nor why', () => {
  const open = 'machines.pop_out.open'
  const host = { ...runtime, open(...given) {
    const session = runtime.open(...given)
    return { ...session, event(machine, event, inputs, instance, trace) {
      const { [open]: _, ...rest } = inputs ?? {}
      // The runtime's reply for a run a secret decided: its failure in clear beside a trace that withheld it.
      return { ...session.event(machine, event, rest, instance, trace), secret: true }
    } }
  } }
  const machines = startCapsuleMachines(host, cas)
  try {
    machines.draw(NOTES)
    expect(() => machines.menuEntry(NOTES, 'pop_out'))
      .toThrow(/^The capsule machine failed\. A secret decided this run, so where and why stay hidden\.$/)
    expect(machines.failures[NOTES].pop_out.message).not.toMatch(/unknown_input|machines\.pop_out\.open/)
    expect(machines.failures[NOTES].pop_out.trace.target.capsule).toBe('machines.pop_out')
  } finally { machines.close() }
})

test('a capsule whose drag machine breaks the contract\'s states is that capsule\'s error, and its neighbour still drags', () => {
  const image = structuredClone(cas)
  own(image, NOTES, 'behaviour.drag_machine', 'machines.pop_out')
  withMachines(image, machines => {
    expect(() => machines.send(NOTES, 'drag', 'gesture.grab', true)).toThrow(/exactly resting\/dragging states/)
    expect(machines.errors[NOTES]?.drag).toMatch(/exactly resting\/dragging states/)
    expect(machines.send(ACTIVITY, 'drag', 'gesture.grab', true)).toEqual({ from: 'resting', to: 'dragging' })
  })
})

// lifecycle.runs_hidden (goal 2, TST-0013): a program the app reads (an output named status or count) with a timed rule
// (a cycle or timer) runs on a host clock each session reads. While the frame draws it (watch), it is evaluated at each
// of its own steps, its clock's origin plus whole periods, and only its watchers hear of a change; nothing evaluates a
// program nobody draws. While its capsule, or a capsule it lives in, is hidden, its clock runs on when its
// lifecycle.runs_hidden resolves true, and stops when it resolves false, so it resumes where it paused. A new session (a
// store refresh's) goes on from the clock, so the count carries over exactly for a cycle. The Gallery's running capsule
// counts up once a second from a cycle, in its count badge.
const RUNNING = 'cas.pages.showcase.running', T0 = Date.parse('2026-11-08T09:00:00Z')
// A host clock the test moves by hand, and the program clocks every session in a run shares.
function host() {
  let at = T0
  return { now: () => at, move: ms => { at += ms }, clocks: new Map() }
}
// The fake timers' clock, for the stepping tests, with the program clocks every session in a run shares.
function fakeHost() {
  vi.useFakeTimers({ now: T0, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  return { now: () => Date.now(), clocks: new Map() }
}
afterEach(() => { vi.useRealTimers() })
// Opens the session for each image in turn, closing the last, as a store refresh replaces it.
function sessions(time) {
  let current
  return {
    open(image) { current?.close(); current = startCapsuleMachines(runtime, image, 'en-GB', cas, {}, time); return current },
    close() { current?.close() },
  }
}
// The runtime, with every program evaluation it is asked for, by program and recorded time.
function counted() {
  const asked = []
  return { asked, runtime: { open(image, locale) {
    const session = runtime.open(image, locale), evaluate = session.evaluate
    session.evaluate = (program, inputs, at) => { asked.push([program, at]); return evaluate(program, inputs, at) }
    return session
  } } }
}
const withShown = (image, id, shown) => { const copy = structuredClone(image); own(copy, id, 'placement.shown', shown); return copy }
const runsHidden = value => { const copy = structuredClone(cas); own(copy, RUNNING, 'lifecycle.runs_hidden', value); return copy }

test('a timed program is evaluated at its clock\'s time when read; a program without a timed rule keeps its one value', () => {
  const time = host(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  try {
    // The Gallery's running count and the Tea page's breathing count step on their cycles; the pot reads the clock.
    const timed = timedPrograms(cas)
    expect([RUNNING, 'cas.pages.tea.breath', 'cas.pages.tea.pot'].map(program => timed.get(program))).toEqual([1000, 1000, 1000])
    expect(timed.has('cas.pages.showcase.compact')).toBe(false)
    time.move(2500)
    expect(machines.count(RUNNING)).toBe(2)
    expect(machines.status('cas.pages.showcase.compact')).toBe('Two notes are waiting')
    expect(machines.watch('cas.pages.showcase.compact', () => {})).toBeTypeOf('function')
  } finally { machines.close() }
})

test('a timed program nobody draws is never evaluated or stepped, however long it runs', () => {
  const time = fakeHost(), { asked, runtime: spied } = counted()
  const machines = startCapsuleMachines(spied, cas, 'en-GB', cas, {}, time)
  try {
    vi.advanceTimersByTime(10_000)
    expect(asked).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  } finally { machines.close() }
})

test('a drawn timed program steps at its own step boundaries, once a step, and stops when nothing draws it', () => {
  const time = fakeHost(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  try {
    expect(machines.count(RUNNING)).toBe(0)
    vi.advanceTimersByTime(250)
    let heard = 0
    const stop = machines.watch(RUNNING, () => { heard++ })
    // The first step is the next boundary, 750 ms on, not a whole period after the watch began.
    vi.advanceTimersByTime(749)
    expect([heard, machines.count(RUNNING)]).toEqual([0, 0])
    vi.advanceTimersByTime(1)
    expect([heard, machines.count(RUNNING), machines.stamp(RUNNING)]).toEqual([1, 1, 1])
    vi.advanceTimersByTime(3000)
    expect([heard, machines.count(RUNNING)]).toEqual([4, 4])
    expect(vi.getTimerCount()).toBe(1)
    stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5000)
    expect(heard).toBe(4)
  } finally { machines.close() }
})

test('two watchers share one step chain: one leaving keeps it, both leaving clears it', () => {
  const time = fakeHost(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  try {
    let heard = 0
    const one = machines.watch(RUNNING, () => { heard++ }), two = machines.watch(RUNNING, () => { heard++ })
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1000)
    expect(heard).toBe(2)
    one()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1000)
    expect([heard, machines.count(RUNNING)]).toEqual([3, 2])
    two()
    expect(vi.getTimerCount()).toBe(0)
  } finally { machines.close() }
})

test('closing a session with a live watcher leaves no step waiting', () => {
  const time = fakeHost(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  let heard = 0
  machines.watch(RUNNING, () => { heard++ })
  expect(vi.getTimerCount()).toBe(1)
  machines.close()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(5000)
  expect(heard).toBe(0)
})

test('a late step, as a throttled background tab gives, shows the caught-up count and the next step is back on a boundary', () => {
  const time = fakeHost(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  try {
    let heard = 0
    machines.watch(RUNNING, () => { heard++ })
    // The clock moves 4.3 s on before the first step's timer fires.
    vi.setSystemTime(T0 + 4300)
    vi.advanceTimersByTime(1000)
    expect([heard, machines.count(RUNNING)]).toEqual([1, 5])
    // Now at 5.3 s, the next step is at 6 s, not 6.3 s.
    vi.advanceTimersByTime(699)
    expect(heard).toBe(1)
    vi.advanceTimersByTime(1)
    expect([heard, machines.count(RUNNING)]).toEqual([2, 6])
  } finally { machines.close() }
})

test('a watcher leaving inside its own notify stops the chain; a first watcher arriving there starts only one', () => {
  const time = fakeHost(), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, time)
  try {
    let stop
    stop = machines.watch(RUNNING, () => { stop() })
    vi.advanceTimersByTime(1000)
    expect(vi.getTimerCount()).toBe(0)
    let again
    const first = machines.watch(RUNNING, () => { first(); again ??= machines.watch(RUNNING, () => {}) })
    vi.advanceTimersByTime(1000)
    expect(vi.getTimerCount()).toBe(1)
    again()
    expect(vi.getTimerCount()).toBe(0)
  } finally { machines.close() }
})

test('a watch brings a stale value up to date at once, and a new session keeps the steps on the clock\'s boundaries', () => {
  const time = fakeHost(), run = sessions(time)
  try {
    const first = run.open(cas)
    expect(first.count(RUNNING)).toBe(0)
    vi.advanceTimersByTime(2500)
    // Read before, the value is a step behind; watching it brings it up to date and marks the change.
    expect(first.count(RUNNING)).toBe(0)
    first.watch(RUNNING, () => {})
    expect([first.count(RUNNING), first.stamp(RUNNING)]).toEqual([2, 1])
    // A store refresh's session at 2.5 s: it reads 2, then 3 at 3 s, neither late nor skipping one.
    const next = run.open(cas)
    let heard = 0
    next.watch(RUNNING, () => { heard++ })
    expect(next.count(RUNNING)).toBe(2)
    vi.advanceTimersByTime(499)
    expect(heard).toBe(0)
    vi.advanceTimersByTime(1)
    expect([heard, next.count(RUNNING)]).toEqual([1, 3])
  } finally { run.close() }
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
    expect(run.open(copy).count(RUNNING)).toBe(2)
  } finally { run.close() }
})

test('runs_hidden true: a hidden program keeps running, and restored it shows the count its clock reached', () => {
  const time = host(), run = sessions(time)
  try {
    expect(run.open(cas).count(RUNNING)).toBe(0)
    time.move(2000)
    run.open(withShown(cas, RUNNING, false))
    time.move(3000)
    expect(run.open(cas).count(RUNNING)).toBe(5)
  } finally { run.close() }
})

test('runs_hidden false: a hidden program is paused and never stepped, and restored it resumes on step boundaries moved by the pause', () => {
  const image = runsHidden(false), time = fakeHost(), run = sessions(time)
  try {
    run.open(image)
    vi.advanceTimersByTime(2000)
    expect(run.open(image).count(RUNNING)).toBe(2)
    const hidden = run.open(withShown(image, RUNNING, false))
    let heard = 0
    hidden.watch(RUNNING, () => { heard++ })
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(1300)
    const restored = run.open(image)
    restored.watch(RUNNING, () => { heard++ })
    expect(restored.count(RUNNING)).toBe(2)
    // Paused 1.3 s, its next step is 1 s after the restore, at origin plus the pause plus 3 s.
    vi.advanceTimersByTime(999)
    expect([heard, restored.count(RUNNING)]).toEqual([0, 2])
    vi.advanceTimersByTime(1)
    expect([heard, restored.count(RUNNING)]).toEqual([1, 3])
  } finally { run.close() }
})

test('a program inside a hidden capsule is hidden too: runs_hidden false pauses it while its page is hidden', () => {
  const image = runsHidden(false), time = host(), run = sessions(time)
  try {
    run.open(image)
    time.move(1000)
    run.open(withShown(image, 'cas.pages.showcase', false))
    time.move(4000)
    expect(run.open(image).count(RUNNING)).toBe(1)
  } finally { run.close() }
})

// A timer is timed at its own duration_ms and steps on it while drawn. Its state is the session's own, and the app gives
// a program no start signal, so it only moves once its wiring starts it, and a new session starts it again: unlike a
// cycle, its phase doesn't carry over a store refresh. Here its program's output never gets a value.
test('a timer: timed at its own period, stepped on it while drawn, with no value until something starts it', () => {
  const image = structuredClone(cas), node = `${RUNNING}.count`
  image.capsules[node].declaration.logic = { op: { name: 'timer', duration_ms: 400, repeat: true } }
  expect(timedPrograms(image).get(RUNNING)).toBe(400)
  const time = fakeHost(), { asked, runtime: spied } = counted()
  const machines = startCapsuleMachines(spied, image, 'en-GB', image, {}, time)
  try {
    const stop = machines.watch(RUNNING, () => {})
    // The watch evaluates it at once; then each 400 ms step evaluates it once more, at that step's time.
    const watched = asked.length
    expect(watched).toBeGreaterThan(0)
    vi.advanceTimersByTime(1200)
    expect(asked.slice(watched)).toEqual([[RUNNING, T0 + 400], [RUNNING, T0 + 800], [RUNNING, T0 + 1200]])
    expect(machines.count(RUNNING)).toBeUndefined()
    stop()
  } finally { machines.close() }
})

// Goal 13 (decision effect_handlers_in_cas): a live run hands the host its effects with the capsule whose machine ran, so
// the app can carry them out; a session taken back to the states on screen doesn't hand them again.
test('a pop-out hands the host its open_capsule effect once, and a session taken back to floating hands none', () => {
  const handed = [], again = []
  const first = startCapsuleMachines(runtime, cas, undefined, cas, {}, {
    effects: (effects, capsule) => handed.push(...effects.map(({ action, handler, ports }) => ({ capsule, action, handler, ports }))) })
  try {
    first.draw(NOTES)
    expect(handed).toEqual([])
    first.menuEntry(NOTES, 'pop_out')
    expect(handed).toEqual([{ capsule: NOTES, action: 'open_capsule', handler: 'navigate', ports: { capsule: { state: 'known', value: NOTES } } }])
    const second = startCapsuleMachines(runtime, cas, undefined, cas, first.states(), { effects: effects => again.push(...effects) })
    try {
      second.draw(NOTES)
      expect(second.state(NOTES, 'pop_out')).toBe('floating')
      expect(again).toEqual([])
    } finally { second.close() }
  } finally { first.close() }
})

// Goal 28d: the Tea page's Steep button starts a one-minute script timer; when it comes due the session wakes the tea
// script with no input, exactly on time, and the page changes. The timer is a lasting value the page keeps on the device,
// so a new session (a store refresh, Hide or Restore) and a reload wake on the same due time.
const STEEP = 'cas.pages.tea.steep', POT = 'cas.pages.tea.pot', COUNTDOWN = 'cas.pages.tea.countdown'
const POTS_CHIP = 'cas.pages.tea.pots_chip', BREATH = 'cas.pages.tea.breath', BREW_TIMER = 'cas.pages.tea.brew_script.timer'
const MINUTE = 60_000
// This device's storage, which a reload keeps.
function deviceStorage() {
  const items = new Map()
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)) } }
}
// A page on the device: the values it keeps, its program clocks and how often a wake asked it to draw again.
function page(storage) {
  const lasting = new LastingHost(storage)
  lasting.adopt(undefined)
  const time = fakeHost(), drawn = { count: 0 }
  return { lasting, drawn, host: { ...time, lasting, woke: () => { drawn.count++ } } }
}
const keptDue = lasting => lasting.kept().find(entry => entry.variable === BREW_TIMER)?.value

test('Steep starts a timer that wakes the tea script a minute later, with no input, and the page changes', () => {
  const { lasting, drawn, host } = page(deviceStorage()), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, host)
  try {
    expect(machines.status(POT)).toBe('Put the kettle on, then start the steep.')
    machines.pressed(STEEP)
    expect([machines.status(POT), keptDue(lasting)]).toEqual(['Steeping. Leave it be.', T0 + MINUTE])
    // A second press while it steeps changes nothing: the due time stays where the first press put it.
    vi.advanceTimersByTime(10_000)
    machines.pressed(STEEP)
    expect(keptDue(lasting)).toBe(T0 + MINUTE)
    vi.advanceTimersByTime(MINUTE - 10_001)
    expect([machines.status(POT), drawn.count]).toEqual(['Steeping. Leave it be.', 0])
    vi.advanceTimersByTime(1)
    expect([machines.status(POT), machines.input(POTS_CHIP, 'value'), drawn.count, keptDue(lasting)])
      .toEqual(['Ready. Pour it now.', '1', 1, null])
    expect(machines.scriptFailures).toEqual({})
    expect(vi.getTimerCount()).toBe(0)
  } finally { machines.close() }
})

// Goal 28f: a session opened for another app never starts Tea's script. Tea's button starts nothing there, and the timer
// Tea started on this device doesn't wake it; it waits, kept, for Tea to be opened again.
test("a session for another app hears neither Tea's button nor Tea's timer", () => {
  const storage = deviceStorage(), tea = page(storage)
  const one = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, { ...tea.host, app: 'tea.app' })
  one.pressed(STEEP)
  expect([one.status(POT), keptDue(tea.lasting)]).toEqual(['Steeping. Leave it be.', T0 + MINUTE])
  one.rest(); one.close()
  const shop = page(storage), two = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, { ...shop.host, app: 'shop.app' })
  try {
    vi.advanceTimersByTime(10_000)
    two.pressed(STEEP)
    expect(keptDue(shop.lasting)).toBe(T0 + MINUTE)
    vi.advanceTimersByTime(MINUTE)
    expect([shop.drawn.count, keptDue(shop.lasting), two.scriptFailures]).toEqual([0, T0 + MINUTE, {}])
  } finally { two.close() }
})

// A script with no home is the app's its references reach, as capc's R_APP_REACH has it: Door's script is loose but sets
// Door's count, so it is CAS's and a session for Shopping doesn't hear its button.
test("a loose script tied to one app by what it names isn't heard in another app's session", () => {
  const { lasting, host } = page(deviceStorage())
  const count = () => lasting.kept().find(entry => entry.variable === 'cas.pages.tally.tonight.count')?.value
  const shop = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, { ...host, app: 'shop.app' })
  try { shop.pressed('cas.pages.tally.check_in'); expect(count()).toBeUndefined() } finally { shop.close() }
  const door = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, { ...host, app: 'cas.app' })
  try { door.pressed('cas.pages.tally.check_in'); expect(count()).toBe('1') } finally { door.close() }
})

test('the countdown reads the clock each second while drawn, and the breathing count steps 1 to 4 and back', () => {
  const { host } = page(deviceStorage()), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, host)
  try {
    expect(machines.input(COUNTDOWN, 'left')).toBe(0)
    machines.pressed(STEEP)
    let heard = 0
    const stop = machines.watch(POT, () => { heard++ })
    expect(machines.input(COUNTDOWN, 'left')).toBe(MINUTE)
    vi.advanceTimersByTime(2500)
    expect([machines.input(COUNTDOWN, 'left'), heard]).toEqual([MINUTE - 2000, 2])
    stop()
    const levels = [machines.status(BREATH)], quit = machines.watch(BREATH, () => { levels.push(machines.status(BREATH)) })
    vi.advanceTimersByTime(6000)
    quit()
    expect(levels.map(line => line.at(-1))).toEqual(['3', '4', '3', '2', '1', '2', '3'])
  } finally { machines.close() }
})

test('a timer keeps its phase across a new session and a reload, and one due while closed wakes as the next opens', () => {
  const storage = deviceStorage(), first = page(storage)
  const one = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, first.host)
  one.pressed(STEEP)
  vi.advanceTimersByTime(20_000)
  // A store refresh, Hide or Restore: a new session on the same page, which takes over waking.
  const two = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, first.host)
  one.rest()
  vi.advanceTimersByTime(20_000)
  one.close(); two.close()
  // A reload: a new page reads what this device kept.
  const reloaded = page(storage), three = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, reloaded.host)
  try {
    expect(three.status(POT)).toBe('Steeping. Leave it be.')
    vi.advanceTimersByTime(19_999)
    expect([three.status(POT), first.drawn.count, reloaded.drawn.count]).toEqual(['Steeping. Leave it be.', 0, 0])
    vi.advanceTimersByTime(1)
    expect([three.status(POT), three.input(POTS_CHIP, 'value'), reloaded.drawn.count]).toEqual(['Ready. Pour it now.', '1', 1])
    three.pressed(STEEP)
  } finally { three.close() }
  // Closed for five minutes with a steep running: the next page wakes it once, as it opens.
  vi.setSystemTime(Date.now() + 5 * MINUTE)
  const later = page(storage), four = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, later.host)
  try {
    vi.advanceTimersByTime(0)
    expect([four.status(POT), four.input(POTS_CHIP, 'value'), later.drawn.count]).toEqual(['Ready. Pour it now.', '2', 1])
  } finally { four.close() }
})

test('a session a newer one replaced wakes nothing', () => {
  const { drawn, host } = page(deviceStorage()), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, host)
  try {
    machines.pressed(STEEP)
    machines.rest()
    vi.advanceTimersByTime(2 * MINUTE)
    expect([machines.status(POT), drawn.count, vi.getTimerCount()]).toEqual(['Steeping. Leave it be.', 0, 0])
  } finally { machines.close() }
})

test('a script timer due further off than setTimeout can wait wakes on time, without waking early again and again', () => {
  const image = structuredClone(cas), month = 30 * 24 * 60 * MINUTE
  image.capsules[BREW_TIMER].declaration.logic.op.duration_ms = image.capsules[BREW_TIMER].execution.op.duration_ms = month
  const { lasting, host } = page(deviceStorage()), machines = startCapsuleMachines(runtime, image, 'en-GB', image, {}, host)
  try {
    machines.pressed(STEEP)
    expect(machines.scriptFailures).toEqual({})
    expect(keptDue(lasting)).toBe(T0 + month)
    const waits = vi.spyOn(globalThis, 'setTimeout')
    vi.advanceTimersByTime(1000)
    expect(waits).not.toHaveBeenCalled()
    waits.mockRestore()
    vi.advanceTimersByTime(month - 1001)
    expect(machines.status(POT)).toBe('Steeping. Leave it be.')
    vi.advanceTimersByTime(1)
    expect([machines.status(POT), keptDue(lasting)]).toEqual(['Ready. Pour it now.', null])
  } finally { machines.close() }
})

test('a program\'s own timer is kept on the device, so a new session keeps its phase', () => {
  const image = structuredClone(cas), node = `${RUNNING}.count`
  image.capsules[node].declaration.logic = { op: { name: 'timer', duration_ms: 400, repeat: true } }
  image.capsules[node].execution.op = image.capsules[node].declaration.logic.op
  // Running, next due 400 ms on, as an earlier session left it.
  const storage = deviceStorage()
  storage.setItem('capsuleer.lasting.device:[]', JSON.stringify([{ variable: node, instance: null, value: T0 + 400 }]))
  const { lasting, host } = page(storage), due = () => lasting.kept().find(entry => entry.variable === node)?.value
  const one = startCapsuleMachines(runtime, image, 'en-GB', image, {}, host)
  one.watch(RUNNING, () => {})
  vi.advanceTimersByTime(400)
  expect(due()).toBe(T0 + 800)
  // A store refresh, Hide or Restore: the new session takes the timer where the last one left it.
  const two = startCapsuleMachines(runtime, image, 'en-GB', image, {}, host)
  one.rest(); one.close()
  try {
    two.watch(RUNNING, () => {})
    vi.advanceTimersByTime(399)
    expect(due()).toBe(T0 + 800)
    vi.advanceTimersByTime(1)
    expect(due()).toBe(T0 + 1200)
  } finally { two.close() }
})

// A run made again (a save the store refused because a value moved, src/lasting.ts) is made at the time it first ran,
// with the input it had: a press that reads the clock leaves the same due time, and a timer's wake, which has no input
// and must be due at its recorded time, is made again rather than refused.
test('a script run made again later leaves what it left when it ran, a timer\'s wake included', () => {
  const { lasting, host } = page(deviceStorage()), made = []
  const record = lasting.record.bind(lasting)
  lasting.record = (values, again) => { made.push({ before: lasting.kept(), values, again }); record(values, again) }
  const machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, host)
  try {
    machines.pressed(STEEP)
    vi.advanceTimersByTime(MINUTE)
    expect(machines.status(POT)).toBe('Ready. Pour it now.')
    vi.advanceTimersByTime(5000)
    const [press, wake] = made.filter(run => run.again)
    expect(press.again(press.before)).toEqual(press.values)
    expect(wake.again(wake.before)).toEqual(wake.values)
  } finally { machines.close() }
})

// #608: two pages on one device (two tabs) both on screen wake a script timer once between them. The second to wake it
// finds the device has moved on, and takes what the first left instead of running the script again.
test('two pages on one device wake a script timer once between them', async () => {
  const storage = deviceStorage(), woken = []
  // A script runs as a live run where the session has them (BRN-0130), else through run; either way the wake is counted.
  const counting = name => ({ open(...given) {
    const session = runtime.open(...given), runs = session.live ?? session, run = runs.run
    runs.run = (script, trigger, ...rest) => {
      const done = run(script, trigger, ...rest)
      if (trigger === 'cas.pages.tea.brew_script.done') woken.push(name)
      return done
    }
    return session
  } })
  const a = page(storage), one = startCapsuleMachines(counting('a'), cas, 'en-GB', cas, {}, a.host)
  one.pressed(STEEP)
  // The other tab, opened once the steep began, reads what this device kept.
  const other = new LastingHost(storage), drawn = { count: 0 }
  other.adopt(undefined)
  const two = startCapsuleMachines(counting('b'), cas, 'en-GB', cas, {},
    { now: a.host.now, clocks: new Map(), lasting: other, woke: () => { drawn.count++ } })
  try {
    expect(two.status(POT)).toBe('Steeping. Leave it be.')
    vi.advanceTimersByTime(MINUTE)
    await vi.waitFor(() => expect([a.drawn.count, drawn.count]).toEqual([1, 1]))
    expect(woken).toEqual(['a'])
    expect([two.status(POT), two.input(POTS_CHIP, 'value'), keptDue(other)]).toEqual(['Ready. Pour it now.', '1', null])
    expect([one.status(POT), one.input(POTS_CHIP, 'value')]).toEqual(['Ready. Pour it now.', '1'])
  } finally { one.close(); two.close() }
})

// BRN-0120: Wholesale's roaster probe reads the probe's world variable through a cache. A program with a cache runs on the
// wall clock, stepped each second, so through a gap in the feed (the variable holds none) it shows the last reading,
// marked as the last one, until that is 30 seconds old, then says there is no reading; a new reading shows again.
test('the roaster probe keeps its last reading through a gap in the feed for 30 seconds, then says there is none', () => {
  const PROBE = 'cas.pages.wholesale.probe', READING = `${PROBE}.reading`
  const { lasting, host } = page(deviceStorage()), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, host)
  let revision = 0
  // The probe's feed writes the world value, and the page takes the store's new rows, as a live update does.
  const feed = value => {
    revision++
    lasting.adopt({ address: { store: 'http://store.test', db: 'capsuleer', profile: 'ann' }, revision, rows: [],
      lasting: [{ variable: READING, value, revision }], refresh: async () => undefined })
    machines.retake()
  }
  const stale = 'No reading from the roaster probe in the last 30 seconds. Check the probe.'
  try {
    expect(timedPrograms(cas).get(PROBE)).toBe(1000)
    const stop = machines.watch(PROBE, () => {})
    expect(machines.status(PROBE)).toBe(stale)
    feed('212.5')
    vi.advanceTimersByTime(1000)
    expect(machines.status(PROBE)).toBe('Roaster drum 212.5 °C')
    feed(null)
    vi.advanceTimersByTime(1000)
    expect(machines.status(PROBE)).toBe('Roaster drum 212.5 °C, the last reading: the probe has gone quiet')
    vi.advanceTimersByTime(27_000)
    expect(machines.status(PROBE)).toBe('Roaster drum 212.5 °C, the last reading: the probe has gone quiet')
    vi.advanceTimersByTime(3000)
    expect(machines.status(PROBE)).toBe(stale)
    feed('208')
    vi.advanceTimersByTime(1000)
    expect(machines.status(PROBE)).toBe('Roaster drum 208 °C')
    stop()
  } finally { machines.close() }
})

// BRN-0130: the Gallery's State machine panel. Its machine lives in CAS's logic host, so it starts with the session;
// the panel's buttons reach it through guards on the pressed capsule, its lamp dims on a wait the session wakes on time,
// and Start after Pause resumes the task through a history state. The status line reads the machine's state variable.
test('the Gallery machine starts idle, enters both regions on Start, dims on time and resumes its task through history', () => {
  const { drawn, host } = page(deviceStorage()), machines = startCapsuleMachines(runtime, cas, 'en-GB', cas, {}, host)
  const P = 'cas.pages.showcase.machine', status = () => machines.status(`${P}.state`)
  try {
    expect(status()).toBe('Machine state: idle')
    expect(machines.pressed(`${P}.start`)).toBe(1)
    expect(status()).toBe('Machine state: working.lamp.lit, working.task.draft')
    vi.advanceTimersByTime(3_999)
    expect([status(), drawn.count]).toEqual(['Machine state: working.lamp.lit, working.task.draft', 0])
    vi.advanceTimersByTime(1)
    expect([status(), drawn.count]).toEqual(['Machine state: working.lamp.dim, working.task.draft', 1])
    machines.pressed(`${P}.next`)
    expect(status()).toBe('Machine state: working.lamp.dim, working.task.review')
    machines.pressed(`${P}.pause`)
    expect([status(), vi.getTimerCount()]).toEqual(['Machine state: idle', 0])
    machines.pressed(`${P}.start`)
    expect(status()).toBe('Machine state: working.lamp.lit, working.task.review')
    expect(machines.scriptFailures).toEqual({})
  } finally { machines.close() }
  expect(vi.getTimerCount()).toBe(0)
})
