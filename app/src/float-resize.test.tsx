// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// Ticket 2154 spec. Expected red: float geometry ignores layout sizes and no Resize button exists.
// jsdom measures the inline outer box; real layout, overflow and grip containment are covered in the browser suite.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { setting, type AppImage } from './image'
import { fitsSchema } from './keys'
import { withStoredValues } from './store'
import { setFixed } from './fixtures/compiled'
import { DB, STORE, fakeStore, stored, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const ID = 'cas.floating', ROOT = 'cas.app', NAME = 'Resize this panel', KEY = 'cas.app.resize', ANN = 'ann'
const W = 'layout.width', H = 'layout.height', X = 'layout.resize_x', Y = 'layout.resizable'
function fixture(values: Record<string, unknown> = {}) {
  const image = structuredClone(cas) as unknown as AppImage
  for (const [key, value] of Object.entries({ 'placement.target': 'float', 'placement.moves': 'nowhere',
    'placement.float_x': 20, 'placement.float_y': 20, 'placement.float_width': 260,
    'appearance.frameless': false, [X]: true, [Y]: true, [W]: 300, [H]: 200,
    'layout.min_width': 40, 'layout.max_width': 4000, 'layout.min_height': 40, 'layout.max_height': 4000, ...values }))
    setFixed(image.capsules[ID], key, value)
  // A translated word isolates the naming contract from the separate missing-CAS-key test.
  image.text['en-GB'][KEY] = { ...image.text['en-GB']['cas.app.move'], text: NAME }
  return image
}
const capsule = (container: HTMLElement) => container.querySelector<HTMLElement>(`[data-capsule-id="${ID}"]`)!
const handles = (element: HTMLElement) => within(element).queryAllByRole('button', { name: NAME })
  .filter(button => button.closest('[data-capsule-id]') === element)
function grip(element: HTMLElement) {
  const found = handles(element)
  expect(found, 'one resize button named by cas.app.resize in the floating capsule').toHaveLength(1)
  return found[0]
}
const box = (element: HTMLElement) => {
  const r = element.getBoundingClientRect()
  return { width: r.width, height: r.height }
}
function draw(image = fixture()) {
  const view = render(<ImageView image={image} appId={ROOT} />)
  return { ...view, at: () => capsule(view.container) }
}
class Pointer extends MouseEvent {
  readonly pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1 }
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('PointerEvent', Pointer)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const floating = this.dataset.capsuleId === ID && this.dataset.floating === 'true'
    const width = floating ? parseFloat(this.style.width) || 260 : 600
    const height = floating ? parseFloat(this.style.height) || 120 : 400
    return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON() {} } as DOMRect
  })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, '', '/') })
const press = (target: HTMLElement, key: string, shiftKey = false) => {
  act(() => target.focus())
  fireEvent.keyDown(target, { key, shiftKey }); fireEvent.keyUp(target, { key, shiftKey })
  expect(document.activeElement, 'the resize button keeps focus').toBe(target)
}
const pointer = (type: string, target: EventTarget, x = 100, y = 100, id = 1, button = 0) =>
  act(() => { target.dispatchEvent(new Pointer(type, { bubbles: true, cancelable: true, pointerId: id, button, clientX: x, clientY: y })) })
const clock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const personal = (key: string, value: number, revision = 1) => stored(ID, key, 'personal', value,
  { person: ANN, changed_by: ANN, revision })
async function start(overrides: FakeStore = {}, fake = fakeStore({ image: fixture(), values: [], ...overrides })) {
  history.replaceState(null, '', `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${ANN}`)
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(capsule(view.container)).not.toBeNull())
  return { ...view, fake, at: () => capsule(view.container), handle: () => grip(capsule(view.container)) }
}
type Entry = { value: Record<string, unknown>; replaces_revision: number | null }
function saved(fake: ReturnType<typeof fakeStore>, expected: Record<string, number>, revisions: Record<string, number | null> = {}, base = 3) {
  expect(fake.changeSets(), 'one change set for the whole gesture').toHaveLength(1)
  const change = fake.changeSets()[0], entries = change.set as Entry[]
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: ANN },
    base_world_revision: base, check_only: false, put: [], delete: [], text: {} })
  expect(change.intent).toMatch(/\S/)
  for (const field of ['reset', 'state', 'state_reset']) expect(change[field] ?? []).toEqual([])
  expect(Object.fromEntries(entries.map(e => [e.value.setting, e.value.value]))).toEqual(expected)
  expect(entries).toHaveLength(Object.keys(expected).length)
  for (const entry of entries) {
    const key = String(entry.value.setting), revision = revisions[key] ?? null
    expect(Object.keys(entry).sort()).toEqual(['replaces_revision', 'value'])
    expect(entry.replaces_revision).toBe(revision)
    expect(entry.value).toMatchObject({ capsule: ID, scope: 'personal', person: ANN, changed_by: ANN, revision: (revision ?? 0) + 1 })
    expect(fitsSchema('urn:capsuleer:setting-value:1', undefined, entry.value), JSON.stringify(entry.value)).toBe(true)
  }
}

