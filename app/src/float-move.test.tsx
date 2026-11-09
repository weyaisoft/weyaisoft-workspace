// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0032 TST-0016
// Ticket 1901 spec: a floating capsule whose resolved placement.moves isn't "nowhere" draws a move grip, a button named
// by CAS's text key cas.app.move. Arrow keys on the grip move it 10 px, Shift+arrow 50 px, inside the viewport as
// stacking.tsx clamps it. The drop (600 ms after the last arrow key here; pointer up in float-move-browser.test.mjs)
// saves placement.float_x and float_y as the profile's personal values in one change set; a refused save puts the
// capsule back with one error on it, and without a store nothing is saved.
// Expected red on the base commit: no capsule draws a grip (every grip lookup fails), CAS's text has no cas.app.move,
// and no change set with set entries is ever sent. The no-grip-for-"nowhere" and docked checks pass on the base.
// Pointer drags need real layout, so the browser test drags; jsdom moves the grip by keyboard.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { AppImage } from './image'
import type { BarRuntime } from './bar-runtime'
import { fitsSchema } from './keys'
import { withStoredValues } from './store'
import { setFixed } from './fixtures/compiled'
import { FLOAT, ROOT, floatingImage, floatingRegistry } from './fixtures/floating'
import { DB, STORE, fakeStore, stored, type FakeStore, type ValueDocument } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
// The pop-out machine is covered by its own tests; these capsules float by placement.target.
vi.mock('./bar-runtime', () => ({ useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {}, ...machineStub() }) }))

const MOVE = 'cas.app.move', CAS_FLOAT = 'cas.floating', ANN = 'ann', X = 'placement.float_x', Y = 'placement.float_y'
const HEIGHT = 120 // the floating capsule's drawn height, so the bottom bound is innerHeight - 120

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440); vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rects()
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

// jsdom has no layout. Floating capsules get a height; the content boxes stacking.tsx measures from get `origin`.
function rects(origin = { left: 0, top: 0 }) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const content = this.classList.contains('frame-main') || this.classList.contains('host-contents')
    const x = content ? origin.left : 0, y = content ? origin.top : 0, height = this.dataset.floating === 'true' ? HEIGHT : content ? 400 : 0
    return { x, y, left: x, top: y, right: x + (content ? 600 : 0), bottom: y + height, width: content ? 600 : 0, height, toJSON() {} } as DOMRect
  })
}
const section = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const moveText = (image: AppImage) => image.text['en-GB']?.[MOVE]?.text
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// The grip: a button in the capsule's own markup (not a descendant capsule's) whose name has the cas.app.move text.
function grips(element: HTMLElement | null, image: AppImage): HTMLElement[] {
  const text = moveText(image)
  if (!element || !text) return []
  return within(element).queryAllByRole('button', { name: new RegExp(escape(text)) })
    .filter(button => button.closest('[data-capsule-id]') === element)
}
function grip(element: HTMLElement | null, image: AppImage): HTMLElement {
  const found = grips(element, image)
  expect(found, `${element?.dataset.capsuleId ?? 'the capsule'} has one move grip named from ${MOVE}`).toHaveLength(1)
  return found[0]
}
const position = (element: HTMLElement | null) => ({ left: parseFloat(element!.style.left), top: parseFloat(element!.style.top) })
// One arrow key on the grip; it must be handled there (default prevented) and leave focus on the grip.
function press(target: HTMLElement, key: string, shiftKey = false) {
  act(() => target.focus())
  let handled = false
  act(() => { handled = !fireEvent.keyDown(target, { key, shiftKey }) })
  fireEvent.keyUp(target, { key, shiftKey })
  expect(handled, `${shiftKey ? 'Shift+' : ''}${key} is handled by the grip`).toBe(true)
  expect(document.activeElement, 'focus stays on the grip').toBe(target)
}
const alerts = (element: HTMLElement | null) => [...element?.querySelectorAll('[role="alert"]') ?? []].map(a => a.textContent ?? '')
// Deadline checks advance the product clock explicitly: a starved test cannot observe 450 ms after 600 ms passed.
const settle = (ms = 50) => act(() => vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(ms)
  : new Promise(resolve => setTimeout(resolve, ms)))
