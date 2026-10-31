// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './src/App'
import { machineBindings, startCapsuleMachines } from './src/capsule-machines'
import { RuntimeRefusal } from './src/runtime'

const cas = JSON.parse(readFileSync('cas-image.json', 'utf8'))
const BAR = 'cas.bar.bottom', TEXT = 'cas.pages.home.text'
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

// A recording host double for wiring/error probes; the spec tests exercise the real WASM engine separately.
function host(image) {
  const current = new Map(), starts = [], events = [], closes = vi.fn()
  let refuse = false
  const session = {
    start(machine, inputs, instance) {
      starts.push([machine, instance])
      if (instance === 'broken') throw Error('start refused')
      const state = image.machines[machine].initial
      current.set(`${machine}:${instance}`, state)
      return { state, failure: null }
    },
    state: (machine, instance) => current.get(`${machine}:${instance}`),
    event(machine, event, inputs, instance) {
      events.push({ machine, event, inputs, instance })
      if (refuse) throw new RuntimeRefusal('R_EVENT', 'probe refusal')
      return { state: session.state(machine, instance), failure: null }
    }, close: closes,
  }
  const open = vi.fn(() => session)
  return { runtime: { open }, open, starts, events, closes, refuse: () => { refuse = true } }
}

test('wiring uses one app session and capsule ids, including a renamed machine and context node', () => {
  const image = structuredClone(cas)
  const old = machineBindings(image).show[BAR], renamed = 'custom.show', context = 'custom.target'
  image.machines[renamed] = structuredClone(image.machines[old])
  image.capsules[context] = structuredClone(image.capsules[`${old}.allowed`])
  image.machines[renamed].nodes = [{ capsule: context }]
  image.capsules[BAR].settings['behaviour.show_machine'] = { policy: 'on', layers: { own: { value: renamed } } }
  const probe = host(image), machines = startCapsuleMachines(probe.runtime, image)
  try {
    expect(probe.open).toHaveBeenCalledTimes(1)
    expect(probe.starts).toContainEqual([renamed, BAR])
    expect(probe.starts.every(([, instance]) => typeof instance === 'string')).toBe(true)
    machines.press(BAR, 'show')
    expect(probe.events.at(-1)).toEqual({ machine: renamed, instance: BAR, event: 'gesture.press', inputs: { [context]: { out: true } } })
    machines.longPress(TEXT)
    expect(probe.events.at(-1)).toMatchObject({ instance: TEXT, event: 'gesture.long_press' })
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
    expect(machines.errors[BAR]).toBeTruthy()
    expect(machines.errors[TEXT]).toContain('exactly')
    expect(probe.starts).not.toContainEqual([pop, TEXT])
    expect(() => machines.press(BAR, 'show')).toThrow()
  } finally { machines.close() }
  const valid = structuredClone(cas)
  valid.capsules.broken = structuredClone(valid.capsules[TEXT])
  const other = host(valid), running = startCapsuleMachines(other.runtime, valid)
  try {
    expect(Object.keys(running.errors)).toEqual(['broken'])
    expect(running.state(TEXT, 'pop_out')).toBe('docked')
  } finally { running.close() }
})

test('an expected machine-start refusal renders a local alert without a browser error event', () => {
  const reported = vi.fn(), logging = vi.spyOn(console, 'error').mockImplementation(() => {})
  window.addEventListener('error', reported)
  const runtime = { ready: true, hasBindings: true, has: id => id === BAR, isOpen: () => false, setOpen: vi.fn(),
    errorFor: id => id === BAR ? 'The show machine could not start.' : undefined,
    hasPopOut: () => false, popOut: () => undefined, floating: () => false, press: vi.fn(), longPress: vi.fn() }
  try {
    const { container } = render(createElement(ImageView, { image: cas, barRuntime: runtime }))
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

function view() {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  vi.useFakeTimers()
  const press = vi.fn(), longPress = vi.fn()
  const runtime = { ready: true, hasBindings: true, has: () => false, isOpen: () => false, setOpen: vi.fn(),
    errorFor: () => undefined, hasPopOut: id => id === TEXT, popOut: () => undefined, floating: () => false, press, longPress }
  const result = render(createElement(ImageView, { image: cas, barRuntime: runtime }))
  const capsule = result.container.querySelector(`[data-capsule-id="${TEXT}"]`)
  const down = (target = capsule) => fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
  return { ...result, capsule, down, press, longPress }
}

test('a held press is emitted once and its release click is consumed; keyboard and a later press still work', () => {
  const { capsule, down, press, longPress } = view()
  down()
  act(() => vi.advanceTimersByTime(900))
  expect(longPress).toHaveBeenCalledExactlyOnceWith(TEXT)
  fireEvent.pointerUp(capsule, { pointerId: 1 })
  fireEvent.click(capsule)
  expect(press).not.toHaveBeenCalled()
  fireEvent.click(capsule)
  fireEvent.keyDown(capsule, { key: 'Enter' })
  fireEvent.keyDown(capsule, { key: ' ' })
  expect(press.mock.calls).toEqual([[TEXT], [TEXT], [TEXT]])
})

test('movement, cancel, leaving, blur, keymap dispatch and unmount cancel a hold; native controls own their press', () => {
  const { capsule, down, longPress, press, unmount } = view()
  for (const cancel of [
    () => fireEvent.pointerMove(capsule, { pointerId: 1, clientX: 11, clientY: 10 }),
    () => fireEvent.pointerCancel(capsule), () => fireEvent.pointerLeave(capsule),
    () => fireEvent(window, new Event('blur')),
    () => fireEvent(capsule, new CustomEvent('capsule-dispatch', { bubbles: true })),
  ]) {
    down(); cancel(); act(() => vi.advanceTimersByTime(900))
  }
  const button = document.createElement('button')
  capsule.append(button)
  down(button); act(() => vi.advanceTimersByTime(900)); fireEvent.click(button)
  expect(press).not.toHaveBeenCalled()
  down(); unmount(); act(() => vi.advanceTimersByTime(900))
  expect(longPress).not.toHaveBeenCalled()
})

test('floating is visible in the capsule marker and accessible name, then both return to the docked presentation', () => {
  let floating = false
  const runtime = { ready: true, hasBindings: true, has: () => false, isOpen: () => false, setOpen: vi.fn(),
    errorFor: () => undefined, hasPopOut: () => false, popOut: id => id === TEXT ? (floating ? 'floating' : 'docked') : undefined,
    floating: id => id === TEXT && floating, press: vi.fn(), longPress: vi.fn() }
  const element = () => createElement(ImageView, { image: cas, barRuntime: { ...runtime } })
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
