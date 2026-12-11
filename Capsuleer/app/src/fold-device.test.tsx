// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// Ticket 1683: a capsule whose resolved state.fold_kept is device, and that declares state_fields.folded, keeps its
// fold in this browser's localStorage, under the image's app capsule id, the profile (or "default" without a store)
// and the capsule id, as the JSON text true or false. A reload starts from it, or from behaviour.folded_default without
// it; nothing reaches the store; a malformed entry is ignored and removed; localStorage that throws leaves a session
// fold with nothing alarming. database and none are unchanged.
// The key's exact spelling is the implementation's: each test finds it by folding once and reading the one new key.
// Expected red on the base commit: device acts as none, so nothing is written to localStorage and a reload starts from
// behaviour.folded_default.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { type AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import cas from './fixtures/cas-unlocked'
import { DB, STORE, fakeStore, type FakeStore, type StateRow } from './fixtures/store'

beforeEach(async () => {
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  window.localStorage.clear()
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.localStorage.clear(); window.history.replaceState(null, '', '/') })

const ANN = 'ann', BEN = 'ben', APP = 'cas.app'
// Bars draw a fold control (issue #659: the header and bottom bar, which CAS hides, are drawn by the fixture); TITLE
// declares no folded field.
const TEXT = 'cas.header', TITLE = 'cas.bar.bottom'
const FOLDED = { value_type: { kind: 'bool' }, default: false, lifetime: 'person', audience: 'local' }
type Kept = 'database' | 'device' | 'none'
/// CAS with TEXT declaring `folded` and both capsules kept as `kept`; TITLE declares no state field.
function image(kept: Kept = 'device', change?: (image: AppImage) => void): AppImage {
  const copy = structuredClone(cas) as unknown as AppImage
  const declaration = (id: string) => copy.capsules[id].declaration as unknown as { state_fields?: Record<string, unknown> }
  declaration(TEXT).state_fields = { ...declaration(TEXT).state_fields, folded: FOLDED }
  delete declaration(TITLE).state_fields
  for (const id of [TEXT, TITLE]) setFixed(copy.capsules[id], 'state.fold_kept', kept)
  setFixed(copy.capsules[TITLE], 'behaviour.show', 'always') // the bottom bar starts closed, with no fold control
  change?.(copy)
  return copy
}
const row = (value: boolean, revision: number, profile = ANN, capsule = TEXT): StateRow => ({ capsule, field: 'folded', profile, value, revision })
const query = (profile = ANN) => `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${profile}`
/// The app started against the fake store as `profile`.
function withStore(store: FakeStore = {}, profile = ANN) {
  window.history.replaceState(null, '', query(profile))
  const fake = fakeStore({ image: image(), values: [], ...store })
  vi.stubGlobal('fetch', fake.fetch)
  return { ...fake, ...render(<App />) }
}
/// The app started from an image file, with no store.
function withoutStore(served: AppImage = image()) {
  window.history.replaceState(null, '', '/?image=/saved-image.json')
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => served })
  vi.stubGlobal('fetch', fetcher)
  return { fetcher, ...render(<App />) }
}
const section = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const control = (container: HTMLElement, id: string) => section(container, id)?.querySelector<HTMLButtonElement>(':scope > .capsule-heading > .fold-toggle') ?? null
// aria-expanded is the drawn fold: "false" folded, "true" unfolded.
const expanded = (container: HTMLElement, id: string) => control(container, id)?.getAttribute('aria-expanded')
async function drawn(container: HTMLElement, id = TEXT) { await waitFor(() => expect(control(container, id)).not.toBeNull()) }
const alerts = (element: HTMLElement | null) => [...element?.querySelectorAll('[role="alert"]') ?? []].map(a => a.textContent ?? '')
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 50)))
const keys = () => Object.keys(window.localStorage)
/// The one localStorage key holding `capsule`'s fold.
function keyFor(capsule = TEXT) {
  const found = keys().filter(key => key.includes(capsule))
  expect(found, `one localStorage key holds ${capsule}'s fold: ${JSON.stringify(keys())}`).toHaveLength(1)
  return found[0]
}
async function fold(container: HTMLElement, id = TEXT) {
  const before = expanded(container, id)
  fireEvent.click(control(container, id)!)
  await waitFor(() => expect(expanded(container, id)).not.toBe(before))
  await settle()
}

