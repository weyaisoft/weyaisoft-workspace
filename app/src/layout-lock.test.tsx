// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// #2248 spec. Expected red: the app ignores layout.locked in every gesture and grip.
// The fixture enables all four handle kinds first; cancellation is tested independently
// from hiding them, including release after unlock and a pending keyboard save.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { App, ImageView } from './App'
import { useFloatMoves } from './stacking'
import { useDockMoves } from './drag-move'
import { withStoredValues } from './store'
import { setting, type AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { DB, STORE, fakeStore, stored, PROFILE, storeQuery, type ValueDocument, callOf } from './fixtures/store'
import type { FoldStore } from './fold'
import { live } from './fixtures/live-connection'
import cas from './fixtures/cas-unlocked'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

// Issue #659: the shell's Edit layout switch locks every app it frames, the floating note is hidden from Home and the side
// bar is CAS's bar, so the fixture unlocks the shell with the app, shows the note and moves the side bar.
const ROOT = 'cas.app', SHELL = 'cas.shell', FLOAT = 'cas.floating', DOCK = 'lock.middle', BAR = 'cas.sidebar', LOCK = 'layout.locked'
const selectors = { docked: `[data-capsule-id="${DOCK}"] .move-grip`,
  float: `[data-capsule-id="${FLOAT}"] .move-grip`, resize: `[data-capsule-id="${FLOAT}"] .resize-grip`,
  bar: `[data-capsule-id="${BAR}"] .bar-grip` }
function fixture(locked = false): AppImage {
  const image = structuredClone(cas) as unknown as AppImage
  setFixed(image.capsules[ROOT], LOCK, locked)
  setFixed(image.capsules[SHELL], LOCK, locked)
  setFixed(image.capsules[FLOAT], 'placement.shown', true)
  for (const [key, value] of Object.entries({ 'placement.moves': 'anywhere', 'layout.resize_x': true,
    'layout.resizable': true, 'layout.width': 300, 'layout.height': 200,
    'placement.float_x': 20, 'placement.float_y': 20 })) setFixed(image.capsules[FLOAT], key, value)
  setFixed(image.capsules[BAR], 'behaviour.show', 'always')
  setFixed(image.capsules[BAR], 'layout.resizable', true)
  for (const [order, id] of ['lock.first', DOCK, 'lock.last', 'lock.partner'].entries()) {
    const c = structuredClone(image.capsules['cas.pages.home.text'])
    c.declaration.id = id
    c.home = id === 'lock.partner' ? { capsule: 'lock.host', host: 'children', revision: image.capsules.header.declaration.revision }
      : { capsule: 'cas.pages.home', host: 'main', revision: image.capsules['cas.pages.home'].declaration.revision }
    c.text = { ...c.text, title_key: `${id}.title` }
    for (const [key, value] of Object.entries({ 'placement.target': 'home', 'placement.moves': 'anywhere',
      'placement.order': order, 'interaction.menu': 'menus.default', 'placement.shown': true })) setFixed(c, key, value)
    image.capsules[id] = c
    image.text['en-GB'][`${id}.title`] = { text: id }
  }
  const host = structuredClone(image.capsules.header)
  host.declaration.id = 'lock.host'; host.home = { capsule: 'cas.pages.home', host: 'main', revision: image.capsules['cas.pages.home'].declaration.revision }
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
  const image = fixture(); delete image.capsules[SHELL].settings[LOCK]
  const view = render(<ImageView image={image} appId={ROOT} />)
  expect(handles().length).toBeGreaterThan(0)
  const shared = stored(SHELL, LOCK, 'shared', true)
  const locked = withStoredValues(image, [shared], PROFILE)
  expect(locked.errors).toEqual([])
  expect(setting(locked.image.capsules[SHELL], LOCK)).toBe(true)
  view.rerender(<ImageView image={locked.image} appId={ROOT} />)
  expect(handles()).toEqual([])
  const unlocked = withStoredValues(image, [shared, stored(SHELL, LOCK, 'personal', false)], PROFILE)
  expect(unlocked.errors).toEqual([])
  view.rerender(<ImageView image={unlocked.image} appId={ROOT} />)
  expect(handles().length).toBeGreaterThan(0)
})

