// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// trace: TST-0013
// trace: REQ-0029 IMP-0015
// Ticket 2745: Hide in a capsule's menu and Restore in the Map (src/shown.ts, menu.tsx, app-map.tsx), on the real CAS
// image against the store's fake, as rename.test.tsx does. Hide saves the person's placement.shown = false for the
// menu's capsule as one change set, the capsule leaves the shell and its host takes focus; Restore saves true and the
// capsule is drawn again in its place. Both are disabled with the store's, the layout lock's or the setting's reason,
// and a refused save says why. A hidden capsule's descendants keep their own rows and marks.
// Ticket 2755: Hide is disabled with Protected for a capsule whose lifecycle.protected resolves true (the Map's tree
// and Types, both Map tabs and the Gallery's Protected capsule), after the store's and the layout lock's reasons; every other
// entry of their menus is as it is unprotected, and Restore still brings back a protected capsule a stored value hides.
// Ticket 2788: Hide asks first while lifecycle.ask_before_remove resolves true. Cancel or Escape saves nothing; the
// question's Hide saves, with "Don't ask again" adding the person's lifecycle.ask_before_remove = false to the same change
// set; a capsule whose value resolves false (the person's own, or the Gallery's quiet capsule) hides with no question.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { mapRows } from './app-map'
import { resolvedSetting, type AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { isFinal, isTransient, shownReason } from './shown'
import { setFixed } from './fixtures/compiled'
import { live } from './fixtures/live-connection'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore, callOf, refusalReply } from './fixtures/store'
import cas from './fixtures/cas-unlocked'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  // jsdom has no modal dialogs; Hide's question opens one (src/hide-confirm.tsx).
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

const NOTE = 'cas.floating', SHOWN = 'placement.shown', MAP = 'cas.pages.map'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => words[key].text
const at = (id: string) => document.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const casImage = (change?: (image: AppImage) => void) => {
  const image = structuredClone(cas) as unknown as AppImage
  change?.(image)
  return image
}
// placement.shown's entry with one layer changed, keeping the compiler's other layers.
const shownLayer = (image: AppImage, layer: string, value: Record<string, unknown>, policy?: string) => {
  setFixed(image.capsules[NOTE], SHOWN, true)
  const entry = image.capsules[NOTE].settings[SHOWN]
  image.capsules[NOTE].settings[SHOWN] = { ...entry, ...(policy ? { policy } : {}), layers: { ...entry.layers, [layer]: value } } as typeof entry
}
async function withStore(change?: (image: AppImage) => void, overrides: Partial<FakeStore> = {}, page = '') {
  const image = casImage(change)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source: FakeStore = { image, values: [], ...overrides }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery(page && `&page=${page}`))
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(at('cas.app')).not.toBeNull())
  return { ...view, fake, source }
}
const hideItem = (id = NOTE) => {
  fireEvent.contextMenu(at(id)!, { button: 2, clientX: 40, clientY: 30 })
  return within(screen.getAllByRole('menu')[0]).getByRole('menuitem', { name: new RegExp(`^${word('action.hide.label')}`) })
}
// Hide's question (ticket 2788) and its parts.
const question = () => document.querySelector<HTMLDialogElement>('dialog[data-dialog="cas.hide"]')
const confirmHide = async (dontAsk = false) => {
  await waitFor(() => expect(question()).not.toBeNull())
  if (dontAsk) fireEvent.click(within(question()!).getByRole('switch', { name: word('cas.hide.dont_ask') }))
  fireEvent.click(within(question()!).getByRole('button', { name: word('action.hide.label') }))
}
const reasonOf = (element: HTMLElement) => (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  .map(id => document.getElementById(id)?.textContent ?? '').join(' ')
const row = (id: string) => document.querySelector<HTMLElement>(`[data-map-row="${id}"]`)!
const restoreOf = (id: string) => within(row(id)).queryByRole('button', { name: word('action.restore.label') })
const personalShown = (value: boolean, replaces: number | null) => [{ replaces_revision: replaces, value: {
  schema: 'capsuleer/setting-value@1', capsule: NOTE, setting: SHOWN, scope: 'personal', person: PROFILE, value,
  revision: (replaces ?? 0) + 1, changed_ms: expect.any(Number), changed_by: PROFILE } }]

test('the reasons come in order: the store\'s, then the layout lock\'s, then the setting\'s, with fallbacks', () => {
  const said = (key: string) => ({ 'cas.setting.no_store': 'No store here', 'cas.layout.locked': 'Locked layout' })[key] ?? (() => { throw Error('missing') })()
  expect(shownReason(said, undefined, true, 'Locked by its type')).toBe('No store here')
  const store = { address: { store: 'x', db: 'y', profile: PROFILE }, revision: 1, rows: [] }
  expect(shownReason(said, store, true, 'Locked by its type')).toBe('Locked layout')
  expect(shownReason(said, store, false, 'Locked by its type')).toBe('Locked by its type')
  expect(shownReason(said, store, false, undefined)).toBeUndefined()
  const none = () => { throw Error('missing') }
  expect(shownReason(none, undefined, false, undefined)).toBe('Read-only without a store')
  expect(shownReason(none, store, true, undefined)).toBe('The layout is locked')
})

test('Hide saves the person\'s placement.shown = false as one change set; the capsule leaves the shell and its host takes focus', async () => {
  const { fake, source } = await withStore()
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  const host = at(NOTE)!.parentElement!.closest<HTMLElement>('[data-capsule-id]')!.dataset.capsuleId!
  const item = hideItem()
  expect(item).not.toHaveAttribute('aria-disabled')
  fireEvent.click(item)
  // The note asks first (lifecycle.ask_before_remove defaults to true): nothing is saved until the question's Hide.
  await waitFor(() => expect(question()).not.toBeNull())
  expect(fake.changeSets()).toEqual([])
  await confirmHide()
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, unknown>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE }, check_only: false,
    put: [], delete: [], state: [], intent: `Hide ${NOTE}` })
  expect(change.reset ?? []).toEqual([])
  expect(change.set).toEqual(personalShown(false, null))
  await waitFor(() => expect(at(NOTE)).toBeNull())
  expect(screen.queryAllByRole('menu')).toEqual([])
  expect(question()).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(at(host)))
  expect(screen.queryAllByRole('alert')).toEqual([])
  // Nothing else is kept: no other setting and no other capsule's value.
  expect(source.values?.map(v => [v.capsule, v.setting, v.scope, v.value])).toEqual([[NOTE, SHOWN, 'personal', false]])
})

