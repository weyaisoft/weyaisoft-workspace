// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0029 TST-0013
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// trace: REQ-0032 TST-0016
// Ticket 1666: started against a store, a capsule that declares the person-lifetime state field `folded` starts folded
// or unfolded from the profile's stored row (or behaviour.folded_default without one), and each fold or unfold sends one
// change set with a `state` entry to the store's apply_change_set reducer. A refusal puts the fold back and shows an
// error on that capsule. state.fold_kept none keeps the fold for the session only, as does a
// capsule that doesn't declare the field, and without a store folding works as today.
// The fake store (fixtures/store.ts) answers person_state and apply_change_set as tickets 1624 and 1643 define them.
// Expected red on the base commit: the app never reads person_state or sends apply_change_set, so the stored fold isn't
// applied and no change set arrives; the cas-image test fails because CAS's foldable capsules declare no state field.
import { act, cleanup, fireEvent, getConfig, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { foldable } from './fold'
import { type AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import cas from './fixtures/cas-unlocked'
import { DB, STORE, fakeStore, stored, type FakeStore, type StateRow } from './fixtures/store'

beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

// A profile id is a Token (change-set.schema.json state[].profile), unlike the 1596 fixture's PROFILE.
const ANN = 'ann'

test('D1 timers waitFor uses shared machine patience', () => {
  expect(getConfig().asyncUtilTimeout).toBe(10000)
})
// Bars draw a fold control (a heading and a body); text capsules have no body, so they draw none. Issue #659: CAS hides
// the header and bottom bar, which the fixture draws again, the bottom bar kept open so it has a fold control.
const TEXT = 'cas.header', TITLE = 'cas.bar.bottom'
const FOLDED = { value_type: { kind: 'bool' }, default: false, lifetime: 'person', audience: 'local' }
const query = (profile = ANN) => `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${profile}`
/// CAS with TEXT declaring `folded` and TITLE declaring no state field, whatever the committed image declares.
function image(change?: (image: AppImage) => void): AppImage {
  const copy = structuredClone(cas) as unknown as AppImage
  const declaration = (id: string) => copy.capsules[id].declaration as unknown as { state_fields?: Record<string, unknown> }
  declaration(TEXT).state_fields = { ...declaration(TEXT).state_fields, folded: FOLDED }
  delete declaration(TITLE).state_fields
  setFixed(copy.capsules[TITLE], 'behaviour.show', 'always')
  change?.(copy)
  return copy
}
const row = (value: boolean, revision: number, profile = ANN, capsule = TEXT): StateRow => ({ capsule, field: 'folded', profile, value, revision })
function start(store: FakeStore, at = query()) {
  window.history.replaceState(null, '', at)
  const fake = fakeStore({ image: image(), values: [], ...store })
  vi.stubGlobal('fetch', fake.fetch)
  return { ...fake, ...render(<App />) }
}
const section = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const control = (container: HTMLElement, id: string) => section(container, id)?.querySelector<HTMLButtonElement>(':scope > .capsule-heading > .fold-toggle') ?? null
// aria-expanded is the drawn fold: "false" folded, "true" unfolded.
const expanded = (container: HTMLElement, id: string) => control(container, id)?.getAttribute('aria-expanded')
async function drawn(container: HTMLElement, id = TEXT) { await waitFor(() => expect(control(container, id)).not.toBeNull()) }
const alerts = (element: HTMLElement | null) => [...element?.querySelectorAll('[role="alert"]') ?? []].map(a => a.textContent ?? '')
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 50)))

test('jsdom storage is available on the global and window', () => {
  const dom = (globalThis as typeof globalThis & { jsdom: { window: Window } }).jsdom
  expect(window.localStorage).toBe(dom.window.localStorage)
  expect(window.sessionStorage).toBe(dom.window.sessionStorage)
  for (const storage of [window.localStorage, window.sessionStorage]) {
    storage.setItem('storage-setup-test', 'ok')
    expect(storage.getItem('storage-setup-test')).toBe('ok')
    storage.removeItem('storage-setup-test')
  }
})

test('Done 1: every foldable CAS capsule declares the person-lifetime bool state field folded', () => {
  const foldables = Object.entries((cas as unknown as AppImage).capsules).filter(([id, capsule]) => {
    const entry = capsule.settings['behaviour.foldable']
    // Machine capsules carry no behaviour.foldable: they are never drawn. A capsule that carries it is foldable by the
    // app's own rule, its value resolving to true; a dialog capsule such as cas.about sets it false.
    return id.startsWith('cas.') && entry !== undefined && entry.policy !== 'off' && foldable(capsule)
  })
  expect(foldables.length).toBeGreaterThan(0)
  for (const [id, capsule] of foldables) {
    const field = (capsule.declaration as unknown as { state_fields?: Record<string, { value_type?: { kind?: string }; lifetime?: string }> }).state_fields?.folded
    expect(field?.value_type?.kind, `${id}.state_fields.folded`).toBe('bool')
    expect(field?.lifetime, `${id}.state_fields.folded`).toBe('person')
  }
})

