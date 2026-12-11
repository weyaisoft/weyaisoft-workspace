// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// Goal 24e (REQ-0045, decision live_state_history): a capsule that switches on state.history has its live state recorded
// whenever it differs from its last record, kept as state.history_keep says, never while a redraw shows a past revision;
// the History page's Where was it? answers a capsule and a UK time with the record then, or the range its history covers.
// Goal 25d (REQ-0048): while a command's preview draws, the history is held: nothing is recorded and its run goes on.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import type { AppImage, Capsule } from './image'
import { schemaDigests } from './schema-digest'
import { confirmLive, forgetSession, historyCapsules, liveStateAt, liveStateInSecond, liveStateOf, retentionOf, useLiveHistory } from './live-history'
import { ukWall } from './history-diff'
import { liveHistoryAsOf, recordLiveState, withStoredValues, type LiveBox, type StoreAddress } from './store'
import { fieldsFor } from './settings-dialog'
import { live } from './fixtures/live-connection'
import { fakeStore, STORE, DB, PROFILE, storeQuery, callOf, stored, type FakeStore } from './fixtures/store'
import cas from '../cas-image.json'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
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

test('CAS offers Keep history: the floating note\'s settings switch it on with its retention, for the person alone', async () => {
  const drawn = await image(), NOTE = 'cas.floating'
  // Off until the person switches it on, from the note's own Settings (its right-click menu) as from the Settings page.
  expect(historyCapsules(drawn)).toEqual([])
  expect(fieldsFor(drawn, 'en-GB', 'cas.app', NOTE).filter(id => id.startsWith('cas.pages.settings.note-history')))
    .toEqual(['cas.pages.settings.note-history', 'cas.pages.settings.note-history-keep', 'cas.pages.settings.note-history-count'])
  const mine = [stored(NOTE, 'state.history', 'personal', true), stored(NOTE, 'state.history_keep', 'personal', 'count'),
    stored(NOTE, 'state.history_count', 'personal', 3)]
  const { image: on, errors } = withStoredValues(drawn, mine, PROFILE)
  expect(errors).toEqual([])
  expect(historyCapsules(on)).toEqual([NOTE])
  expect(retentionOf(on, NOTE)).toEqual({ keep: 'count', count: 3 })
  // Another person's switch leaves this person's note unrecorded.
  expect(historyCapsules(withStoredValues(drawn, mine.map(v => ({ ...v, person: 'someone.else' })), PROFILE).image)).toEqual([])
})