test('Done 2: en-GB source and emitted CAS have the new Resize word', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../packages/cas/frame/text.en-GB.json', 'utf8'))
  expect(source.entries[KEY]).toBe('Resize')
  expect((cas as unknown as AppImage).text['en-GB'][KEY]?.text).toBe('Resize')
})

test.each([
  ['resolved dimensions', {}, 300, 200],
  ['both -1 (auto)', { [W]: -1, [H]: -1 }, 260, 120],
  ['width auto alone', { [W]: -1 }, 260, 200],
  ['height auto alone', { [H]: -1 }, 300, 120],
  ['horizontal dependency off', { [X]: false }, 260, 200],
  ['vertical dependency off', { [Y]: false }, 300, 120],
  ['both dependencies off', { [X]: false, [Y]: false }, 260, 120],
  ['minimum limits', { [W]: 60, [H]: 50, 'layout.min_width': 180, 'layout.min_height': 140 }, 180, 140],
  ['maximum limits', { [W]: 800, [H]: 700, 'layout.max_width': 340, 'layout.max_height': 240 }, 340, 240],
  ['viewport limits', { [W]: 4000, [H]: 4000 }, 1440, 900],
] as [string, Record<string, unknown>, number, number][])(
  'Done 1: %s are drawn without mutating the image', (_, values, width, height) => {
    const image = fixture(values), before = structuredClone(image)
    expect(box(draw(image).at())).toEqual({ width, height })
    expect(image).toEqual(before)
  })

test('Done 1: absent size values use the catalogue auto defaults', () => {
  const image = fixture()
  delete image.capsules[ID].settings[W]; delete image.capsules[ID].settings[H]
  expect(box(draw(image).at())).toEqual({ width: 260, height: 120 })
})

test('Done 2: absent resize flags leave both dimensions auto and draw no grip', () => {
  const image = fixture()
  delete image.capsules[ID].settings[X]; delete image.capsules[ID].settings[Y]
  const view = draw(image)
  expect(handles(view.at())).toEqual([])
  expect(box(view.at())).toEqual({ width: 260, height: 120 })
})

test('Done 1: resolved personal sizes override shared and own sizes, including limits', () => {
  const applied = withStoredValues(fixture(), [stored(ID, W, 'shared', 500), personal(W, 350),
    personal(H, 250), stored(ID, 'layout.max_width', 'shared', 330)], ANN)
  expect(applied.errors).toEqual([])
  expect(box(draw(applied.image).at())).toEqual({ width: 330, height: 250 })
})

test('Done 1: viewport wins over minimum; shrinking and restoring it never saves or changes stored sizes', async () => {
  const view = await start({ image: fixture({ [W]: 700, [H]: 600, 'layout.min_width': 500, 'layout.min_height': 400 }) })
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(375)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(300)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(box(view.at())).toEqual({ width: 375, height: 300 })
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  act(() => window.dispatchEvent(new Event('resize')))
  expect(box(view.at())).toEqual({ width: 700, height: 600 })
  expect(view.fake.changeSets()).toEqual([])
})

test.each([[true, true, 1], [true, false, 1], [false, true, 1], [false, false, 0]])(
  'Done 2: resize_x=%s and resizable=%s draw %s resize buttons', (x, y, count) => {
    const { at } = draw(fixture({ [X]: x, [Y]: y }))
    expect(handles(at())).toHaveLength(count as number)
    if (count) { const button = grip(at()); expect(button.tagName).toBe('BUTTON'); expect(button.tabIndex).toBeGreaterThanOrEqual(0) }
    else { const before = box(at()); press(at(), 'ArrowRight'); expect(box(at())).toEqual(before) }
  })

test('Scope: a docked capsule gets no floating resize button', () => {
  expect(handles(draw(fixture({ 'placement.target': 'home' })).at())).toEqual([])
})