function clock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  // Testing Library detects a fake clock through Jest's adapter, including its zero-delay async-wrapper drain.
  vi.stubGlobal('jest', { advanceTimersByTime: vi.advanceTimersByTime.bind(vi) })
}

// ---------- ImageView: the grip and keyboard steps (no store) ----------
const fixture = (target = 'float', values: Record<string, unknown> = {}) => floatingImage(cas as unknown as AppImage, target, values)
const floats = (...ids: string[]): BarRuntime => ({ ready: true, hasBindings: true, has: () => false, draw: () => {}, isOpen: () => true,
  setOpen: () => {}, errorFor: () => undefined, popOut: id => ids.includes(id) ? 'floating' : 'docked', floating: id => ids.includes(id),
  hasPopOut: () => true, menuEntry: () => {}, ...machineStub() })
function draw(image = fixture(), barRuntime?: BarRuntime) {
  const view = render(<ImageView image={image} appId={ROOT} registry={floatingRegistry} barRuntime={barRuntime} />)
  return { ...view, at: (id = FLOAT) => section(view.container, id) }
}

test('Done 2: CAS\'s text and the committed images have the grip\'s text key', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../packages/cas/frame/text.en-GB.json', 'utf8')) as { entries: Record<string, string> }
  expect(source.entries[MOVE], `${MOVE} in packages/cas/frame/text.en-GB.json`).toMatch(/\S/)
  expect(moveText(cas as unknown as AppImage), `${MOVE} in cas-image.json`).toBe(source.entries[MOVE])
})

test.each([['the default', {}], ['anywhere', { 'placement.moves': 'anywhere' }], ['only', { 'placement.moves': 'only' }]] as const)(
  'Done 1: a floating capsule whose move rule is %s has one grip, a button in its own markup', (_, values) => {
    const image = fixture('float', values)
    const { at } = draw(image)
    const button = grip(at(), image)
    expect(button.tagName).toBe('BUTTON')
    expect(button.getAttribute('type')).toBe('button')
    // Ticket 2123 adds pointer-only host drops to docked capsules, including a child of a float.
    for (const id of ['float.payload', 'float.before']) {
      const docked = grip(at(id), image)
      expect(docked.tabIndex, `${id}'s docked grip is outside keyboard navigation`).toBe(-1)
      const key = fireEvent.keyDown(docked, { key: 'ArrowRight' })
      expect(key, 'the docked grip does not handle floating keyboard steps').toBe(true)
    }
  })

test('Done 1: a capsule floated by its pop-out machine has a keyboard grip; docked again, its grip is pointer-only', () => {
  const image = fixture('home')
  const view = draw(image, floats(FLOAT))
  grip(view.at(), image)
  view.rerender(<ImageView image={image} appId={ROOT} registry={floatingRegistry} barRuntime={floats()} />)
  expect(grip(view.at(), image).tabIndex).toBe(-1)
})

test.each<[string, (image: AppImage) => AppImage]>([
  ['its own value', image => { setFixed(image.capsules[FLOAT], 'placement.moves', 'nowhere'); return image }],
  ['a stored shared value over its own anywhere', image => {
    setFixed(image.capsules[FLOAT], 'placement.moves', 'anywhere')
    const applied = withStoredValues(image, [stored(FLOAT, 'placement.moves', 'shared', 'nowhere')], 'person.one')
    expect(applied.errors).toEqual([])
    return applied.image
  }],
])('Done 1: placement.moves "nowhere" from %s draws no grip, and arrow keys on the capsule move nothing', (_, change) => {
  const image = change(fixture())
  const { at } = draw(image)
  expect(grips(at(), image)).toEqual([])
  const before = position(at())
  for (const [key, shiftKey] of [['ArrowRight', false], ['ArrowDown', true]] as const) {
    act(() => at()!.focus()); fireEvent.keyDown(at()!, { key, shiftKey }); fireEvent.keyUp(at()!, { key, shiftKey })
  }
  expect(position(at())).toEqual(before)
})