test('the store keeps a capsule\'s records as the retention says and answers a time with the record then, or the range', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const fake = fakeStore({ image: await image() })
  const at = async (time: number, x: number) => { vi.setSystemTime(time); await recordLiveState(address, LIST, record(x), { keep: 'count', count: 2 }, false, fake.fetch) }
  await at(NOON, 1)
  await at(NOON + 1000, 1) // the same as the last record: none added, but it is known to hold up to then
  expect(fake.live.map(r => [r.time_ms, r.held_ms])).toEqual([[NOON, NOON + 1000]])
  await at(NOON + 2000, 2)
  await at(NOON + 3000, 3) // the third goes past the count of 2, so the oldest goes
  expect(fake.live.map(r => [r.capsule, r.time_ms])).toEqual([[LIST, NOON + 2000], [LIST, NOON + 3000]])
  expect(fake.calls.filter(c => c.name === 'record_live_state').at(-1)!.args)
    .toEqual({ profile: PROFILE, capsule: LIST, record: JSON.stringify(record(3)), retention: JSON.stringify({ keep: 'count', count: 2 }), fresh: false })
  const held = (time: number, x: number, until = time) => ({ record: { time_ms: time, ...record(x), held_ms: until } })
  expect(await liveHistoryAsOf(address, LIST, NOON + 2500, fake.fetch)).toEqual(held(NOON + 2000, 2, NOON + 3000))
  expect(await liveHistoryAsOf(address, LIST, NOON + 3000, fake.fetch)).toEqual(held(NOON + 3000, 3))
  expect(await liveHistoryAsOf(address, LIST, NOON + 1999, fake.fetch)).toEqual({ outside: 'before', start: NOON + 2000, end: NOON + 3000 })
  expect(await liveHistoryAsOf(address, LIST, NOON + 3001, fake.fetch)).toEqual({ outside: 'after', start: NOON + 2000, end: NOON + 3000 })
  // The same record again moves the coverage on, so a time up to then is answered.
  await at(NOON + 9000, 3)
  expect(await liveHistoryAsOf(address, LIST, NOON + 8000, fake.fetch)).toEqual(held(NOON + 3000, 3, NOON + 9000))
  expect(await liveHistoryAsOf(address, LIST, NOON + 9001, fake.fetch)).toEqual({ outside: 'after', start: NOON + 2000, end: NOON + 9000 })
  // A UK time names a whole second: one that holds the history's last record is answered with it.
  vi.stubGlobal('fetch', fake.fetch)
  await at(NOON + 10400, 4)
  expect(await liveStateInSecond(address, LIST, { keep: 'count', count: 2 }, NOON + 10000)).toEqual(held(NOON + 10400, 4))
  expect(await liveStateInSecond(address, LIST, { keep: 'count', count: 2 }, NOON + 11000)).toEqual({ outside: 'after', start: NOON + 3000, end: NOON + 10400 })
  // A span lets go the times before now less the span when read, with no new record.
  const spanned = fakeStore({ image: await image() }), span = { keep: 'span', span_ms: 1500 } as const
  for (const [time, x] of [[NOON, 1], [NOON + 1000, 2], [NOON + 2000, 3]]) { vi.setSystemTime(time); await recordLiveState(address, LIST, record(x), span, false, spanned.fetch) }
  vi.setSystemTime(NOON + 2600)
  expect(await liveHistoryAsOf(address, LIST, NOON + 1099, spanned.fetch)).toEqual({ outside: 'before', start: NOON + 1100, end: NOON + 2000 })
  expect(await liveHistoryAsOf(address, LIST, NOON + 1100, spanned.fetch)).toEqual(held(NOON + 1000, 2, NOON + 2000))
  vi.setSystemTime(NOON + 5000)
  expect(await liveHistoryAsOf(address, LIST, NOON + 2000, spanned.fetch)).toEqual({ empty: true })
  // A fresh record (the first a reopened page sends) never moves the last record's coverage on, so the time the page was
  // closed is a gap, named with its ends; a change while the page stays open holds the record before it up to the change.
  const reopened = fakeStore({ image: await image() }), person = { keep: 'person' } as const
  for (const [time, x, fresh] of [[NOON, 1, true], [NOON + 1000, 1, false], [NOON + 4000, 1, true]] as const) {
    vi.setSystemTime(time); await recordLiveState(address, LIST, record(x), person, fresh, reopened.fetch)
  }
  expect(reopened.live.map(r => [r.time_ms, r.held_ms])).toEqual([[NOON, NOON + 1000], [NOON + 4000, NOON + 4000]])
  expect(await liveHistoryAsOf(address, LIST, NOON + 2000, reopened.fetch))
    .toEqual({ outside: 'gap', start: NOON, end: NOON + 4000, from: NOON + 1000, to: NOON + 4000 })
  vi.setSystemTime(NOON + 6000); await recordLiveState(address, LIST, record(2), person, false, reopened.fetch)
  expect(reopened.live.map(r => r.held_ms)).toEqual([NOON + 1000, NOON + 6000, NOON + 6000])
  // A record made as the page goes away is sent with keepalive.
  const inits: RequestInit[] = []
  await recordLiveState(address, LIST, record(1), { keep: 'person' }, true, (url, init) => { inits.push(init); return fake.fetch(url, init) }, true)
  expect(inits.map(init => init.keepalive)).toEqual([true])
  expect(await liveHistoryAsOf(address, 'cas.app', NOON, fake.fetch)).toEqual({ empty: true })
  expect(await liveHistoryAsOf({ ...address, profile: 'someone' }, LIST, NOON + 2500, fake.fetch)).toEqual({ empty: true })
  // The store's refusal is named; a session or device history never goes to the store; a time that isn't one is refused.
  const refusing = fakeStore({ image: await image(), liveRefusal: capsule => `${capsule} is a secret capsule, so its live state is never recorded` })
  await expect(recordLiveState(address, LIST, record(1), { keep: 'person' }, false, refusing.fetch))
    .rejects.toThrow(`The store refused it: ${LIST} is a secret capsule, so its live state is never recorded`)
  await expect(recordLiveState(address, LIST, record(1), { keep: 'device' }, false, fake.fetch)).rejects.toThrow('kept in the app, never in the store')
  await expect(liveHistoryAsOf(address, LIST, -1, fake.fetch)).rejects.toThrow('A time is a whole number of milliseconds')
})

