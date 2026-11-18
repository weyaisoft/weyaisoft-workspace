// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// Ticket 2397: releasing a bar's resize drag saves its thickness as the person's own layout.thickness, in one change
// set, and the bar keeps it after a reload; a refused save shows its reason on the bar and puts it back; without a
// store the drag lasts for the session and nothing is saved; while the layout lock is on no resize starts. CAS's
// side bar is the bar dragged: a left bar, 224 px wide, resizable between 52 and 1200 px here (jsdom has no layout,
// so the drawn thickness is the bar's inline width).
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { fitsSchema } from './keys'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { DB, STORE, fakeStore, stored, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const BAR = 'cas.sidebar', ROOT = 'cas.app', ANN = 'ann', T = 'layout.thickness'
const image = (values: Record<string, unknown> = {}) => {
  const copy = structuredClone(cas) as unknown as AppImage
  for (const [key, value] of Object.entries(values)) setFixed(copy.capsules[ROOT], key, value)
  // Issue #659: CAS's bar is the shell's side bar (248 px between 200 and 360 px) and locks with the shell; the fixture
  // keeps the size and limits these numbers use and has the shell follow the app's lock, off unless a test sets it.
  setFixed(copy.capsules[BAR], T, 224)
  setFixed(copy.capsules[BAR], 'layout.min_thickness', 52)
  setFixed(copy.capsules[BAR], 'layout.max_thickness', 1200)
  setFixed(copy.capsules['cas.shell'], 'layout.locked', values['layout.locked'] ?? false)
  return copy
}
const bar = (container: HTMLElement) => container.querySelector<HTMLElement>(`[data-capsule-id="${BAR}"]`)!
const width = (container: HTMLElement) => bar(container).style.width
const grip = (container: HTMLElement) => bar(container).querySelector<HTMLElement>('.bar-grip')!
const personal = (value: number, revision = 1) => stored(BAR, T, 'personal', value, { person: ANN, changed_by: ANN, revision })
const alerts = (container: HTMLElement) => [...bar(container).querySelectorAll('[role="alert"]')].map(a => a.textContent ?? '')

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440); vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, '', '/') })

async function start(overrides: FakeStore = {}, values: Record<string, unknown> = {}, grips = true) {
  const fake = fakeStore({ image: image(values), values: [], ...overrides })
  history.replaceState(null, '', `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${ANN}`)
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(bar(view.container)).not.toBeNull())
  if (grips) await waitFor(() => expect(grip(view.container)).not.toBeNull())
  return { ...view, fake }
}
// A drag from the grip at x 200 to x 200 + dx, then the release.
const drag = (container: HTMLElement, dx: number, release = true) => {
  fireEvent.mouseDown(grip(container), { clientX: 200 })
  fireEvent.mouseMove(window, { clientX: 200 + dx })
  if (release) fireEvent.mouseUp(window)
}

test('D1 the drag releases into one change set saving the bar\'s thickness as the person\'s own value', async () => {
  const view = await start()
  expect(width(view.container)).toBe('224px')
  drag(view.container, 76)
  expect(width(view.container), 'the drag resizes at once').toBe('300px')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0], entries = change.set as { value: Record<string, unknown>; replaces_revision: number | null }[]
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: ANN }, base_world_revision: 3,
    check_only: false, put: [], delete: [], text: {} })
  expect(change.intent).toMatch(/\S/)
  expect(entries, 'one value for one drag').toHaveLength(1)
  expect(entries[0].replaces_revision).toBeNull()
  expect(entries[0].value).toMatchObject({ capsule: BAR, setting: T, scope: 'personal', person: ANN, changed_by: ANN, value: 300, revision: 1 })
  expect(fitsSchema('urn:capsuleer:setting-value:1', undefined, entries[0].value)).toBe(true)
  expect(alerts(view.container)).toEqual([])
})

test('D1 nothing is saved while the pointer is held, or for a press, a click or a drag back to where it started', async () => {
  const view = await start()
  drag(view.container, 60, false)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)) })
  expect(view.fake.changeSets(), 'no save while the pointer is held').toEqual([])
  fireEvent.mouseMove(window, { clientX: 200 })
  fireEvent.mouseUp(window)
  expect(width(view.container)).toBe('224px')
  fireEvent.mouseDown(grip(view.container), { clientX: 200 }); fireEvent.mouseUp(window)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)) })
  expect(view.fake.changeSets(), 'a drag that ends where it began and a bare press save nothing').toEqual([])
})

test('D1 a second drag names the stored revision the first one produced and saves what the first left', async () => {
  const view = await start({ values: [personal(260, 4)] })
  await waitFor(() => expect(width(view.container)).toBe('260px'))
  drag(view.container, -60)
  expect(width(view.container)).toBe('200px')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const entry = (view.fake.changeSets()[0].set as { value: Record<string, unknown>; replaces_revision: number | null }[])[0]
  expect(entry.replaces_revision, 'it replaces the person\'s stored value').toBe(4)
  expect(entry.value).toMatchObject({ value: 200, revision: 5 })
})

test('D1 the thickness is bounded by the bar\'s limits before it is saved', async () => {
  const view = await start()
  drag(view.container, 5000)
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  expect((view.fake.changeSets()[0].set as { value: { value: number } }[])[0].value.value).toBe(1200)
})