test('Done 2: arrow keys grow and shrink by 10, Shift by 50; the session size survives redraw', () => {
  const image = fixture(), view = draw(image), handle = grip(view.at())
  for (const [key, shift, width, height] of [['ArrowRight', false, 310, 200], ['ArrowDown', true, 310, 250],
    ['ArrowLeft', true, 260, 250], ['ArrowUp', false, 260, 240]] as const) {
    press(handle, key, shift); expect(box(view.at())).toEqual({ width, height })
  }
  view.rerender(<ImageView image={structuredClone(image)} appId={ROOT} />)
  expect(box(view.at())).toEqual({ width: 260, height: 240 })
  expect(setting(image.capsules[ID], W)).toBe(300)
})

test('Done 3: without a store, resizing lasts for the session and calls no store', async () => {
  history.replaceState(null, '', '/?image=/resize-fixture.json')
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => fixture() })
  vi.stubGlobal('fetch', fetcher)
  const view = render(<App />)
  await waitFor(() => expect(capsule(view.container)).not.toBeNull())
  const handle = grip(capsule(view.container))
  clock(); press(handle, 'ArrowRight'); await tick(1000)
  expect(box(capsule(view.container))).toEqual({ width: 310, height: 200 })
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/v1/database/'))).toBe(false)
  expect(within(capsule(view.container)).queryAllByRole('alert')).toEqual([])
})

test.each([[true, false, 310, 120], [false, true, 260, 210]] as const)(
  'Done 2: keys change only enabled sides (resize_x=%s, resizable=%s)', (x, y, width, height) => {
    const view = draw(fixture({ [X]: x, [Y]: y })), handle = grip(view.at())
    press(handle, 'ArrowRight'); press(handle, 'ArrowDown')
    expect(box(view.at())).toEqual({ width, height })
  })

test('Edge: resizing auto dimensions starts from the drawn box, not -1', () => {
  const view = draw(fixture({ [W]: -1, [H]: -1 })), handle = grip(view.at())
  press(handle, 'ArrowRight'); press(handle, 'ArrowDown')
  expect(box(view.at())).toEqual({ width: 270, height: 130 })
})

test('Done 2: keyboard resizing stops at minimum, maximum and viewport limits', () => {
  const view = draw(fixture({ 'layout.min_width': 290, 'layout.max_width': 320,
    'layout.min_height': 190, 'layout.max_height': 220 })), handle = grip(view.at())
  press(handle, 'ArrowLeft', true); press(handle, 'ArrowUp', true)
  expect(box(view.at())).toEqual({ width: 290, height: 190 })
  press(handle, 'ArrowRight', true); press(handle, 'ArrowDown', true)
  expect(box(view.at())).toEqual({ width: 320, height: 220 })
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(305)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(205)
  act(() => window.dispatchEvent(new Event('resize')))
  press(handle, 'ArrowRight', true); press(handle, 'ArrowDown', true)
  expect(box(view.at())).toEqual({ width: 305, height: 205 })
})

test('Done 3: the keyboard gesture saves both changed sides once, exactly 600 ms after the LAST key', async () => {
  const view = await start({ values: [personal(W, 280, 4)] }), handle = view.handle()
  clock(); press(handle, 'ArrowRight'); await tick(400)
  expect(view.fake.changeSets()).toEqual([])
  press(handle, 'ArrowDown', true); await tick(599)
  expect(view.fake.changeSets()).toEqual([])
  await tick(1)
  saved(view.fake, { [W]: 290, [H]: 250 }, { [W]: 4 })
  await tick(1000); expect(view.fake.changeSets()).toHaveLength(1)
})

test('Done 3: an unchanged enabled side is omitted from the personal save', async () => {
  const view = await start(), handle = view.handle()
  clock(); press(handle, 'ArrowRight'); await tick(600)
  saved(view.fake, { [W]: 310 })
})

test.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
  'Done 3: a drag saves nothing while held, then once on %s', async end => {
    const view = await start(), handle = view.handle()
    clock(); pointer('pointerdown', handle); pointer('pointermove', window, 140, 130)
    expect(box(view.at())).toEqual({ width: 340, height: 230 })
    await tick(900); expect(view.fake.changeSets()).toEqual([])
    pointer(end, handle, 140, 130); await tick(0)
    saved(view.fake, { [W]: 340, [H]: 230 })
    pointer('pointerup', window, 140, 130); await tick(1000)
    expect(view.fake.changeSets()).toHaveLength(1)
  })

