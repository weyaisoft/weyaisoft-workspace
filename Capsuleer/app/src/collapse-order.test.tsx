// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// Ticket 2259 spec: when a one-row host (a toolbar or filters row) runs out of room, its children give way to their
// icon form in their resolved layout.collapse_order, ties broken by the later capsule id first, until the row fits or
// every child that can take icon form has; as the host widens they come back in reverse order, and the decision for one
// width is stable. The contract these tests read, all through ImageView and App as a person meets them:
// - The app draws a child's form on its own element ([data-capsule-id]'s data-form, as placement.display and the
//   frame's forms already do), so "gives way" is data-form="icon" and "comes back" is its own form again.
// - jsdom has no layout, so the test lays the drawn boxes out: a toolbar or filters host wraps its children when one
//   would pass the host's width, every other host stacks them, and a child is 200 px wide unless it is drawn as an
//   icon, which is 40 px (style.css draws the icon form at 40 px). getBoundingClientRect, getClientRects, the
//   offset/client size and scrollWidth readers and a driven ResizeObserver all report that layout, so an implementation
//   may measure any of them; a window resize event and an observer callback ask it to measure again.
// - A capsule whose type has no icon form (a setting_field's forms are control, inline, full and toolbar) stays as it is.
// - Shared and personal values saved through the store draw the same way; a value outside 0-99 or not a whole number is
//   refused on the capsule that names it and the next layer's value decides. A live update redraws the row with no
//   reload and saves nothing.
// - An icon keeps the capsule's id tag, focus stop, accessible name, menu, Help and box in the box map.
// Expected red on the base commit: the app reads no collapse order and has no collapse state, so no child is ever drawn
// as an icon (data-form is full at every width) and the refusals are unknown-setting errors from the store.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { AppImage, Capsule } from './image'
import { schemaDigests } from './schema-digest'
import { setFixed } from './fixtures/compiled'
import { live } from './fixtures/live-connection'
import { fakeStore, stored, storeQuery, type FakeStore, type ValueDocument } from './fixtures/store'
import demo from '../demo-image.json'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false, has: () => false, draw() {},
  isOpen: () => false, setOpen() {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false,
  hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const ORDER = 'layout.collapse_order'
const TITLES: Record<string, string> = { app: 'Workspace', dest: 'Destination', alpha: 'Alpha', beta: 'Beta',
  gamma: 'Gamma', field: 'Child gap', 'menus.default': 'Capsule menu' }

// The drawn geometry: a one-row host wraps at the host's width, every other host stacks its children, and an icon-form
// child is the 40 px square style.css draws.
const FULL = 200, ICON = 40, GAP = 16
let rowWidth = 500
type Box = { x: number; y: number; left: number; top: number; right: number; bottom: number; width: number; height: number }
const box = (x: number, y: number, width: number, height: number): Box =>
  ({ x, y, left: x, top: y, right: x + width, bottom: y + height, width, height })
const oneRow = (host: Element) => ['toolbar', 'filters'].includes(host.getAttribute('data-host') ?? '')
const sizeOf = (element: HTMLElement) => element.dataset.capsuleId === undefined ? 0
  : element.dataset.form === 'icon' ? ICON : FULL
// The capsules a host draws, in placement order, whatever wrappers they sit in (a non-root capsule sits in a stack
// anchor and surface). A capsule nested inside a child's own host is not one of this host's cells.
const cellsOf = (host: HTMLElement) => [...host.children].flatMap(child => {
  const found = child instanceof HTMLElement ? child.querySelector<HTMLElement>('[data-capsule-id]') : null
  return found && found.closest('.capsule-host') === host && found.dataset.floating !== 'true' ? [found] : []
})
function layoutOf(host: HTMLElement) {
  const row = oneRow(host), at = new Map<HTMLElement, Box>()
  let x = 0, y = 0, line = 0
  for (const cell of cellsOf(host)) {
    const width = sizeOf(cell), height = width === ICON ? ICON : 32
    if (row && x > 0 && x + width > rowWidth) { x = 0; y += line + GAP; line = 0 }
    at.set(cell, box(x, y, width, height))
    if (row) { x += width + GAP; line = Math.max(line, height) } else { y += height + GAP; line = height }
  }
  return at
}
function boxOf(element: HTMLElement): Box {
  if (element.classList.contains('capsule-host')) return box(0, 0, oneRow(element) ? rowWidth : 1000, 60)
  const host = element.parentElement?.closest<HTMLElement>('.capsule-host')
  if (element.dataset.capsuleId !== undefined && host) return layoutOf(host).get(element) ?? box(0, 0, sizeOf(element), 32)
  return box(0, 0, element.dataset.capsuleId === undefined ? 0 : sizeOf(element), 32)
}
// A ResizeObserver jsdom lacks, driven by settle(), so an implementation that measures through one is served too.
const observers = new Set<ResizeObserverCallback>()
class TestResizeObserver {
  private readonly callback: ResizeObserverCallback
  constructor(callback: ResizeObserverCallback) { this.callback = callback }
  observe() { observers.add(this.callback) }
  unobserve() {}
  disconnect() { observers.delete(this.callback) }
}
function geometry() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return boxOf(this) as DOMRect })
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this instanceof HTMLElement && this.dataset.capsuleId !== undefined ? [boxOf(this)] : []) as unknown as DOMRectList
  })
  for (const name of ['offsetWidth', 'clientWidth'] as const)
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).width })
  for (const name of ['offsetHeight', 'clientHeight'] as const)
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).height })
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('capsule-host')) return boxOf(this).width
    return sizeOf(this)
  })
}
// Ask the app to measure again: a window resize and a ResizeObserver callback, as the browser would after a change.
async function settle() {
  for (let pass = 0; pass < 6; pass++) {
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
      for (const callback of [...observers]) callback([], {} as ResizeObserver)
      await Promise.resolve()
    })
  }
}