test('Done 2: the grip\'s name comes from the text key, not from the code', () => {
  const image = fixture()
  image.text['en-GB'][MOVE] = { ...(image.text['en-GB'][MOVE] ?? image.text['en-GB'][image.capsules[FLOAT].text.title_key]), text: 'Shift me about' }
  const button = grip(draw(image).at(), image)
  expect(button.getAttribute('aria-label') ?? button.textContent).toContain('Shift me about')
})

test('Done 2: arrow keys move 10 px and Shift+arrow 50 px, and stop at every viewport edge (1440 px)', () => {
  const image = fixture()
  const { at } = draw(image)
  const button = grip(at(), image)
  expect(position(at())).toEqual({ left: 120, top: 100 })
  const steps: [string, boolean, number, number][] = [['ArrowRight', false, 130, 100], ['ArrowDown', false, 130, 110],
    ['ArrowLeft', true, 80, 110], ['ArrowUp', true, 80, 60], ['ArrowLeft', true, 30, 60], ['ArrowLeft', true, 0, 60],
    ['ArrowUp', true, 0, 10], ['ArrowUp', true, 0, 0], ['ArrowLeft', false, 0, 0]]
  for (const [key, shift, left, top] of steps) {
    press(button, key, shift)
    expect(position(at()), `${shift ? 'Shift+' : ''}${key}`).toEqual({ left, top })
  }
  for (let i = 0; i < 30; i++) press(button, 'ArrowRight', true)
  for (let i = 0; i < 20; i++) press(button, 'ArrowDown', true)
  expect(position(at()), 'right and bottom edges: 1440 - 320 wide, 900 - 120 tall').toEqual({ left: 1120, top: 780 })
})

test('Done 2: at 375 px a move starts where the capsule is drawn after the clamp, and stays inside the viewport', () => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(375)
  const image = fixture()
  const { at } = draw(image)
  const button = grip(at(), image)
  expect(position(at()), 'float_x 120 is drawn at 375 - 320').toEqual({ left: 55, top: 100 })
  press(button, 'ArrowLeft')
  expect(position(at()), 'from the drawn 55, not the stored 120').toEqual({ left: 45, top: 100 })
  press(button, 'ArrowRight', true)
  expect(position(at())).toEqual({ left: 55, top: 100 })
})

test('Done 4: without a store, arrow keys move the capsule for the session; resizing reclamps it', () => {
  const image = fixture()
  const { at } = draw(image)
  press(grip(at(), image), 'ArrowRight', true)
  expect(position(at())).toEqual({ left: 170, top: 100 })
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(375)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(position(at()).left).toBe(55)
})

// ---------- App against the fake store: the save ----------
const query = (profile = ANN) => `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${profile}`
const personal = (setting: string, value: number, revision: number): ValueDocument =>
  stored(CAS_FLOAT, setting, 'personal', value, { person: ANN, changed_by: ANN, revision })
async function start(overrides: FakeStore = {}, fake = fakeStore({ image: structuredClone(cas), values: [], ...overrides })) {
  window.history.replaceState(null, '', query())
  vi.stubGlobal('fetch', fake.fetch)
  const rendered = render(<App />)
  await waitFor(() => expect(section(rendered.container, CAS_FLOAT)).not.toBeNull())
  await settle()
  const image = cas as unknown as AppImage
  return { ...rendered, fake, at: () => section(rendered.container, CAS_FLOAT), grip: () => grip(section(rendered.container, CAS_FLOAT), image) }
}
type SetEntry = { value: Record<string, unknown>; replaces_revision: number | null }
const sets = (change: Record<string, unknown>) => [...(change.set as SetEntry[])].sort((a, b) =>
  String(a.value.setting).localeCompare(String(b.value.setting)))

