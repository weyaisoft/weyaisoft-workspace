// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0032 TST-0016
// Ticket 2123 spec: a docked capsule is dragged by its grip into any host its Place-in list offers, and the drop
// saves what choosing that host in Place-in saves. The contract these tests read, through ImageView and App as a
// person meets them:
// - The grip is a button in the capsule's own markup (its closest [data-capsule-id] is that capsule), class
//   move-grip, part move_grip, named by the cas.app.move text. A docked capsule draws one when placesFor holds at
//   least one host place (a target "capsule-id/host", never "home" or "float"); otherwise it draws none. The docked
//   grip is for the pointer only: tabIndex -1 and no data-focus-stop, because Place-in is the keyboard route.
// - The drag follows the pointer on the window from the grip's pointerdown to pointerup, as the floating grip's
//   gesture does. While it is live every allowed host place has an outline element [data-drop-target="at/host"] (dashed
//   in a browser); the place under the pointer also carries data-drop-over and is solid. The pointer's place is
//   document.elementFromPoint(x, y)?.closest('[data-drop-target]'); jsdom has no layout, so these tests stub it and
//   give the outline and its host the same box. The capsule's drawn place doesn't change until the release.
// - Releasing over an allowed host makes the same change set as choosing that host in Place-in: one personal
//   placement.target write through the store, at the newest snapshot. Releasing anywhere else, or over the capsule's
//   current host, saves nothing. Escape, pointercancel or a lost pointer capture cancels: the outlines go and nothing
//   is saved. Nothing is saved while the pointer is held, and a live update during the drag neither ends nor saves it.
// - A refused or failed save leaves the capsule where it was, with the reason on it; without a store the drop lasts
//   for the session.
// Expected red on the base commit: only a floating capsule gets a grip (App.tsx 291, `floats && movable`), so each case
// that needs a docked grip fails at its first grip lookup; the five guard cases (no grip for nowhere, Home and Float,
// an empty rule or only the current host, and the CAS word) pass because they state the contract the grip must meet.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { AppImage, Capsule } from './image'
import { schemaDigests } from './schema-digest'
import { fakeStore, PROFILE, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import demo from '../demo-image.json'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'
import type { BarRuntime } from './bar-runtime'

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false, has: () => false, draw() {},
  isOpen: () => false, setOpen() {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false,
  hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

// ImageView drawn on its own takes the bar runtime App gives it, since a drag runs on the capsule's machine and with
// no runtime nothing drags (goal 12). It has no bar programs, so the bars draw as they would without one.
const barRuntime: BarRuntime = { ready: true, hasBindings: false, has: () => false, draw: () => {}, isOpen: () => false,
  setOpen: () => {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false,
  menuEntry: () => {}, ...machineStub() }
// jsdom has no PointerEvent; this stand-in carries pointerId beyond MouseEvent's fields (as float-move.test.tsx does).
class TestPointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 }
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  vi.stubGlobal('fetch', vi.fn())
  vi.spyOn(console, 'error').mockImplementation(() => {}) // a fixture is not the whole catalogue
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
  delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint
})

const MOVE = 'cas.app.move', MOVE_TEXT = 'Move this capsule', TARGET = 'dest/children'
const HOME = 'cas.place.home', FLOAT = 'cas.place.float'
const TITLES: Record<string, string> = { app: 'Workspace', shelf: 'Home shelf', crate: 'Crate', dest: 'Destination',
  note: 'Note', 'menus.default': 'Capsule menu' }
