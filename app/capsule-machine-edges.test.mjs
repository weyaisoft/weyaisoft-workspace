// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './src/App'
import { machineBindings, startCapsuleMachines } from './src/capsule-machines'
import { RuntimeRefusal } from './src/runtime'
import * as runtimeModule from './src/runtime'
import { useBarRuntime } from './src/bar-runtime'
import { setFixed } from './src/fixtures/compiled'
import { setting } from './src/image'

const cas = JSON.parse(readFileSync('cas-image.json', 'utf8'))
const BAR = 'cas.bar.bottom', TEXT = 'cas.pages.home.text'
// Issue #659 hid the bottom bar and Home's text from CAS; the tests that draw CAS use them as fixtures, so this copy
// draws them again, as App.test.tsx's does.
const shown = structuredClone(cas)
for (const id of [BAR, TEXT]) shown.capsules[id].settings['placement.shown'].layers.own.value = true
const MACHINE_SETTINGS = ['behaviour.show_machine', 'behaviour.pop_out_machine', 'behaviour.drag_machine', 'behaviour.layout_machine']
// BRN-0130: a machine that lives in the app and that no capsule's machine setting names is the app's own. It starts with
// the session, as its default instance (no id), whether or not a capsule is drawn.
function appRun(image) {
  const named = new Set(Object.values(image.capsules).flatMap(capsule => MACHINE_SETTINGS.map(name => setting(capsule, name))))
  return Object.keys(image.machines).filter(id => image.capsules[id]?.home !== undefined && !named.has(id))
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

// A recording host double for wiring/error probes; the spec tests exercise the real WASM engine separately.
function host(image, failures = []) {
  const current = new Map(), starts = [], events = [], closes = vi.fn()
  let refuse = false
  const session = {
    start(machine, inputs, instance) {
      starts.push([machine, instance])
      if (instance === 'broken' || failures.includes(machine)) throw Error(`${machine}: start refused`)
      const state = image.machines[machine].initial
      current.set(`${machine}:${instance}`, state)
      return { state, failure: null }
    },
    snapshot: vi.fn(() => {
      const machines = {}
      for (const [key, state] of current) {
        const [machine, instance] = key.split(':')
        ;(machines[machine] ??= { instances: {} }).instances[instance] = { state }
      }
      return machines
    }),
    state: (machine, instance) => session.snapshot()[machine]?.instances[instance]?.state,
    event(machine, event, inputs, instance) {
      events.push({ machine, event, inputs, instance })
      if (refuse) throw new RuntimeRefusal('R_EVENT', 'probe refusal')
      return { state: current.get(`${machine}:${instance}`), failure: null }
    }, close: closes,
  }
  const open = vi.fn(() => session)
  return { runtime: { open }, open, starts, events, closes, inspect: session.snapshot, refuse: () => { refuse = true } }
}

for (const failed of ['show', 'pop_out']) test(`a failed ${failed} machine leaves the other kind usable on the same capsule`, () => {
  const bindings = machineBindings(cas), other = failed === 'show' ? 'pop_out' : 'show'
  const machine = (kind) => (kind === 'show' ? bindings.show : bindings.popOut)[BAR]
  const probe = host(cas, [machine(failed)]), machines = startCapsuleMachines(probe.runtime, cas)
  try {
    machines.draw?.(BAR)
    expect(() => machines.press(BAR, failed)).toThrow('start refused')
    expect(() => machines.press(BAR, other)).not.toThrow()
    expect(machines.errors[BAR][failed]).toContain(machine(failed))
    expect(machines.errors[BAR][other]).toBeUndefined()
    expect(probe.events.at(-1)).toMatchObject({ machine: machine(other), instance: BAR })
  } finally { machines.close() }
})

function connected(image, probe) {
  vi.spyOn(runtimeModule, 'loadRuntime').mockResolvedValue(probe.runtime)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
  function Connected() {
    const machines = useBarRuntime(image, 'en-GB')
    return machines.ready ? createElement(ImageView, { image, barRuntime: machines }) : null
  }
  return createElement(Connected)
}

test('both startup errors remain visible on a capsule bound to both kinds', async () => {
  const bindings = machineBindings(cas), failures = [bindings.show[BAR], bindings.popOut[BAR]]
  const probe = host(shown, failures)
  let result
  await act(async () => { result = render(connected(shown, probe)) })
  const bar = result.container.querySelector(`[data-capsule-id="${BAR}"]`)
  for (const machine of failures) expect(bar.textContent).toContain(`${machine}: start refused`)
})

test('CAS starts only drawn capsules once, retains instances on redraw, and inspects once per event', async () => {
  const probe = host(shown)
  expect(probe.starts).toEqual([])
  let result
  await act(async () => { result = render(connected(shown, probe)) })
  const drawn = [...new Set([...result.container.querySelectorAll('[data-capsule-id], [data-zone-for]')]
    .map(element => element.dataset.capsuleId ?? element.dataset.zoneFor))]
  const bindings = machineBindings(cas)
  const expected = drawn.flatMap(id => [bindings.show[id], bindings.popOut[id]].filter(Boolean).map(machine => [machine, id]))
  for (const id of appRun(cas)) expected.push([id, undefined])
  expect(expected.some(([, instance]) => instance === undefined), 'the CAS image has an app-run machine').toBe(true)
  expect([...probe.starts].sort()).toEqual(expected.sort())
  expect(probe.starts.filter(([, id]) => id !== undefined).every(([, id]) => !['logic_node', 'logic_graph'].includes(cas.capsules[id].renderer))).toBe(true)
  const count = probe.starts.length
  probe.inspect.mockClear()
  // Ticket 2529: the pop-out machine's event comes from the capsule menu's Pop out entry, not a click.
  fireEvent.contextMenu(result.container.querySelector(`[data-capsule-id="${TEXT}"]`), { clientX: 10, clientY: 10 })
  const entry = [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Pop out')
  expect(entry, 'the menu offers Pop out on a docked pop-out capsule').toBeDefined()
  await act(async () => { fireEvent.click(entry) })
  expect(probe.inspect).toHaveBeenCalledTimes(1)
  expect(probe.starts).toHaveLength(count)
  fireEvent.click(result.container.querySelector('[data-capsule-id="cas.navigation.settings"]'))
  const expanded = probe.starts.length
  expect(expanded).toBeGreaterThan(count)
  fireEvent.click(result.container.querySelector('[data-capsule-id="cas.navigation.home"]'))
  expect(probe.starts).toHaveLength(expanded)
  expect(new Set(probe.starts.map(pair => pair.join(':'))).size).toBe(expanded)
})

test('a bar drawn only as an edge opener starts its machine and exposes a startup error immediately', async () => {
  const image = structuredClone(shown)
  setFixed(image.capsules[BAR], 'behaviour.closed', 'hidden')
  const machine = machineBindings(image).show[BAR], probe = host(image, [machine])
  let result
  await act(async () => { result = render(connected(image, probe)) })
  expect(probe.starts).toContainEqual([machine, BAR])
  expect(result.container.querySelector(`[data-capsule-id="${BAR}"] [role="alert"]`).textContent).toContain('start refused')
})

test('wiring uses one app session and capsule ids, including a renamed machine and context node', () => {
  const image = structuredClone(cas)
  const old = machineBindings(image).show[BAR], renamed = 'custom.show', context = 'custom.target'
  image.machines[renamed] = structuredClone(image.machines[old])
  image.capsules[context] = structuredClone(image.capsules[`${old}.allowed`])
  image.machines[renamed].nodes = [{ capsule: context }]
  image.capsules[BAR].settings['behaviour.show_machine'] = { policy: 'on', layers: { own: { value: renamed } } }
  const probe = host(image), machines = startCapsuleMachines(probe.runtime, image)
  try {
    for (const id of [BAR, TEXT]) machines.draw(id)
    expect(probe.open).toHaveBeenCalledTimes(1)
    expect(probe.starts).toContainEqual([renamed, BAR])
    // A capsule's machine runs as an instance named by its capsule id; only the app's own machines have none.
    const own = appRun(image)
    expect(probe.starts.filter(([machine]) => !own.includes(machine)).every(([, instance]) => typeof instance === 'string')).toBe(true)
    machines.press(BAR, 'show')
    expect(probe.events.at(-1)).toEqual({ machine: renamed, instance: BAR, event: 'gesture.press', inputs: { [context]: { out: true } } })
    // Ticket 2529: the menu's Pop out is the pop-out machine's event, not a long press.
    machines.menuEntry(TEXT, 'pop_out')
    expect(probe.events.at(-1)).toMatchObject({ instance: TEXT, event: 'menu.pop_out' })
    const pop = machineBindings(image).popOut[TEXT]
    expect(probe.events.at(-1).inputs).toEqual({ [`${pop}.allowed`]: { out: true }, [`${pop}.open`]: { capsule: TEXT } })
    probe.refuse()
    const before = machines.states()
    expect(() => machines.press(TEXT, 'pop_out')).toThrow(RuntimeRefusal)
    expect(machines.states()).toEqual(before)
    expect(machines.errors).toEqual({})
  } finally { machines.close() }
  expect(probe.closes).toHaveBeenCalledTimes(1)
})

test('a start refusal is contained; exact contract checks reject extra states and disabled machine settings', () => {
  const image = structuredClone(cas)
  image.capsules.broken = structuredClone(image.capsules[TEXT])
  image.capsules[BAR].settings['behaviour.show_machine'] = { policy: 'off' }
  const pop = machineBindings(image).popOut[TEXT]
  image.machines[pop].states.extra = { entry: [], exit: [] }
  const probe = host(image), machines = startCapsuleMachines(probe.runtime, image)
  try {
    for (const id of [BAR, TEXT, 'broken']) machines.draw(id)
    expect(machines.errors[BAR]).toBeTruthy()
    expect(machines.errors[TEXT].pop_out).toContain('exactly')
    expect(probe.starts).not.toContainEqual([pop, TEXT])
    expect(() => machines.press(BAR, 'show')).toThrow()
  } finally { machines.close() }
  const valid = structuredClone(cas)
  valid.capsules.broken = structuredClone(valid.capsules[TEXT])
  const other = host(valid), running = startCapsuleMachines(other.runtime, valid)
  try {
    for (const id of [TEXT, 'broken']) running.draw(id)
    expect(Object.keys(running.errors)).toEqual(['broken'])
    expect(running.state(TEXT, 'pop_out')).toBe('docked')
  } finally { running.close() }
})

test('an expected machine-start refusal renders a local alert without a browser error event', () => {
  const reported = vi.fn(), logging = vi.spyOn(console, 'error').mockImplementation(() => {})
  window.addEventListener('error', reported)
  const runtime = { ready: true, hasBindings: true, has: id => id === BAR, isOpen: () => false, setOpen: vi.fn(),
    errorFor: id => id === BAR ? 'The show machine could not start.' : undefined,
    hasPopOut: () => false, popOut: () => undefined, floating: () => false, menuEntry: vi.fn() }
  try {
    const { container } = render(createElement(ImageView, { image: shown, barRuntime: runtime }))
    const alerts = container.querySelectorAll('[role="alert"]')
    expect(alerts).toHaveLength(1)
    expect(alerts[0].closest('[data-capsule-id]').getAttribute('data-capsule-id')).toBe(BAR)
    expect(alerts[0].textContent).toBe('The show machine could not start.')
    expect(reported).not.toHaveBeenCalled()
  } finally { window.removeEventListener('error', reported); logging.mockRestore() }
})

class TestPointerEvent extends MouseEvent {
  constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId ?? 1 }
}

// Ticket 2529 (REQ-0032): a held press on any capsule opens its menu at the pointer, the open_menu a keymap raises, and
// no longer reaches the pop-out machine (its menu's Pop out and Dock do).
function view() {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  vi.useFakeTimers()
  const menuEntry = vi.fn(), opened = []
  const runtime = { ready: true, hasBindings: true, has: () => false, isOpen: () => false, setOpen: vi.fn(),
    errorFor: () => undefined, hasPopOut: id => id === TEXT, popOut: () => undefined, floating: () => false, menuEntry }
  const result = render(createElement(ImageView, { image: shown, barRuntime: runtime }))
  result.container.addEventListener('capsule-dispatch', event => {
    if (event.detail?.target?.action === 'open_menu') opened.push(event.detail)
  })
  const capsule = result.container.querySelector(`[data-capsule-id="${TEXT}"]`)
  const down = (target = capsule) => fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
  return { ...result, capsule, down, menuEntry, opened }
}

test('a held press opens the capsule\'s menu once, at the pointer, and its release click is consumed; a later click is not', () => {
  const { capsule, down, menuEntry, opened } = view()
  down()
  act(() => vi.advanceTimersByTime(900))
  expect(opened).toEqual([expect.objectContaining({ capsule: TEXT, target: { kind: 'action', action: 'open_menu', capsule: TEXT },
    pointer: { x: 10, y: 10 } })])
  expect(document.querySelector('[role="menu"]'), 'the menu is open').not.toBeNull()
  fireEvent.pointerUp(capsule, { pointerId: 1 })
  expect(fireEvent.click(capsule), 'the release click is consumed').toBe(false)
  expect(fireEvent.click(capsule), 'a later click is not').toBe(true)
  expect(opened).toHaveLength(1)
  expect(menuEntry, 'the press reaches no machine').not.toHaveBeenCalled()
})

test('small pointer moves within the capsule keep a long press alive', () => {
  const { capsule, down, opened } = view()
  down()
  fireEvent.pointerMove(capsule, { pointerId: 1, clientX: 11, clientY: 10 })
  act(() => vi.advanceTimersByTime(900))
  expect(opened).toHaveLength(1)
})

test('another pointer, cancel, leaving, blur, keymap dispatch and unmount cancel a hold; native controls own their press', () => {
  const { capsule, down, opened, menuEntry, unmount } = view()
  for (const cancel of [
    () => fireEvent.pointerMove(capsule, { pointerId: 2, clientX: 11, clientY: 10 }),
    () => fireEvent.pointerCancel(capsule), () => fireEvent.pointerLeave(capsule),
    () => fireEvent(window, new Event('blur')),
    () => fireEvent(capsule, new CustomEvent('capsule-dispatch', { bubbles: true })),
  ]) {
    down(); cancel(); act(() => vi.advanceTimersByTime(900))
  }
  const button = document.createElement('button')
  capsule.append(button)
  down(button); act(() => vi.advanceTimersByTime(900)); fireEvent.click(button)
  expect(opened).toEqual([])
  down(); unmount(); act(() => vi.advanceTimersByTime(900))
  expect(opened).toEqual([])
  expect(menuEntry).not.toHaveBeenCalled()
})

test('floating is visible in the capsule marker and accessible name, then both return to the docked presentation', () => {
  let floating = false
  const runtime = { ready: true, hasBindings: true, has: () => false, isOpen: () => false, setOpen: vi.fn(),
    errorFor: () => undefined, hasPopOut: () => false, popOut: id => id === TEXT ? (floating ? 'floating' : 'docked') : undefined,
    floating: id => id === TEXT && floating, menuEntry: vi.fn() }
  const element = () => createElement(ImageView, { image: shown, barRuntime: { ...runtime } })
  const result = render(element())
  const capsule = () => result.container.querySelector(`[data-capsule-id="${TEXT}"]`)
  const label = capsule().getAttribute('aria-label')
  expect(capsule().querySelector('[data-pop-out-marker]')).toBeNull()
  floating = true; result.rerender(element())
  expect(capsule().querySelector('[data-pop-out-marker]').textContent).toContain('Floating')
  expect(capsule().getAttribute('aria-label')).toBe(`${label} (Floating)`)
  floating = false; result.rerender(element())
  expect(capsule().querySelector('[data-pop-out-marker]')).toBeNull()
  expect(capsule().getAttribute('aria-label')).toBe(label)
})
