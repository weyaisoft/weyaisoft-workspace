// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// #2248 spec. Expected red: the app ignores layout.locked in every gesture and grip.
// The fixture enables all four handle kinds first; cancellation is tested independently
// from hiding them, including release after unlock and a pending keyboard save.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { useFloatMoves } from './stacking'
import { useDockMoves } from './drag-move'
import { withStoredValues } from './store'
import { setting, type AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { fakeStore, stored, PROFILE, storeQuery } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
vi.mock('./bar-runtime', () => ({ useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {} }) }))

const ROOT = 'cas.app', FLOAT = 'cas.floating', DOCK = 'lock.middle', BAR = 'cas.navigation', LOCK = 'layout.locked'
const selectors = { docked: `[data-capsule-id="${DOCK}"] .move-grip`,
  float: `[data-capsule-id="${FLOAT}"] .move-grip`, resize: `[data-capsule-id="${FLOAT}"] .resize-grip`,
  bar: `[data-capsule-id="${BAR}"] .bar-grip` }
function fixture(locked = false): AppImage {
  const image = structuredClone(cas) as unknown as AppImage
  setFixed(image.capsules[ROOT], LOCK, locked)
  for (const [key, value] of Object.entries({ 'placement.moves': 'anywhere', 'layout.resize_x': true,
    'layout.resizable': true, 'layout.width': 300, 'layout.height': 200,
    'placement.float_x': 20, 'placement.float_y': 20 })) setFixed(image.capsules[FLOAT], key, value)
  setFixed(image.capsules[BAR], 'behaviour.show', 'always')
  setFixed(image.capsules[BAR], 'layout.resizable', true)
  for (const [order, id] of ['lock.first', DOCK, 'lock.last', 'lock.partner'].entries()) {
    const c = structuredClone(image.capsules['cas.pages.home.text'])
    c.declaration.id = id
    c.home = { capsule: id === 'lock.partner' ? 'lock.host' : 'cas.pages.home', host: id === 'lock.partner' ? 'children' : 'main', revision: 1 }
    c.text = { ...c.text, title_key: `${id}.title` }
    for (const [key, value] of Object.entries({ 'placement.target': 'home', 'placement.moves': 'anywhere',
      'placement.order': order, 'interaction.menu': 'menus.default' })) setFixed(c, key, value)
    image.capsules[id] = c
    image.text['en-GB'][`${id}.title`] = { text: id }
  }
  const host = structuredClone(image.capsules.header)
  host.declaration.id = 'lock.host'; host.home = { capsule: 'cas.pages.home', host: 'main', revision: 1 }
  image.capsules['lock.host'] = host
  return image
}
class Pointer extends MouseEvent {
  readonly pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 7 }
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('PointerEvent', Pointer)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = parseFloat(this.style.width) || 600, height = parseFloat(this.style.height) || 400
    return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON() {} } as DOMRect
  })
})
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, '', '/')
  delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})