const ASK = 'lifecycle.ask_before_remove'

test('Hide\'s question names the capsule, says the Map brings it back, and starts on its Hide button', async () => {
  await withStore()
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  await waitFor(() => expect(question()).not.toBeNull())
  const dialog = question()!
  expect(dialog.open).toBe(true)
  const title = (cas as unknown as AppImage).text['en-GB'][(cas as unknown as AppImage).capsules[NOTE].text.title_key].text
  expect(within(dialog).getByRole('heading')).toHaveTextContent(word('cas.hide.title').replace('{title}', title))
  expect(dialog).toHaveAccessibleName(word('cas.hide.title').replace('{title}', title))
  expect(dialog).toHaveAccessibleDescription(word('cas.hide.confirm'))
  expect(within(dialog).getByRole('switch', { name: word('cas.hide.dont_ask') })).not.toBeChecked()
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: word('action.hide.label') }))
})

test.each([
  ['Cancel', () => fireEvent.click(within(question()!).getByRole('button', { name: word('cas.hide.cancel') }))],
  ['Escape', () => fireEvent(question()!, new Event('cancel', { cancelable: true }))],
])('%s closes Hide\'s question, saves nothing and gives focus back to the capsule', async (_, leave) => {
  const { fake } = await withStore()
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  await waitFor(() => expect(question()).not.toBeNull())
  fireEvent.click(within(question()!).getByRole('switch', { name: word('cas.hide.dont_ask') }))
  leave()
  await waitFor(() => expect(question()).toBeNull())
  await act(async () => {})
  expect(fake.changeSets()).toEqual([])
  expect(at(NOTE)).not.toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(at(NOTE)))
})

test('Don\'t ask again saves the person\'s lifecycle.ask_before_remove = false beside placement.shown, as one change set', async () => {
  const { fake, source } = await withStore()
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  await confirmHide(true)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as { intent: string; set: { replaces_revision: number | null; value: Record<string, unknown> }[] }
  expect(change.intent).toBe(`Hide ${NOTE}`)
  expect(change.set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.scope, entry.value.person, entry.value.value,
    entry.replaces_revision])).toEqual([[NOTE, SHOWN, 'personal', PROFILE, false, null], [NOTE, ASK, 'personal', PROFILE, false, null]])
  await waitFor(() => expect(at(NOTE)).toBeNull())
  expect(source.values?.map(v => [v.capsule, v.setting, v.value]).sort()).toEqual([[NOTE, ASK, false], [NOTE, SHOWN, false]])
})

test('Hide\'s question saves at the world revision the store has now, not the one it opened at (PR 778 review)', async () => {
  const { fake, source } = await withStore()
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  await waitFor(() => expect(question()).not.toBeNull())
  // Another window renames the note while the question is open: the world moves on and the question's title follows.
  fake.writeValue(stored(NOTE, 'text.name', 'personal', 'Renamed'))
  act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(question()).toHaveAccessibleName(word('cas.hide.title').replace('{title}', 'Renamed')))
  await confirmHide()
  await waitFor(() => expect(at(NOTE)).toBeNull())
  expect(within(document.body).queryAllByRole('alert').map(alert => alert.textContent).filter(Boolean)).toEqual([])
  expect(source.values?.map(v => [v.setting, v.value]).sort()).toEqual([[SHOWN, false], ['text.name', 'Renamed']])
})

