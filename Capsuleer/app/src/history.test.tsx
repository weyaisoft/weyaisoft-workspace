// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// trace: REQ-0046
// Ticket 2759: the History page's rows (src/history.tsx) and the store read behind them (src/store.ts loadHistory), on
// the real CAS image against the store's fake. Each row shows its revision, its saved time (24-hour, Europe/London), its
// maker, its intent and its counts; the page says so when nothing is saved, without a store it says the store's reason,
// and a store that can't read its history, or sends a malformed reply, is refused with why.
// Ticket 2782: the person's own entries, and since BRN-0147 any agent's, offer Undo where the store would undo them; pressing it undoes the entry as
// a new one at the top, and a refusal shows its reason on that row alone.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { historyRows, HISTORY_LIMIT, offersUndo, savedTime } from './history'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { loadHistory, loadStoredValues, resetSetting, saveSettings, undoChangeSet, withStoredValues, type HistoryEntry, type StoredValue } from './store'
import { undoHideRefusal } from './rollback'
import { live } from './fixtures/live-connection'
import { fakeStore, stored, STORE, DB, PROFILE, storeQuery, type FakeStore } from './fixtures/store'
import cas from './fixtures/cas-unlocked'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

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

// The page against the fake store, after `before` (saves made through the fake, say) has run.
async function withStore(overrides: Partial<FakeStore> = {}, before?: (fake: ReturnType<typeof fakeStore>) => Promise<void>) {
  const image = structuredClone(cas) as unknown as AppImage
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore({ image, values: [], ...overrides })
  await before?.(fake)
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
  expect(fake.calls.filter(call => call.name === 'history').map(call => call.args)).toEqual([{ limit: HISTORY_LIMIT, person: PROFILE }])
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
  ['the store can\'t read its log', { status: 530, body: 'logged change set 4 is not a JSON object' }, /could not read its history: logged change set 4/],
  ['a malformed entry', { body: JSON.stringify([{ revision: 1, name: 'x', made_by: { kind: 'person' }, saved_ms: 0, intent: '', counts: {} }]) },
    /history entry is malformed/],
  ['entries out of order', { body: JSON.stringify([1, 2].map(revision => ({ revision, name: 'x', made_by: { kind: 'person', id: 'a' }, saved_ms: 0,
    intent: '', counts: { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }))) }, /not newest first/],
])('a reply where %s is refused on the page with why', async (_, history, why) => {
  await withStore({ reply: { history } })
  await waitFor(() => expect(within(list()!).getByRole('alert')).toHaveTextContent(why))
  expect(list()!.querySelector('li')).toBeNull()
})

test("Undo is offered where the store lets the person undo: their own entries and any agent's, but none with themes, catalogues or types", () => {
  const own = (counts: Partial<HistoryEntry['counts']>, made_by = { kind: 'person', id: 'owner' }) =>
    offersUndo(entry(1, { made_by, counts: { ...none, ...counts } }), 'owner')
  const agent = { kind: 'agent', id: 'claude' }
  expect([own({ set: 1 }), own({ reset: 2 }), own({ set: 1, reset: 1 }), own({ put: 1 }), own({ delete: 1 }), own({ text: 1 })])
    .toEqual([true, true, true, true, true, true])
  expect(own({ set: 1 }, { kind: 'person', id: 'ann' })).toBe(false)
  // BRN-0147: each agent change can be undone from History, whichever agent made it, even one with the person's id.
  expect([own({ text: 1 }, agent), own({ put: 1, text: 1 }, agent), own({ set: 1 }, { kind: 'agent', id: 'owner' })]).toEqual([true, true, true])
  expect(own({ set: 1 }, { kind: 'system', id: 'capsuleer' })).toBe(false)
  expect(own({ set: 1 }, { kind: 'package', id: 'cas' })).toBe(false)
  expect([own({}), own({}, agent)]).toEqual([false, false])
  for (const count of ['themes', 'catalogues', 'types'] as const)
    expect([own({ set: 1, [count]: 1 }), own({ text: 1, [count]: 1 }, agent)], count).toEqual([false, false])
  // BRN-0135: person state saved beside the values (a command's suggestion uses) stays as it is, so it offers Undo; on its
  // own it has nothing to undo.
  expect([own({ set: 1, state: 1 }), own({ state: 1 })]).toEqual([true, false])
})