test('a reply for another profile or capsule, a later time or a malformed record is refused', async () => {
  const row = (profile: string, capsule: string, time: number, box = JSON.stringify(record(1).box), held: unknown = time, span: unknown = 0) =>
    ({ live_history_as_of: { body: JSON.stringify({ seq: 1, profile, capsule, time_ms: time, state: '{}', bounds: box, signals: '{}', held_ms: held, span_ms: span }) } })
  const ask = async (reply: FakeStore['reply']) => liveHistoryAsOf(address, LIST, NOON, fakeStore({ image: await image(), reply }).fetch)
  expect(await ask(row(PROFILE, LIST, NOON))).toEqual({ record: { time_ms: NOON, state: {}, box: record(1).box, signals: {}, held_ms: NOON } })
  for (const reply of [row('someone', LIST, NOON), row(PROFILE, 'cas.app', NOON), row(PROFILE, LIST, NOON + 1),
    row(PROFILE, LIST, NOON, undefined, NOON, -1), { live_history_as_of: { body: JSON.stringify([0, [1, PROFILE, LIST, NOON, '{}', 'null', '{}', NOON, 0]]) } }])
    await expect(ask(reply)).rejects.toThrow('The store\'s live_history_as_of reply is not a live-state record.')
  await expect(ask(row(PROFILE, LIST, NOON, JSON.stringify({ x: 1, y: 2, width: -1, height: 3 })))).rejects.toThrow('A live-state record is malformed.')
  await expect(ask(row(PROFILE, LIST, NOON, undefined, NOON - 1))).rejects.toThrow('A live-state record is malformed.')
  await expect(ask({ live_history_as_of: { status: 530, body: 'The store is having a bad day' } }))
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
  // As the page goes away, or before Where was it? reads, the same state is recorded again: no record is added, and the
  // history covers up to then; never while paused.
  const end = (answer: Awaited<ReturnType<typeof liveStateAt>>) => 'outside' in answer ? answer.end : NaN
  const covered = async () => end(await liveStateAt(address, LIST, { keep: 'session' }, 8.64e15))
  const recordedAt = async () => (await last('session') as { record: { time_ms: number } }).record.time_ms
  const was = await covered(), time = await recordedAt()
  await new Promise(resolve => setTimeout(resolve, 5))
  window.dispatchEvent(new Event('pagehide'))
  const gone = await covered()
  expect(gone).toBeGreaterThan(was)
  await new Promise(resolve => setTimeout(resolve, 5))
  await confirmLive()
  expect(await covered()).toBeGreaterThan(gone)
  expect(await recordedAt()).toBe(time)
  hook.rerender({ paused: true })
  const paused = await covered()
  await new Promise(resolve => setTimeout(resolve, 5))
  await confirmLive()
  expect(await covered()).toBe(paused)
  hook.rerender({ paused: false })
  // A box that moves is recorded again.
  box = { x: 5, y: 2, width: 3, height: 4 }
  window.dispatchEvent(new Event('resize'))
  await waitFor(async () => expect(await last('session')).toHaveProperty('record.box.x', 5))
  hook.unmount()
})

