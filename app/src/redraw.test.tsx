// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// Goal 24d (REQ-0045): the app redraws how it looked right after a saved revision, read-only, from the store's image as
// of that revision and the values then; what the store can't give is refused on the entry, and now stays drawn.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { HISTORY_LIMIT, historyAsOf, imageAsOf, type HistoryEntry, type StoreAddress } from './store'
import { live } from './fixtures/live-connection'
import { fakeStore, stored, STORE, DB, PROFILE, storeQuery, type FakeStore } from './fixtures/store'
import cas from '../cas-image.json'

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
const entry = (revision: number): HistoryEntry => ({ revision, name: `settings.${revision}`, made_by: { kind: 'person', id: 'owner' },
  saved_ms: Date.UTC(2026, 10, 6, 9, revision), intent: `Save ${revision}`, counts: { ...none, put: 1 } })
const list = () => document.querySelector<HTMLElement>(`[data-capsule-id="${LIST}"]`)
// The drawn app's element made inert around the History list, if any.
const inert = () => list()!.closest('[inert]')
const address: StoreAddress = { store: STORE, db: DB, profile: PROFILE }

async function image() {
  const drawn = structuredClone(cas) as unknown as AppImage
  drawn.built_against = { ...drawn.built_against, schema_index: [...await schemaDigests(drawn)][0] }
  return drawn
}
// The same image with the redraw control's words as they were then, so what is drawn shows which image it is.
async function then() {
  const drawn = await image()
  drawn.text['en-GB']['cas.history.redraw.open'] = { ...drawn.text['en-GB']['cas.history.redraw.open'], text: 'Then wording' }
  return drawn
}
async function withStore(overrides: Partial<FakeStore>) {
  const fake = fakeStore({ image: await image(), values: [], history: [entry(2), entry(3)], revision: 3, ...overrides })
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  await waitFor(() => expect(list()).not.toBeNull())
  await waitFor(() => expect(within(list()!).getAllByRole('listitem')).toHaveLength(2))
  return fake
}
const opener = (revision: number) => within(list()!).getByRole('button', { name: `See how the app looked right after revision ${revision}` })

test('the store\'s image as of a revision is read with the values then, and every other reply is refused', async () => {
  const drawn = await then()
  const values = [stored('cas.app', 'layout.width', 'personal', 900, { person: PROFILE })]
  const fake = fakeStore({ image: drawn, values, history: [entry(2), entry(3)], revision: 3, asOfImage: () => drawn })
  const got = await imageAsOf(address, 3, fake.fetch)
  expect(got.image.text['en-GB']['cas.history.redraw.open'].text).toBe('Then wording')
  expect(got.values.map(v => [v.capsule, v.setting, v.value])).toEqual([['cas.app', 'layout.width', 900]])
  const call = fake.calls.find(c => c.name === 'image_as_of')!
  expect(call.args).toEqual({ revision: 3, person: PROFILE })
  // The store's reason, named; a malformed reply; an image for another revision; and a revision that isn't one.
  const refusing = fakeStore({ image: drawn, history: [entry(2)], asOfImage: () => 'Revision 1 revised themes, and a redraw can\'t put themes back yet' })
  await expect(imageAsOf(address, 1, refusing.fetch)).rejects.toThrow(/^Revision 1 revised themes, and a redraw can't put themes back yet$/)
  const malformed = fakeStore({ image: drawn, reply: { image_as_of: { body: JSON.stringify('image') } } })
  await expect(imageAsOf(address, 1, malformed.fetch)).rejects.toThrow('The store\'s app_image row has no image.')
  const other = fakeStore({ image: drawn, reply: { image_as_of: { body: JSON.stringify({ singleton: 0, revision: 2, image: JSON.stringify(drawn) }) } } })
  await expect(imageAsOf(address, 1, other.fetch)).rejects.toThrow('The store sent the image of revision 2 for revision 1.')
  const garbled = fakeStore({ image: drawn, reply: { image_as_of: { body: JSON.stringify({ singleton: 0, revision: 1, image: '{' }) } } })
  await expect(imageAsOf(address, 1, garbled.fetch)).rejects.toThrow('The store\'s image as of a revision is not JSON.')
  await expect(imageAsOf(address, -1, fake.fetch)).rejects.toThrow('A revision is a whole number from 0.')
})

test('How it looked… draws the app as of that revision, read-only, and Back to now returns focus to it', async () => {
  const drawn = await then()
  const fake = await withStore({ asOfImage: () => drawn })
  // The test DOM doesn't keep focus out of an inert element as a browser does, so any focus given inside one is noted. It also
  // puts a space before the filled revision in names (its element counts as a block without a style sheet), hence ' ?'.
  const focus = HTMLElement.prototype.focus, intoInert: string[] = []
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
    if (this.closest('[inert]')) intoInert.push(this.outerHTML.slice(0, 80))
    return focus.call(this, options)
  })
  expect(within(list()!).getAllByRole('button', { name: /^See how the app looked right after revision/ })).toHaveLength(2)
  opener(3).focus()
  fireEvent.click(opener(3))
  const back = await screen.findByRole('button', { name: word('cas.history.redraw.now') })
  // The banner (the cas.redraw dialog capsule) names the revision and takes focus; the app drawn is the image then, and inert.
  const banner = screen.getByRole('dialog', { name: word('cas.history.redraw.banner.title') })
  expect(banner).toContainElement(back)
  expect(banner).toHaveAccessibleDescription(/^How the app looked right after revision 3 ?\. Nothing here can be changed\.$/)
  expect(back).toHaveFocus()
  await waitFor(() => expect(within(list()!).getAllByText('Then wording')).toHaveLength(2))
  expect(inert()).not.toBeNull()
  expect(back.closest('[inert]')).toBeNull()
  expect(fake.calls.filter(c => c.name === 'image_as_of').map(c => c.args)).toEqual([{ revision: 3, person: PROFILE }])
  // Nothing is saved while it shows.
  expect(fake.calls.some(c => /apply_change_set|undo_change_set|rollback_capsules/.test(c.url))).toBe(false)
  fireEvent.click(back)
  await waitFor(() => expect(screen.queryByRole('dialog', { name: word('cas.history.redraw.banner.title') })).toBeNull())
  expect(inert()).toBeNull()
  expect(within(list()!).queryByText('Then wording')).toBeNull()
  await waitFor(() => expect(opener(3)).toHaveFocus())
  expect(intoInert).toEqual([])
})