const at = (id: string) => document.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const pointer = (type: string, target: EventTarget, x = 100, y = 100) =>
  act(() => { target.dispatchEvent(new Pointer(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) })
const handles = () => [...document.querySelectorAll('.move-grip, .resize-grip, .bar-grip')]
const geometry = () => [FLOAT, BAR].map(id => [at(id).style.left, at(id).style.top, at(id).style.width, at(id).style.height])
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

test.each(Object.entries(selectors))('D2: %s grip disappears on lock and returns on unlock without remounting the view', (_, selector) => {
  const view = render(<ImageView image={fixture()} appId={ROOT} />)
  expect(document.querySelector(selector), 'the unlocked control exists').not.toBeNull()
  view.rerender(<ImageView image={fixture(true)} appId={ROOT} />)
  expect(document.querySelector(selector), 'locked handles are absent from the DOM').toBeNull()
  view.rerender(<ImageView image={fixture()} appId={ROOT} />)
  expect(document.querySelector(selector)).not.toBeNull()
})

test('D2 edge: only the selected app controls the lock; a child or another app does not lock it', () => {
  const image = fixture()
  setFixed(image.capsules[FLOAT], LOCK, true)
  const other = structuredClone(image.capsules[ROOT]); other.declaration.id = 'other.app'
  setFixed(other, LOCK, true); image.capsules['other.app'] = other
  render(<ImageView image={image} appId={ROOT} />)
  for (const selector of Object.values(selectors)) expect(document.querySelector(selector)).not.toBeNull()
})

test('D1/D2: absent lock stays unlocked; shared true locks; personal false overrides shared true', () => {
  const image = fixture(); delete image.capsules[ROOT].settings[LOCK]
  const view = render(<ImageView image={image} appId={ROOT} />)
  expect(handles().length).toBeGreaterThan(0)
  const shared = stored(ROOT, LOCK, 'shared', true)
  const locked = withStoredValues(image, [shared], PROFILE)
  expect(locked.errors).toEqual([])
  expect(setting(locked.image.capsules[ROOT], LOCK)).toBe(true)
  view.rerender(<ImageView image={locked.image} appId={ROOT} />)
  expect(handles()).toEqual([])
  const unlocked = withStoredValues(image, [shared, stored(ROOT, LOCK, 'personal', false)], PROFILE)
  expect(unlocked.errors).toEqual([])
  view.rerender(<ImageView image={unlocked.image} appId={ROOT} />)
  expect(handles().length).toBeGreaterThan(0)
})

test.each(['place', 'reorder', 'swap', 'step', 'resize', 'grab', 'resize grab'] as const)(
  'D2: locked %s controller refuses a move even if a caller retained the command', async command => {
    const image = fixture(true), elements = new Map<string, HTMLElement>()
    const element = document.createElement('section'); element.dataset.floating = 'true'; elements.set(FLOAT, element)
    const view = renderHook(() => useFloatMoves(image, ROOT, elements))
    act(() => {
      const moves = view.result.current.moves
      if (command === 'place') moves.place(DOCK, 'float')
      if (command === 'reorder') moves.reorder(DOCK, [{ capsule: DOCK, value: 5 }])
      if (command === 'swap') moves.swap(DOCK, [{ capsule: DOCK, target: 'lock.host/children', order: 2 },
        { capsule: 'lock.partner', target: 'cas.pages.home/main', order: 1 }])
      if (command === 'step') moves.step(FLOAT, 10, 0)
      if (command === 'resize') moves.resize!.step(FLOAT, 10, 0)
      if (command === 'grab' || command === 'resize grab') {
        const controller = command === 'grab' ? moves : moves.resize!
        controller.grab(FLOAT, new Pointer('pointerdown', { button: 0, clientX: 100, clientY: 100 }) as PointerEvent)
      }
    })
    if (command.endsWith('grab')) pointer('pointermove', window, 150, 130)
    expect([...view.result.current.targets]).toEqual([])
    expect(view.result.current.moves.at(FLOAT)).toBeUndefined()
    expect(view.result.current.moves.resize!.at(FLOAT)).toBeUndefined()
  })

test('D2: a retained docked-drag controller cannot start while locked', () => {
  const image = fixture(true)
  render(<ImageView image={image} appId={ROOT} />)
  const elements = new Map([...document.querySelectorAll<HTMLElement>('[data-capsule-id]')].map(e => [e.dataset.capsuleId!, e]))
  const place = vi.fn(), moves = { at: () => undefined, subscribe: () => () => {}, held: () => undefined,
    step() {}, grab() {}, place, reorder() {}, swap() {} }
  const view = renderHook(() => useDockMoves(image, 'en-GB', ROOT, elements, moves, 0))
  act(() => view.result.current.grab(DOCK, new Pointer('pointerdown', { button: 0, clientX: 100, clientY: 100 }) as PointerEvent))
  expect(view.result.current.held(DOCK)).toBeUndefined()
  expect(document.querySelector('[data-drop-target]')).toBeNull()
  pointer('pointermove', window, 150, 130); pointer('pointerup', window, 150, 130)
  expect(place).not.toHaveBeenCalled()
})

test.each(['Fold', 'Help', 'Rename'] as const)('D2 control: %s still works with the app locked', async action => {
  const image = fixture(true), host = image.capsules['lock.host']
  // This fixture's panel has a body to fold and keeps its fold for this session.
  host.settings['behaviour.foldable'] = { policy: 'on', layers: { own: { value: true } } }
  setFixed(host, 'state.fold_kept', 'session')
  const fake = fakeStore({ image, values: [] })
  history.replaceState(null, '', storeQuery()); vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  await waitFor(() => expect(at('lock.partner')).not.toBeNull())
  fireEvent.contextMenu(at('lock.host'))
  const item = screen.getByRole('menuitem', { name: new RegExp(`^${action}`) })
  expect(item).not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(item)
  if (action === 'Fold') expect(at('lock.partner')).toBeNull()
  else {
    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    if (action === 'Rename') {
      fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'New name while locked' } })
      fireEvent.click(within(dialog).getByRole('button', { name: /^Save$/ }))
      await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
      expect(fake.changeSets()[0].set).toEqual([expect.objectContaining({
        value: expect.objectContaining({ capsule: 'lock.host', setting: 'text.name', value: 'New name while locked' }),
      })])
    }
  }
})