test('while held, as while a command previews, nothing is recorded and the run goes on, leaving no record and no gap', async () => {
  const kept = await image({ 'state.history_keep': 'session' })
  let box: LiveBox = { x: 1, y: 2, width: 3, height: 4 }
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const pause = () => new Promise(resolve => setTimeout(resolve, 5))
  const plain = await image()
  const hook = renderHook(({ drawn, held }) => useLiveHistory(drawn, address, () => box, () => ({ visible: true }), false, held),
    { initialProps: { drawn: kept, held: false } })
  await waitFor(async () => expect(await last('session')).toHaveProperty('record.box.x', 1))
  const first = (await last('session') as { record: { time_ms: number } }).record.time_ms
  // The preview moves the box and switches the history off: nothing is recorded, not even as the page goes away, and
  // the history the live world keeps runs on.
  hook.rerender({ drawn: plain, held: true })
  box = { x: 9, y: 2, width: 3, height: 4 }
  window.dispatchEvent(new Event('resize'))
  await frame(); await frame()
  window.dispatchEvent(new Event('pagehide'))
  await pause()
  const mid = Date.now()
  await pause()
  expect(await last('session')).toHaveProperty('record.box.x', 1)
  // Cleared, the box is back where it was: that equals the last record, so nothing new is sent.
  box = { x: 1, y: 2, width: 3, height: 4 }
  hook.rerender({ drawn: kept, held: false })
  await frame(); await frame()
  expect(await last('session')).toHaveProperty('record.time_ms', first)
  // The next change is recorded on the same run, so the held time is covered by the record before it, not left a gap.
  box = { x: 5, y: 2, width: 3, height: 4 }
  window.dispatchEvent(new Event('resize'))
  await waitFor(async () => expect(await last('session')).toHaveProperty('record.box.x', 5))
  expect(await liveStateAt(address, LIST, { keep: 'session' }, mid)).toHaveProperty('record.box.x', 1)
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

test('a reopened page records afresh, so the time it was closed is a gap, and a change while open leaves none', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOON)
  const kept = await image({ 'state.history_keep': 'device' }), device = { keep: 'device' } as const
  let box: LiveBox = { x: 1, y: 2, width: 3, height: 4 }
  const open = () => renderHook(() => useLiveHistory(kept, address, () => box, () => ({}), false))
  let hook = open()
  await waitFor(async () => expect(await last('device')).toHaveProperty('record.time_ms', NOON))
  vi.setSystemTime(NOON + 1300)
  await confirmLive()
  hook.unmount()
  vi.setSystemTime(NOON + 5000)
  hook = open()
  await waitFor(async () => expect(await last('device')).toHaveProperty('record.time_ms', NOON + 5000))
  expect(await liveStateAt(address, LIST, device, NOON + 1300)).toHaveProperty('record.time_ms', NOON)
  expect(await liveStateAt(address, LIST, device, NOON + 3000)).toEqual({ outside: 'gap', start: NOON, end: NOON + 5000, from: NOON + 1300, to: NOON + 5000 })
  // The whole second 12:00:01 held the first record until the page closed at 12:00:01.300; 12:00:03 is in the gap.
  expect(await liveStateInSecond(address, LIST, device, NOON + 1000)).toHaveProperty('record.time_ms', NOON)
  expect(await liveStateInSecond(address, LIST, device, NOON + 3000)).toHaveProperty('outside', 'gap')
  vi.setSystemTime(NOON + 7000)
  box = { x: 9, y: 2, width: 3, height: 4 }
  window.dispatchEvent(new Event('resize'))
  await waitFor(async () => expect(await last('device')).toHaveProperty('record.box.x', 9))
  expect(await liveStateAt(address, LIST, device, NOON + 6999)).toHaveProperty('record.time_ms', NOON + 5000)
  hook.unmount()
})