test('Done 3: the drop, 600 ms after the last arrow key, sends one change set of two personal set entries', async () => {
  const before = Date.now()
  const { at, grip: button, fake } = await start({ values: [personal(X, 200, 4)] })
  clock()
  expect(position(at())).toEqual({ left: 200, top: 260 })
  press(button(), 'ArrowRight'); await settle(400)
  press(button(), 'ArrowRight'); await settle(400)
  press(button(), 'ArrowDown', true); await settle(400)
  expect(fake.changeSets(), 'nothing is saved while the keys keep coming').toEqual([])
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1), { timeout: 2000 })
  await settle(800)
  expect(fake.changeSets(), 'one change set per drop').toHaveLength(1)
  const change = fake.changeSets()[0]
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: ANN },
    base_world_revision: 3, check_only: false, put: [], delete: [], text: {} })
  expect(change.intent).toMatch(/\S/)
  for (const other of ['state', 'reset', 'state_reset']) expect((change[other] as unknown[] | undefined) ?? [], other).toEqual([])
  const [x, y] = sets(change)
  expect(change.set).toHaveLength(2)
  for (const entry of [x, y]) {
    expect(Object.keys(entry).sort()).toEqual(['replaces_revision', 'value'])
    expect(Object.keys(entry.value).sort()).toEqual(['capsule', 'changed_by', 'changed_ms', 'person', 'revision', 'schema', 'scope', 'setting', 'value'])
    expect(fitsSchema('urn:capsuleer:setting-value:1', undefined, entry.value), JSON.stringify(entry.value)).toBe(true)
    expect(entry.value).toMatchObject({ schema: 'capsuleer/setting-value@1', capsule: CAS_FLOAT, scope: 'personal', person: ANN })
    expect(Number.isInteger(entry.value.value)).toBe(true)
    expect(entry.value.changed_ms).toBeGreaterThanOrEqual(before); expect(entry.value.changed_ms).toBeLessThanOrEqual(Date.now())
    expect(entry.value.changed_by).toMatch(/\S/)
  }
  expect([x.value.setting, x.value.value, x.value.revision, x.replaces_revision]).toEqual([X, 220, 5, 4])
  expect([y.value.setting, y.value.value, y.value.revision, y.replaces_revision]).toEqual([Y, 310, 1, null])
  expect(fake.world.revision).toBe(4)
  expect(position(at()), 'an accepted save keeps the capsule where it was dropped').toEqual({ left: 220, top: 310 })
  expect(alerts(at())).toEqual([])
})

// Ticket 2287: Escape cancels an arrow-key move in progress. The capsule goes back exactly where it was and the drop
// waiting 600 ms after the last key never saves (REQ-0032).
test('2287 Escape cancels a keyboard move: the capsule goes back exactly and the waiting drop saves nothing', async () => {
  const { at, grip: button, fake } = await start({ values: [personal(X, 200, 4)] })
  clock()
  expect(position(at())).toEqual({ left: 200, top: 260 })
  press(button(), 'ArrowRight'); await settle(100)
  press(button(), 'ArrowDown'); await settle(100)
  expect(position(at()), 'the arrow keys moved it').toEqual({ left: 210, top: 270 })
  press(button(), 'Escape')
  expect(position(at()), 'Escape puts it back exactly where it was').toEqual({ left: 200, top: 260 })
  await settle(1200)
  expect(fake.changeSets(), 'a cancelled move saves nothing').toEqual([])
  expect(alerts(at())).toEqual([])
})