const HOSTS: Record<string, string> = { contents: 'Contents', members: 'Members', children: 'Children' }
const action = (name: string) => ({ kind: 'action', action: name })
const chord = (key: string, ...modifiers: string[]) => ({ kind: 'chord', chord: { key, modifiers } })
function capsule(id: string, renderer = 'text', parent = 'app', host = 'contents'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {},
    ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function own(c: Capsule, key: string, value: unknown) {
  c.settings[key] = { policy: 'on', layers: { own: { value } } }
  return c
}
// The workspace: crate sits at its compiled home, shelf's members. dest is a panel with a children host that accepts
// anything; note is a text capsule with no host at all, so it names no place. Every allowed host place for crate is a
// host of another drawn capsule: app/contents and dest/children.
function fixture(change?: (capsules: Record<string, Capsule>) => void): AppImage {
  const entries = [capsule('app', 'app', ''), capsule('shelf', 'group'), capsule('crate', 'group', 'shelf', 'members'),
    capsule('dest', 'frame'), capsule('note', 'text'),
    own(capsule('menus.default', 'menu', ''), 'content.menu.items', { items: [action('move')] }),
    own(capsule('keymaps.default', 'keymap', ''), 'content.keymap.bindings', { bindings: [
      { trigger: chord('f10', 'shift'), target: action('open_menu'), scope: 'focused' }] })]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  change?.(capsules)
  const words: Record<string, string> = { [MOVE]: MOVE_TEXT, 'action.move.label': 'Move', 'action.unavailable': 'Not available yet',
    'keys.close': 'Close', [HOME]: 'At home', [FLOAT]: 'Over the page',
    ...Object.fromEntries(Object.entries(HOSTS).map(([host, label]) => [`host.${host}`, label])) }
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    theme: demo.theme as AppImage['theme'], capsules,
    text: { 'en-GB': Object.fromEntries([
      ...entries.map(c => [c.text.title_key, { text: TITLES[c.declaration.id] ?? `Title ${c.declaration.id}` }]),
      ...Object.entries(words).map(([key, text]) => [key, { text }])]) } }
}
const moving = (moves: string, extra: Record<string, unknown> = {}) => fixture(capsules => {
  own(capsules.crate, 'placement.moves', moves)
  for (const [key, value] of Object.entries(extra)) own(capsules.crate, key, value)
})
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const where = (container: HTMLElement, id: string) =>
  at(container, id).parentElement?.closest<HTMLElement>('[data-capsule-id]')?.dataset.capsuleId
// The capsule's own move grips: buttons named from cas.app.move inside it, not inside one of its children.
const grips = (container: HTMLElement, id: string) =>
  within(at(container, id)).queryAllByRole('button', { name: MOVE_TEXT }).filter(b => b.closest('[data-capsule-id]') === at(container, id))
const grip = (container: HTMLElement, id: string) => {
  const found = grips(container, id)
  expect(found, `${id} draws one move grip`).toHaveLength(1)
  return found[0]
}
// jsdom has no layout. A pointer is over a host when elementFromPoint answers with its outline, and the outline and the
// host capsule share one box, so either way of finding the place under the pointer resolves to it.
function boxed(element: HTMLElement, rect: { x: number; y: number; width: number; height: number }) {
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ ...rect,
    left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height, toJSON: () => rect }) })
}
const outlines = () => [...document.querySelectorAll<HTMLElement>('[data-drop-target]')]
  .map(e => e.dataset.dropTarget!).sort()
const over = (element: Element | null) =>
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => element })
// Where the pointer is over the outline for target, and over nothing when target is null or a capsule that isn't a
// place (its element, with no outline).
function aim(target: string | null, capsuleId?: string): { x: number; y: number } {
  const outline = target === null ? null : document.querySelector<HTMLElement>(`[data-drop-target="${target}"]`)
  if (target !== null) expect(outline, `an outline for ${target}`).not.toBeNull()
  const named = capsuleId ?? target?.split('/')[0]
  const host = named === undefined ? null : document.querySelector<HTMLElement>(`[data-capsule-id="${named}"]`)
  const n = [...document.querySelectorAll('[data-drop-target]')].indexOf(outline as HTMLElement)
  const rect = { x: target === null && named === undefined ? 4000 : 100 + n * 200, y: 100, width: 180, height: 120 }
  if (outline) boxed(outline, rect)
  if (host) boxed(host, rect)
  over(outline ?? host ?? null)
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}
const pointer = (type: string, target: EventTarget, init: PointerEventInit) =>
  act(() => { target.dispatchEvent(new TestPointerEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })) })
// Press the grip, move the pointer once (the drag is live), then over `target` (a place, a capsule that isn't a place,
// or null for nowhere) and release there unless the test cancels first.
function press(container: HTMLElement, id: string, pointerId = 5) {
  const handle = grip(container, id)
  act(() => handle.focus())
  over(null)
  pointer('pointerdown', handle, { pointerId, clientX: 20, clientY: 20 })
  pointer('pointermove', window, { pointerId, clientX: 40, clientY: 60 })
  return { handle, pointerId }
}
function hover(pointerId: number, target: string | null, capsuleId?: string) {
  const point = aim(target, capsuleId)
  pointer('pointermove', window, { pointerId, clientX: point.x, clientY: point.y })
  return point
}
function release(pointerId: number, point: { x: number; y: number }, type = 'pointerup') {
  pointer(type, window, { pointerId, clientX: point.x, clientY: point.y })
}
function drop(container: HTMLElement, id: string, target: string | null, capsuleId?: string) {
  const { pointerId } = press(container, id)
  const point = hover(pointerId, target, capsuleId)
  release(pointerId, point)
}
const alertOn = (container: HTMLElement, id: string) => within(at(container, id)).queryByRole('alert')
const name = (element: HTMLElement) => element.textContent?.replace(/\s+/g, ' ').trim() ?? ''