test('a redraw lists the History entries as they stood right after its revision', async () => {
  const drawn = await then()
  // The fake can't walk values back past an entry given without its text, so the values as of 2 are given.
  await withStore({ asOfImage: () => drawn, reply: { setting_values_as_of: { body: JSON.stringify({ revision: 2, values: [], unknown: [], forward: [] }) } } })
  fireEvent.click(opener(2))
  expect(await screen.findByRole('dialog', { name: word('cas.history.redraw.banner.title') }))
    .toHaveAccessibleDescription(/^How the app looked right after revision 2 ?\. Nothing here can be changed\.$/)
  await waitFor(() => expect(within(list()!).getAllByRole('listitem').map(e => e.dataset.revision)).toEqual(['2']))
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(within(list()!).getAllByRole('listitem').map(e => e.dataset.revision)).toEqual(['3', '2']))
})

test('the entries as of a revision are the newest the page showed then, read further back only when the newest reach past it', async () => {
  const many = Array.from({ length: 151 }, (_, n) => entry(n + 1))
  const fake = fakeStore({ image: await image(), history: many, revision: 151 })
  const got = await historyAsOf(address, 120, fake.fetch)
  expect(got.map(e => e.revision)).toEqual(Array.from({ length: HISTORY_LIMIT }, (_, n) => 120 - n))
  expect(fake.calls.filter(c => c.name === 'history').map(c => c.args)).toEqual([{ limit: HISTORY_LIMIT, person: PROFILE }, { limit: HISTORY_LIMIT + 31, person: PROFILE }])
  const few = fakeStore({ image: await image(), history: [entry(2), entry(3)], revision: 3 })
  expect((await historyAsOf(address, 2, few.fetch)).map(e => e.revision)).toEqual([2])
  expect(few.calls.filter(c => c.name === 'history')).toHaveLength(1)
  await expect(historyAsOf(address, -1, few.fetch)).rejects.toThrow('A revision is a whole number from 0.')
})

test('an element the app adds beside the banner while it shows is inert too, and only until Back to now', async () => {
  const drawn = await then()
  await withStore({ asOfImage: () => drawn })
  fireEvent.click(opener(3))
  const back = await screen.findByRole('button', { name: word('cas.history.redraw.now') })
  const host = back.closest('dialog')!.parentElement!
  const added = document.createElement('button'), kept = document.createElement('button')
  kept.setAttribute('inert', '')
  host.append(added, kept)
  await waitFor(() => expect(added).toHaveAttribute('inert'))
  fireEvent.click(back)
  await waitFor(() => expect(screen.queryByRole('dialog', { name: word('cas.history.redraw.banner.title') })).toBeNull())
  // What the banner made inert stops being inert; what was inert before stays so.
  expect(added).not.toHaveAttribute('inert')
  expect(kept).toHaveAttribute('inert')
  added.remove(); kept.remove()
})

test('Escape goes back to now too', async () => {
  const drawn = await then()
  await withStore({ asOfImage: () => drawn })
  opener(3).focus()
  fireEvent.click(opener(3))
  expect(await screen.findByRole('dialog', { name: word('cas.history.redraw.banner.title') }))
    .toHaveAccessibleDescription(/^How the app looked right after revision 3 ?\. Nothing here can be changed\.$/)
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: word('cas.history.redraw.banner.title') })).toBeNull())
  await waitFor(() => expect(opener(3)).toHaveFocus())
})

test('a redraw the store refuses shows its reason on the entry, and now stays drawn', async () => {
  await withStore({ asOfImage: revision => `The log has no entry for revision ${revision}, so it can't redraw revision ${revision}` })
  fireEvent.click(opener(2))
  const row = within(list()!).getAllByRole('listitem').find(item => item.dataset.revision === '2')!
  expect(await within(row).findByRole('alert')).toHaveTextContent(
    'Not redrawn. The log has no entry for revision 2, so it can\'t redraw revision 2')
  expect(screen.queryByRole('dialog', { name: word('cas.history.redraw.banner.title') })).toBeNull()
  expect(inert()).toBeNull()
})