test('Done 3: the next drop replaces the revisions the last save produced, at the world revision it left', async () => {
  const { grip: button, fake } = await start({ values: [personal(X, 200, 4)] })
  press(button(), 'ArrowRight')
  await waitFor(() => expect(fake.world.revision).toBe(4), { timeout: 2000 })
  await settle()
  press(button(), 'ArrowUp', true)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(2), { timeout: 2000 })
  const change = fake.changeSets()[1], [x, y] = sets(change)
  expect(change.base_world_revision).toBe(4)
  expect([x.value.value, x.value.revision, x.replaces_revision, y.value.value, y.value.revision, y.replaces_revision])
    .toEqual([210, 6, 5, 210, 2, 1])
})

test('Done 3: the saved values are the drawn position after the clamp, relative to the content origin', async () => {
  rects({ left: 40, top: 70 })
  const { at, grip: button, fake } = await start({ values: [personal(X, 10000, 2)] })
  // jsdom has no ResizeObserver; measure again once the app root's ref is in, as floating.test.tsx does.
  act(() => window.dispatchEvent(new Event('resize')))
  expect(position(at()), 'float_x 10000 is drawn at 1440 - 220').toEqual({ left: 1220, top: 330 })
  press(button(), 'ArrowLeft')
  expect(position(at())).toEqual({ left: 1210, top: 330 })
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1), { timeout: 2000 })
  const [x, y] = sets(fake.changeSets()[0])
  expect([x.value.value, y.value.value], 'drawn minus the origin: 1210 - 40 and 330 - 70').toEqual([1170, 260])
})

test.each<[string, FakeStore, (fake: ReturnType<typeof fakeStore>) => void]>([
  ['a refusal from the store', { reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ code: 'R_SOMETHING', message: 'refused' }] }) } } }, () => {}],
  ['an unreachable store', { unreachableWrites: true }, () => {}],
  ['a stale revision (another writer stored float_x after load)', {}, fake => fake.writeValue(personal(X, 500, 5))],
])('Done 4: on %s the capsule goes back where it was and shows one contained error', async (_, store, interfere) => {
  const { at, grip: button, fake, container } = await start({ values: [personal(X, 200, 4)], ...store })
  interfere(fake)
  press(button(), 'ArrowRight', true)
  expect(position(at())).toEqual({ left: 250, top: 260 })
  await waitFor(() => expect(alerts(at())).toHaveLength(1), { timeout: 2000 })
  expect(position(at()), 'put back where it was before the move').toEqual({ left: 200, top: 260 })
  expect(section(container, 'cas.pages.home.text'), 'the rest of the frame still draws').not.toBeNull()
  expect(alerts(section(container, 'cas.app')!).length, 'one error, on the capsule').toBe(1)
})

test('Done 4: without a store address, moving works for the session and calls no store', async () => {
  window.history.replaceState(null, '', '/?image=/saved-image.json')
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => structuredClone(cas) })
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<App />)
  await waitFor(() => expect(section(container, CAS_FLOAT)).not.toBeNull())
  press(grip(section(container, CAS_FLOAT), cas as unknown as AppImage), 'ArrowRight')
  await settle(900)
  expect(position(section(container, CAS_FLOAT))).toEqual({ left: 190, top: 260 })
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/v1/database/'))).toBe(false)
  expect(alerts(section(container, CAS_FLOAT))).toEqual([])
})

test('Done 5: after a reload the capsule draws at the saved position', async () => {
  const first = await start()
  press(first.grip(), 'ArrowRight', true); press(first.grip(), 'ArrowDown')
  await waitFor(() => expect(first.fake.world.revision).toBe(4), { timeout: 2000 })
  cleanup()
  const again = await start({}, first.fake)
  expect(position(again.at())).toEqual({ left: 230, top: 270 })
})

test('Done 5: a second window follows the move through the live world revision', async () => {
  const first = await start()
  const fake = first.fake
  const second = render(<App />)
  await waitFor(() => expect(section(second.container, CAS_FLOAT)).not.toBeNull())
  await settle()
  expect(position(section(second.container, CAS_FLOAT))).toEqual({ left: 180, top: 260 })
  press(first.grip(), 'ArrowLeft', true)
  await waitFor(() => expect(fake.world.revision).toBe(4), { timeout: 2000 })
  act(() => live.publish(4n, 3n))
  await waitFor(() => expect(position(section(second.container, CAS_FLOAT))).toEqual({ left: 130, top: 260 }))
  expect(position(first.at())).toEqual({ left: 130, top: 260 })
})