test('while Hide\'s save runs the question can\'t be left or sent twice; a refusal shows in it and gives focus back to Hide', async () => {
  const { fake, source } = await withStore(undefined, { latency: 200, reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_WORLD_REVISION', path: 'settings', message: 'Another window changed things.' }] }) } } })
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  await waitFor(() => expect(question()).not.toBeNull())
  const hideButton = within(question()!).getByRole('button', { name: word('action.hide.label') })
  fireEvent.click(hideButton)
  // Enter from the question itself takes Hide's action, which is disabled while the save runs.
  fireEvent.keyDown(question()!, { key: 'Enter' })
  const cancel = within(question()!).getByRole('button', { name: word('cas.hide.cancel') })
  await waitFor(() => expect(cancel).toBeDisabled())
  fireEvent.click(cancel)
  fireEvent(question()!, new Event('cancel', { cancelable: true }))
  expect(question()).not.toBeNull()
  await waitFor(() => expect(within(question()!).getByRole('alert')).toHaveTextContent(/not hidden.*Another window changed things\./))
  expect(fake.changeSets()).toHaveLength(1)
  expect(source.values).toEqual([])
  expect(at(NOTE)).not.toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(hideButton))
  expect(cancel).not.toBeDisabled()
})

test('a capsule the person turned the question off for hides at once, with no question', async () => {
  const { fake } = await withStore(undefined, { values: [stored(NOTE, ASK, 'personal', false)] })
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect(question()).toBeNull()
  expect((fake.changeSets()[0] as Record<string, unknown>).set).toEqual(personalShown(false, null))
  await waitFor(() => expect(at(NOTE)).toBeNull())
})

test('the Gallery\'s quiet capsule resolves lifecycle.ask_before_remove false from its own value and hides with no question', async () => {
  const QUIET = 'cas.pages.showcase.quiet'
  const image = casImage()
  expect(resolvedSetting(image, image.capsules[QUIET], ASK)).toMatchObject({ value: false, layer: 'own' })
  const asking = Object.keys(image.capsules).filter(id => resolvedSetting(image, image.capsules[id], ASK)?.value === false)
  expect(asking).toEqual([QUIET])
  const { fake } = await withStore(undefined, {}, 'cas.pages.showcase')
  await waitFor(() => expect(at(QUIET)).not.toBeNull())
  fireEvent.click(hideItem(QUIET))
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect(question()).toBeNull()
  await waitFor(() => expect(at(QUIET)).toBeNull())
})

test.each([
  ['no store', 'cas.setting.no_store', undefined],
  ['the layout lock', 'cas.layout.locked', (image: AppImage) => setFixed(image.capsules['cas.shell'], 'layout.locked', true)],
  ['a type lock on placement.shown', 'cas.setting.locked', (image: AppImage) =>
    shownLayer(image, 'personal', { closed: 'locked' }, 'locked')],
  ['a closed personal layer', 'cas.setting.not_personal', (image: AppImage) => shownLayer(image, 'personal', { closed: 'scope' })],
  ['a global override', 'cas.setting.overridden', (image: AppImage) => shownLayer(image, 'global_override', { value: true })],
])('Hide is disabled with the reason under %s, and choosing it saves nothing', async (_, key, change) => {
  let changeSets = () => [] as unknown[]
  if (change && key !== 'cas.setting.no_store') ({ fake: { changeSets } } = await withStore(change))
  else { vi.stubGlobal('fetch', vi.fn()); render(<ImageView image={casImage()} />) }
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  const item = hideItem()
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(reasonOf(item)).toBe(word(key))
  fireEvent.click(item)
  await act(async () => {})
  expect(changeSets()).toEqual([])
  expect(at(NOTE)).not.toBeNull()
})

test.each([
  ['in the menu, for a capsule that hides at once', [stored(NOTE, 'lifecycle.ask_before_remove', 'personal', false)]],
  ['in Hide\'s question, which stays open', []],
])('a Hide the store refuses keeps the capsule drawn and says why %s', async (_, values) => {
  const { fake, source } = await withStore(undefined, { values, reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_WORLD_REVISION', path: 'settings', message: 'Another window changed things.' }] }) } } })
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  fireEvent.click(hideItem())
  if (!values.length) await confirmHide()
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not hidden.*Another window changed things\./))
  expect(at(NOTE)).not.toBeNull()
  expect(source.values).toEqual(values)
  if (values.length) fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  else {
    expect(question()).not.toBeNull()
    expect(screen.getByRole('alert').closest('dialog')).toBe(question())
    fireEvent(question()!, new Event('cancel', { cancelable: true }))
  }
  await waitFor(() => expect(document.activeElement).toBe(at(NOTE)))
})

test('the Map marks a hidden capsule Hidden; Restore saves placement.shown = true and the capsule is drawn again in its place', async () => {
  const { fake, source } = await withStore(undefined, { values: [stored(NOTE, SHOWN, 'personal', false)] }, MAP)
  await waitFor(() => expect(row(NOTE)).not.toBeNull())
  expect(at(NOTE)).toBeNull()
  // Only the hidden capsule's row is marked, and only it offers Restore, besides the capsules the image hides itself
  // (issue #659: the tabs of Expenses' page, now its own app).
  const own = (id: string) => ((source.image as AppImage).capsules[id]?.settings[SHOWN]?.layers as { own?: { value?: unknown } } | undefined)?.own?.value === false
  const marked = [...document.querySelectorAll<HTMLElement>('[data-map-row]')].filter(r => r.querySelector('.app-map-hidden') && !own(r.dataset.mapRow!))
  expect(marked.map(r => r.dataset.mapRow)).toEqual([NOTE])
  expect(within(row(NOTE)).getByText(word('cas.map.hidden'))).toBeInTheDocument()
  expect([...document.querySelectorAll<HTMLElement>('.app-map-restore')].filter(b => !own(b.closest<HTMLElement>('[data-map-row]')!.dataset.mapRow!))).toHaveLength(1)
  const search = screen.getByRole('searchbox', { name: word('cas.map.search') })
  fireEvent.change(search, { target: { value: 'note' } })
  fireEvent.focus(row(NOTE))
  const before = row(NOTE)
  const button = restoreOf(NOTE)!
  expect(button).not.toHaveAttribute('aria-disabled')
  button.focus()
  expect(document.activeElement).toBe(button)
  fireEvent.click(button)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, unknown>
  expect(change).toMatchObject({ put: [], delete: [], state: [], intent: `Restore ${NOTE}` })
  expect(change.reset ?? []).toEqual([])
  expect(change.set).toEqual(personalShown(true, 1))
  await waitFor(() => expect(row(NOTE).querySelector('.app-map-hidden')).toBeNull())
  expect(restoreOf(NOTE)).toBeNull()
  expect(screen.queryAllByRole('alert')).toEqual([])
  // The Map redrawn in place for the store's new image keeps the search text, and focus is back on the row.
  expect(row(NOTE)).toBe(before)
  expect(screen.getByRole('searchbox', { name: word('cas.map.search') })).toHaveValue('note')
  await waitFor(() => expect(document.activeElement).toBe(row(NOTE)))
  expect(source.values?.map(v => [v.capsule, v.setting, v.scope, v.value, v.revision])).toEqual([[NOTE, SHOWN, 'personal', true, 2]])
  // Back on Home the note floats where it was.
  fireEvent.click(at('cas.header.home')!)
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
  expect(at(NOTE)).toHaveAttribute('data-floating', 'true')
})

test('Restore brings back a capsule its own value hides: the person\'s true is saved with no revision to replace', async () => {
  const { fake } = await withStore(image => setFixed(image.capsules[NOTE], SHOWN, false), {}, MAP)
  await waitFor(() => expect(restoreOf(NOTE)).not.toBeNull())
  fireEvent.click(restoreOf(NOTE)!)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect((fake.changeSets()[0] as Record<string, unknown>).set).toEqual(personalShown(true, null))
  await waitFor(() => expect(row(NOTE).querySelector('.app-map-hidden')).toBeNull())
  fireEvent.click(at('cas.header.home')!)
  await waitFor(() => expect(at(NOTE)).not.toBeNull())
})

test('the focused row\'s Restore is the Tab stop after it; other rows\' are not stops', async () => {
  const hidden = (image: AppImage) => { for (const id of [NOTE, 'cas.pages.showcase.compact']) setFixed(image.capsules[id], SHOWN, false) }
  await withStore(hidden, {}, MAP)
  await waitFor(() => expect(row(NOTE)).not.toBeNull())
  // The two rows this test hides; the image hides some capsules of its own too (issue #659).
  const stops = () => [...document.querySelectorAll<HTMLElement>('.app-map-restore')].map(b => [b.closest<HTMLElement>('[data-map-row]')!.dataset.mapRow,
    b.tabIndex, b.hasAttribute('data-focus-stop')]).filter(([id]) => id === NOTE || id === 'cas.pages.showcase.compact')
  expect(stops()).toEqual([[NOTE, -1, false], ['cas.pages.showcase.compact', -1, false]])
  fireEvent.focus(row(NOTE))
  await waitFor(() => expect(stops()).toEqual([[NOTE, 0, true], ['cas.pages.showcase.compact', -1, false]]))
})

test.each([
  ['no store', 'cas.setting.no_store', undefined],
  ['the layout lock', 'cas.layout.locked', (image: AppImage) => setFixed(image.capsules['cas.shell'], 'layout.locked', true)],
  ['a type lock on placement.shown', 'cas.setting.locked', (image: AppImage) => {
    setFixed(image.capsules[NOTE], SHOWN, false)
    image.capsules[NOTE].settings[SHOWN].policy = 'locked'
  }],
])('Restore is disabled with the reason under %s, and pressing it saves nothing', async (_, key, change) => {
  const hide = (image: AppImage) => { setFixed(image.capsules[NOTE], SHOWN, false); change?.(image) }
  let changeSets = () => [] as unknown[]
  if (change) ({ fake: { changeSets } } = await withStore(hide, { values: [stored(NOTE, SHOWN, 'personal', false)] }, MAP))
  else { vi.stubGlobal('fetch', vi.fn()); render(<ImageView image={casImage(hide)} pageId={MAP} />) }
  await waitFor(() => expect(restoreOf(NOTE)).not.toBeNull())
  const button = restoreOf(NOTE)!
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(reasonOf(button)).toBe(word(key))
  fireEvent.click(button)
  await act(async () => {})
  expect(changeSets()).toEqual([])
  expect(row(NOTE).querySelector('.app-map-hidden')).not.toBeNull()
})

test('a Restore the store refuses keeps the mark and says why on the row', async () => {
  const { fake } = await withStore(undefined, { values: [stored(NOTE, SHOWN, 'personal', false)], reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_WORLD_REVISION', path: 'settings', message: 'Another window changed things.' }] }) } } }, MAP)
  await waitFor(() => expect(restoreOf(NOTE)).not.toBeNull())
  fireEvent.click(restoreOf(NOTE)!)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await waitFor(() => expect(within(row(NOTE)).getByRole('alert')).toHaveTextContent(/not restored.*Another window changed things\./))
  expect(row(NOTE).querySelector('.app-map-hidden')).not.toBeNull()
})

test('a hidden capsule\'s descendants stay listed and keep their own marks', () => {
  const PARENT = 'cas.pages.showcase.compact', CHILD = 'cas.pages.showcase.compact.count'
  // The capsules the image hides itself (issue #659: the tabs of Expenses' page) are left out of the marks compared.
  const already = new Set(mapRows(casImage(), 'en-GB').filter(r => r.hidden).map(r => r.id)), mine = (id: string) => !already.has(id)
  const image = casImage(image => setFixed(image.capsules[PARENT], SHOWN, false))
  const rows = mapRows(image, 'en-GB')
  expect(rows.map(r => r.id).sort()).toEqual(Object.keys(image.capsules).sort())
  expect(rows.filter(r => r.hidden).map(r => r.id).filter(mine)).toEqual([PARENT])
  expect(rows.find(r => r.id === CHILD)).toMatchObject({ parent: PARENT })
  expect(rows.find(r => r.id === CHILD)?.hidden).toBeUndefined()
  // The child hidden too: both marked, each on its own row.
  setFixed(image.capsules[CHILD], SHOWN, false)
  expect(mapRows(image, 'en-GB').filter(r => r.hidden).map(r => r.id).filter(mine)).toEqual([PARENT, CHILD])
  render(<ImageView image={image} pageId={MAP} />)
  expect([...document.querySelectorAll<HTMLElement>('[data-map-row]')].filter(r => r.querySelector('.app-map-hidden'))
    .map(r => r.dataset.mapRow!).filter(mine)).toEqual([PARENT, CHILD])
})

const PROTECTED = 'lifecycle.protected'
const unprotect = (id: string) => (image: AppImage) => setFixed(image.capsules[id], PROTECTED, false)
// The open menu's entries, each with its disabled mark and the reason it gives.
const entriesOf = (id: string) => {
  fireEvent.contextMenu(at(id)!, { button: 2, clientX: 40, clientY: 30 })
  const items = within(screen.getAllByRole('menu')[0]).getAllByRole('menuitem')
    .map(item => [item.textContent, item.getAttribute('aria-disabled'), reasonOf(item)])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  return items
}

test('Protected comes after the store\'s and the layout lock\'s reasons and before the setting\'s, with a fallback', () => {
  const said = (key: string) => ({ 'cas.setting.no_store': 'No store here', 'cas.layout.locked': 'Locked layout',
    'cas.setting.protected': 'Kept' })[key] ?? (() => { throw Error('missing') })()
  const store = { address: { store: 'x', db: 'y', profile: PROFILE }, revision: 1, rows: [] }
  expect(shownReason(said, undefined, true, 'Locked by its type', true)).toBe('No store here')
  expect(shownReason(said, store, true, 'Locked by its type', true)).toBe('Locked layout')
  expect(shownReason(said, store, false, 'Locked by its type', true)).toBe('Kept')
  expect(shownReason(said, store, false, undefined, true)).toBe('Kept')
  expect(shownReason(said, store, false, 'Locked by its type', false)).toBe('Locked by its type')
  expect(shownReason(said, store, false, undefined, false)).toBeUndefined()
  expect(shownReason(() => { throw Error('missing') }, store, false, undefined, true)).toBe('Protected')
})

test('the Map\'s tree, Types, What drives what and Scripts, both Map tabs and the Gallery\'s Protected capsule resolve lifecycle.protected true from their own values', () => {
  const image = casImage()
  const protectedIds = Object.keys(image.capsules).filter(id => resolvedSetting(image, image.capsules[id], PROTECTED)?.value === true)
  expect(protectedIds.sort()).toEqual(['cas.header.map', 'cas.navigation.map', 'cas.pages.map.drives', 'cas.pages.map.scripts', 'cas.pages.map.tree', 'cas.pages.map.types', 'cas.pages.showcase.protected'])
  for (const id of protectedIds) expect(resolvedSetting(image, image.capsules[id], PROTECTED)?.layer).toBe('own')
})

test.each([
  ['cas.header.map', ''],
  ['cas.navigation.map', ''],
  ['cas.pages.map.tree', MAP],
  ['cas.pages.map.types', MAP],
  ['cas.pages.map.drives', MAP],
  ['cas.pages.showcase.protected', 'cas.pages.showcase'],
])('%s\'s Hide is disabled with Protected and saves nothing; its other entries are as they are unprotected', async (id, page) => {
  await withStore(unprotect(id), {}, page)
  await waitFor(() => expect(at(id)).not.toBeNull())
  const open = entriesOf(id)
  cleanup()
  const { fake } = await withStore(undefined, {}, page)
  await waitFor(() => expect(at(id)).not.toBeNull())
  const kept = entriesOf(id)
  const isHide = (entry: (string | null)[]) => entry[0]!.startsWith(word('action.hide.label'))
  expect(open.filter(isHide)).toHaveLength(1)
  expect(open.find(isHide)![1]).toBeNull()
  expect(kept.filter(entry => !isHide(entry))).toEqual(open.filter(entry => !isHide(entry)))
  const item = hideItem(id)
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(reasonOf(item)).toBe(word('cas.setting.protected'))
  fireEvent.click(item)
  await act(async () => {})
  expect(fake.changeSets()).toEqual([])
  expect(at(id)).not.toBeNull()
})

test.each([
  ['no store', 'cas.setting.no_store', undefined],
  ['the layout lock', 'cas.layout.locked', (image: AppImage) => setFixed(image.capsules['cas.shell'], 'layout.locked', true)],
])('a protected capsule\'s Hide gives the reason under %s first', async (_, key, change) => {
  const TAB = 'cas.header.map'
  if (change) await withStore(change)
  else { vi.stubGlobal('fetch', vi.fn()); render(<ImageView image={casImage()} />) }
  await waitFor(() => expect(at(TAB)).not.toBeNull())
  expect(reasonOf(hideItem(TAB))).toBe(word(key))
})

test.each(['cas.header.map', 'cas.pages.showcase.protected'])('Restore brings back protected %s that a stored value hides', async id => {
  const { fake } = await withStore(undefined, { values: [stored(id, SHOWN, 'personal', false)] }, MAP)
  await waitFor(() => expect(restoreOf(id)).not.toBeNull())
  expect(at(id)).toBeNull()
  const button = restoreOf(id)!
  expect(button).not.toHaveAttribute('aria-disabled')
  fireEvent.click(button)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect((fake.changeSets()[0] as { set: { value: Record<string, unknown> }[] }).set.map(entry => [entry.value.capsule, entry.value.value]))
    .toEqual([[id, true]])
  await waitFor(() => expect(row(id).querySelector('.app-map-hidden')).toBeNull())
  if (id === 'cas.header.map') await waitFor(() => expect(at(id)).not.toBeNull())
})

// lifecycle.removable false disables Hide with its own reason, after Protected; lifecycle.restorable false lets Hide work
// but its question says the capsule can't come back, and the Map marks it Hidden with the reason and no Restore. The
// Gallery's two capsules show each from their own values.
const REMOVABLE = 'lifecycle.removable', RESTORABLE = 'lifecycle.restorable'
const UNREMOVABLE = 'cas.pages.showcase.unremovable', FINAL = 'cas.pages.showcase.final', GALLERY = 'cas.pages.showcase'

test('Can\'t be removed comes after Protected and before the setting\'s reason, with a fallback', () => {
  const said = (key: string) => ({ 'cas.setting.no_store': 'No store here', 'cas.layout.locked': 'Locked layout',
    'cas.setting.protected': 'Kept', 'cas.setting.not_removable': 'Stays' })[key] ?? (() => { throw Error('missing') })()
  const store = { address: { store: 'x', db: 'y', profile: PROFILE }, revision: 1, rows: [] }
  expect(shownReason(said, undefined, true, 'Locked by its type', true, true)).toBe('No store here')
  expect(shownReason(said, store, true, 'Locked by its type', true, true)).toBe('Locked layout')
  expect(shownReason(said, store, false, 'Locked by its type', true, true)).toBe('Kept')
  expect(shownReason(said, store, false, 'Locked by its type', false, true)).toBe('Stays')
  expect(shownReason(said, store, false, undefined, false, false)).toBeUndefined()
  expect(shownReason(() => { throw Error('missing') }, store, false, undefined, false, true)).toBe('This capsule can\'t be removed')
})

test('the Gallery\'s two lifecycle capsules resolve removable and restorable false from their own documents', () => {
  const image = casImage()
  const own = (setting: string) => Object.keys(image.capsules).filter(id => {
    const resolved = resolvedSetting(image, image.capsules[id], setting)
    return resolved?.value === false && resolved.layer === 'own'
  })
  expect(own(REMOVABLE)).toEqual([UNREMOVABLE])
  expect(own(RESTORABLE)).toEqual([FINAL])
  expect(resolvedSetting(image, image.capsules[UNREMOVABLE], RESTORABLE)?.value).toBe(true)
  expect(resolvedSetting(image, image.capsules[FINAL], REMOVABLE)?.value).toBe(true)
})

test('a capsule whose removable resolves false has Hide disabled with Can\'t be removed and saves nothing', async () => {
  const { fake } = await withStore(undefined, {}, GALLERY)
  await waitFor(() => expect(at(UNREMOVABLE)).not.toBeNull())
  const item = hideItem(UNREMOVABLE)
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(reasonOf(item)).toBe(word('cas.setting.not_removable'))
  fireEvent.click(item)
  await act(async () => {})
  expect(question()).toBeNull()
  expect(fake.changeSets()).toEqual([])
  expect(at(UNREMOVABLE)).not.toBeNull()
})

test('a capsule whose restorable resolves false asks with the final line, hides, and the Map offers no Restore and says why', async () => {
  const { fake } = await withStore(undefined, {}, GALLERY)
  await waitFor(() => expect(at(FINAL)).not.toBeNull())
  expect(hideItem(FINAL)).not.toHaveAttribute('aria-disabled')
  fireEvent.click(hideItem(FINAL))
  await waitFor(() => expect(question()).not.toBeNull())
  expect(question()).toHaveAccessibleDescription(word('cas.hide.final'))
  expect(question()).not.toHaveTextContent(word('cas.hide.confirm'))
  await confirmHide()
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect((fake.changeSets()[0] as { set: { value: Record<string, unknown> }[] }).set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value]))
    .toEqual([[FINAL, SHOWN, false]])
  await waitFor(() => expect(at(FINAL)).toBeNull())
  fireEvent.click(at('cas.header.map')!)
  await waitFor(() => expect(row(FINAL)).not.toBeNull())
  expect(within(row(FINAL)).getByText(word('cas.map.hidden'))).toBeInTheDocument()
  expect(restoreOf(FINAL)).toBeNull()
  expect(row(FINAL).querySelector('.app-map-reason')).toHaveTextContent(word('cas.map.final'))
})

test('a capsule whose restorable resolves false still hides at once when its question is off', async () => {
  const { fake } = await withStore(undefined, { values: [stored(FINAL, ASK, 'personal', false)] }, GALLERY)
  await waitFor(() => expect(at(FINAL)).not.toBeNull())
  fireEvent.click(hideItem(FINAL))
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect(question()).toBeNull()
  await waitFor(() => expect(at(FINAL)).toBeNull())
})

test('the Map keeps Restore for a hidden capsule whose restorable resolves true', () => {
  const hidden = casImage(image => setFixed(image.capsules[NOTE], SHOWN, false))
  expect(mapRows(hidden, 'en-GB').find(r => r.id === NOTE)).not.toHaveProperty('final')
  const gone = casImage(image => { setFixed(image.capsules[NOTE], SHOWN, false); setFixed(image.capsules[NOTE], RESTORABLE, false) })
  expect(mapRows(gone, 'en-GB').find(r => r.id === NOTE)).toMatchObject({ hidden: true, final: true })
})

test('a protected capsule keeps its Restore even when its restorable resolves false', () => {
  const MAP_TAB = 'cas.header.map'
  const image = casImage(image => { setFixed(image.capsules[MAP_TAB], SHOWN, false); setFixed(image.capsules[MAP_TAB], RESTORABLE, false) })
  expect(resolvedSetting(image, image.capsules[MAP_TAB], 'lifecycle.protected')?.value).toBe(true)
  expect(mapRows(image, 'en-GB').find(r => r.id === MAP_TAB)).toMatchObject({ hidden: true })
  expect(mapRows(image, 'en-GB').find(r => r.id === MAP_TAB)).not.toHaveProperty('final')
})

test('a stored restorable true brings Restore back for the Gallery capsule that hides for good', async () => {
  await withStore(undefined, { values: [stored(FINAL, SHOWN, 'personal', false), stored(FINAL, RESTORABLE, 'personal', true)] }, MAP)
  await waitFor(() => expect(row(FINAL)).not.toBeNull())
  expect(row(FINAL).querySelector('.app-map-hidden')).not.toBeNull()
  expect(restoreOf(FINAL)).not.toBeNull()
})

// lifecycle.transient (goal 2, TST-0013): a transient capsule is removed for the person when it closes. Hide is its
// close: it saves the person's placement.shown = false as for any capsule, its question says it can't come back, and the
// hidden capsule and everything in it leave the Map, so nothing offers to restore it, and the stored value keeps it gone
// on reload. Only a change to that value brings it back: History's Undo of the Hide, a reset from the command line, or a
// saved layout. A protected capsule, or one whose removable resolves false, is never transient, so one a stored value
// hides keeps its row and Restore.
const TRANSIENT = 'lifecycle.transient', GONE = 'cas.pages.showcase.transient'

test('the Gallery\'s transient capsule alone resolves lifecycle.transient true, from its own document', () => {
  const image = casImage()
  expect(Object.keys(image.capsules).filter(id => resolvedSetting(image, image.capsules[id], TRANSIENT)?.value === true))
    .toEqual([GONE])
  expect(resolvedSetting(image, image.capsules[GONE], TRANSIENT)?.layer).toBe('own')
  expect(resolvedSetting(image, image.capsules[GONE], RESTORABLE)?.value).toBe(true)
})

test('a hidden transient capsule and everything in it leave the Map; shown, they keep their rows', () => {
  const ids = (image: AppImage) => mapRows(image, 'en-GB').map(r => r.id)
  expect(ids(casImage())).toEqual(expect.arrayContaining([GONE, `${GONE}.text`]))
  const hidden = casImage(image => setFixed(image.capsules[GONE], SHOWN, false))
  expect(ids(hidden)).toEqual(ids(casImage()).filter(id => id !== GONE && id !== `${GONE}.text`))
  // Any capsule turned transient goes the same way, hidden by the person or by its own value.
  const note = casImage(image => { setFixed(image.capsules[NOTE], TRANSIENT, true); setFixed(image.capsules[NOTE], SHOWN, false) })
  expect(ids(note)).not.toContain(NOTE)
})

test('a protected transient capsule a stored value hides keeps its row and its Restore', () => {
  const MAP_TAB = 'cas.header.map'
  const image = casImage(image => { setFixed(image.capsules[MAP_TAB], TRANSIENT, true); setFixed(image.capsules[MAP_TAB], SHOWN, false) })
  expect(mapRows(image, 'en-GB').find(r => r.id === MAP_TAB)).toMatchObject({ hidden: true })
  expect(mapRows(image, 'en-GB').find(r => r.id === MAP_TAB)).not.toHaveProperty('final')
})

test('a transient capsule asks with the final line, hides, leaves the Map, and stays gone on reload until its value is reset', async () => {
  const { fake } = await withStore(undefined, {}, GALLERY)
  await waitFor(() => expect(at(GONE)).not.toBeNull())
  fireEvent.click(hideItem(GONE))
  await waitFor(() => expect(question()).not.toBeNull())
  expect(question()).toHaveAccessibleDescription(word('cas.hide.final'))
  await confirmHide()
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  expect((fake.changeSets()[0] as { set: { value: Record<string, unknown> }[] }).set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value]))
    .toEqual([[GONE, SHOWN, false]])
  await waitFor(() => expect(at(GONE)).toBeNull())
  fireEvent.click(at('cas.header.map')!)
  await waitFor(() => expect(row(NOTE)).not.toBeNull())
  expect(document.querySelector(`[data-map-row="${GONE}"]`)).toBeNull()
  // A reload reads the person's stored false: still gone, from the Gallery and the Map.
  cleanup()
  await withStore(undefined, { values: [stored(GONE, SHOWN, 'personal', false)] }, GALLERY)
  await waitFor(() => expect(at(`${GALLERY}.final`)).not.toBeNull())
  expect(at(GONE)).toBeNull()
  // With the person's value reset there is none, and it is drawn again.
  cleanup()
  await withStore(undefined, {}, GALLERY)
  await waitFor(() => expect(at(GONE)).not.toBeNull())
})