// ---------- Done 1: which docked capsules draw a grip ----------
test('D1 a docked capsule with a host place draws one grip named by cas.app.move, for the pointer only', () => {
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />)
  const button = grip(container, 'crate')
  expect(button).toHaveAccessibleName(MOVE_TEXT)
  expect(button).toHaveAttribute('data-part', 'move_grip')
  expect(button).toHaveClass('move-grip')
  expect(button).toHaveAttribute('tabindex', '-1')
  expect(button, 'the keyboard route is Place-in, so the docked grip is no focus stop').not.toHaveAttribute('data-focus-stop')
})

test('D1 the first committed frame already draws the grip, before passive effects settle the drawn set', () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    flushSync(() => root.render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />))
    expect(grips(container, 'crate'), 'the header reserves its grip before its first paint').toHaveLength(1)
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

// Ticket 2668: the first committed frame counts only the capsules the frame draws, so a host on a page that isn't shown,
// or inside a folded parent, is no destination on that render either: no grip appears there and goes on the next one.
// dest is crate's only destination; app/contents, where nothing moves crate from, is the drawn one.
// Each added capsule has its title, so its content draws rather than reporting a missing one.
const adding = (image: AppImage, ...added: Capsule[]) => {
  for (const c of added) {
    image.capsules[c.declaration.id] = c
    image.text['en-GB'][c.text.title_key] = { text: `Title ${c.declaration.id}` }
  }
}
const undrawn: Record<string, (image: AppImage) => void> = {
  'on a page that is not shown': image => {
    adding(image, capsule('one', 'page'), capsule('two', 'page'))
    image.capsules.dest.home = { capsule: 'two', revision: 1, host: 'main' }
  },
  'inside a folded parent': image => {
    adding(image, own(own(capsule('box', 'frame'), 'behaviour.foldable', true), 'behaviour.folded_default', true))
    image.capsules.dest.home = { capsule: 'box', revision: 1, host: 'children' }
  },
}
const firstFrame = (image: AppImage, pageId?: string) => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    flushSync(() => root.render(<ImageView barRuntime={barRuntime} image={image} pageId={pageId} />))
    return grips(container, 'crate').length
  } finally {
    act(() => root.unmount())
    container.remove()
  }
}
test.each(Object.keys(undrawn))('Ticket 2668: no grip on the first frame or after when the only host place is %s', place => {
  const image = moving('only', { 'placement.move_to': [TARGET] })
  undrawn[place](image)
  expect(firstFrame(image), 'the first frame offers no place it does not draw').toBe(0)
  const { container } = render(<ImageView barRuntime={barRuntime} image={image} />)
  expect(at(container, 'dest'), 'the frame does not draw the destination').toBeNull()
  expect(grips(container, 'crate')).toHaveLength(0)
})
test.each(Object.keys(undrawn))('Ticket 2668: a drawn host place keeps the first frame\'s grip when the other is %s', place => {
  const image = moving('only', { 'placement.move_to': [TARGET, 'app/contents'] })
  undrawn[place](image)
  expect(firstFrame(image), 'the header reserves its grip before its first paint').toBe(1)
  const { container } = render(<ImageView barRuntime={barRuntime} image={image} />)
  expect(grips(container, 'crate')).toHaveLength(1)
})
test('Ticket 2668: the page ?page= shows is drawn on the first frame, so its host keeps the grip', () => {
  const image = moving('only', { 'placement.move_to': [TARGET] })
  undrawn['on a page that is not shown'](image)
  expect(firstFrame(image, 'two'), 'the header reserves its grip before its first paint').toBe(1)
  const { container } = render(<ImageView barRuntime={barRuntime} image={image} pageId="two" />)
  expect(grips(container, 'crate')).toHaveLength(1)
})

test.each([
  ['moves is nowhere', 'nowhere', {}],
  ['only Home and Float are allowed', 'only', { 'placement.move_to': ['home', 'float'] }],
  ['no place is allowed at all', 'only', { 'placement.move_to': [] }],
  ['its only host place is where it already is', 'only', { 'placement.move_to': ['shelf/members', 'float'] }],
] as const)('D1 no grip when %s', (_, moves, extra) => {
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving(moves, extra as Record<string, unknown>)} />)
  expect(grips(container, 'crate')).toHaveLength(0)
})

