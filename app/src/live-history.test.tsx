// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// Goal 24e (REQ-0045, decision live_state_history): a capsule that switches on state.history has its live state recorded
// whenever it differs from its last record, kept as state.history_keep says, never while a redraw shows a past revision;
// the History page's Where was it? answers a capsule and a UK time with the record then, or the range its history covers.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import type { AppImage, Capsule } from './image'
import { schemaDigests } from './schema-digest'
import { forgetSession, historyCapsules, liveStateAt, liveStateOf, retentionOf, useLiveHistory } from './live-history'
import { ukWall } from './history-diff'
import { liveHistoryAsOf, recordLiveState, type LiveBox, type StoreAddress } from './store'
import { live } from './fixtures/live-connection'
import { fakeStore, STORE, DB, PROFILE, storeQuery } from './fixtures/store'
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

beforeEach(() => { live.reset(); forgetSession(); window.localStorage.clear(); vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const PAGE = 'cas.pages.revisions', LIST = 'cas.pages.revisions.list'
const address: StoreAddress = { store: STORE, db: DB, profile: PROFILE }
const own = (c: Capsule, key: string, value: unknown) => { c.settings[key] = { policy: 'on', layers: { own: { value } } } }
// The app's image with the History list keeping a live history as `keep` says.
async function image(keep?: Record<string, unknown>) {
  const drawn = structuredClone(cas) as unknown as AppImage
  drawn.built_against = { ...drawn.built_against, schema_index: [...await schemaDigests(drawn)][0] }
  if (keep) for (const [key, value] of Object.entries({ 'state.history': true, ...keep })) own(drawn.capsules[LIST], key, value)
  return drawn
}
const record = (x: number) => ({ state: { 'layout.width': x }, box: { x, y: 2, width: 30, height: 40 }, signals: { visible: true } })
const NOON = Date.UTC(2026, 10, 10, 12, 0, 0)
// The last record an app-kept history holds: a record answers only up to the last time recorded, so it is read there.
async function last(keep: 'session' | 'device') {
  const answer = await liveStateAt(address, LIST, { keep }, 8.64e15)
  return 'outside' in answer ? liveStateAt(address, LIST, { keep }, answer.end) : answer
}

test('a capsule keeps a live history only when it switches on state.history, and its record holds no confidential value', async () => {
  expect(historyCapsules(await image())).toEqual([])
  const kept = await image({ 'state.history_keep': 'count', 'state.history_count': 3 })
  expect(historyCapsules(kept)).toEqual([LIST])
  expect(retentionOf(kept, LIST)).toEqual({ keep: 'count', count: 3 })
  expect(retentionOf(await image({ 'state.history_keep': 'span', 'state.history_span_ms': 60000 }), LIST)).toEqual({ keep: 'span', span_ms: 60000 })
  expect(retentionOf(await image({}), LIST)).toEqual({ keep: 'person' })
  // A count or span that isn't a whole number from 1 keeps nothing, and a secret capsule is never recorded.
  expect(retentionOf(await image({ 'state.history_keep': 'count', 'state.history_count': 0 }), LIST)).toBeUndefined()
  expect(retentionOf(await image({ 'state.history_keep': 'span', 'state.history_span_ms': 1.5 }), LIST)).toBeUndefined()
  const secret = await image({});
  (secret.capsules[LIST] as { secret?: boolean }).secret = true
  expect(retentionOf(secret, LIST)).toBeUndefined()
  const hidden = await image({}), setting = hidden.confidential_settings![0]
  own(hidden.capsules[LIST], setting, 'hidden value')
  expect(liveStateOf(hidden, LIST)['state.history']).toBe(true)
  expect(Object.keys(liveStateOf(hidden, LIST))).not.toContain(setting)
  expect(Object.keys(liveStateOf(hidden, LIST))).toEqual(Object.keys(liveStateOf(hidden, LIST)).sort())
})

test('the store keeps a capsule\'s records as the retention says and answers a time with the record then, or the range', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const fake = fakeStore({ image: await image() })
  const at = async (time: number, x: number) => { vi.setSystemTime(time); await recordLiveState(address, LIST, record(x), { keep: 'count', count: 2 }, fake.fetch) }
  await at(NOON, 1)
  await at(NOON + 1000, 1) // the same as the last record: nothing added
  await at(NOON + 2000, 2)
  await at(NOON + 3000, 3) // the third goes past the count of 2, so the oldest goes
  expect(fake.live.map(r => [r.capsule, r.time_ms])).toEqual([[LIST, NOON + 2000], [LIST, NOON + 3000]])
  expect(fake.calls.filter(c => c.url.endsWith('/call/record_live_state')).at(-1)!.body)
    .toEqual([PROFILE, LIST, JSON.stringify(record(3)), JSON.stringify({ keep: 'count', count: 2 })])
  expect(await liveHistoryAsOf(address, LIST, NOON + 2500, fake.fetch)).toEqual({ record: { time_ms: NOON + 2000, ...record(2) } })
  expect(await liveHistoryAsOf(address, LIST, NOON + 3000, fake.fetch)).toEqual({ record: { time_ms: NOON + 3000, ...record(3) } })
  expect(await liveHistoryAsOf(address, LIST, NOON + 1999, fake.fetch)).toEqual({ outside: 'before', start: NOON + 2000, end: NOON + 3000 })
  expect(await liveHistoryAsOf(address, LIST, NOON + 3001, fake.fetch)).toEqual({ outside: 'after', start: NOON + 2000, end: NOON + 3000 })
  expect(await liveHistoryAsOf(address, 'cas.app', NOON, fake.fetch)).toEqual({ empty: true })
  expect(await liveHistoryAsOf({ ...address, profile: 'someone' }, LIST, NOON + 2500, fake.fetch)).toEqual({ empty: true })
  // The store's refusal is named; a session or device history never goes to the store; a time that isn't one is refused.
  const refusing = fakeStore({ image: await image(), liveRefusal: capsule => `${capsule} is a secret capsule, so its live state is never recorded` })
  await expect(recordLiveState(address, LIST, record(1), { keep: 'person' }, refusing.fetch))
    .rejects.toThrow(`The store refused it: ${LIST} is a secret capsule, so its live state is never recorded`)
  await expect(recordLiveState(address, LIST, record(1), { keep: 'device' }, fake.fetch)).rejects.toThrow('kept in the app, never in the store')
  await expect(liveHistoryAsOf(address, LIST, -1, fake.fetch)).rejects.toThrow('A time is a whole number of milliseconds')
})

test('a reply for another profile or capsule, a later time or a malformed record is refused', async () => {
  const row = (profile: string, capsule: string, time: number, box = JSON.stringify(record(1).box)) =>
    ({ live_history_as_of: { body: JSON.stringify([0, [1, profile, capsule, time, '{}', box, '{}']]) } })
  const ask = async (reply: ReturnType<typeof row>) => liveHistoryAsOf(address, LIST, NOON, fakeStore({ image: await image(), reply }).fetch)
  expect(await ask(row(PROFILE, LIST, NOON))).toEqual({ record: { time_ms: NOON, state: {}, box: record(1).box, signals: {} } })
  for (const reply of [row('someone', LIST, NOON), row(PROFILE, 'cas.app', NOON), row(PROFILE, LIST, NOON + 1)])
    await expect(ask(reply)).rejects.toThrow('The store\'s live_history_as_of reply is not a live-state record.')
  await expect(ask(row(PROFILE, LIST, NOON, JSON.stringify({ x: 1, y: 2, width: -1, height: 3 })))).rejects.toThrow('A live-state record is malformed.')
  await expect(ask({ live_history_as_of: { body: JSON.stringify([1, 'The store is having a bad day']) } }))
    .rejects.toThrow(`The store can't give ${LIST}'s live state: The store is having a bad day`)
})

test('a session history is kept in memory, only when the live state differs from the last record and never while paused', async () => {
  const kept = await image({ 'state.history_keep': 'session' })
  let box: LiveBox = { x: 1, y: 2, width: 3, height: 4 }
  const hook = renderHook(({ paused }) => useLiveHistory(kept, address, () => box, () => ({ visible: true }), paused), { initialProps: { paused: true } })
  await new Promise(resolve => requestAnimationFrame(resolve))
  await new Promise(resolve => requestAnimationFrame(resolve))
  expect(await last('session')).toEqual({ empty: true })
  hook.rerender({ paused: false })
  await waitFor(async () => expect(await last('session')).toHaveProperty('record.box', box))
  const first = await liveStateAt(address, LIST, { keep: 'session' }, 8.64e15)
  hook.rerender({ paused: false })
  await new Promise(resolve => requestAnimationFrame(resolve))
  expect(await liveStateAt(address, LIST, { keep: 'session' }, 8.64e15)).toEqual(first)
  // A box that moves is recorded again.
  box = { x: 5, y: 2, width: 3, height: 4 }
  window.dispatchEvent(new Event('resize'))
  await waitFor(async () => expect(await last('session')).toHaveProperty('record.box.x', 5))
  hook.unmount()
})

test('a device history is kept in this device\'s storage, and one that is unreadable is refused, never read as empty', async () => {
  const kept = await image({ 'state.history_keep': 'device' })
  const hook = renderHook(() => useLiveHistory(kept, address, () => undefined, () => ({}), false))
  await waitFor(async () => expect(await last('device')).toHaveProperty('record.box', null))
  const key = `capsuleer.live:${JSON.stringify([STORE, DB, PROFILE, LIST])}`
  expect(JSON.parse(window.localStorage.getItem(key)!)).toHaveLength(1)
  hook.unmount()
  window.localStorage.setItem(key, '{"not": "a history"}')
  await expect(last('device')).rejects.toThrow('The live history kept on this device is unreadable.')
})

async function history(keep: Record<string, unknown>, overrides = {}) {
  const fake = fakeStore({ image: await image(keep), values: [], history: [], revision: 3, ...overrides })
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  const form = await screen.findByRole('region', { name: 'Where was it?' })
  return { fake, form }
}

test('Where was it? names what a capsule\'s live state was at a UK time, and the range when the time is outside it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOON)
  const { fake, form } = await history({})
  await waitFor(() => expect(fake.live.filter(r => r.capsule === LIST).length).toBeGreaterThan(0))
  const recorded = fake.live.filter(r => r.capsule === LIST).at(-1)!
  expect(JSON.parse(recorded.state)['state.history']).toBe(true)
  vi.setSystemTime(NOON + 5000)
  const at = within(form).getByLabelText('At (UK time)')
  // A record answers from its time to the last record's; a time after that is outside the history, never guessed.
  fireEvent.change(at, { target: { value: ukWall(NOON) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  const heading = await within(form).findByText(/, as recorded at 10 Nov 2026, 12:00:00 GMT$/)
  expect(heading).toHaveTextContent(/at 10 Nov 2026, 12:00:00 GMT, as recorded/)
  expect(within(form).getByText(/^(Box: x .* px|Not drawn)$/)).toBeInTheDocument()
  fireEvent.change(at, { target: { value: ukWall(NOON - 60000) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  expect(await within(form).findByRole('alert')).toHaveTextContent(
    /^10 Nov 2026, 11:59:00 GMT is before .*'s live history, which covers 10 Nov 2026, 12:00:00 GMT to /)
  expect(within(form).queryByText(/as recorded at/)).toBeNull()
  fireEvent.change(at, { target: { value: ukWall(NOON + 3000) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  await waitFor(() => expect(within(form).getByRole('alert')).toHaveTextContent(/^10 Nov 2026, 12:00:03 GMT is after .*'s last record; its live history covers /))
})

test('Where was it? says when no capsule keeps a live history, and when the store refused the last record', async () => {
  const none = await history({ 'state.history': false })
  expect(within(none.form).getByText(/^No capsule keeps a live history\./)).toBeInTheDocument()
  cleanup()
  const { form } = await history({}, { liveRefusal: (capsule: string) => `${capsule} is a secret capsule, so its live state is never recorded` })
  expect(await within(form).findByRole('alert')).toHaveTextContent(
    `wasn't kept: The store refused it: ${LIST} is a secret capsule, so its live state is never recorded`)
})