// ---------- implement round 2: regressions for review task 1921 ----------
// Finding 1: a live update during the keyboard delay (a new store snapshot, or a new image that redraws the grip)
// neither saves the move early nor drops it; the one save comes 600 ms after the last key, at the newest revision.
test.each(['a world-only rise (new store snapshot)', 'an image rise (the grip is redrawn)'] as const)(
  'Edge: %s during the keyboard delay saves nothing early and keeps the move', async kind => {
    const { at, grip: button, fake } = await start()
    clock()
    press(button(), 'ArrowRight', true)
    await settle(250)
    fake.world.revision = 4
    act(() => live.publish(4n, kind.startsWith('an image') ? 4n : 3n))
    await settle(200)
    expect(fake.changeSets(), 'no save before 600 ms after the last key').toEqual([])
    expect(position(at()), "the move survives the update").toEqual({ left: 230, top: 260 })
    press(button(), 'ArrowDown')
    await settle(450)
    expect(fake.changeSets()).toEqual([])
    await waitFor(() => expect(fake.changeSets()).toHaveLength(1), { timeout: 2000 })
    await settle(800)
    expect(fake.changeSets()).toHaveLength(1)
    const change = fake.changeSets()[0], [x, y] = sets(change)
    expect([change.base_world_revision, x.value.value, y.value.value]).toEqual([4, 230, 270])
    expect(position(at())).toEqual({ left: 230, top: 270 })
  })

// jsdom has no PointerEvent; this stand-in carries pointerId beyond MouseEvent's fields (as frame.test.tsx does).
class TestPointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 }
}

// Finding 2: a drag that starts while arrow-key steps wait for their drop takes them over: nothing is saved while
// the pointer is held, and its release saves once, where the drag ended.
test('Edge: a drag started during the keyboard delay saves nothing while held, then once on release', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  clock()
  press(button(), 'ArrowRight')
  await settle(200)
  fireEvent.pointerDown(button(), { button: 0, pointerId: 7, clientX: 100, clientY: 100 })
  fireEvent.pointerMove(button(), { pointerId: 7, clientX: 140, clientY: 130 })
  await settle(900)
  expect(fake.changeSets(), 'no save while the pointer is held').toEqual([])
  expect(position(at())).toEqual({ left: 230, top: 290 })
  fireEvent.pointerUp(button(), { pointerId: 7, clientX: 140, clientY: 130 })
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1), { timeout: 2000 })
  await settle(800)
  expect(fake.changeSets()).toHaveLength(1)
  const [x, y] = sets(fake.changeSets()[0])
  expect([x.value.value, y.value.value]).toEqual([230, 290])
})

// Finding 2, the other order: a keyboard step during a held drag leaves the drop to the release.
test('Edge: an arrow key during a held drag leaves the save to the release', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { grip: button, fake } = await start()
  fireEvent.pointerDown(button(), { button: 0, pointerId: 8, clientX: 100, clientY: 100 })
  fireEvent.pointerMove(button(), { pointerId: 8, clientX: 120, clientY: 100 })
  press(button(), 'ArrowDown')
  await settle(900)
  expect(fake.changeSets()).toEqual([])
  fireEvent.pointerUp(button(), { pointerId: 8 })
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1), { timeout: 2000 })
  const [x, y] = sets(fake.changeSets()[0])
  expect([x.value.value, y.value.value]).toEqual([200, 270])
})