test('a store history records again with keepalive as the page goes away, and only its first record in a page is fresh', async () => {
  const kept = await image({ 'state.history_keep': 'person' }), fake = fakeStore({ image: kept }), sent: [{ fresh?: unknown }[], boolean][] = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (callOf(init) === 'record_live_state') sent.push([JSON.parse(init.body as string).args, !!init.keepalive])
    return fake.fetch(url, init)
  })
  const hook = renderHook(() => useLiveHistory(kept, address, () => undefined, () => ({}), false))
  await waitFor(() => expect(sent).toHaveLength(1))
  window.dispatchEvent(new Event('pagehide'))
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent.map(([body, keepalive]) => [body[0].fresh, keepalive])).toEqual([[true, false], [false, true]])
  hook.unmount()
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
  vi.setSystemTime(NOON + 400)
  const { fake, form } = await history({})
  await waitFor(() => expect(fake.live.filter(r => r.capsule === LIST).length).toBeGreaterThan(0))
  const recorded = fake.live.filter(r => r.capsule === LIST).at(-1)!
  expect(JSON.parse(recorded.state)['state.history']).toBe(true)
  expect(recorded.time_ms).toBe(NOON + 400)
  vi.setSystemTime(NOON + 5000)
  const at = within(form).getByLabelText('At (UK time)')
  // The UK time names the whole second 12:00:00, which holds the record made at 12:00:00.400.
  fireEvent.change(at, { target: { value: ukWall(NOON) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  const heading = await within(form).findByText(/, as recorded at 10 Nov 2026, 12:00:00 GMT$/)
  expect(heading).toHaveTextContent(/at 10 Nov 2026, 12:00:00 GMT, as recorded/)
  expect(within(form).getByText(/^(Box: x .* px|Not drawn)$/)).toBeInTheDocument()
  // A word is shown as itself, not quoted.
  expect(within(form).queryByText(/: ".*"$/)).toBeNull()
  // Looking records what is shown again first, so a time up to now (12:00:05) is answered with the state that held.
  fireEvent.change(at, { target: { value: ukWall(NOON + 3000) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  expect(await within(form).findByText(/^.* at 10 Nov 2026, 12:00:03 GMT, as recorded at 10 Nov 2026, 12:00:00 GMT$/)).toBeInTheDocument()
  expect(fake.live.filter(r => r.capsule === LIST).at(-1)!.held_ms).toBe(NOON + 5000)
  fireEvent.change(at, { target: { value: ukWall(NOON - 60000) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  expect(await within(form).findByRole('alert')).toHaveTextContent(
    /^10 Nov 2026, 11:59:00 GMT is before .*'s live history, which covers 10 Nov 2026, 12:00:00 GMT to /)
  expect(within(form).queryByText(/as recorded at/)).toBeNull()
  fireEvent.change(at, { target: { value: ukWall(NOON + 60000) } })
  fireEvent.click(within(form).getByRole('button', { name: 'Look' }))
  await waitFor(() => expect(within(form).getByRole('alert')).toHaveTextContent(
    /^10 Nov 2026, 12:01:00 GMT is after .*'s last record; its live history covers 10 Nov 2026, 12:00:00 GMT to 10 Nov 2026, 12:00:05 GMT\.$/))
})

test('Where was it? says when no capsule keeps a live history, and when the store refused the last record', async () => {
  const none = await history({ 'state.history': false })
  expect(within(none.form).getByText(/^No capsule keeps a live history\./)).toBeInTheDocument()
  cleanup()
  const { form } = await history({}, { liveRefusal: (capsule: string) => `${capsule} is a secret capsule, so its live state is never recorded` })
  expect(await within(form).findByRole('alert')).toHaveTextContent(
    `wasn't kept: The store refused it: ${LIST} is a secret capsule, so its live state is never recorded`)
})