test.each(['docked', 'float', 'resize', 'bar', 'float keys', 'resize keys'] as const)(
  'D2 live: locking cancels an active %s gesture; release and unlock cannot save it', async kind => {
    const fake = fakeStore({ image: fixture(), values: [] })
    history.replaceState(null, '', storeQuery())
    vi.stubGlobal('fetch', fake.fetch)
    render(<App />)
    await waitFor(() => expect(at(FLOAT)).not.toBeNull())
    await waitFor(() => expect(live.connections.some(c => c.isActive)).toBe(true))
    const selector = selectors[kind === 'float keys' ? 'float' : kind === 'resize keys' ? 'resize' : kind]
    const handle = document.querySelector<HTMLElement>(selector)!
    expect(handle).not.toBeNull()
    const before = geometry()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    if (kind.endsWith('keys')) fireEvent.keyDown(handle, { key: 'ArrowRight' })
    else if (kind === 'bar') {
      fireEvent.mouseDown(handle, { clientX: 100 }); fireEvent.mouseMove(window, { clientX: 150 })
    } else {
      pointer('pointerdown', handle); pointer('pointermove', window, 150, 130)
      if (kind === 'docked') {
        const target = document.querySelector<HTMLElement>('[data-drop-target="lock.host/children"]')!
        expect(target).not.toBeNull()
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target })
        pointer('pointermove', window, 150, 130)
      }
    }
    if (kind !== 'docked') expect(geometry(), 'the gesture actually changed geometry').not.toEqual(before)
    else expect(document.querySelector('[data-drop-target]')).not.toBeNull()
    fake.writeValue(stored(ROOT, LOCK, 'personal', true))
    act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
    await tick(0)
    // The HTTP refresh may finish on a later task even with the debounce flushed.
    // Advance in 1 ms steps so the 600 ms keyboard deadline still detects a save
    // before cancellation, while waiting for delivery rather than one event turn.
    await vi.waitFor(async () => { await tick(0); expect(handles()).toEqual([]) }, { interval: 1 })
    // Cancellation must detach listeners and timers immediately, even before the pointer is released.
    expect(handles(), 'live lock hides every handle').toEqual([])
    expect(document.querySelector('[data-drop-target]')).toBeNull()
    expect(geometry(), 'an unfinished gesture rolls back').toEqual(before)
    pointer('pointerup', window, 150, 130); fireEvent.mouseUp(window)
    await tick(1000)
    expect(fake.changeSets()).toEqual([])
    fake.writeValue(stored(ROOT, LOCK, 'personal', false, { revision: 2 }))
    act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
    await tick(0)
    await vi.waitFor(async () => { await tick(0); expect(document.querySelector(selector)).not.toBeNull() }, { interval: 1 })
    expect(document.querySelector(selector)).not.toBeNull()
    pointer('pointermove', window, 180, 160); pointer('pointerup', window, 180, 160)
    fireEvent.mouseMove(window, { clientX: 180 }); fireEvent.mouseUp(window)
    await tick(1000)
    expect(geometry()).toEqual(before)
    expect(fake.changeSets()).toEqual([])
  })