test('D1 CAS\'s emitted image and text table carry the grip\'s cas.app.move word', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../packages/cas/frame/text.en-GB.json', 'utf8')) as { entries: Record<string, string> }
  expect(source.entries[MOVE]).toMatch(/\S/)
  expect((cas as unknown as AppImage).text['en-GB'][MOVE]?.text).toBe(source.entries[MOVE])
})

// ---------- Done 2: the outlines while dragging, and cancelling ----------
test('D2 while a docked capsule is dragged, every allowed host is outlined and the one under the pointer is over', () => {
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />)
  const { pointerId } = press(container, 'crate')
  expect(outlines(), 'each host place placesFor allows, and no other').toEqual(['app/contents', TARGET])
  hover(pointerId, TARGET)
  expect(document.querySelector(`[data-drop-target="${TARGET}"]`), 'the pointer\'s host is marked').toHaveAttribute('data-drop-over')
  expect(document.querySelector('[data-drop-target="app/contents"]'), 'the others are not').not.toHaveAttribute('data-drop-over')
  expect(where(container, 'crate'), 'the drawn place waits for the release').toBe('shelf')
  hover(pointerId, null)
  expect(document.querySelector(`[data-drop-target="${TARGET}"]`), 'leaving the host clears the mark').not.toHaveAttribute('data-drop-over')
  expect(outlines(), 'the outlines stay while the pointer is held').toEqual(['app/contents', TARGET])
})

test.each(['Escape', 'pointercancel', 'lost pointer capture'] as const)('D2 %s cancels the drag: the outlines go and nothing is saved', async how => {
  const { container, fake } = await withStore(moving('anywhere'))
  const { handle, pointerId } = press(container, 'crate')
  const point = hover(pointerId, TARGET)
  over(null)
  if (how === 'Escape') fireEvent.keyDown(document, { key: 'Escape' })
  else if (how === 'pointercancel') pointer('pointercancel', window, { pointerId, clientX: point.x, clientY: point.y })
  else pointer('lostpointercapture', handle, { pointerId })
  expect(outlines(), 'the outlines go').toEqual([])
  await new Promise(resolve => setTimeout(resolve, 800))
  expect(fake.changeSets(), 'a cancelled drag saves nothing').toEqual([])
  expect(where(container, 'crate')).toBe('shelf')
  expect(alertOn(container, 'crate')).toBeNull()
})

// ---------- Done 3: the drop saves what Place-in saves, and only over an allowed host ----------
// The change set a drop makes, compared with the one choosing the same host from Place-in makes: the same save path,
// so the same document apart from when it was written.
async function placedBy(how: (container: HTMLElement) => Promise<void> | void): Promise<Record<string, unknown>> {
  const image = moving('anywhere')
  const { container, fake, unmount } = await withStore(image)
  await how(container)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await new Promise(resolve => setTimeout(resolve, 100))
  expect(fake.changeSets(), 'one change set').toHaveLength(1)
  const change = structuredClone(fake.changeSets()[0]) as Record<string, any>
  unmount(); live.reset()
  // Each action gets its own change-set identity; compare the saved operation, not two independently minted UUIDs.
  expect(change.id).toMatch(/^settings\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
  return { ...change, id: 'settings.generated', set: change.set.map((entry: any) => ({ ...entry.value, changed_ms: 0 })) }
}
function choosePlace(container: HTMLElement, target: string) {
  fireEvent.contextMenu(at(container, 'crate'), { button: 2, clientX: 40, clientY: 30 })
  const menu = screen.getAllByRole('menu')[0]
  const move = within(menu).queryAllByRole('menuitem').find(item => name(item).startsWith('Move'))!
  expect(move.getAttribute('aria-disabled'), 'Move is enabled').not.toBe('true')
  fireEvent.click(move)
  const list = screen.getAllByRole('menu').at(-1)!
  const item = within(list).queryAllByRole('menuitem').find(entry => {
    const label = name(entry), [host, place] = target.split('/')
    return label.includes(TITLES[host]) && label.includes(HOSTS[place])
  })
  expect(item, `Place-in offers ${target}`).toBeDefined()
  fireEvent.click(item!)
}

test('D3 a drop on an allowed host saves exactly what choosing that host in Place-in saves', async () => {
  const dropped = await placedBy(container => drop(container, 'crate', TARGET))
  const chosen = await placedBy(container => choosePlace(container, TARGET))
  expect(dropped).toEqual(chosen)
  expect((dropped.set as any[]).map(entry => [entry.capsule, entry.setting, entry.scope, entry.person, entry.value]))
    .toEqual([['crate', 'placement.target', 'personal', PROFILE, TARGET]])
})

test.each([
  ['anywhere else', null, undefined],
  ['the host it is in', null, 'shelf'],
] as const)('D3 releasing over %s saves nothing', async (_, target, capsuleId) => {
  const { container, fake } = await withStore(moving('anywhere'))
  drop(container, 'crate', target, capsuleId)
  await new Promise(resolve => setTimeout(resolve, 800))
  expect(fake.changeSets()).toEqual([])
  expect(where(container, 'crate')).toBe('shelf')
  expect([...document.querySelectorAll('[data-drop-target]')], 'the outlines go on release').toEqual([])
})

// ---------- Done 4: the drop draws it there, a live update keeps it, and refusals or no store ----------
async function withStore(image: AppImage, overrides: Partial<FakeStore> = {}) {
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source: FakeStore = { image, values: [], ...overrides }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(at(view.container, 'crate')).not.toBeNull())
  await waitFor(() => expect(live.connections.some(c => c.queries.length > 0)).toBe(true))
  return { ...view, fake, source }
}