// Issue #975: main's Settings bound Layout lock to cas.app, so a person who switched it on there keeps that personal
// value, which no field edits since issue #659. With the shell unlocked (Edit layout on) their layout is unlocked too.
test('issue #975: a lock left on cas.app by main\'s Layout lock doesn\'t hold the layout once Edit layout unlocks the shell', () => {
  const image = fixture(); delete image.capsules[ROOT].settings[LOCK]
  const upgraded = withStoredValues(image, [stored(ROOT, LOCK, 'personal', true)], PROFILE)
  expect(upgraded.errors).toEqual([])
  expect(setting(upgraded.image.capsules[ROOT], LOCK), 'the old value is still in force on cas.app').toBe(true)
  render(<ImageView image={upgraded.image} appId={ROOT} />)
  for (const selector of Object.values(selectors)) expect(document.querySelector(selector), selector).not.toBeNull()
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
  const view = renderHook(() => useDockMoves(image, 'en-GB', ROOT, elements, moves, 0, () => new Set(elements.keys())))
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

// Ticket 2408 spec. The Fold case above failed twice on GitHub's runner: the menu had no Fold item when it read it at once
// after lock.partner drew. App draws nothing until the store's image, stored values and person state have all arrived, so
// those reads cannot be held back past the first draw (a held read leaves the page undrawn). What can still be late at the
// first draw is the world-revision read behind the live connection; these open the menu at the earliest moment the host is
// drawn with it held, and once it lands. Both pass on the base commit: they are controls, and no deterministic red case for
// the flake was found in the spec stage (see the spec result).
async function earliestMenu(hold: ('read_world_revision')[]) {
  const image = fixture(true), host = image.capsules['lock.host']
  host.settings['behaviour.foldable'] = { policy: 'on', layers: { own: { value: true } } }
  setFixed(host, 'state.fold_kept', 'session')
  const fake = fakeStore({ image, values: [] })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (hold.some(name => callOf(init) === name)) await gate
    return fake.fetch(input, init)
  }))
  render(<App />)
  await waitFor(() => expect(at('lock.partner')).not.toBeNull())
  return { fake, release }
}
test('D2 control: Fold is offered the moment lock.host draws, with the world-revision read still pending, and works', async () => {
    const { release } = await earliestMenu(['read_world_revision'])
    try {
      fireEvent.contextMenu(at('lock.host'))
      const item = await screen.findByRole('menuitem', { name: /^Fold/ }, { timeout: 100 })
      expect(item).not.toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(item)
      expect(at('lock.partner'), 'folding hides the host\'s body').toBeNull()
    } finally { release() }
})

test('D2 control: the menu opened at the earliest moment still offers Fold once the reads land', async () => {
  const { release } = await earliestMenu(['read_world_revision'])
  fireEvent.contextMenu(at('lock.host'))
  // Implement (ticket 2408): the app asks for the world revision only on a live event, so nothing is held here and the
  // fixed 50 ms waited for nothing in particular (and is a real-time wait the unit project's scheduling guard refuses).
  // What can still change the drawing after the first draw is the live connection coming up: wait for that state.
  act(() => release())
  await waitFor(() => expect(live.connections.some(c => c.isActive)).toBe(true))
  expect(screen.getByRole('menuitem', { name: /^Fold/ })).not.toHaveAttribute('aria-disabled', 'true')
})