beforeEach(async () => {
  rowWidth = 500; observers.clear(); live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(console, 'error').mockImplementation(() => {}) // a fixture is not the whole catalogue
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  geometry()
})
afterEach(() => {
  cleanup(); Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
})

function capsule(id: string, renderer = 'control', parent = 'dest', hostName = 'toolbar'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title`, help_key: `capsule.${id}.help` } as Capsule['text'],
    ports: [], settings: {}, ...(parent ? { home: { capsule: parent, revision: 1, host: hostName } } : {}) }
}
const order = (capsule: Capsule, value: number) => setFixed(capsule, ORDER, value)
// The workspace: dest (a table with a toolbar, or the option's parent type and host) holds the children in placement
// order, and menus.default is the menu every capsule offers on right-click (interaction.menu's default).
function fixture(change?: (capsules: Record<string, Capsule>) => void, options: { renderer?: string; host?: string } = {}): AppImage {
  const hostName = options.host ?? 'toolbar', renderer = options.renderer ?? 'table'
  const entries = [capsule('app', 'app', ''), capsule('dest', renderer, 'app', 'contents'), capsule('alpha', 'control', 'dest', hostName),
    capsule('beta', 'control', 'dest', hostName), capsule('gamma', 'control', 'dest', hostName)]
  for (const [place, id] of ['alpha', 'beta', 'gamma'].entries())
    setFixed(entries.find(entry => entry.declaration.id === id)!, 'placement.order', place)
  const menu = capsule('menus.default', 'menu', '')
  setFixed(menu, 'content.menu.items', { items: [{ kind: 'action', action: 'help' }] })
  entries.push(menu)
  const capsules = Object.fromEntries(entries.map(entry => [entry.declaration.id, entry]))
  change?.(capsules)
  // Every capsule's title, including one the change added, plus the menu's own words and its Help item.
  const titles = Object.values(capsules).map(entry => [entry.text.title_key, { text: TITLES[entry.declaration.id] ?? entry.declaration.id }])
  return { schema: 'capsuleer/app-image@1', format_version: 1,
    built_against: demo.built_against as AppImage['built_against'], theme: demo.theme as AppImage['theme'], capsules,
    text: { 'en-GB': Object.fromEntries([...titles, ['capsule.menus.default.help', { text: 'The actions a capsule offers.' }],
      ['action.help.label', { text: 'Help' }],
      // Ticket 2427: the words a setting field's label and every menu read (setting-field.tsx, menu.tsx), which the
      // fixture otherwise lacks, so they would show as "Missing text" alerts unrelated to collapsing.
      ['setting.layout.child_gap.label', { text: 'Child gap' }], ['action.unavailable', { text: 'Not available here.' }],
      // Ticket 2497: a setting field's button words are text keys too.
      ['cas.setting.reset', { text: 'Reset' }], ['cas.setting.reset_all', { text: 'Reset all ({count})' }],
      ['cas.setting.make_default', { text: 'Make default' }]]) } }
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
// The children a one-row host drew, and which of them gave way to their icon.
function row(container: HTMLElement, hostName = 'toolbar') {
  const host = container.querySelector<HTMLElement>(`.capsule-host[data-host="${hostName}"]`)
  return host ? cellsOf(host) : []
}
const icons = (container: HTMLElement, hostName = 'toolbar') =>
  row(container, hostName).filter(element => element.dataset.form === 'icon').map(element => element.dataset.capsuleId!)
const forms = (container: HTMLElement, hostName = 'toolbar') =>
  Object.fromEntries(row(container, hostName).map(element => [element.dataset.capsuleId!, element.dataset.form]))

// A fixture the app loads through the fake store, with the image's schema digest stamped as a compiled image has it.
async function withStore(image: AppImage, values: ValueDocument[] = []) {
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source: FakeStore = { image, values }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(at(view.container, 'dest')).not.toBeNull())
  await waitFor(() => expect(live.connections.some(connection => connection.queries.length > 0)).toBe(true))
  return { ...view, fake, source }
}

// ---------- Done 2: the order, ties, no icon form, widening and stability ----------
test('D2 the child with the lowest collapse_order gives way first, and the row then fits', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha']))
  expect(forms(container)).toEqual({ alpha: 'icon', beta: 'full', gamma: 'full' })
})
test('D2 several children give way, lowest order first, until the row fits', async () => {
  rowWidth = 400
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha', 'beta']))
  expect(forms(container)).toEqual({ alpha: 'icon', beta: 'icon', gamma: 'full' })
})
test('D2 every child gives way when even their icons cannot fit', async () => {
  rowWidth = 100
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = render(<ImageView image={image} />)
  await settle()
  // Each icon is 40 px plus a 16 px gap, so three still pass 100 px: every child that can take icon form has.
  await waitFor(() => expect(icons(container)).toEqual(['alpha', 'beta', 'gamma']))
  expect(forms(container)).toEqual({ alpha: 'icon', beta: 'icon', gamma: 'icon' })
})
test('D2 no child gives way when the row fits', async () => {
  rowWidth = 700
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(row(container)).toHaveLength(3))
  expect(icons(container)).toEqual([])
  expect(forms(container)).toEqual({ alpha: 'full', beta: 'full', gamma: 'full' })
})
test('D2 equal collapse orders give way by the later capsule id first', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 50); order(capsules.beta, 50); order(capsules.gamma, 50) })
  const { container } = render(<ImageView image={image} />)
  await settle()
  // Only one child has to give way at this width, so the tie decides which: gamma, the later id, not alpha.
  await waitFor(() => expect(icons(container)).toEqual(['gamma']))
  expect(forms(container)).toEqual({ alpha: 'full', beta: 'full', gamma: 'icon' })
})
test('D2 a capsule whose type has no icon form does not give way', async () => {
  rowWidth = 600
  const image = fixture(capsules => {
    const field = { ...capsule('field', 'setting_field', 'dest', 'filters'),
      family: { binding: { kind: 'setting', key: 'dest/layout.child_gap' } } }
    capsules.field = field
    order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30); order(capsules.field, 0)
  }, { host: 'filters' })
  const { container } = render(<ImageView image={image} />)
  await settle()
  // The field has the lowest order but no icon form, so the two controls give way and the field stays drawn in full.
  await waitFor(() => expect(icons(container, 'filters')).toEqual(['alpha', 'beta']))
  expect(forms(container, 'filters')).toEqual({ field: 'full', alpha: 'icon', beta: 'icon', gamma: 'full' })
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(0)
})
test('D2 icons come back in reverse order as the host widens, and give way again when it narrows', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = render(<ImageView image={image} />)
  rowWidth = 400
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha', 'beta']))
  rowWidth = 500
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha']))
  rowWidth = 700
  await settle()
  await waitFor(() => expect(icons(container)).toEqual([]))
  rowWidth = 400
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha', 'beta']))
})
test('D2 the decision for one width is stable, however many times the app measures', async () => {
  rowWidth = 400
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha', 'beta']))
  await settle(); await settle()
  expect(icons(container), 'measuring again at the same width changes nothing').toEqual(['alpha', 'beta'])
  // A fresh drawing of the same image at the same width makes the same decision.
  const again = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(icons(again.container)).toEqual(['alpha', 'beta']))
})
test('D2 a column host keeps its children drawn, however narrow it is', async () => {
  rowWidth = 200
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) },
    { renderer: 'frame', host: 'children' })
  const { container } = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(row(container, 'children')).toHaveLength(3))
  expect(icons(container, 'children'), 'a column host does not collapse').toEqual([])
  expect(forms(container, 'children')).toEqual({ alpha: 'full', beta: 'full', gamma: 'full' })
})

// ---------- Done 3 and 4: stored values, a refusal, and a live update ----------
test('D3 a shared and a personal collapse_order saved through the store decide the order', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = await withStore(image, [stored('gamma', ORDER, 'shared', 0), stored('alpha', ORDER, 'personal', 40)])
  await settle()
  // gamma's shared 0 is the lowest, then beta's own 20, then alpha's personal 40: gamma gives way alone at this width.
  await waitFor(() => expect(icons(container)).toEqual(['gamma']))
  expect(forms(container)).toEqual({ alpha: 'full', beta: 'full', gamma: 'icon' })
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(0)
})
test('D3 a refused collapse_order shows on its capsule and the next layer decides', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container } = await withStore(image, [stored('alpha', ORDER, 'personal', 150)])
  await settle()
  let refused: HTMLElement | undefined
  await waitFor(() => {
    refused = [...at(container, 'alpha').querySelectorAll<HTMLElement>('[role="alert"]')]
      .find(alert => (alert.textContent ?? '').includes(ORDER))
    expect(refused).toBeDefined()
  })
  expect(refused!.textContent).toContain('outside 0..99')
  expect(refused!.closest('[data-capsule-id]'), 'the reason shows on the capsule the setting names').toBe(at(container, 'alpha'))
  // alpha's own 10 still decides, so it gives way first.
  await waitFor(() => expect(icons(container)).toEqual(['alpha']))
})
test('D4 a live update redraws the row without a reload and saves nothing', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  const { container, fake } = await withStore(image)
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha']))
  const page = document.documentElement
  fake.writeValue(stored('gamma', ORDER, 'personal', 0))
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['gamma']))
  expect(document.documentElement, 'the page does not reload').toBe(page)
  expect(fake.changeSets(), 'a live update writes nothing').toEqual([])
})

// ---------- Done 2: the icon keeps the capsule's id, focus stop, name, menu, Help and box ----------
test('D2 an icon keeps its id tag, focus stop, accessible name, menu, Help and its box in the box map', async () => {
  const image = fixture(capsules => { order(capsules.alpha, 10); order(capsules.beta, 20); order(capsules.gamma, 30) })
  // Every world holds the platform's Help dialog capsules (capsuleer-schemas/platform, issue 754) and their words.
  const platform = demo as unknown as AppImage
  for (const id of Object.keys(platform.capsules)) if (id === 'cas.help' || id.startsWith('cas.help.')) image.capsules[id] = platform.capsules[id]
  image.text['en-GB'] = { ...platform.text['en-GB'], ...image.text['en-GB'] }
  const { container } = render(<ImageView image={image} />)
  await settle()
  await waitFor(() => expect(icons(container)).toEqual(['alpha']))
  const alpha = at(container, 'alpha')
  expect(alpha.dataset.capsuleId).toBe('alpha')
  expect(alpha.tabIndex, 'an icon is still a focus stop').toBe(0)
  expect(alpha.getAttribute('aria-label')).toBe('Alpha')
  expect(within(alpha).getByRole('img', { name: 'Alpha' })).toBeTruthy()
  expect(window.capsuleBoxes?.().find(entry => entry.id === 'alpha')?.box).toEqual({ x: 0, y: 0, width: ICON, height: ICON })
  // The right-click menu still opens on the icon, offering the capsule's Help.
  fireEvent.contextMenu(alpha, { button: 2, clientX: 10, clientY: 10 })
  // Ticket 2427: a menu is named by its menu capsule's title (menu.tsx, ticket 1517), here menus.default's.
  const menu = await screen.findByRole('menu', { name: 'Capsule menu' })
  expect(within(menu).getByRole('menuitem', { name: /^Help/ })).toBeTruthy()
  act(() => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  // Help still opens for the icon: the Help dialog capsule (BRN-0124), about the icon, by its title.
  act(() => { alpha.dispatchEvent(new CustomEvent('capsule-dispatch', { bubbles: true,
    detail: { capsule: 'alpha', target: { kind: 'action', action: 'help', capsule: 'alpha' } } })) })
  const help = await screen.findByRole('dialog', { name: 'Help' })
  expect(help.querySelector('[data-capsule-id="cas.help.subject"]')).toHaveTextContent('Alpha')
})