test('D4 the drop saves once, the live update draws the capsule in its new host and the keyboard stays on it', async () => {
  const { container, fake } = await withStore(moving('anywhere'))
  const { pointerId } = press(container, 'crate')
  const point = hover(pointerId, TARGET)
  await new Promise(resolve => setTimeout(resolve, 700))
  expect(fake.changeSets(), 'nothing is saved while the pointer is held').toEqual([])
  release(pointerId, point)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(where(container, 'crate')).toBe('dest'))
  await waitFor(() => expect(at(container, 'crate').contains(document.activeElement) || document.activeElement === at(container, 'crate'),
    'the keyboard stays with the capsule').toBe(true))
  expect(alertOn(container, 'crate')).toBeNull()
  await new Promise(resolve => setTimeout(resolve, 800))
  expect(fake.changeSets(), 'saved once').toHaveLength(1)
})

test('D4 a live update during the drag neither ends nor saves it', async () => {
  const { container, fake } = await withStore(moving('anywhere'))
  const { pointerId } = press(container, 'crate')
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  expect(outlines(), 'the drag is still live after the redraw').toEqual(['app/contents', TARGET])
  await new Promise(resolve => setTimeout(resolve, 700))
  expect(fake.changeSets()).toEqual([])
  expect(where(container, 'crate')).toBe('shelf')
  const point = hover(pointerId, TARGET)
  release(pointerId, point)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(where(container, 'crate')).toBe('dest'))
  expect(fake.changeSets(), 'one save, on the release').toHaveLength(1)
})

test('D4 a refused save leaves the capsule where it was and shows the reason on it', async () => {
  const { container, fake, source } = await withStore(moving('anywhere'), { reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_WORLD_REVISION', path: 'settings', message: 'Another window moved things.' }] }) } } })
  drop(container, 'crate', TARGET)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await waitFor(() => expect(alertOn(container, 'crate')).toHaveTextContent('Another window moved things.'))
  expect(where(container, 'crate')).toBe('shelf')
  expect(source.values).toEqual([])
  expect(alertOn(container, 'dest')).toBeNull()
})

test('D4 without a store the drop moves the capsule for the session only', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />)
  drop(container, 'crate', TARGET)
  expect(where(container, 'crate')).toBe('dest')
  expect(alertOn(container, 'crate')).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

test('Edge: another pointer cannot move, release or cancel the held drag; release uses its final host', () => {
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />)
  const { pointerId } = press(container, 'crate')
  const point = hover(pointerId, TARGET)
  pointer('pointercancel', window, { pointerId: 99 })
  release(99, point)
  expect(outlines()).toEqual(['app/contents', TARGET])
  expect(where(container, 'crate')).toBe('shelf')
  // No intervening pointermove: pointerup's actual location must decide the drop.
  const end = aim('app/contents')
  release(pointerId, end)
  expect(where(container, 'crate')).toBe('app')
  expect(outlines()).toEqual([])
})

test('Edge: a policy update while held removes the targets and prevents a stale drop', () => {
  const image = moving('anywhere')
  const { container, rerender } = render(<ImageView barRuntime={barRuntime} image={image} />)
  const { pointerId } = press(container, 'crate')
  const point = hover(pointerId, TARGET)
  const changed = structuredClone(image)
  own(changed.capsules.crate, 'placement.moves', 'nowhere')
  rerender(<ImageView barRuntime={barRuntime} image={changed} />)
  expect(outlines()).toEqual([])
  release(pointerId, point)
  expect(where(container, 'crate')).toBe('shelf')
})

test('Edge: losing the window cancels without moving and the next session drag still works', () => {
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />)
  const { pointerId } = press(container, 'crate')
  const point = hover(pointerId, TARGET)
  fireEvent.blur(window)
  expect(outlines()).toEqual([])
  release(pointerId, point)
  expect(where(container, 'crate')).toBe('shelf')
  drop(container, 'crate', TARGET)
  expect(where(container, 'crate')).toBe('dest')
})