test('Done 1 and 4: the README says how a fold is kept and when it is session-only', async () => {
  // Typed in place, as forms.test.tsx does: the app has no Node type declarations for tsc -b.
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const paragraphs = (await readFile('README.md', 'utf8')).split(/\n\s*\n/)
  const declared = paragraphs.find(p => p.includes('state_fields.folded'))
  expect(declared, 'a paragraph names the state field').toBeDefined()
  expect(declared).toMatch(/person/i)
  expect(declared).toMatch(/session/i)
  const kept = paragraphs.find(p => p.includes('state.fold_kept') && /device/.test(p))
  expect(kept, 'a paragraph covers state.fold_kept and device').toBeDefined()
  expect(kept).toMatch(/database/)
  expect(kept).toMatch(/none/)
})

test('Done 2: the profile\'s stored row starts the capsule folded; it reads person_state once, for that profile', async () => {
  const { container, stateReads } = start({ state: [row(true, 4), row(false, 1, 'ben')] })
  await drawn(container)
  await waitFor(() => expect(expanded(container, TEXT)).toBe('false'))
  expect(stateReads()).toEqual([[ANN, undefined]])
  await settle()
  expect(stateReads()).toHaveLength(1)
})

test('Done 2: without a stored row the capsule starts from behaviour.folded_default', async () => {
  const unfolded = start({ state: [row(true, 1, 'ben')] })
  await drawn(unfolded.container)
  await settle()
  expect(expanded(unfolded.container, TEXT), 'another profile\'s row has no effect').toBe('true')
  cleanup()
  const folded = start({ image: image(i => setFixed(i.capsules[TEXT], 'behaviour.folded_default', true)) })
  await drawn(folded.container)
  await settle()
  expect(expanded(folded.container, TEXT)).toBe('false')
})

test('Done 3: a first fold sends one change set with only a state entry, replaces_revision null, at the world revision', async () => {
  const { container, changeSets, world } = start({ revision: 7 })
  await drawn(container)
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(changeSets()).toHaveLength(1))
  const change = changeSets()[0]
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', base_world_revision: 7, check_only: false, put: [], delete: [], text: {} })
  expect(change.state).toEqual([{ capsule: TEXT, field: 'folded', profile: ANN, value: true, replaces_revision: null }])
  for (const other of ['set', 'reset', 'state_reset']) expect((change[other] as unknown[] | undefined) ?? []).toEqual([])
  await settle()
  expect(expanded(container, TEXT)).toBe('false')
  expect(world.state).toEqual([row(true, 1)])
  expect(alerts(section(container, TEXT))).toEqual([])
})

test('Done 3: a replacement names the stored revision, and the next one the revision the app was given', async () => {
  const { container, changeSets, world } = start({ state: [row(true, 4)] })
  await drawn(container)
  await waitFor(() => expect(expanded(container, TEXT)).toBe('false'))
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(world.state).toEqual([row(false, 5)]))
  expect(expanded(container, TEXT)).toBe('true')
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(world.state).toEqual([row(true, 6)]))
  expect(changeSets().map(c => [(c.state as Record<string, unknown>[])[0].replaces_revision, c.base_world_revision])).toEqual([[4, 3], [5, 4]])
  expect(expanded(container, TEXT)).toBe('false')
  expect(alerts(section(container, TEXT))).toEqual([])
})

test.each<[string, FakeStore, (fake: ReturnType<typeof fakeStore>) => void]>([
  ['a stale revision (another writer replaced the row after load)', { state: [row(false, 1)] }, fake => fake.write(row(true, 2))],
  ['an unreachable store', { unreachableWrites: true }, () => {}],
  ['a refusal from the store', { reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ code: 'R_SOMETHING', message: 'refused' }] }) } } }, () => {}],
])('Done 3: on %s the fold is put back and the capsule shows a contained error', async (_, store, interfere) => {
  const fake = start(store)
  const { container } = fake
  await drawn(container)
  await settle()
  const before = expanded(container, TEXT)
  interfere(fake)
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(alerts(section(container, TEXT)).length).toBeGreaterThan(0))
  expect(expanded(container, TEXT), 'the fold is put back').toBe(before)
  expect(section(container, 'cas.pages.home.text'), 'the rest of the frame still draws').not.toBeNull()
})

