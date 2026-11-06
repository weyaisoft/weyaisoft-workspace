// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// Ticket 2759: the History page's rows (src/history.tsx) and the store read behind them (src/store.ts loadHistory), on
// the real CAS image against the store's fake. Each row shows its revision, its saved time (24-hour, Europe/London), its
// maker, its intent and its counts; the page says so when nothing is saved, without a store it says the store's reason,
// and a store that can't read its history, or sends a malformed reply, is refused with why.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { historyRows, HISTORY_LIMIT, savedTime } from './history'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { loadHistory, type HistoryEntry } from './store'
import { live } from './fixtures/live-connection'
import { fakeStore, STORE, DB, PROFILE, storeQuery, type FakeStore } from './fixtures/store'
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

beforeEach(() => { live.reset(); vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const PAGE = 'cas.pages.revisions', LIST = 'cas.pages.revisions.list'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => { if (!Object.hasOwn(words, key)) throw Error(`no text ${key}`); return words[key].text }
const none = { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 }
const entry = (revision: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ revision, name: `settings.${revision}`,
  made_by: { kind: 'person', id: 'owner' }, saved_ms: Date.UTC(2026, 10, 6, 9, revision), intent: `Save ${revision}`,
  counts: { ...none, set: 1 }, ...extra })
const list = () => document.querySelector<HTMLElement>(`[data-capsule-id="${LIST}"]`)

async function withStore(overrides: Partial<FakeStore> = {}) {
  const image = structuredClone(cas) as unknown as AppImage
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore({ image, values: [], ...overrides })
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  await waitFor(() => expect(list()).not.toBeNull())
  return fake
}

test('a saved time is 24-hour UK time: BST in summer, GMT in winter, and 00 after midnight', () => {
  expect(savedTime(Date.UTC(2026, 6, 1, 13, 5))).toBe('1 Jul 2026, 14:05')
  expect(savedTime(Date.UTC(2026, 10, 6, 23, 30))).toBe('6 Nov 2026, 23:30')
  expect(savedTime(Date.UTC(2026, 5, 30, 23, 30))).toBe('1 Jul 2026, 00:30')
})

test('a row names its revision, maker, intent and non-zero counts in the catalogue\'s order', () => {
  const [row] = historyRows([entry(5, { counts: { ...none, text: 2, put: 1, set: 3 } })], word)
  expect(row).toEqual({ revision: 5, label: 'Revision 5', saved: '6 Nov 2026, 09:05', iso: '2026-11-06T09:05:00.000Z',
    maker: 'owner', intent: 'Save 5', counts: 'Capsules put: 1, Values set: 3, Text keys: 2' })
  const makers = historyRows([entry(4, { made_by: { kind: 'system', id: 'capsuleer' } }), entry(3, { made_by: { kind: 'agent', id: 'dev-store' } }),
    entry(2, { made_by: { kind: 'package', id: 'acme' } }), entry(1, { made_by: { kind: 'team', id: 'ops' } })], word).map(r => r.maker)
  expect(makers).toEqual(['capsuleer (system)', 'dev-store (agent)', 'acme (package)', 'ops (team)'])
  // A set with no entries (the core adoption) says so, and one with no intent shows its name.
  expect(historyRows([entry(2, { counts: none, intent: '' })], word)[0]).toMatchObject({ counts: 'No entries', intent: 'settings.2' })
})

test('an image without the page\'s words shows English instead', () => {
  const [row] = historyRows([entry(7, { made_by: { kind: 'agent', id: 'dev-store' }, counts: { ...none, state: 2 } })], () => { throw Error('missing') })
  expect([row.label, row.maker, row.counts]).toEqual(['Revision 7', 'dev-store (agent)', 'State: 2'])
})

test('without a store the page says the store\'s reason and reads nothing', () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<ImageView image={structuredClone(cas) as unknown as AppImage} pageId={PAGE} />)
  expect(within(list()!).getByText(word('cas.setting.no_store'))).toBeInTheDocument()
  expect(list()!.querySelector('li')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

test('with a store and nothing saved the page says so', async () => {
  const fake = await withStore()
  await waitFor(() => expect(within(list()!).getByText(word('cas.history.none'))).toBeInTheDocument())
  expect(fake.calls.filter(call => call.url.endsWith('/call/history')).map(call => call.body)).toEqual([[HISTORY_LIMIT]])
})

test('the store\'s entries are listed newest first with their maker, time and counts', async () => {
  await withStore({ history: [entry(1), entry(2, { made_by: { kind: 'system', id: 'capsuleer' }, name: 'core adoption', counts: none })] })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(2))
  const rows = [...list()!.querySelectorAll<HTMLElement>('li')]
  expect(rows.map(row => row.dataset.revision)).toEqual(['2', '1'])
  expect(rows[0]).toHaveTextContent('Revision 2')
  expect(rows[0]).toHaveTextContent('capsuleer (system)')
  expect(rows[0]).toHaveTextContent('No entries')
  expect(rows[1]).toHaveTextContent('owner')
  expect(rows[1]).toHaveTextContent('6 Nov 2026, 09:01')
  expect(rows[1].querySelector('time')).toHaveAttribute('datetime', '2026-11-06T09:01:00.000Z')
  expect(screen.getByRole('list', { name: word('cas.pages.revisions.list.title') })).toBe(list()!.querySelector('ol'))
})

test.each([
  ['the store can\'t read its log', JSON.stringify([1, 'logged change set 4 is not a JSON object']), /could not read its history: logged change set 4/],
  ['a malformed entry', JSON.stringify([0, [[1, 'x', ['person'], 0, '', []]]]), /history entry is malformed/],
  ['entries out of order', JSON.stringify([0, [1, 2].map(n => [n, 'x', ['person', 'a'], 0, '', [0, 0, 0, 0, 0, 0, 0, 0, 0]])]), /not newest first/],
])('a reply where %s is refused on the page with why', async (_, body, why) => {
  await withStore({ reply: { history: { body } } })
  await waitFor(() => expect(within(list()!).getByRole('alert')).toHaveTextContent(why))
  expect(list()!.querySelector('li')).toBeNull()
})

test('loadHistory asks for its limit, refuses a bad one before any request, and refuses a reply over it', async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = fakeStore({ history: [entry(1), entry(2), entry(3)] })
  expect((await loadHistory(address, 2, fake.fetch)).map(e => e.revision)).toEqual([3, 2])
  for (const limit of [0, 1.5, -1, 2 ** 32]) await expect(loadHistory(address, limit, fake.fetch)).rejects.toThrow(/limit/)
  expect(fake.calls).toHaveLength(1)
  const over = fakeStore({ reply: { history: { body: JSON.stringify([0, [3, 2].map(n => [n, 'x', ['person', 'a'], 0, '', [0, 0, 0, 0, 0, 0, 0, 0, 0]])]) } } })
  await expect(loadHistory(address, 1, over.fetch)).rejects.toThrow(/within its limit/)
})