test.each(['mouse', 'keyboard'] as const)('D2: Move is disabled with the translated lock reason by %s, Help still works', by => {
  const image = fixture(true)
  // Discover the new key rather than imposing its spelling; changing its value proves it is used.
  const reason = Object.entries(image.text['en-GB']).find(([, value]) => value.text === 'The layout is locked')
  expect(reason, 'the new reason is in the compiled text table').toBeDefined()
  image.text['en-GB'][reason![0]] = { ...reason![1], text: 'Layout sealed for this test' }
  render(<ImageView image={image} appId={ROOT} />)
  fireEvent.contextMenu(at(DOCK))
  const move = screen.getByRole('menuitem', { name: /^Move/ })
  expect(move).toHaveAttribute('aria-disabled', 'true')
  expect(move).toHaveTextContent('Layout sealed for this test')
  if (by === 'mouse') fireEvent.click(move)
  else { act(() => move.focus()); fireEvent.keyDown(move, { key: 'Enter' }); fireEvent.keyDown(move, { key: 'ArrowRight' }) }
  expect(screen.getAllByRole('menu')).toHaveLength(1)
  const help = screen.getByRole('menuitem', { name: /^Help/ })
  expect(help).not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(help)
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('D2: an already open Move submenu loses every enabled destination, reorder and swap after locking', () => {
  const view = render(<ImageView image={fixture()} appId={ROOT} />)
  fireEvent.contextMenu(at(DOCK))
  fireEvent.click(screen.getByRole('menuitem', { name: /^Move/ }))
  const submenu = screen.getAllByRole('menu').at(-1)!
  for (const label of [/^Earlier/, /^Later/, /^Swap with/, /^Float/])
    expect(within(submenu).getByRole('menuitem', { name: label })).not.toHaveAttribute('aria-disabled', 'true')
  view.rerender(<ImageView image={fixture(true)} appId={ROOT} />)
  const move = screen.getByRole('menuitem', { name: /^Move/ })
  expect(move).toHaveAttribute('aria-disabled', 'true')
  // Implementations may close the disabled submenu or keep its entries disabled with their reason.
  for (const menu of screen.getAllByRole('menu').slice(1))
    for (const item of within(menu).getAllByRole('menuitem')) {
      expect(item).toHaveAttribute('aria-disabled', 'true')
      expect(item).toHaveTextContent('The layout is locked')
    }
})

test('D2 edge: locking restores the position before a second gesture, keeping an earlier completed session move', async () => {
  vi.useFakeTimers()
  const image = fixture(), elements = new Map<string, HTMLElement>()
  const view = renderHook(({ image }) => useFloatMoves(image, ROOT, elements), { initialProps: { image } })
  act(() => view.result.current.moves.step(FLOAT, 10, 0))
  await tick(600)
  const before = view.result.current.moves.at(FLOAT)
  expect(before).toBeDefined()
  act(() => view.result.current.moves.step(FLOAT, 20, 0))
  expect(view.result.current.moves.at(FLOAT)).not.toEqual(before)
  view.rerender({ image: fixture(true) })
  expect(view.result.current.moves.at(FLOAT)).toEqual(before)
  view.rerender({ image: fixture() })
  await tick(1000)
  expect(view.result.current.moves.at(FLOAT)).toEqual(before)
})

test('D2 edge: callbacks retained before locking consult the current app lock', () => {
  const elements = new Map<string, HTMLElement>()
  const view = renderHook(({ image }) => useFloatMoves(image, ROOT, elements), { initialProps: { image: fixture() } })
  const old = view.result.current.moves
  view.rerender({ image: fixture(true) })
  act(() => {
    old.step(FLOAT, 10, 0)
    old.place(DOCK, 'float')
    old.reorder(DOCK, [{ capsule: DOCK, value: 8 }])
    old.swap(DOCK, [{ capsule: DOCK, target: 'lock.host/children', order: 1 }])
  })
  expect(view.result.current.moves.at(FLOAT)).toBeUndefined()
  expect([...view.result.current.targets]).toEqual([])
})