test('a capsule whose removable resolves false is never transient: hidden by a stored value, the Map keeps its row and Restore', () => {
  const image = casImage(image => {
    for (const [setting, value] of [[TRANSIENT, true], [REMOVABLE, false], [SHOWN, false]] as const)
      setFixed(image.capsules[NOTE], setting, value)
  })
  expect(isTransient(image, image.capsules[NOTE])).toBe(false)
  expect(isFinal(image, image.capsules[NOTE])).toBe(false)
  expect(mapRows(image, 'en-GB').find(r => r.id === NOTE)).toMatchObject({ hidden: true })
  expect(mapRows(image, 'en-GB').find(r => r.id === NOTE)).not.toHaveProperty('final')
})

// The Map is redrawn in place for each new image (App.tsx's drawing), so what it holds after a Restore must follow the
// image: a refusal goes once the capsule is restored some other way, and focus the person took elsewhere stays there.
test('a refused Restore\'s message goes once the capsule is restored elsewhere', async () => {
  const { fake } = await withStore(undefined, { values: [stored(NOTE, SHOWN, 'personal', false)] }, MAP)
  await waitFor(() => expect(restoreOf(NOTE)).not.toBeNull())
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => callOf(init) === 'apply_change_set'
    ? refusalReply({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'settings', message: 'Refused.' }] })
    : fake.fetch(input, init)))
  fireEvent.click(restoreOf(NOTE)!)
  await waitFor(() => expect(within(row(NOTE)).getByRole('alert')).toBeInTheDocument())
  fake.writeValue(stored(NOTE, SHOWN, 'personal', true, { revision: 2 }))
  act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(row(NOTE).querySelector('.app-map-hidden')).toBeNull())
  expect(within(row(NOTE)).queryByRole('alert'), 'the refusal went with the Hidden mark').toBeNull()
})