// ---------- implement round 3: one rule for every gesture (lead, 2026-10-31 23:49; review task 1932) ----------
// From the first change of position to the gesture's end the final position is saved exactly once, never while a
// pointer is held, and no move is lost. CAS's floating note starts at 180,260 (content origin 0,0).
async function exactlyOnce(fake: ReturnType<typeof fakeStore>, x: number, y: number, base = 3) {
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1), { timeout: 2000 })
  await settle(800)
  expect(fake.changeSets(), 'saved exactly once').toHaveLength(1)
  const change = fake.changeSets()[0], [sx, sy] = sets(change)
  expect([change.base_world_revision, sx.value.value, sy.value.value]).toEqual([base, x, y])
}
const pointer = (type: string, target: EventTarget, init: PointerEventInit) =>
  act(() => { target.dispatchEvent(new TestPointerEvent(type, { bubbles: true, button: 0, ...init })) })
const down = (target: EventTarget, id: number, x = 100, y = 100) => pointer('pointerdown', target, { pointerId: id, clientX: x, clientY: y })
const drag = (target: EventTarget, id: number, x: number, y: number) => pointer('pointermove', target, { pointerId: id, clientX: x, clientY: y })
const up = (target: EventTarget, id: number, type = 'pointerup') => pointer(type, target, { pointerId: id })
async function held(fake: ReturnType<typeof fakeStore>, ms = 900) {
  await settle(ms)
  expect(fake.changeSets(), 'nothing saved while the pointer is held').toEqual([])
}

test('Gesture (a): arrow keys only save once, 600 ms after the last key', async () => {
  const { at, grip: button, fake } = await start()
  clock()
  press(button(), 'ArrowRight'); await settle(300); press(button(), 'ArrowDown', true); await settle(400)
  expect(fake.changeSets()).toEqual([])
  await exactlyOnce(fake, 190, 310)
  expect(position(at())).toEqual({ left: 190, top: 310 })
})

test('Gesture (b): a drag only saves nothing while held, then once on release', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  down(button(), 1); drag(button(), 1, 150, 140); drag(button(), 1, 160, 150)
  await held(fake)
  expect(position(at())).toEqual({ left: 240, top: 310 })
  up(button(), 1)
  await exactlyOnce(fake, 240, 310)
})

test('Gesture (b) guard: a press and release that move nothing save nothing', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { grip: button, fake } = await start()
  down(button(), 1); up(button(), 1)
  await settle(900)
  expect(fake.changeSets()).toEqual([])
})

test('Gesture (d), the reviewer\'s case: an arrow key with the pointer held still is saved once on release', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  down(button(), 2); press(button(), 'ArrowDown')
  expect(position(at())).toEqual({ left: 180, top: 270 })
  await held(fake)
  up(button(), 2)
  await exactlyOnce(fake, 180, 270)
})

test('Gesture (d): an arrow key between pointer moves; the drag continues from the key\'s position', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  down(button(), 3); drag(button(), 3, 140, 130); press(button(), 'ArrowDown'); drag(button(), 3, 150, 130)
  expect(position(at())).toEqual({ left: 230, top: 300 })
  await held(fake)
  up(button(), 3)
  await exactlyOnce(fake, 230, 300)
})

test.each(['a drag', 'a drag with an arrow key'] as const)('Gesture (e): a live store snapshot during %s saves nothing while held, then once', async kind => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  down(button(), 4); drag(button(), 4, 140, 130)
  if (kind !== 'a drag') press(button(), 'ArrowRight')
  fake.world.revision = 4
  act(() => live.publish(4n, 3n))
  await held(fake)
  const x = kind === 'a drag' ? 220 : 230
  expect(position(at())).toEqual({ left: x, top: 290 })
  up(button(), 4)
  await exactlyOnce(fake, x, 290, 4)
})