// Ticket 2408 implement: the cause. useMenu (menu.tsx) and useFolds (fold.tsx) put their listeners on the app root in passive
// effects. When the store's answers draw the page in a commit whose passive effects React runs in a later task, a
// right-click in between reaches no listener: no menu opens and "Fold" isn't found (the CI error); the slower the machine,
// the wider that gap. Whether a given draw leaves the gap varies, so these act at the one moment that always precedes
// passive effects: a layout effect of the commit that draws the capsule (a parent's runs after ImageView's own).
const foldableHost = () => {
  const image = fixture(true), host = image.capsules['lock.host']
  host.settings['behaviour.foldable'] = { policy: 'on', layers: { own: { value: true } } }
  setFixed(host, 'state.fold_kept', 'session')
  return image
}
function InFirstCommit({ image, then }: { image: AppImage; then: () => void }) {
  useLayoutEffect(then, [])
  return <ImageView image={image} appId={ROOT} />
}
test('D2 2408: a right-click in the commit that first draws the capsule opens its menu, and its Fold folds', () => {
  render(<InFirstCommit image={foldableHost()} then={() => {
    at('lock.host').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
  }} />)
  const item = screen.getByRole('menuitem', { name: /^Fold/ })
  expect(item).not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(item)
  expect(at('lock.partner'), 'folding hides the host\'s body').toBeNull()
})
// The Fold item raises the fold action on the capsule (menu.tsx's run), which fold.tsx hears on the root.
test('D2 2408: the fold action raised in the commit that first draws the capsule folds it', () => {
  render(<InFirstCommit image={foldableHost()} then={() => {
    at('lock.host').dispatchEvent(new CustomEvent('capsule-dispatch', { bubbles: true,
      detail: { capsule: 'lock.host', target: { kind: 'action', action: 'fold', capsule: 'lock.host' } } }))
  }} />)
  expect(at('lock.partner'), 'folding hides the host\'s body').toBeNull()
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
    fake.writeValue(stored(SHELL, LOCK, 'personal', true))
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
    fake.writeValue(stored(SHELL, LOCK, 'personal', false, { revision: 2 }))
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

// #2328 spec. Expected red: a finished drop whose save is still queued when the lock lands is skipped by the queued
// save's isLocked() check, so the store never gets the position the capsule is drawn at. The controls below pass now:
// a drag the lock cancels saves nothing, and each path out of a queued save settles its pending count, which a reread
// checks (a position still pending survives a reread; a settled one is dropped, so the store's value is drawn).
const refused = () => new Response(JSON.stringify({ refusals: [{ phase: 'resolve', code: 'R_TEST', capsule: '', path: 'test',
  message: 'refused for the test', fix: '', nearest: [] }], skipped: [], documents: 0 }), { status: 530, headers: { 'Content-Type': 'application/json' } })
// The store's first save waits until the test releases it, so later drops queue behind it. `refuse` counts the next
// saves the store refuses; `readable` false makes the store's read before a save fail.
function queuedDrops(hold = true) {
  const values: ValueDocument[] = [], fake = fakeStore({ image: fixture(), values })
  const control = { held: hold, refuse: 0, readable: true, release: () => {} }
  const gate = new Promise<void>(resolve => { control.release = resolve })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (callOf(init) === 'apply_change_set') {
      if (control.held) { control.held = false; await gate }
      if (control.refuse > 0) { control.refuse--; return refused() }
    }
    return fake.fetch(input, init)
  })
  const store: FoldStore = { address: { store: STORE, db: DB, profile: PROFILE }, revision: 3, rows: [], values,
    refresh: async () => control.readable ? { ...store, revision: 3 + fake.changeSets().length, values: [...values] } : undefined }
  const elements = new Map<string, HTMLElement>()
  const view = renderHook(({ image, store }) => useFloatMoves(image, ROOT, elements, store), { initialProps: { image: fixture(), store } })
  const props = (locked = false) => ({ image: fixture(locked), store })
  // A fresh store object is a live update: the hook reads it again, as after a store snapshot.
  const reread = (locked = false) => view.rerender({ image: fixture(locked), store: { ...store } })
  return { fake, store, control, view, props, reread }
}
async function dropStep(h: ReturnType<typeof queuedDrops>, dx: number) {
  act(() => h.view.result.current.moves.step(FLOAT, dx, 0))
  await tick(600)
}

