// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 REQ-0030 REQ-0032 ARC-0012 ARC-0015 IMP-0017 TST-0016
// Ticket 1693 spec: these assertions must fail until placement and machine floats share real layout.
// Expected on the base: D1 rejects float (or has no positioned style); D2 keeps the marker in normal flow;
// D3 has no clamped coordinates/width, including after resize; D4 gives the floats equal stack levels;
// D5 omits the payload after the placement error; D7 resolves stored values but never applies them to layout.
// The browser tests check actual rectangles, overlap, tab order and hit-testing; jsdom cannot establish those.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { placement, setting, type AppImage } from './image'
import type { BarRuntime } from './bar-runtime'
import { withStoredValues } from './store'
import { PROFILE, stored } from './fixtures/store'
import { FLOAT, ROOT, floatingImage, floatingRegistry } from './fixtures/floating'
import { setFixed } from './fixtures/compiled'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'

beforeEach(() => { vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440); vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const fixture = (target = 'float', values: Record<string, unknown> = {}) => floatingImage(cas as AppImage, target, values)
function draw(image = fixture(), barRuntime?: BarRuntime) {
  const props = { image, appId: ROOT, registry: floatingRegistry, barRuntime }
  const view = render(<ImageView {...props} />)
  return { ...view, at: (id = FLOAT) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!, props }
}
function floating(element: HTMLElement, x = 120, y = 100, width = 320) {
  const style = getComputedStyle(element)
  expect(['absolute', 'fixed']).toContain(style.position)
  expect(parseFloat(style.left)).toBe(x); expect(parseFloat(style.top)).toBe(y)
  expect(parseFloat(style.width)).toBe(width)
}

test('D1 target float is accepted and renders its entire subtree out of flow', () => {
  const image = fixture()
  expect(() => placement(image.capsules[FLOAT])).not.toThrow()
  const { at } = draw(image)
  expect(screen.queryByRole('alert')).toBeNull()
  floating(at())
  expect(at().contains(at('float.payload'))).toBe(true)
  expect(screen.getByRole('img', { name: 'Floating sample' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Floating action' })).toBeTruthy()
})

test('D1 catalogue defaults supply float width and coordinates when no own values exist', () => {
  const image = fixture()
  for (const key of ['placement.float_x', 'placement.float_y', 'placement.float_width', 'placement.float_layer']) delete image.capsules[FLOAT].settings[key]
  floating(draw(image).at(), 0, 0, 380)
})

test('D2 machine floating uses the target float geometry and docks back without losing its subtree', () => {
  const image = fixture('home')
  const runtime: BarRuntime = { ready: true, hasBindings: true, has: () => false, draw: () => {}, isOpen: () => true,
    setOpen: () => {}, errorFor: () => undefined, popOut: id => id === FLOAT ? 'floating' : undefined,
    floating: id => id === FLOAT, hasPopOut: id => id === FLOAT, menuEntry: () => {}, ...machineStub() }
  const view = draw(image, runtime)
  expect(view.at().dataset.popOut).toBe('floating')
  expect(view.at().querySelector('[data-pop-out-marker]')).not.toBeNull()
  floating(view.at())
  view.rerender(<ImageView {...view.props} image={fixture('float')} />)
  floating(view.at())
  expect(view.container.querySelectorAll(`[data-capsule-id="${FLOAT}"]`)).toHaveLength(1)
  expect(view.container.querySelectorAll('[data-capsule-id="float.payload"]')).toHaveLength(1)
  view.rerender(<ImageView {...view.props} barRuntime={{ ...runtime, floating: () => false, popOut: () => 'docked' }} />)
  expect(['fixed', 'absolute']).not.toContain(getComputedStyle(view.at()).position)
  expect(view.at().parentElement?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')).toBe('float.home')
  expect(view.at().contains(view.at('float.payload'))).toBe(true)
  expect(view.at().querySelector('[data-pop-out-marker]')).toBeNull()
})

test.each([1440, 375])('D3 clamps oversized width and far coordinates at %ipx without changing stored values', width => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
  const image = fixture('float', { 'placement.float_x': 10000, 'placement.float_y': 10000, 'placement.float_width': 2000 })
  const original = structuredClone(image)
  const { at } = draw(image)
  const style = getComputedStyle(at())
  expect(['absolute', 'fixed']).toContain(style.position)
  expect(parseFloat(style.width)).toBeLessThanOrEqual(width)
  expect(parseFloat(style.left)).toBeGreaterThanOrEqual(0)
  expect(parseFloat(style.left) + parseFloat(style.width)).toBeLessThanOrEqual(width)
  expect(parseFloat(style.top)).toBeLessThan(900)
  expect(image).toEqual(original)
})

test.each([
  ['on_top before float_layer', { 'layout.on_top': true, 'placement.float_layer': 1 }, { 'placement.float_layer': 99 }],
  ['float_layer before layout.layer', { 'placement.float_layer': 6, 'layout.layer': 1 }, { 'placement.float_layer': 5, 'layout.layer': 99 }],
  ['layout.layer before current order', { 'layout.layer': 9, 'placement.order': 1 }, { 'layout.layer': 1, 'placement.order': 9 }],
  ['current order breaks equal layer ties', { 'placement.order': 9 }, { 'placement.order': 1 }],
] as const)('D4 stacking: %s', (_, higher, lower) => {
  const image = fixture('float', higher)
  const other = structuredClone(image.capsules[FLOAT])
  other.declaration.id = 'float.other'; other.text = { title_key: 'float.other.title' }
  image.capsules['float.other'] = other; image.text['en-GB']['float.other.title'] = { text: 'Other float' }
  for (const [key, value] of Object.entries(lower)) setFixed(other, key, value)
  // Clear the higher capsule's settings from the clone before comparing independent priorities.
  for (const key of Object.keys(higher)) if (!(key in lower)) setFixed(other, key, key === 'layout.on_top' ? false : key === 'placement.order' ? 2 : 1)
  const { at } = draw(image)
  const layer = (id: string) => Number(getComputedStyle(at(id)).zIndex || 0)
  expect(layer(FLOAT)).toBeGreaterThan(layer('float.other'))
  expect(layer('float.other')).toBeGreaterThan(layer('float.before'))
})

test('D5 the box map lists a floating capsule and its descendants at their measured location', () => {
  const { at } = draw()
  expect(at('float.payload')).not.toBeNull()
  vi.spyOn(at(), 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 164, 320, 120))
  expect(window.capsuleBoxes?.().find(box => box.id === FLOAT)?.box).toEqual({ x: 120, y: 164, width: 320, height: 120 })
  expect(window.capsuleBoxes?.().some(box => box.id === 'float.payload')).toBe(true)
})

test.each(['placement.float_x', 'placement.float_y', 'placement.float_width'])('D7 stored shared and personal %s reach drawing after reload', key => {
  const image = fixture('home') // isolate settings consumption from float-target parsing
  const values = [stored(FLOAT, key, 'shared', key.endsWith('width') ? 420 : 40),
    stored(FLOAT, key, 'personal', key.endsWith('width') ? 460 : 60)]
  const load = (personal = true) => withStoredValues(image, personal ? values : values.slice(0, 1), PROFILE)
  const runtime: BarRuntime = { ready: true, hasBindings: true, has: () => false, draw: () => {}, isOpen: () => true,
    setOpen: () => {}, errorFor: () => undefined, popOut: () => 'floating', floating: id => id === FLOAT,
    hasPopOut: () => false, menuEntry: () => {}, ...machineStub() }
  const shared = draw(load(false).image, runtime)
  floating(shared.at(), key.endsWith('_x') ? 40 : 120, key.endsWith('_y') ? 40 : 100, key.endsWith('width') ? 420 : 320)
  shared.unmount()
  const applied = load()
  expect(applied.errors).toEqual([])
  expect(setting(applied.image.capsules[FLOAT], key)).toBe(key.endsWith('width') ? 460 : 60)
  const view = draw(applied.image, runtime)
  floating(view.at(), key.endsWith('_x') ? 60 : 120, key.endsWith('_y') ? 60 : 100, key.endsWith('width') ? 460 : 320)
  view.unmount()
  floating(draw(load().image, runtime).at(), key.endsWith('_x') ? 60 : 120, key.endsWith('_y') ? 60 : 100, key.endsWith('width') ? 460 : 320)
})

test('D7 stored shared and personal float_layer change stacking after reload', () => {
  const image = fixture('float')
  const other = structuredClone(image.capsules[FLOAT])
  other.declaration.id = 'float.other'; other.text = { title_key: 'float.other.title' }
  setFixed(other, 'placement.float_layer', 50)
  image.capsules['float.other'] = other; image.text['en-GB']['float.other.title'] = { text: 'Other' }
  const shared = stored(FLOAT, 'placement.float_layer', 'shared', 40)
  const personal = stored(FLOAT, 'placement.float_layer', 'personal', 60)
  for (const values of [[shared], [shared, personal], [shared, personal]]) {
    const applied = withStoredValues(image, values, PROFILE)
    expect(applied.errors).toEqual([])
    const view = draw(applied.image)
    const layers = [FLOAT, 'float.other'].map(id => Number(getComputedStyle(view.at(id)).zIndex || 0))
    expect(Math.sign(layers[0] - layers[1])).toBe(values.length === 1 ? -1 : 1)
    view.unmount()
  }
})

test('D3 resizing the viewport reclamps and widening restores the requested width', () => {
  const image = fixture('home', { 'placement.float_width': 1200 })
  const view = draw(image, { ready: true, hasBindings: true, has: () => false, draw: () => {}, isOpen: () => true, setOpen: () => {},
    errorFor: () => undefined, popOut: () => 'floating', floating: id => id === FLOAT, hasPopOut: () => false, menuEntry: () => {}, ...machineStub() })
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(375)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(parseFloat(getComputedStyle(view.at()).width)).toBeLessThanOrEqual(375)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(parseFloat(getComputedStyle(view.at()).width)).toBe(1200)
  expect(setting(image.capsules[FLOAT], 'placement.float_width')).toBe(1200)
})

// Round 2 (task 1800). A runtime whose pop-out machine floats the given capsules.
const floats = (...ids: string[]): BarRuntime => ({ ready: true, hasBindings: true, has: () => false, draw: () => {}, isOpen: () => true,
  setOpen: () => {}, errorFor: () => undefined, popOut: id => ids.includes(id) ? 'floating' : 'docked', floating: id => ids.includes(id),
  hasPopOut: () => true, menuEntry: () => {}, ...machineStub() })

test('floating and docking the only bar keeps the page, its controls and keyboard focus (task 1800 finding 1)', () => {
  const view = draw(fixture('home'), floats())
  // Keyboard focus rests on capsules (keys.ts moves it from a docked capsule's control to the capsule itself).
  const page = view.at('float.home'), focused = view.at('float.payload')
  const action = screen.getByRole('button', { name: 'Floating action' })
  act(() => focused.focus())
  expect(document.activeElement).toBe(focused)
  for (const runtime of [floats('float.header'), floats()]) {
    view.rerender(<ImageView {...view.props} barRuntime={runtime} />)
    expect(view.at('float.home'), 'the page is not remounted').toBe(page)
    expect(view.at('float.payload')).toBe(focused)
    expect(action.isConnected).toBe(true)
    expect(document.activeElement, `focus is on ${document.activeElement?.getAttribute('data-capsule-id') ?? document.activeElement?.tagName}`).toBe(focused)
  }
})

// A second page, placed to float or floated by its machine, while the first page stays the selected one.
function withSecondPage(target: string) {
  const image = fixture('home')
  const second = structuredClone(image.capsules['float.home'])
  second.declaration = { ...second.declaration, id: 'float.second' }
  second.text = { title_key: 'float.second.title' }
  second.settings = {}
  for (const [key, value] of Object.entries({ 'placement.target': target, 'placement.float_x': 40, 'placement.float_y': 300,
    'placement.float_width': 240, 'behaviour.pop_out': true })) setFixed(second, key, value)
  image.capsules['float.second'] = second
  image.text['en-GB']['float.second.title'] = { ...image.text['en-GB']['float.home.title'], text: 'float.second' }
  return image
}

test.each(['target', 'machine'] as const)('a page floated by its %s draws while another page is selected (task 1800 finding 2)', kind => {
  const view = draw(withSecondPage(kind === 'target' ? 'float' : 'home'), kind === 'machine' ? floats('float.second') : floats())
  expect(view.at('float.home'), 'the selected page still draws').not.toBeNull()
  expect(view.at('float.second'), 'the floating page draws too').not.toBeNull()
  floating(view.at('float.second'), 40, 300, 240)
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test.each(['target', 'machine'] as const)('float origin uses the content host when the last bar floats by %s (task 1811 finding 1)', kind => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const main = this.classList.contains('frame-main'), host = this.classList.contains('host-contents')
    const x = main ? (this.parentElement?.classList.contains('frame-undocked') ? 0 : 48) : host ? 24 : 0
    const y = main ? (this.parentElement?.classList.contains('frame-undocked') ? 0 : 120) : host ? 32 : 0
    return { x, y, left: x, top: y, right: x + 600, bottom: y + 400, width: 600, height: 400, toJSON() {} }
  })
  const image = fixture('float', { 'placement.float_x': 0, 'placement.float_y': 0, 'placement.float_width': 200 })
  if (kind === 'target') setFixed(image.capsules['float.header'], 'placement.target', 'float')
  const view = draw(image, kind === 'machine' ? floats('float.header') : floats())
  // jsdom has no ResizeObserver; measure after the app root's ref has been installed.
  act(() => window.dispatchEvent(new Event('resize')))
  floating(view.at(), 24, 32, 200)
  if (kind === 'machine') {
    for (const [runtime, x, y] of [[floats(), 48, 120], [floats('float.header'), 24, 32]] as const) {
      view.rerender(<ImageView {...view.props} barRuntime={runtime} />)
      act(() => window.dispatchEvent(new Event('resize')))
      floating(view.at(), x, y, 200)
    }
  }
})