test.each([[true, false, { [W]: 340 }], [false, true, { [H]: 230 }]] as const)(
  'Done 3: pointer changes and saves only enabled axes (resize_x=%s, resizable=%s)', async (x, y, expected) => {
    const view = await start({ image: fixture({ [X]: x, [Y]: y }) }), handle = view.handle()
    clock(); pointer('pointerdown', handle); pointer('pointermove', window, 140, 130); pointer('pointerup', handle, 140, 130)
    await tick(0); saved(view.fake, expected)
    expect(box(view.at())).toEqual({ width: x ? 340 : 260, height: y ? 230 : 120 })
  })

test('Done 3: Escape during a drag restores both dimensions and saves nothing, even after release', async () => {
  const view = await start(), handle = view.handle()
  clock(); pointer('pointerdown', handle); pointer('pointermove', window, 150, 150)
  expect(box(view.at())).toEqual({ width: 350, height: 250 })
  fireEvent.keyDown(handle, { key: 'Escape' })
  expect(box(view.at())).toEqual({ width: 300, height: 200 })
  pointer('pointerup', window, 150, 150); await tick(1000)
  expect(view.fake.changeSets()).toEqual([])
})

test('Edge: no movement, a secondary button and another pointer save nothing', async () => {
  const view = await start(), handle = view.handle()
  clock(); pointer('pointerdown', handle); pointer('pointerup', handle)
  pointer('pointerdown', handle, 100, 100, 2, 2); pointer('pointermove', window, 160, 160, 2); pointer('pointerup', window, 160, 160, 2)
  pointer('pointerdown', handle); pointer('pointermove', window, 180, 180, 9); pointer('pointerup', window, 180, 180, 9)
  expect(box(view.at())).toEqual({ width: 300, height: 200 })
  pointer('pointerup', handle); await tick(1000)
  expect(view.fake.changeSets()).toEqual([])
})

test.each(['key then pointer', 'pointer then key'])(
  'Edge: %s is one gesture and cannot save while the pointer is held', async order => {
    const view = await start(), handle = view.handle()
    clock()
    if (order === 'key then pointer') press(handle, 'ArrowRight')
    pointer('pointerdown', handle)
    if (order === 'pointer then key') press(handle, 'ArrowRight')
    await tick(1000); expect(view.fake.changeSets()).toEqual([])
    pointer('pointerup', handle); await tick(0)
    saved(view.fake, { [W]: 310 })
  })

test.each([
  ['refused', { reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ code: 'R_SIZE', message: 'Size refused by policy' }] }) } } }, /Size refused by policy/],
  ['failed', { unreachableWrites: true }, /fetch|reach|save|store/i],
] as [string, FakeStore, RegExp][])(
  'Done 3: a %s save restores the size and shows its reason on that capsule', async (_, overrides, reason) => {
    const view = await start(overrides), handle = view.handle()
    clock(); pointer('pointerdown', handle); pointer('pointermove', window, 150, 140); pointer('pointerup', handle)
    await tick(0)
    expect(box(view.at())).toEqual({ width: 300, height: 200 })
    const alerts = within(view.at()).getAllByRole('alert')
    expect(alerts).toHaveLength(1); expect(alerts[0].textContent).toMatch(reason)
    expect(view.fake.world.revision).toBe(3)
  })

test('Done 3: a saved size survives remount and a live update draws a new personal size', async () => {
  const first = await start(), handle = first.handle()
  clock(); press(handle, 'ArrowRight'); await tick(600)
  saved(first.fake, { [W]: 310 })
  vi.useRealTimers(); first.unmount()
  const second = await start({}, first.fake)
  expect(box(second.at())).toEqual({ width: 310, height: 200 })
  second.fake.writeValue(personal(W, 360, 2)); second.fake.writeValue(personal(H, 280, 1))
  act(() => live.publish(BigInt(second.fake.world.revision), 3n))
  await waitFor(() => expect(box(second.at())).toEqual({ width: 360, height: 280 }))
})

test('Edge: a live update during a held drag does not finish it or save it early', async () => {
  const view = await start(), handle = view.handle()
  clock(); pointer('pointerdown', handle); pointer('pointermove', window, 130, 120)
  view.fake.writeValue(stored('cas.pages.home.text', 'appearance.opacity', 'shared', 90))
  act(() => live.publish(BigInt(view.fake.world.revision), 3n)); await tick(1000)
  expect(view.fake.changeSets()).toEqual([])
  expect(box(view.at())).toEqual({ width: 330, height: 220 })
  pointer('pointerup', view.handle()); await tick(0)
  saved(view.fake, { [W]: 330, [H]: 220 }, {}, view.fake.world.revision - 1)
})