test('2328: a finished drop whose save is still queued when the lock lands is saved where it was dropped', async () => {
  vi.useFakeTimers()
  const h = queuedDrops()
  await dropStep(h, 10)
  await dropStep(h, 20)
  const dropped = h.view.result.current.moves.at(FLOAT)
  expect(dropped).toBeDefined()
  h.view.rerender(h.props(true))
  expect(h.view.result.current.moves.at(FLOAT), 'the lock does not undo a drop that finished before it').toEqual(dropped)
  h.control.release()
  await vi.waitFor(async () => { await tick(0); expect(h.fake.changeSets(), 'the finished drop is saved').toHaveLength(2) }, { interval: 1 })
  expect(h.fake.changeSets()[1].set).toEqual([
    expect.objectContaining({ value: expect.objectContaining({ capsule: FLOAT, setting: 'placement.float_x', value: dropped!.x }) }),
    expect.objectContaining({ value: expect.objectContaining({ capsule: FLOAT, setting: 'placement.float_y', value: dropped!.y }) }),
  ])
  expect(h.view.result.current.errors, 'a save the lock lands on is not an error').toEqual([])
  h.reread(true)
  expect(h.view.result.current.moves.at(FLOAT), 'settled: a reread draws the stored position, not a pending one').toBeUndefined()
})

test('2328 control: a drag still in progress when the lock lands is cancelled and saves nothing', async () => {
  vi.useFakeTimers()
  const h = queuedDrops(false)
  act(() => h.view.result.current.moves.step(FLOAT, 10, 0))
  expect(h.view.result.current.moves.at(FLOAT)).toBeDefined()
  h.view.rerender(h.props(true))
  expect(h.view.result.current.moves.at(FLOAT), 'the unfinished move is rolled back').toBeUndefined()
  await tick(1000)
  expect(h.fake.changeSets()).toEqual([])
})

test('2328 control: a saved drop settles its pending count, so a reread draws the stored position', async () => {
  vi.useFakeTimers()
  const h = queuedDrops(false)
  await dropStep(h, 10)
  await vi.waitFor(async () => { await tick(0); expect(h.fake.changeSets()).toHaveLength(1) }, { interval: 1 })
  h.reread()
  expect(h.view.result.current.moves.at(FLOAT)).toBeUndefined()
})

test('2328 control: a refused drop settles its pending count, shows the reason and draws the store again', async () => {
  vi.useFakeTimers()
  const h = queuedDrops(false)
  h.control.refuse = 1
  await dropStep(h, 10)
  await vi.waitFor(async () => { await tick(0); expect(h.view.result.current.errors).toHaveLength(1) }, { interval: 1 })
  expect(h.view.result.current.errors[0]).toMatchObject({ capsule: FLOAT })
  expect(h.view.result.current.moves.at(FLOAT), 'the refused move is put back').toBeUndefined()
  h.reread()
  expect(h.view.result.current.moves.at(FLOAT)).toBeUndefined()
})

test('2328 control: a queued drop whose store cannot be read before the save settles its pending count', async () => {
  vi.useFakeTimers()
  const h = queuedDrops(false)
  await dropStep(h, 10)
  await vi.waitFor(async () => { await tick(0); expect(h.fake.changeSets()).toHaveLength(1) }, { interval: 1 })
  h.control.readable = false
  await dropStep(h, 20)
  await vi.waitFor(async () => { await tick(0); expect(h.view.result.current.errors).toHaveLength(1) }, { interval: 1 })
  expect(h.fake.changeSets(), 'an unreadable store saves nothing').toHaveLength(1)
  h.reread()
  expect(h.view.result.current.moves.at(FLOAT)).toBeUndefined()
})

test('2328 control: a queued drop superseded by an earlier refused drop is not saved and settles its pending count', async () => {
  vi.useFakeTimers()
  const h = queuedDrops()
  h.control.refuse = 1
  await dropStep(h, 10)
  await dropStep(h, 20)
  h.control.release()
  await vi.waitFor(async () => { await tick(0); expect(h.view.result.current.errors).toHaveLength(1) }, { interval: 1 })
  expect(h.fake.changeSets(), 'the superseded drop is not sent').toEqual([])
  await dropStep(h, 30)
  await vi.waitFor(async () => { await tick(0); expect(h.fake.changeSets()).toHaveLength(1) }, { interval: 1 })
  h.reread()
  expect(h.view.result.current.moves.at(FLOAT), 'no pending drop is left behind').toBeUndefined()
})
