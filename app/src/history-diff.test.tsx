// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// Goal 24b (REQ-0045): Compare two times on the History page (src/history-diff.tsx), on the real CAS image against the
// store's fake. Times are UK wall-clock times (a skipped one refused, a repeated one the first); every changed field is
// named, objects field by field; another profile's values never show; a time the log doesn't cover is refused with the
// store's range; a secret is named without its values; the form keeps its state through a store update.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { label as settingLabel } from './rollback'
import { comparedTime, diffRows, fieldChanges, ukTime, ukWall } from './history-diff'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { saveSettings, type AsOf, type StoredValue } from './store'
import { live } from './fixtures/live-connection'
import { fakeStore, storeQuery, STORE, DB, PROFILE, type FakeStore } from './fixtures/store'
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

beforeEach(() => { live.reset(); vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const PAGE = 'cas.pages.revisions', LIST = 'cas.pages.revisions.list'
const NAV = 'cas.navigation', NOTE = 'cas.floating'
const THICKNESS = 'layout.thickness', OPACITY = 'appearance.opacity'
const image = cas as unknown as AppImage
const words = image.text['en-GB']
const word = (key: string) => { if (!Object.hasOwn(words, key)) throw Error(`no text ${key}`); return words[key].text }
const title = (id: string) => word(image.capsules[id].text!.title_key as string)
const label = (setting: string) => settingLabel(image, 'en-GB', setting)
const address = { store: STORE, db: DB, profile: PROFILE }
const list = () => document.querySelector<HTMLElement>(`[data-capsule-id="${LIST}"]`)!
const form = () => screen.getByRole('region', { name: word('cas.history.compare.title') })
const field = (side: 'from' | 'to') => within(form()).getByLabelText(word(`cas.history.compare.${side}`)) as HTMLInputElement

// Saves made at given times, by the fake store's clock.
const T0 = Date.UTC(2026, 10, 10, 9, 0, 0)
let clock = T0
async function at(ms: number, save: () => Promise<unknown>) { clock = ms; await save() }
async function withStore(overrides: Partial<FakeStore>, before: (fake: ReturnType<typeof fakeStore>) => Promise<void>, hidden = 0) {
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const copy = structuredClone(cas) as unknown as AppImage
  copy.built_against = { ...copy.built_against, schema_index: [...await schemaDigests(copy)][0] }
  const fake = fakeStore({ image: copy, values: [], ...overrides })
  await before(fake)
  clock = T0 + 3_600_000
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  await waitFor(() => expect(list().querySelectorAll('li.history-entry').length).toBe(fake.world.log.length - hidden))
  return fake
}
// The thickness at 09:00:00, the note's opacity at 09:10:00, the thickness again at 09:20:00 (revisions 4, 5 and 6).
const threeSaves = async (fake: ReturnType<typeof fakeStore>) => {
  await at(T0, () => saveSettings(address, 3, [{ capsule: NAV, setting: THICKNESS, value: 300, replaces_revision: null }], 'Thickness', fake.fetch))
  await at(T0 + 600_000, () => saveSettings(address, 4, [{ capsule: NOTE, setting: OPACITY, value: 55, replaces_revision: null }], 'Opacity', fake.fetch))
  await at(T0 + 1_200_000, () => saveSettings(address, 5, [{ capsule: NAV, setting: THICKNESS, value: 320, replaces_revision: 1 }], 'Thickness', fake.fetch))
}
const compare = async (from: string, to: string) => {
  fireEvent.change(field('from'), { target: { value: from } })
  fireEvent.change(field('to'), { target: { value: to } })
  act(() => within(form()).getByRole('button', { name: word('cas.history.compare.go') }).click())
}
const rowOf = (capsule: string) => form().querySelector<HTMLElement>(`li.compare-row[data-capsule="${capsule}"]`)
const lines = (capsule: string) => [...rowOf(capsule)!.querySelectorAll('.compare-lines li')].map(li => li.textContent)

test('UK wall-clock times: GMT and BST, a skipped hour refused, a repeated hour the first, and malformed text refused', () => {
  expect(ukTime('2026-11-10T09:00:00')).toBe(Date.UTC(2026, 10, 10, 9))
  expect(ukTime('2026-07-01T14:05')).toBe(Date.UTC(2026, 6, 1, 13, 5))
  expect(ukTime('2026-11-10T09:19:59.000')).toBe(Date.UTC(2026, 10, 10, 9, 19, 59))
  expect(ukTime('2026-11-10T09:19:59.25')).toBe(Date.UTC(2026, 10, 10, 9, 19, 59, 250))
  // The clocks went forward at 01:00 GMT on 29 March 2026 and back at 01:00 GMT on 25 October 2026.
  expect(ukTime('2026-03-29T01:30:00')).toBe('skipped')
  expect(ukTime('2026-10-25T01:30:00')).toBe(Date.UTC(2026, 9, 25, 0, 30))
  expect(comparedTime(ukTime('2026-10-25T01:30:00') as number)).toBe('25 Oct 2026, 01:30:00 BST')
  for (const text of ['', '2026-11-10', '2026-11-10 09:00', '10/11/2026T09:00', '2026-11-10T09:00:00Z', '2026-11-10T09:00.5',
    '2026-11-10T09:00:00.1234', '2026-11-10T09:00:00.']) expect(ukTime(text)).toBe('no_time')
  for (const text of ['2026-02-30T09:00', '2026-13-01T09:00', '2026-11-10T24:00', '2026-11-10T09:60']) expect(ukTime(text)).toBe('no_date')
  for (const text of ['0050-01-01T00:00', '1969-12-31T23:59:59']) expect(ukTime(text)).toBe('early')
  expect(ukTime('1970-01-01T01:00')).toBe(0)
  expect(ukTime('1970-01-01T00:59:59.999')).toBe('early')
  expect(ukWall(Date.UTC(2026, 6, 1, 13, 5, 7))).toBe('2026-07-01T14:05:07')
  expect(ukTime(ukWall(T0 + 1234_000))).toBe(T0 + 1234_000)
})

test('every changed field is named: objects field by field, a missing side as not set, anything else whole', () => {
  expect(fieldChanges(1, 1)).toEqual([])
  expect(fieldChanges(1, 2)).toEqual([{ path: [], from: 1, to: 2 }])
  expect(fieldChanges({ x: 1, y: 2, z: { a: 1 } }, { y: 3, x: 1, z: { a: 2, b: true } })).toEqual([
    { path: ['y'], from: 2, to: 3 }, { path: ['z', 'a'], from: 1, to: 2 }, { path: ['z', 'b'], to: true }])
  expect(fieldChanges(undefined, { w: 4, h: 5 })).toEqual([{ path: ['h'], to: 5 }, { path: ['w'], to: 4 }])
  expect(fieldChanges({ w: 4 }, undefined)).toEqual([{ path: ['w'], from: 4 }])
  expect(fieldChanges([1, 2], [1, 3])).toEqual([{ path: [], from: [1, 2], to: [1, 3] }])
  expect(fieldChanges({ a: 1 }, 'flat')).toEqual([{ path: [], from: { a: 1 }, to: 'flat' }])
  expect(fieldChanges({ a: 1 }, null)).toEqual([{ path: [], from: { a: 1 }, to: null }])
  // An empty object is a value: set where there was none, gone where there was one, or an empty entry added or removed.
  expect(fieldChanges(undefined, {})).toEqual([{ path: [], to: {} }])
  expect(fieldChanges({}, undefined)).toEqual([{ path: [], from: {} }])
  expect(fieldChanges({ a: {} }, {})).toEqual([{ path: ['a'], from: {} }])
  expect(fieldChanges({ s: 1 }, { s: 1, b: {} })).toEqual([{ path: ['b'], to: {} }])
  expect(fieldChanges({}, {})).toEqual([])
})

const value = (capsule: string, setting: string, v: unknown, extra: Partial<StoredValue> = {}): StoredValue =>
  ({ schema: 'capsuleer/setting-value@1', capsule, setting, scope: 'shared', value: v, revision: 1, ...extra })
const asOf = (revision: number, values: StoredValue[], unknown: AsOf['unknown'] = []): AsOf =>
  ({ revision, values, unknown, forward: values.map(v => ({ value: v })) })

test('diff rows: one per capsule in id order, scopes named, secrets hidden, and what the log can\'t give named, not compared', () => {
  const before = asOf(4, [value(NAV, THICKNESS, 300), value(NOTE, OPACITY, 55, { scope: 'personal', person: PROFILE }),
    value(NOTE, 'appearance.secret_thing', 'a', { secret: true })])
  const after = asOf(6, [value(NAV, THICKNESS, 320), value(NOTE, OPACITY, 60, { scope: 'personal', person: PROFILE }),
    value(NOTE, 'appearance.secret_thing', 'b', { secret: true })],
    [{ capsule: NAV, setting: 'appearance.show_status_line', scope: 'shared', reason: 'It was written before the log began' }])
  const rows = diffRows(image, 'en-GB', word, before, after)
  const [note, nav] = rows
  expect(rows.map(r => r.capsule)).toEqual([NOTE, NAV])
  expect(nav.title).toBe(title(NAV))
  expect(nav.lines).toEqual([`${label(THICKNESS)}: 300 → 320`])
  expect(nav.unknown).toEqual([`Can't compare ${label('appearance.show_status_line')}. It was written before the log began.`])
  expect(note.lines).toContain(`${label(OPACITY)} (yours): 55 → 60`)
  expect(note.lines).toContain('appearance.secret_thing changed (a secret; its values stay hidden)')
  expect(note.lines.join(' ')).not.toMatch(/\ba\b → |→ b\b/)
  expect(diffRows(image, 'en-GB', word, before, before)).toEqual([])
  // Strings in quotes; an override switched on or off says which.
  const strings = diffRows(image, 'en-GB', word, asOf(1, [value(NAV, THICKNESS, '')]), asOf(2, [value(NAV, THICKNESS, 'not set')]))
  expect(strings[0].lines).toEqual([`${label(THICKNESS)}: "" → "not set"`])
  const override = (enabled: boolean) => value(NAV, THICKNESS, 300, { scope: 'override', enabled })
  expect(diffRows(image, 'en-GB', word, asOf(1, [override(false)]), asOf(2, [override(true)]))[0].lines)
    .toEqual([`${label(THICKNESS)} (override) switched on`])
  expect(diffRows(image, 'en-GB', word, asOf(1, [override(true)]), asOf(2, [override(false)]))[0].lines)
    .toEqual([`${label(THICKNESS)} (override) switched off`])
})

test('compare two times on the History page: the fields changed between them, with both times and revisions', async () => {
  await withStore({}, threeSaves)
  // The times start at the oldest and newest saves listed.
  expect(field('from').value).toBe('2026-11-10T09:00')
  expect(field('to').value).toBe('2026-11-10T09:20')
  await compare('2026-11-10T09:05:00', '2026-11-10T09:25:00')
  await waitFor(() => expect(within(form()).getByText(/^From 10 Nov 2026, 09:05:00 GMT \(revision 4\) to 10 Nov 2026, 09:25:00 GMT \(revision 6\)$/)).toBeInTheDocument())
  expect(lines(NAV)).toEqual([`${label(THICKNESS)} (yours): 300 → 320`])
  expect(lines(NOTE)).toEqual([`${label(OPACITY)} (yours): not set → 55`])
  expect(rowOf(NOTE)).toHaveTextContent(title(NOTE))
  // Between two times with no save between them, nothing changed.
  await compare('2026-11-10T09:11:00', '2026-11-10T09:19:59')
  await waitFor(() => expect(within(form()).getByText(word('cas.history.compare.none'))).toBeInTheDocument())
})

test('another profile\'s personal values never show in the comparison', async () => {
  await withStore({}, async fake => {
    await at(T0, () => saveSettings(address, 3, [{ capsule: NAV, setting: THICKNESS, value: 300, replaces_revision: null }], 'Thickness', fake.fetch))
    await at(T0 + 600_000, () => saveSettings({ ...address, profile: 'ann' }, 4,
      [{ capsule: NOTE, setting: OPACITY, value: 40, replaces_revision: null }], 'Ann\'s opacity', fake.fetch))
  }, 1)
  await compare('2026-11-10T09:00:00', '2026-11-10T09:30:00')
  await waitFor(() => expect(within(form()).getByText(word('cas.history.compare.none'))).toBeInTheDocument())
  expect(form()).not.toHaveTextContent('40')
})

test('a time before the log, after now or not a real UK time is refused with why, and nothing is listed', async () => {
  await withStore({}, threeSaves)
  await compare('2026-11-10T08:59:59', '2026-11-10T09:25:00')
  // The store's range is worded in UK time, on the field at fault.
  const alert = await within(form()).findByRole('alert')
  const before = `${word('cas.history.compare.from')}: 10 Nov 2026, 08:59:59 GMT is before your history, which covers 10 Nov 2026, 09:00:00 GMT to 10 Nov 2026, 10:00:00 GMT.`
  expect(alert).toHaveTextContent(before)
  expect(alert).not.toHaveTextContent(/\d{13}|Z\b/)
  expect(field('from')).toHaveAccessibleDescription(before)
  expect(field('from')).toHaveAttribute('aria-invalid', 'true')
  expect(field('to')).not.toHaveAttribute('aria-describedby')
  expect(form().querySelector('.compare-result')).toBeNull()
  // The same refusal again is a new alert, so it is announced again.
  await compare('2026-11-10T08:59:59', '2026-11-10T09:25:00')
  await waitFor(() => expect(within(form()).getByRole('alert')).not.toBe(alert))
  await compare('2026-11-10T09:05:00', '2026-11-10T11:00:00')
  await waitFor(() => expect(within(form()).getByRole('alert')).toHaveTextContent(
    `${word('cas.history.compare.to')}: 10 Nov 2026, 11:00:00 GMT is after now; your history covers 10 Nov 2026, 09:00:00 GMT to 10 Nov 2026, 10:00:00 GMT.`))
  expect(field('to')).toHaveAttribute('aria-invalid', 'true')
  expect(field('from')).not.toHaveAttribute('aria-invalid')
  await compare('2026-03-29T01:30:00', '2026-11-10T09:25:00')
  await waitFor(() => expect(within(form()).getByRole('alert')).toHaveTextContent(
    `${word('cas.history.compare.from')}: ${word('cas.history.compare.skipped')}`))
  expect(field('from')).toHaveAccessibleDescription(`${word('cas.history.compare.from')}: ${word('cas.history.compare.skipped')}`)
  await compare('2026-11-10T09:05:00', '')
  await waitFor(() => expect(within(form()).getByRole('alert')).toHaveTextContent(
    `${word('cas.history.compare.to')}: ${word('cas.history.compare.no_time')}`))
})

test('the form is a labelled region in keyboard order, and a store update keeps its times and result', async () => {
  const fake = await withStore({}, threeSaves)
  for (const control of [field('from'), field('to'), within(form()).getByRole('button', { name: word('cas.history.compare.go') })])
    expect(control).toHaveAttribute('data-focus-stop')
  await compare('2026-11-10T09:05:00', '2026-11-10T09:25:00')
  await waitFor(() => expect(rowOf(NAV)).not.toBeNull())
  field('to').focus()
  // A save from elsewhere moves the world revision; the page reads again and keeps the form.
  await at(T0 + 3_600_000, () => saveSettings(address, 6, [{ capsule: NOTE, setting: OPACITY, value: 70, replaces_revision: 1 }], 'Opacity', fake.fetch))
  act(() => live.publish(BigInt(fake.world.revision), 3n))
  await waitFor(() => expect(list().querySelectorAll('li.history-entry').length).toBe(4))
  expect(field('from').value).toBe('2026-11-10T09:05')
  expect(field('to').value).toBe('2026-11-10T09:25')
  expect(lines(NAV)).toEqual([`${label(THICKNESS)} (yours): 300 → 320`])
  expect(document.activeElement).toBe(field('to'))
})