test("the page offers Undo on the person's own rows and the agent's, by keyboard, and names the revision", async () => {
  await withStore({ history: [entry(1, { made_by: { kind: 'person', id: PROFILE } }), entry(2, { made_by: { kind: 'person', id: 'ann' } }),
    entry(3, { made_by: { kind: 'person', id: PROFILE }, counts: { ...none, put: 1, set: 1 } }), entry(4, { made_by: { kind: 'system', id: 'capsuleer' }, counts: none }),
    entry(5, { made_by: { kind: 'agent', id: 'claude' }, counts: { ...none, text: 1 } })] })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(5))
  // Every row also has its Roll back to here… control (goal 7, src/rollback.test.tsx); Undo is on those the store would undo.
  const buttons = [...list()!.querySelectorAll<HTMLButtonElement>('li button.history-undo')]
  expect(buttons.map(button => button.closest('li')!.dataset.revision)).toEqual(['5', '3', '1'])
  expect(buttons.map(button => button.closest('li')!.querySelector('.history-maker')!.textContent)).toEqual(['claude (agent)', PROFILE, PROFILE])
  expect(buttons[0]).toHaveAccessibleName('Undo revision 5')
  expect(buttons[2]).toHaveAccessibleName('Undo revision 1')
  for (const button of buttons) {
    expect(button).toHaveTextContent(word('cas.history.undo'))
    // A Tab stop of its own (keys.ts honours data-focus-stop inside a capsule).
    expect(button.tabIndex).toBe(0)
    expect(button).toHaveAttribute('data-focus-stop')
  }
})

test("BRN-0147: Undo on an agent's change undoes it through the store, and History lists the undo as the person's own", async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = await withStore({ revision: 3 }, async fake => {
    // The agent's save, as the agent tool makes one: a change set of its own, made by the agent.
    const change = { schema: 'capsuleer/change-set@1', id: 'agent.change', made_by: { kind: 'agent', id: 'claude' }, intent: 'Set the thickness',
      base_world_revision: 3, check_only: false, put: [], delete: [], text: {}, state: [], set: [{ replaces_revision: null, value: {
        schema: 'capsuleer/setting-value@1', capsule: 'cas.navigation', setting: 'layout.thickness', scope: 'shared', value: 300, revision: 1,
        changed_ms: Date.now(), changed_by: 'claude' } }] }
    const saved = await fake.fetch(`${STORE}/api/mutation`, { method: 'POST', body: JSON.stringify({ path: 'store:apply_change_set',
      args: [{ name: change.id, change_set: JSON.stringify(change) }], format: 'convex_encoded_json' }) })
    expect(saved.ok).toBe(true)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(1))
  const agents = list()!.querySelector<HTMLElement>('li[data-revision="4"]')!
  expect(agents).toHaveTextContent('claude (agent)')
  within(agents).getByRole('button', { name: 'Undo revision 4' }).click()
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(2))
  const top = list()!.querySelector<HTMLElement>('li')!
  expect(top.dataset.revision).toBe('5')
  expect(top).toHaveTextContent('Undo revision 4')
  expect(top.querySelector('.history-maker')).toHaveTextContent(new RegExp(`^${PROFILE}$`))
  expect(fake.changeSets().at(-1)).toMatchObject({ id: 'undo.4', made_by: { kind: 'person', id: PROFILE }, base_world_revision: 4 })
  expect(await loadStoredValues(address, fake.fetch)).toEqual([])
  expect(within(list()!).queryAllByRole('alert')).toEqual([])
  // The undo is the person's own, so it offers Undo too (a redo).
  expect(within(top).getByRole('button', { name: 'Undo revision 5' })).toBeEnabled()
})