test('Done 1: a device fold is saved under the app, the profile and the capsule; a reload with the same profile starts from it', async () => {
  const first = withStore()
  await drawn(first.container)
  await settle()
  expect(expanded(first.container, TEXT)).toBe('true')
  await fold(first.container)
  const key = keyFor()
  for (const part of [APP, ANN, TEXT]) expect(key, `the key names ${part}`).toContain(part)
  expect(window.localStorage.getItem(key)).toBe('true')
  cleanup()

  const reloaded = withStore()
  await drawn(reloaded.container)
  await waitFor(() => expect(expanded(reloaded.container, TEXT), 'the fold came back after a reload').toBe('false'))
  await fold(reloaded.container)
  expect(window.localStorage.getItem(key), 'unfolding saves false').toBe('false')
  cleanup()

  const again = withStore()
  await drawn(again.container)
  await settle()
  expect(expanded(again.container, TEXT), 'the unfold came back after a reload').toBe('true')
  expect(alerts(section(again.container, TEXT))).toEqual([])
})

test('Done 1: without a store the profile is "default", and the fold survives a reload', async () => {
  const first = withoutStore()
  await drawn(first.container)
  await fold(first.container)
  const key = keyFor()
  for (const part of [APP, 'default', TEXT]) expect(key, `the key names ${part}`).toContain(part)
  expect(window.localStorage.getItem(key)).toBe('true')
  cleanup()
  const reloaded = withoutStore()
  await drawn(reloaded.container)
  await waitFor(() => expect(expanded(reloaded.container, TEXT)).toBe('false'))
  expect(reloaded.fetcher.mock.calls.some(([url]) => String(url).includes('/api/')), 'no store is called').toBe(false)
})

test('Done 1: with no saved value the capsule starts from behaviour.folded_default', async () => {
  const { container } = withoutStore(image('device', i => setFixed(i.capsules[TEXT], 'behaviour.folded_default', true)))
  await drawn(container)
  await settle()
  expect(expanded(container, TEXT)).toBe('false')
  expect(keys().filter(key => key.includes(TEXT)), 'loading writes nothing').toEqual([])
})

test('Done 2: a device fold sends no change set, and the store\'s row for the capsule is not read as its fold', async () => {
  const { container, changeSets, world } = withStore({ state: [row(true, 2)] })
  await drawn(container)
  await settle()
  expect(expanded(container, TEXT), 'a device-kept capsule starts from localStorage or its default, not the store row').toBe('true')
  await fold(container)
  await fold(container)
  expect(changeSets()).toEqual([])
  expect(world.state).toEqual([row(true, 2)])
  expect(window.localStorage.getItem(keyFor())).toBe('false')
})

test('Done 3: one profile\'s device folds don\'t show for another, and the other\'s fold is kept apart', async () => {
  const ann = withStore({}, ANN)
  await drawn(ann.container)
  await fold(ann.container)
  const annKey = keyFor()
  cleanup()
  const ben = withStore({}, BEN)
  await drawn(ben.container)
  await settle()
  expect(expanded(ben.container, TEXT), 'ben sees the capsule unfolded').toBe('true')
  await fold(ben.container)
  await fold(ben.container)
  const benKey = keys().find(key => key.includes(TEXT) && key !== annKey)
  expect(benKey, 'ben has a key of his own').toBeDefined()
  expect(benKey).toContain(BEN)
  expect(window.localStorage.getItem(benKey!)).toBe('false')
  expect(window.localStorage.getItem(annKey), 'ann\'s fold is untouched').toBe('true')
  cleanup()
  const annAgain = withStore({}, ANN)
  await drawn(annAgain.container)
  await waitFor(() => expect(expanded(annAgain.container, TEXT)).toBe('false'))
})

test.each([['"yes"'], ['1'], ['null'], ['not json'], ['{"value":true}']])(
  'Done 2: a stored value %s that is not true or false is ignored, the default applies and the entry is removed', async (bad) => {
    const first = withoutStore()
    await drawn(first.container)
    await fold(first.container)
    const key = keyFor()
    cleanup()
    for (const folded of [false, true]) {
      window.localStorage.setItem(key, bad)
      const { container } = withoutStore(image('device', i => setFixed(i.capsules[TEXT], 'behaviour.folded_default', folded)))
      await drawn(container)
      await settle()
      expect(expanded(container, TEXT), `starts from folded_default ${folded}`).toBe(folded ? 'false' : 'true')
      expect(window.localStorage.getItem(key), 'the bad entry is removed').toBeNull()
      cleanup()
    }
  })