// The save is held until land() lets it through, so the person can act before the Restore lands.
const holdSaves = (fake: ReturnType<typeof fakeStore>, reply?: () => Response) => {
  let land!: () => void
  const held = new Promise<void>(resolve => { land = resolve })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (callOf(init) !== 'apply_change_set') return fake.fetch(input, init)
    await held
    return reply ? reply() : fake.fetch(input, init)
  }))
  return () => land()
}

test("a refusal that comes back after the capsule was restored elsewhere isn't shown", async () => {
  const { fake } = await withStore(undefined, { values: [stored(NOTE, SHOWN, 'personal', false)] }, MAP)
  await waitFor(() => expect(restoreOf(NOTE)).not.toBeNull())
  const land = holdSaves(fake, () => refusalReply({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'settings', message: 'Refused.' }] }))
  fireEvent.click(restoreOf(NOTE)!)
  fake.writeValue(stored(NOTE, SHOWN, 'personal', true, { revision: 2 }))
  act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(row(NOTE).querySelector('.app-map-hidden')).toBeNull())
  land()
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  expect(within(row(NOTE)).queryByRole('alert'), 'no refusal on a row that is no longer hidden').toBeNull()
})

test.each([
  ['a button outside the Map', () => {
    const map = row(NOTE).closest('[data-capsule-id]')!
    return [...document.querySelectorAll<HTMLElement>('button')].find(each => !map.contains(each))!
  }],
  ["the Map's search box", () => screen.getByRole('searchbox', { name: word('cas.map.search') })],
] as const)('focus the person moves to %s before a Restore lands stays there', async (_, away) => {
  const { fake } = await withStore(undefined, { values: [stored(NOTE, SHOWN, 'personal', false)] }, MAP)
  await waitFor(() => expect(restoreOf(NOTE)).not.toBeNull())
  const land = holdSaves(fake)
  const button = restoreOf(NOTE)!
  button.focus()
  fireEvent.click(button)
  const there = away()
  act(() => there.focus())
  expect(document.activeElement).toBe(there)
  land()
  await waitFor(() => expect(row(NOTE).querySelector('.app-map-hidden')).toBeNull())
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  expect(document.activeElement, 'focus stays where the person put it').toBe(there)
})