test('Undo saves the undo as a new entry at the top, and a refusal shows its reason on that row', async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = await withStore({ revision: 3 }, async fake => {
    await saveSettings(address, 3, [{ capsule: 'cas.navigation', setting: 'layout.thickness', value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
    await saveSettings(address, 4, [{ capsule: 'cas.floating', setting: 'appearance.opacity', value: 70, replaces_revision: null }], 'Set opacity', fake.fetch)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(2))
  const row = (revision: number) => list()!.querySelector<HTMLElement>(`li[data-revision="${revision}"]`)!
  within(row(4)).getByRole('button', { name: 'Undo revision 4' }).click()
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(3))
  const top = list()!.querySelector<HTMLElement>('li')!
  expect(top.dataset.revision).toBe('6')
  expect(top).toHaveTextContent('Undo revision 4')
  expect(top).toHaveTextContent(PROFILE)
  expect(top).toHaveTextContent('Values reset: 1')
  expect(fake.changeSets().at(-1)).toMatchObject({ id: 'undo.4', made_by: { kind: 'person', id: PROFILE }, base_world_revision: 5 })
  // Only the undone value (the thickness, saved at revision 4) went; the opacity saved at 5 stands.
  expect((await loadStoredValues(address, fake.fetch)).map(v => [v.capsule, v.setting, v.value])).toEqual([['cas.floating', 'appearance.opacity', 70]])
  expect(within(list()!).queryAllByRole('alert')).toEqual([])
  // Undoing it again is refused: the value changed again at revision 6. The reason shows on that row, and nothing is written.
  const changes = fake.changeSets().length
  within(row(4)).getByRole('button', { name: 'Undo revision 4' }).click()
  await waitFor(() => expect(within(row(4)).getByRole('alert')).toHaveTextContent(
    'Not undone. The store refused the change: R_UNDO: cas.navigation layout.thickness changed again at revision 6; undo that first.'))
  expect(within(row(5)).queryByRole('alert')).toBeNull()
  expect(fake.changeSets()).toHaveLength(changes)
  expect(fake.world.revision).toBe(6)
})

test("Undo can't hide what Hide can't: undoing a protected capsule's restore is refused with Hide's reason; removable going back with it hides", async () => {
  const TREE = 'cas.pages.map.tree', FIXED = 'cas.pages.showcase.unremovable', SHOWN = 'placement.shown', REMOVABLE = 'lifecycle.removable'
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = await withStore({ revision: 3 }, async fake => {
    await saveSettings(address, 3, [{ capsule: TREE, setting: SHOWN, value: false, replaces_revision: null }], 'Hide tree', fake.fetch)
    await saveSettings(address, 4, [{ capsule: FIXED, setting: REMOVABLE, value: true, replaces_revision: null },
      { capsule: FIXED, setting: SHOWN, value: false, replaces_revision: null }], 'Hide panel', fake.fetch)
    await saveSettings(address, 5, [{ capsule: TREE, setting: SHOWN, value: true, replaces_revision: 1 }], 'Restore tree', fake.fetch)
    await saveSettings(address, 6, [{ capsule: FIXED, setting: REMOVABLE, value: false, replaces_revision: 1 },
      { capsule: FIXED, setting: SHOWN, value: true, replaces_revision: 1 }], 'Restore panel', fake.fetch)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(4))
  const row = (revision: number) => list()!.querySelector<HTMLElement>(`li[data-revision="${revision}"]`)!
  const mine = async () => (await loadStoredValues(address, fake.fetch)).map(v => [v.capsule, v.setting, v.value])
  const stored = await mine(), changes = fake.changeSets().length
  // Undoing the tree's restore would hide it again, and the tree is protected: refused before the store is asked.
  within(row(6)).getByRole('button', { name: 'Undo revision 6' }).click()
  await waitFor(() => expect(within(row(6)).getByRole('alert')).toHaveTextContent(`: ${word('cas.setting.protected')}`))
  expect(within(row(6)).getByRole('alert').textContent).toMatch(/^Not undone. /)
  expect(fake.changeSets()).toHaveLength(changes)
  expect(await mine()).toEqual(stored)
  // Undoing the panel's restore puts its removable true back with the hide, so Hide would allow it: it goes.
  within(row(7)).getByRole('button', { name: 'Undo revision 7' }).click()
  await waitFor(() => expect(fake.world.revision).toBe(8))
  expect(fake.changeSets().at(-1)).toMatchObject({ id: 'undo.7' })
  expect(await mine()).toEqual([[TREE, SHOWN, true], [FIXED, REMOVABLE, true], [FIXED, SHOWN, false]])
  expect(within(row(7)).queryByRole('alert')).toBeNull()
})

test("Undo can't hide an unremovable capsule whose removable stays false", async () => {
  const FIXED = 'cas.pages.showcase.unremovable', SHOWN = 'placement.shown'
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = await withStore({ revision: 3 }, async fake => {
    await saveSettings(address, 3, [{ capsule: FIXED, setting: SHOWN, value: false, replaces_revision: null }], 'Hide panel', fake.fetch)
    await saveSettings(address, 4, [{ capsule: FIXED, setting: SHOWN, value: true, replaces_revision: 1 }], 'Restore panel', fake.fetch)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(2))
  const row = list()!.querySelector<HTMLElement>('li[data-revision="5"]')!
  within(row).getByRole('button', { name: 'Undo revision 5' }).click()
  await waitFor(() => expect(within(row).getByRole('alert')).toHaveTextContent(`: ${word('cas.setting.not_removable')}`))
  expect(fake.world.revision).toBe(5)
})

test("Undo can't hide by putting back a reset value, nor by removing a value over a hidden one below it", async () => {
  const FIXED = 'cas.pages.showcase.unremovable', SHOWN = 'placement.shown'
  const address = { store: STORE, db: DB, profile: PROFILE }
  // A reset of the person's own hide: undoing it would put the hide back.
  const reset = await withStore({ revision: 3 }, async fake => {
    await saveSettings(address, 3, [{ capsule: FIXED, setting: SHOWN, value: false, replaces_revision: null }], 'Hide panel', fake.fetch)
    await resetSetting(address, 4, [{ capsule: FIXED, setting: SHOWN, revision: 1 }], 'Show panel', fake.fetch)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(2))
  const resetRow = list()!.querySelector<HTMLElement>('li[data-revision="5"]')!
  within(resetRow).getByRole('button', { name: 'Undo revision 5' }).click()
  await waitFor(() => expect(within(resetRow).getByRole('alert')).toHaveTextContent(`: ${word('cas.setting.not_removable')}`))
  expect(reset.world.revision).toBe(5)
  cleanup()
  // The person's own show over a shared hide: undoing it removes the show, so the shared hide would draw.
  const shared = await withStore({ revision: 3, values: [stored(FIXED, SHOWN, 'shared', false)] }, async fake => {
    await saveSettings(address, 3, [{ capsule: FIXED, setting: SHOWN, value: true, replaces_revision: null }], 'Show panel', fake.fetch)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(1))
  const sharedRow = list()!.querySelector<HTMLElement>('li[data-revision="4"]')!
  within(sharedRow).getByRole('button', { name: 'Undo revision 4' }).click()
  await waitFor(() => expect(within(sharedRow).getByRole('alert')).toHaveTextContent(`: ${word('cas.setting.not_removable')}`))
  expect(shared.world.revision).toBe(4)
})

test('Undo is refused with the reason when the values before the entry can\'t be read, and writes nothing', async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = await withStore({ revision: 3, reply: { setting_values_as_of: { status: 530, body: 'the log is broken' } } }, async fake => {
    await saveSettings(address, 3, [{ capsule: 'cas.navigation', setting: 'layout.thickness', value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
  })
  await waitFor(() => expect(list()!.querySelectorAll('li')).toHaveLength(1))
  const row = list()!.querySelector<HTMLElement>('li[data-revision="4"]')!
  within(row).getByRole('button', { name: 'Undo revision 4' }).click()
  await waitFor(() => expect(within(row).getByRole('alert')).toHaveTextContent(/^Not undone. The store can't give the values as of revision \d: the log is broken$/))
  expect(fake.world.revision).toBe(4)
})

test("undoHideRefusal counts an override's enabled switch as a change: putting an enabled hide back on a protected capsule is refused", () => {
  const TREE = 'cas.pages.map.tree', SHOWN = 'placement.shown'
  const image = structuredClone(cas) as unknown as AppImage
  const hide = (enabled: boolean): StoredValue => ({ schema: 'capsuleer/setting-value@1', capsule: TREE, setting: SHOWN, scope: 'override',
    value: false, enabled, revision: 1 })
  const now = [hide(false)], drawn = withStoredValues(image, now, PROFILE).image
  expect(undoHideRefusal(drawn, 'en-GB', word, PROFILE, now, [hide(true)], now)).toMatch(new RegExp(`: ${word('cas.setting.protected')}$`))
  expect(undoHideRefusal(drawn, 'en-GB', word, PROFILE, now, now, now)).toBeUndefined()
})

test('undoChangeSet calls the store\'s reducer with the revision and profile, and refuses a bad revision first', async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = fakeStore({ history: [entry(1, { made_by: { kind: 'person', id: 'ann' } })] })
  await expect(undoChangeSet(address, 1, fake.fetch)).rejects.toThrow(/Revision 1 isn't person.one's own change/)
  expect(fake.calls.map(call => [call.name, call.args])).toEqual([['undo_change_set', { revision: 1, profile: PROFILE }]])
  for (const revision of [0, 1.5, -1]) await expect(undoChangeSet(address, revision, fake.fetch)).rejects.toThrow(/whole number/)
  expect(fake.calls).toHaveLength(1)
})

test('loadHistory asks for its limit, refuses a bad one before any request, and refuses a reply over it', async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }
  const fake = fakeStore({ history: [entry(1), entry(2), entry(3)] })
  expect((await loadHistory(address, 2, fake.fetch)).map(e => e.revision)).toEqual([3, 2])
  expect(fake.calls[0].args).toEqual({ limit: 2, person: PROFILE })
  for (const limit of [0, 1.5, -1, 2 ** 32]) await expect(loadHistory(address, limit, fake.fetch)).rejects.toThrow(/limit/)
  expect(fake.calls).toHaveLength(1)
  const over = fakeStore({ reply: { history: { body: JSON.stringify([3, 2].map(revision => ({ revision, name: 'x', made_by: { kind: 'person', id: 'a' },
    saved_ms: 0, intent: '', counts: { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }))) } } })
  await expect(loadHistory(address, 1, over.fetch)).rejects.toThrow(/within its limit/)
})

test("loadHistory leaves out another person's own change and counts only the profile's own and shared values", async () => {
  const address = { store: STORE, db: DB, profile: PROFILE }, theirs = { ...address, profile: 'someone.else' }
  const fake = fakeStore({ revision: 0 })
  await saveSettings(theirs, 0, [{ capsule: 'rooms.main', setting: 'layout.width', value: 1500, replaces_revision: null }], 'Their width', fake.fetch)
  await saveSettings(address, 1, [{ capsule: 'rooms.main', setting: 'layout.width', value: 1111, replaces_revision: null }], 'My width', fake.fetch)
  expect((await loadHistory(address, 10, fake.fetch)).map(e => [e.revision, e.counts.set])).toEqual([[2, 1]])
  expect((await loadHistory(theirs, 10, fake.fetch)).map(e => [e.revision, e.counts.set])).toEqual([[1, 1]])
})