test('Edge: the grip consumes the pointer press and following click before capsule keymaps or tabs', () => {
  const { container } = render(<ImageView barRuntime={barRuntime} image={moving('anywhere')} />)
  const down = vi.fn(), click = vi.fn()
  document.addEventListener('pointerdown', down, true); document.addEventListener('click', click, true)
  try {
    const { handle, pointerId } = press(container, 'crate')
    release(pointerId, hover(pointerId, null))
    fireEvent.click(handle, { detail: 1 })
    expect(down).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
    fireEvent.click(at(container, 'note'), { detail: 1 })
    expect(click, 'the next ordinary click works').toHaveBeenCalledOnce()
  } finally {
    document.removeEventListener('pointerdown', down, true); document.removeEventListener('click', click, true)
  }
})

test('Edge: two empty hosts on one capsule get distinct drop areas and either can be chosen', () => {
  const image = fixture(capsules => {
    capsules.crate.declaration.type.id = 'control'; capsules.crate.renderer = 'control'
    capsules.dest.declaration.type.id = 'table'; capsules.dest.renderer = 'table'
    own(capsules.crate, 'placement.moves', 'only')
    own(capsules.crate, 'placement.move_to', ['dest/toolbar', 'dest/filters'])
  })
  const { container } = render(<ImageView barRuntime={barRuntime} image={image} />)
  boxed(at(container, 'dest'), { x: 100, y: 100, width: 200, height: 100 })
  const { pointerId } = press(container, 'crate')
  const toolbar = document.querySelector<HTMLElement>('[data-drop-target="dest/toolbar"]')!
  const filters = document.querySelector<HTMLElement>('[data-drop-target="dest/filters"]')!
  expect(toolbar.style.left).toBe('100px'); expect(toolbar.style.width).toBe('100px')
  expect(filters.style.left).toBe('200px'); expect(filters.style.width).toBe('100px')
  release(pointerId, hover(pointerId, 'dest/filters'))
  expect(where(container, 'crate')).toBe('dest')
  expect(at(container, 'crate').parentElement?.closest<HTMLElement>('[data-host]')?.dataset.host).toBe('filters')
})

test('Edge: an empty host outline does not steal a drop over another host of the same capsule', () => {
  const bounds = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-drop-target')) return bounds.call(this)
    return new DOMRect(Number.parseFloat(this.style.left), Number.parseFloat(this.style.top),
      Number.parseFloat(this.style.width), Number.parseFloat(this.style.height))
  })
  const image = fixture(capsules => {
    capsules.crate.declaration.type.id = 'control'; capsules.crate.renderer = 'control'
    capsules.dest.declaration.type.id = 'table'; capsules.dest.renderer = 'table'
    own(capsules.crate, 'placement.moves', 'only')
    own(capsules.crate, 'placement.move_to', ['dest/filters', 'dest/toolbar'])
  })
  const { container } = render(<ImageView barRuntime={barRuntime} image={image} />)
  const dest = at(container, 'dest'), toolbar = document.createElement('div')
  toolbar.dataset.host = 'toolbar'; dest.append(toolbar)
  boxed(dest, { x: 100, y: 100, width: 200, height: 100 })
  boxed(toolbar, { x: 100, y: 100, width: 200, height: 50 })
  const { pointerId } = press(container, 'crate')
  over(toolbar)
  release(pointerId, { x: 150, y: 120 })
  expect(at(container, 'crate').parentElement?.closest<HTMLElement>('[data-host]')?.dataset.host).toBe('toolbar')
})