test('Done 3: the keymap or menu fold action (capsule-dispatch) sends the same change set as the control', async () => {
  const { container, changeSets } = start({})
  await drawn(container)
  const root = section(container, 'cas.app')!
  act(() => { root.dispatchEvent(new CustomEvent('capsule-dispatch', { bubbles: true,
    detail: { capsule: TEXT, target: { kind: 'action', action: 'fold', capsule: TEXT } } })) })
  await waitFor(() => expect(changeSets()).toHaveLength(1))
  expect(changeSets()[0].state).toEqual([{ capsule: TEXT, field: 'folded', profile: ANN, value: true, replaces_revision: null }])
  await settle()
  expect(expanded(container, TEXT)).toBe('false')
})

test('Edge: two quick folds are sent one after the other, each at the revision the last one produced', async () => {
  const { container, changeSets, world } = start({ latency: 20 })
  await drawn(container)
  fireEvent.click(control(container, TEXT)!)
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(world.state).toEqual([row(false, 2)]))
  await settle()
  expect(changeSets().map(c => (c.state as Record<string, unknown>[])[0].replaces_revision)).toEqual([null, 1])
  expect(expanded(container, TEXT)).toBe('true')
  expect(alerts(section(container, TEXT))).toEqual([])
})

test.each<[string, (image: AppImage) => void, FakeStore['values']]>([
  ['state.fold_kept none', i => setFixed(i.capsules[TEXT], 'state.fold_kept', 'none'), []],
  ['state.fold_kept device sends nothing to the store', i => setFixed(i.capsules[TEXT], 'state.fold_kept', 'device'), []],
  ['the profile\'s stored personal state.fold_kept none', i => setFixed(i.capsules[TEXT], 'state.fold_kept', 'database'),
    [stored(TEXT, 'state.fold_kept', 'personal', 'none', { person: ANN })]],
])('Done 4: %s folds and sends nothing to the store', async (_, change, values) => {
  const { container, changeSets, world } = start({ image: image(change), values, state: [row(true, 2)] })
  await drawn(container)
  await settle()
  const before = expanded(container, TEXT)
  fireEvent.click(control(container, TEXT)!)
  await settle()
  expect(expanded(container, TEXT), 'the fold still works for the session').not.toBe(before)
  expect(changeSets()).toEqual([])
  expect(world.state).toEqual([row(true, 2)])
})

test('Done 1: a foldable capsule that declares no folded field folds for the session and sends nothing', async () => {
  const { container, changeSets } = start({})
  await drawn(container, TITLE)
  const before = expanded(container, TITLE)
  fireEvent.click(control(container, TITLE)!)
  await settle()
  expect(expanded(container, TITLE)).not.toBe(before)
  expect(changeSets()).toEqual([])
})

test('Done 5: without a store address, folding works as today and calls no store', async () => {
  window.history.replaceState(null, '', '/?image=/saved-image.json')
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => image() })
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<App />)
  await drawn(container)
  expect(expanded(container, TEXT)).toBe('true')
  fireEvent.click(control(container, TEXT)!)
  await settle()
  expect(expanded(container, TEXT)).toBe('false')
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/api/'))).toBe(false)
})

test('Edge: a profile that is not a Token can\'t be written; the fold is put back with an error on the capsule', async () => {
  const { container, world } = start({}, query('person.one'))
  await drawn(container)
  await settle()
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(alerts(section(container, TEXT)).length).toBeGreaterThan(0))
  expect(expanded(container, TEXT)).toBe('true')
  expect(world.state).toEqual([])
})

// Added at the implement stage.
test('Edge: a stored fold that is not true or false is ignored with an error; the next fold replaces its revision', async () => {
  const { container, changeSets, world } = start({ state: [{ ...row(true, 3), value: 'yes' }] })
  await drawn(container)
  await waitFor(() => expect(alerts(section(container, TEXT)).join(' ')).toMatch(/not true or false/))
  expect(expanded(container, TEXT)).toBe('true')
  fireEvent.click(control(container, TEXT)!)
  await waitFor(() => expect(world.state).toEqual([row(true, 4)]))
  expect((changeSets()[0].state as Record<string, unknown>[])[0].replaces_revision).toBe(3)
  await waitFor(() => expect(alerts(section(container, TEXT))).toEqual([]))
})

test('Edge: a person_state read that fails shows its error in place of the frame, as the other store reads do', async () => {
  const { container } = start({ reply: { person_state: { status: 500, body: 'internal error' } } })
  await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/person_state failed: HTTP 500/))
  expect(section(container, 'cas.app')).toBeNull()
})
