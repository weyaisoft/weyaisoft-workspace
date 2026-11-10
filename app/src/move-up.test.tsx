// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015 TST-0034
// Goal 20 (REQ-0010, decision use_revision_latest): an exact use behind its component runs the revision it pins, held,
// and the image says so with the use's offer. The reader leaves each held copy out of what the app draws while the
// runtime still gets it; the Map's row for the use says which revision is available and offers Move up, which saves
// the use at its next revision pinning that revision as one change set. Move up is disabled with the store's or the
// layout lock's reason, and a refused save says why on the row.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { givenImage, readImage, refusedEntriesOf, type AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { setFixed } from './fixtures/compiled'
import { live } from './fixtures/live-connection'
import { fakeStore, storeQuery, type FakeStore } from './fixtures/store'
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

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const USE = 'cas.floating', MAP = 'cas.pages.map', COMPONENT = 'lib.min_level'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => words[key].text
const at = (id: string) => document.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const row = (id: string) => document.querySelector<HTMLElement>(`[data-map-row="${id}"]`)!
const moveUpOf = (id: string) => within(row(id)).queryByRole('button', { name: word('cas.map.move_up') })
const reasonOf = (element: HTMLElement) => (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  .map(id => document.getElementById(id)?.textContent ?? '').join(' ')
// The CAS image with USE an exact use of COMPONENT at revision 1, offered revision 3.
const offered = (change?: (image: AppImage) => void) => {
  const image = structuredClone(cas) as unknown as AppImage
  const entry = image.capsules[USE] as unknown as { declaration: Record<string, unknown>; offer: unknown }
  entry.declaration.logic = { op: { name: 'use', component: COMPONENT, revision: 1 } }
  entry.offer = { component: COMPONENT, revision: 3 }
  change?.(image)
  return image
}
async function withStore(change?: (image: AppImage) => void, overrides: Partial<FakeStore> = {}) {
  const image = offered(change)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore({ image, values: [], ...overrides })
  window.history.replaceState(null, '', storeQuery(`&page=${MAP}`))
  vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  await waitFor(() => expect(at('cas.app')).not.toBeNull())
  await waitFor(() => expect(row(USE)).not.toBeNull())
  return fake
}

test('a held copy is left out of what the app draws, refused nowhere, and the runtime gets the image as given', async () => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, Record<string, unknown>> }
  const id = `${USE}@${COMPONENT}@1`
  given.capsules[id] = { ...given.capsules[USE], held: { capsule: USE, component: COMPONENT, revision: 1 } }
  const read = await readImage(given)
  expect(Object.hasOwn(read.capsules, id)).toBe(false)
  expect(Object.keys(read.capsules)).toEqual(Object.keys(cas.capsules))
  expect(refusedEntriesOf(read)).toEqual([])
  expect(givenImage(read)).toBe(given)
  // A held mark that doesn't match the key it is filed under is a broken entry, left out with its error.
  const wrong = structuredClone(cas) as unknown as { capsules: Record<string, Record<string, unknown>> }
  wrong.capsules[id] = { ...wrong.capsules[USE], held: { capsule: USE, component: COMPONENT, revision: 2 } }
  expect(refusedEntriesOf(await readImage(wrong)).map(entry => entry.id)).toEqual([id])
})

test('the use\'s row says which revision is available; Move up saves the use at its next revision pinning it, as one change set', async () => {
  const fake = await withStore()
  expect(document.querySelectorAll('.app-map-move-up')).toHaveLength(1)
  expect(within(row(USE)).getByText('Revision 3 available')).toBeInTheDocument()
  const button = moveUpOf(USE)!
  expect(button).not.toHaveAttribute('aria-disabled')
  // The row's button is its Tab stop only while the row is focused, as Restore's is.
  expect(button.tabIndex).toBe(-1)
  fireEvent.focus(row(USE))
  await waitFor(() => expect(moveUpOf(USE)!.tabIndex).toBe(0))
  moveUpOf(USE)!.focus()
  fireEvent.click(moveUpOf(USE)!)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as { intent: string; id: string; put: { capsule: Record<string, unknown>; replaces_revision: number }[]; delete: unknown[] }
  const declaration = (cas.capsules as unknown as Record<string, { declaration: { revision: number } }>)[USE].declaration
  expect(change.intent).toBe(`Move ${USE} up to revision 3`)
  expect(change.id).toMatch(/^uses\./)
  expect(change.delete).toEqual([])
  expect(change.put).toEqual([{ replaces_revision: declaration.revision, capsule: { ...declaration, revision: declaration.revision + 1,
    logic: { op: { name: 'use', component: COMPONENT, revision: 3 } } } }])
  // The store's next image runs the component today: the offer goes, and focus stays on the use's row.
  await waitFor(() => expect(moveUpOf(USE)).toBeNull())
  expect(within(row(USE)).queryByText('Revision 3 available')).toBeNull()
  expect(within(row(USE)).queryByRole('alert')).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(row(USE)))
})

test.each([
  ['no store', 'cas.setting.no_store', undefined],
  ['the layout lock', 'cas.layout.locked', (image: AppImage) => setFixed(image.capsules['cas.app'], 'layout.locked', true)],
])('Move up is disabled with the reason under %s, and pressing it saves nothing', async (_, key, change) => {
  let changeSets = () => [] as unknown[]
  if (change) ({ changeSets } = await withStore(change))
  else { vi.stubGlobal('fetch', vi.fn()); render(<ImageView image={offered()} pageId={MAP} />) }
  await waitFor(() => expect(moveUpOf(USE)).not.toBeNull())
  const button = moveUpOf(USE)!
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(reasonOf(button)).toBe(word(key))
  fireEvent.click(button)
  await act(async () => {})
  expect(changeSets()).toEqual([])
})

test('a Move up the store refuses keeps the offer and says why on the row', async () => {
  const fake = await withStore(undefined, { reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_WORLD_REVISION', path: 'put', message: 'Another window changed things.' }] }) } } })
  fireEvent.click(moveUpOf(USE)!)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await waitFor(() => expect(within(row(USE)).getByRole('alert')).toHaveTextContent(/not moved up.*Another window changed things\./))
  expect(within(row(USE)).getByText('Revision 3 available')).toBeInTheDocument()
  // Another live update (here a new world revision) redraws the rows and the refusal stays while the offer does.
  const reads = () => fake.procedures().filter(name => name === 'app_image').length, before = reads()
  fake.world.revision += 1
  act(() => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(reads()).toBeGreaterThan(before))
  await act(async () => {})
  expect(within(row(USE)).getByRole('alert')).toHaveTextContent(/not moved up/)
})