const quota = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') }
const denied = () => { throw new DOMException('The operation is insecure.', 'SecurityError') }
test.each<[string, () => void]>([
  ['every localStorage call throws (quota)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(quota)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(quota)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(quota)
  }],
  ['writing throws (quota), reading works', () => { vi.spyOn(Storage.prototype, 'setItem').mockImplementation(quota) }],
  ['window.localStorage itself throws (private mode)', () => { vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied) }],
])('Done 4: when %s, the fold works for the session and nothing alarming shows', async (_, breakStorage) => {
  breakStorage()
  for (const start of [() => withStore(), () => withoutStore()]) {
    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', onError)
    try {
      const started = start()
      const { container } = started
      await drawn(container)
      await settle()
      expect(expanded(container, TEXT)).toBe('true')
      await fold(container)
      expect(expanded(container, TEXT), 'the fold works for the session').toBe('false')
      await fold(container)
      expect(expanded(container, TEXT)).toBe('true')
      expect(alerts(section(container, TEXT)), 'the capsule shows nothing alarming').toEqual([])
      // The bar runtime's own alert (no .wasm in jsdom) is not this ticket's; no alert may speak of folds or storage.
      expect(alerts(container).filter(text => /fold|storage|quota|insecure/i.test(text)), 'and neither does the frame').toEqual([])
      expect(section(container, 'cas.pages.home.text'), 'the rest of the frame draws').not.toBeNull()
      if ('changeSets' in started) expect(started.changeSets()).toEqual([])
      expect(errors).toEqual([])
    } finally { window.removeEventListener('error', onError); cleanup() }
  }
})

test('Done 3: database still saves to the store and writes nothing to localStorage', async () => {
  const { container, changeSets, world } = withStore({ image: image('database') })
  await drawn(container)
  await fold(container)
  await waitFor(() => expect(changeSets()).toHaveLength(1))
  expect(changeSets()[0].state).toEqual([{ capsule: TEXT, field: 'folded', profile: ANN, value: true, replaces_revision: null }])
  await waitFor(() => expect(world.state).toEqual([row(true, 1)]))
  expect(keys().filter(key => key.includes(TEXT))).toEqual([])
})

test('Done 3: none still folds for the session only: nothing in the store or localStorage, and a reload starts from the default', async () => {
  for (const start of [() => withStore({ image: image('none'), state: [row(true, 2)] }), () => withoutStore(image('none'))]) {
    const started = start()
    await drawn(started.container)
    await settle()
    const before = expanded(started.container, TEXT)
    await fold(started.container)
    expect(keys().filter(key => key.includes(TEXT))).toEqual([])
    if ('changeSets' in started) expect(started.changeSets()).toEqual([])
    cleanup()
    const reloaded = start()
    await drawn(reloaded.container)
    await settle()
    expect(expanded(reloaded.container, TEXT), 'none starts again as before').toBe(before)
    cleanup()
  }
})

test('Edge: a device capsule that declares no folded field folds for the session and writes nothing', async () => {
  const { container } = withoutStore()
  await drawn(container, TITLE)
  await fold(container, TITLE)
  expect(keys().filter(key => key.includes(TITLE))).toEqual([])
})

test('Edge: the keymap or menu fold action (capsule-dispatch) saves a device fold as the control does', async () => {
  const { container } = withoutStore()
  await drawn(container)
  act(() => { section(container, APP)!.dispatchEvent(new CustomEvent('capsule-dispatch', { bubbles: true,
    detail: { capsule: TEXT, target: { kind: 'action', action: 'fold', capsule: TEXT } } })) })
  await waitFor(() => expect(expanded(container, TEXT)).toBe('false'))
  await settle()
  expect(window.localStorage.getItem(keyFor())).toBe('true')
})

test('Done 4: the README says device keeps a fold in this browser, and what happens when storage is unavailable', async () => {
  // Typed in place, as forms.test.tsx does: the app has no Node type declarations for tsc -b.
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const paragraphs = (await readFile('README.md', 'utf8')).split(/\n\s*\n/)
  const kept = paragraphs.find(p => p.includes('state.fold_kept') && /device/.test(p))
  expect(kept, 'a paragraph covers state.fold_kept and device').toBeDefined()
  expect(kept).not.toMatch(/isn't built yet|not built yet/)
  const device = paragraphs.filter(p => /device/.test(p) && /localStorage/.test(p))
  expect(device.length, 'a paragraph says device uses localStorage').toBeGreaterThan(0)
  expect(device.join('\n'), 'and what happens when it is unavailable').toMatch(/session/i)
  expect(device.join('\n')).toMatch(/private|unavailable|quota|throws/i)
})