test('Gesture (f): the grip redrawn by an image update mid-drag keeps the gesture; the drag goes on and saves once', async () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  const before = button()
  down(before, 5); drag(before, 5, 140, 100)
  const lasting = fake.procedures().filter(name => name === 'lasting').length
  fake.world.revision = 4
  act(() => live.publish(4n, 4n))
  await waitFor(() => expect(fake.procedures().filter(name => name === 'lasting').length, 'the live store read the new image')
    .toBeGreaterThan(lasting))
  await settle()
  await waitFor(() => expect(button(), 'the grip is redrawn in place').toBe(before))
  up(document, 5, 'lostpointercapture') // the capture the grip held before the redraw: not an end
  drag(button(), 5, 160, 100)
  await held(fake)
  expect(position(at())).toEqual({ left: 240, top: 260 })
  up(button(), 5)
  await exactlyOnce(fake, 240, 260, 4)
})

test.each(['pointercancel', 'lostpointercapture'])('Gesture (g): %s during a drag saves the position reached, once', async type => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  const { at, grip: button, fake } = await start()
  down(button(), 6); drag(button(), 6, 130, 120)
  up(button(), 6, type)
  expect(position(at())).toEqual({ left: 210, top: 280 })
  await exactlyOnce(fake, 210, 280)
  drag(button(), 6, 200, 200)
  expect(position(at()), 'the ended gesture no longer follows the pointer').toEqual({ left: 210, top: 280 })
})

// ---------- implement round 4: the grip redrawn mid-gesture keeps the keyboard (review task 1940) ----------
// A live redraw or an image revision redraws the grip in place (App.tsx's drawing); were it replaced, useKeepFocus and
// the gesture record by part identity would give the new grip everything the old one had: the gesture, the capture and
// focus. Keys here go to document.activeElement, and nothing calls focus() after the redraw.
function keyOnFocus(key: string) {
  const target = document.activeElement as HTMLElement
  let handled = false
  act(() => { handled = !fireEvent.keyDown(target, { key }) })
  fireEvent.keyUp(target, { key })
  expect(handled, `${key} on the focused element is handled by the grip`).toBe(true)
}
async function redraw(fake: ReturnType<typeof fakeStore>, button: () => HTMLElement) {
  const before = button()
  expect(document.activeElement, 'the grip has the keyboard before the redraw').toBe(before)
  const lasting = fake.procedures().filter(name => name === 'lasting').length
  fake.world.revision = 4
  act(() => live.publish(4n, 4n))
  await waitFor(() => expect(fake.procedures().filter(name => name === 'lasting').length, 'the live store read the new image')
    .toBeGreaterThan(lasting))
  await settle()
  await waitFor(() => expect(button(), 'the grip is redrawn in place').toBe(before))
  await waitFor(() => expect(document.activeElement, 'the redrawn grip has the keyboard back').toBe(button()))
}

test.each(['a drag', 'a stationary hold'] as const)(
  'Remount: the grip redrawn during %s keeps focus; arrow keys go on moving it, saved once on release', async kind => {
    vi.stubGlobal('PointerEvent', TestPointerEvent)
    const { at, grip: button, fake } = await start()
    down(button(), 9)
    if (kind === 'a drag') drag(button(), 9, 140, 100)
    await redraw(fake, button)
    up(document, 9, 'lostpointercapture') // the capture the grip held before the redraw: not an end
    keyOnFocus('ArrowDown')
    const x = kind === 'a drag' ? 220 : 180
    expect(position(at())).toEqual({ left: x, top: 270 })
    await held(fake)
    up(button(), 9)
    await exactlyOnce(fake, x, 270, 4)
  })

test('Remount: the grip redrawn during the keyboard delay keeps focus; the next key moves it, saved once 600 ms later', async () => {
  const { at, grip: button, fake } = await start()
  clock()
  press(button(), 'ArrowRight')
  await settle(200)
  await redraw(fake, button)
  keyOnFocus('ArrowDown')
  expect(position(at())).toEqual({ left: 190, top: 270 })
  await settle(450)
  expect(fake.changeSets(), 'no save before 600 ms after the last key').toEqual([])
  await exactlyOnce(fake, 190, 270, 4)
})