test('D1 a stored personal value draws at load and follows a live update, and the field shows it as the person\'s', async () => {
  const view = await start({ values: [personal(320, 2)] })
  await waitFor(() => expect(width(view.container)).toBe('320px'))
  view.fake.writeValue(personal(380, 3))
  act(() => live.publish(BigInt(view.fake.world.revision), 3n))
  await waitFor(() => expect(width(view.container)).toBe('380px'))
  expect(view.fake.changeSets(), 'reading a stored value writes nothing').toEqual([])
})

test('D1 after a kept save the bar draws what the store keeps, including another window\'s newer value', async () => {
  const view = await start()
  drag(view.container, 76)
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  expect(width(view.container)).toBe('300px')
  view.fake.writeValue(personal(240, 9))
  act(() => live.publish(BigInt(view.fake.world.revision), 3n))
  await waitFor(() => expect(width(view.container)).toBe('240px'))
})

test.each([
  ['a refusal from the store', { reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ code: 'R_SOMETHING', message: 'thickness refused' }] }) } } }],
  ['an unreachable store', { unreachableWrites: true }],
] as [string, FakeStore][])('D2 on %s the bar goes back to its stored thickness and shows the reason on itself', async (_, store) => {
  const view = await start({ values: [personal(260, 4)], ...store })
  await waitFor(() => expect(width(view.container)).toBe('260px'))
  drag(view.container, 90)
  expect(width(view.container)).toBe('350px')
  await waitFor(() => expect(width(view.container)).toBe('260px'))
  await waitFor(() => expect(alerts(view.container).join(' ')).toMatch(/not saved|thickness/i))
  expect(view.fake.changeSets(), 'one attempt, and the bar did not stay at the refused thickness').toHaveLength(1)
})

test('D2 a refused save does not stop a later kept one, which clears the reason', async () => {
  const view = await start()
  view.fake.writeValue(personal(500, 5)) // another writer stored a value after load: this save names a stale revision
  drag(view.container, 50)
  await waitFor(() => expect(alerts(view.container).length).toBeGreaterThan(0))
  await waitFor(() => expect(width(view.container)).toBe('224px'))
  act(() => live.publish(BigInt(view.fake.world.revision), 3n))
  await waitFor(() => expect(width(view.container)).toBe('500px'))
  drag(view.container, 70)
  await waitFor(() => expect(alerts(view.container)).toEqual([]))
  expect(width(view.container)).toBe('570px')
  expect(view.fake.changeSets(), 'the refused attempt and the kept one').toHaveLength(2)
})

// Review round 1 (task-2512-finding-1 and -2): a second drag released while the first save is still waiting starts from
// that unconfirmed thickness. A failed save goes back to what the store confirmed, never to the drag's start.
test('D2 two overlapping drags that both fail end at the stored thickness, not the first drag\'s unsaved one', async () => {
  const view = await start({ values: [personal(260, 4)], unreachableWrites: true, latency: 150 })
  await waitFor(() => expect(width(view.container)).toBe('260px'))
  drag(view.container, 40)
  expect(width(view.container)).toBe('300px')
  drag(view.container, 50)
  expect(width(view.container), 'the second drag starts from the first one, not yet saved').toBe('350px')
  // Both saves are tried (the second reads the store again first, after several slow replies), and both fail.
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(2), { timeout: 5000 })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)) })
  expect(alerts(view.container).join(' ')).toMatch(/not saved/i)
  expect(width(view.container), 'back at the stored thickness').toBe('260px')
})

test('D2 when the first of two overlapping saves fails and the second is kept, the bar draws the kept thickness', async () => {
  const view = await start({ latency: 150 })
  view.fake.writeValue(personal(500, 5)) // another writer: the first save names a stale revision and is refused
  drag(view.container, 76)
  drag(view.container, 50)
  expect(width(view.container)).toBe('350px')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(2))
  await waitFor(() => expect(alerts(view.container)).toEqual([]))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)) })
  expect(width(view.container), 'the thickness the store kept').toBe('350px')
  expect(view.fake.changeSets()[1].set).toMatchObject([{ value: { value: 350 } }])
})

test('D2 while the layout lock is on the bar has no grip, nothing resizes and nothing is saved', async () => {
  const view = await start({}, { 'layout.locked': true }, false)
  expect(bar(view.container)).not.toBeNull()
  expect(grip(view.container)).toBeNull()
  expect(view.fake.changeSets()).toEqual([])
})

test('D2 a lock turned on during a drag cancels it: the bar goes back and nothing is saved', async () => {
  const view = await start()
  drag(view.container, 60, false)
  expect(width(view.container)).toBe('284px')
  view.fake.writeValue(stored('cas.shell', 'layout.locked', 'shared', true))
  act(() => live.publish(BigInt(view.fake.world.revision), 3n))
  await waitFor(() => expect(grip(view.container)).toBeNull())
  fireEvent.mouseUp(window)
  expect(width(view.container)).toBe('224px')
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)) })
  expect(view.fake.changeSets()).toEqual([])
})

test('D3 with no store the drag still resizes for the session, saves nothing and shows no error', async () => {
  const fetching = vi.fn()
  vi.stubGlobal('fetch', fetching)
  const view = render(<ImageView image={image()} appId={ROOT} />)
  expect(width(view.container)).toBe('224px')
  drag(view.container, 76)
  expect(width(view.container)).toBe('300px')
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)) })
  expect(width(view.container), 'it stays for the session').toBe('300px')
  expect(alerts(view.container)).toEqual([])
  expect(fetching).not.toHaveBeenCalled()
})
