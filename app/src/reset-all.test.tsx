// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// trace: REQ-0032 TST-0016
// Ticket 2029 spec: a setting field's Reset all link removes every personal value the person stored on the field's bound
// capsule, in one change set of `reset` entries, each with that value's stored revision. Through App, its layer
// resolver and the real store client; only the transport and the generated live connection are fake (as
// setting-field-edit.test.tsx). The contract these tests read:
// - Reset all is a button in the field, next to Reset, whose visible name starts "Reset all" and carries the count of
//   the person's own values on the bound capsule (for example "Reset all (3)").
// - It's enabled with a store and a count of at least one, and is then a focus stop of its own (data-focus-stop, as
//   Reset is); otherwise it's disabled.
// Expected red on the base commit: no button named "Reset all" exists, so every test fails at its first lookup.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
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

const NAV = 'cas.navigation', PAGE = 'cas.pages.settings', THICKNESS = 'layout.thickness', NAME = 'text.name'
const ON_TOP = 'layout.on_top', FIELD = 'spec.thickness', FIELD2 = 'spec.name', OTHER = 'person.two'
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)))
// CAS with two extra fields on Settings, both bound to cas.navigation: its thickness and its name.
function imageFor() {
  const image = structuredClone(cas) as unknown as AppImage
  const sample = image.capsules['cas.pages.settings.text']
  for (const [id, setting] of [[FIELD, THICKNESS], [FIELD2, NAME]]) {
    image.capsules[id] = { ...structuredClone(sample), declaration: { ...sample.declaration, id,
      type: { id: 'setting_field', version: 1 } }, renderer: 'setting_field', settings: {},
      home: { capsule: PAGE, revision: 1, host: 'main' }, family: { binding: { kind: 'setting', key: `${NAV}/${setting}` } } }
    setFixed(image.capsules[id], 'placement.display', 'full')
  }
  return image
}
// The person's three values on cas.navigation, plus values Reset all must never touch: a shared value, another person's
// personal value, and the person's own value on another capsule.
const mine = () => [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 }), stored(NAV, NAME, 'personal', 'Mine', { revision: 3 }),
  stored(NAV, ON_TOP, 'personal', true, { revision: 2 })]
const others = () => [stored(NAV, THICKNESS, 'shared', 300, { revision: 4 }),
  stored(NAV, THICKNESS, 'personal', 400, { revision: 9, person: OTHER, changed_by: OTHER }),
  stored('cas.floating', 'appearance.opacity', 'personal', 45, { revision: 5 })]

// fakeStore implements set; reset is modelled in this transport only, as setting-field-edit.test.tsx does: an accepted
// change set removes each addressed row; a refusal or a failure removes none.
function transport(source: FakeStore) {
  const fake = fakeStore(source)
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fake.fetch(input, init)
    if (String(input).endsWith('/apply_change_set') && response.ok && typeof init?.body === 'string') {
      const change = JSON.parse(JSON.parse(init.body)[1])
      if (!change.check_only) for (const reset of change.reset ?? []) source.values = (source.values ?? []).filter(doc =>
        !(doc.capsule === reset.capsule && doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    return response
  })
  return { ...fake, fetcher }
}
async function open(source: FakeStore = { image: imageFor(), values: [...mine(), ...others()] }, offline = false) {
  window.history.replaceState(null, '', offline ? `/?page=${PAGE}` : storeQuery(`&page=${PAGE}`))
  const fake = transport(source)
  vi.stubGlobal('fetch', offline ? vi.fn(async () => new Response(JSON.stringify(source.image))) : fake.fetcher)
  const view = render(<App />)
  const at = (id: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  await waitFor(() => { expect(at(FIELD)).not.toBeNull(); expect(at(FIELD2)).not.toBeNull() })
  await settle()
  const all = (id = FIELD) => {
    const found = within(at(id)).queryAllByRole('button', { name: /^Reset all\b/ })
    expect(found, `${id} has one Reset all link`).toHaveLength(1)
    return found[0]
  }
  const thickness = () => within(at(FIELD)).getByRole('spinbutton')
  const name = () => within(at(FIELD2)).getByRole('textbox')
  const tag = (id: string) => at(id).querySelector('[data-part="provenance_tag"]')!.textContent ?? ''
  return { ...view, fake, source, at, all, thickness, name, tag }
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

// ---------- Done 1: the link, its count and its states ----------
test('D1 Reset all sits beside Reset and counts only the person\'s own values on the bound capsule', async () => {
  const view = await open()
  for (const id of [FIELD, FIELD2]) {
    const all = view.all(id)
    expect(all.textContent, 'the count is in the visible name').toMatch(/^Reset all\b.*\b3\b/)
    expect(all).toBeEnabled()
    expect(all.hasAttribute('data-focus-stop'), 'an enabled Reset all is a focus stop, as Reset is').toBe(true)
    const reset = within(view.at(id)).getByRole('button', { name: /^Reset$/ })
    expect(reset.parentElement, 'Reset all is next to Reset').toBe(all.parentElement)
  }
})

test('D1 with a store but none of the person\'s values on the capsule, Reset all is disabled and no focus stop', async () => {
  const view = await open({ image: imageFor(), values: others() })
  expect(view.all()).toBeDisabled()
  expect(view.all().hasAttribute('data-focus-stop')).toBe(false)
})

test('D1 without a store Reset all is disabled, as Reset is, and the field says why', async () => {
  const view = await open({ image: imageFor(), values: [] }, true)
  expect(view.all()).toBeDisabled()
  expect(within(view.at(FIELD)).getByRole('button', { name: /^Reset$/ })).toBeDisabled()
  expect(view.at(FIELD).querySelector('.setting-reason')?.textContent ?? '', 'the read-only reason Reset uses').toMatch(/\S/)
})

test('D1 the count follows the store: saving a first personal value enables Reset all with (1)', async () => {
  const view = await open({ image: imageFor(), values: others() })
  expect(view.all()).toBeDisabled()
  fireEvent.change(view.thickness(), { target: { value: '320' } })
  fireEvent.keyDown(view.thickness(), { key: 'Enter' }); fireEvent.keyUp(view.thickness(), { key: 'Enter' })
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  await waitFor(() => expect(view.all()).toBeEnabled())
  expect(view.all().textContent).toMatch(/^Reset all\b.*\b1\b/)
})

// ---------- Done 2: the change set ----------
test('D2 Reset all sends one change set with a reset entry per value of the person\'s on that capsule, at each revision', async () => {
  const view = await open()
  fireEvent.click(view.all())
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Record<string, any>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE }, check_only: false,
    put: [], delete: [], set: [], state: [], text: {}, base_world_revision: 3 })
  const entries = [...change.reset].sort((a, b) => String(a.setting).localeCompare(String(b.setting)))
  expect(entries).toEqual([
    { capsule: NAV, setting: ON_TOP, scope: 'personal', person: PROFILE, revision: 2 },
    { capsule: NAV, setting: THICKNESS, scope: 'personal', person: PROFILE, revision: 7 },
    { capsule: NAV, setting: NAME, scope: 'personal', person: PROFILE, revision: 3 },
  ])
  await settle()
  expect(view.fake.changeSets(), 'one change set').toHaveLength(1)
  // The shared value, the other person's and the one on cas.floating are still in the store.
  expect(view.source.values!.map(v => [v.capsule, v.setting, v.scope, v.person ?? null]).sort()).toEqual(others()
    .map(v => [v.capsule, v.setting, v.scope, v.person ?? null]).sort())
})

// ---------- Done 3: every field of the capsule follows, and the drawn bar ----------
test('D3 after Reset all both fields show their next layer and the bar draws at the shared thickness', async () => {
  const view = await open()
  expect(view.thickness()).toHaveValue(360)
  expect(view.name()).toHaveValue('Mine')
  expect(view.at(NAV)).toHaveStyle({ width: '360px' })
  fireEvent.click(view.all(FIELD2)) // from the other field of the same capsule
  await waitFor(() => expect(view.thickness()).toHaveValue(300))
  expect(view.tag(FIELD)).toMatch(/shared/i)
  await waitFor(() => expect(view.name()).not.toHaveValue('Mine'))
  expect(view.tag(FIELD2)).not.toMatch(/yours/i)
  expect(view.at(NAV)).toHaveStyle({ width: '300px' })
  await waitFor(() => expect(view.all()).toBeDisabled())
  expect(view.at(FIELD).querySelector('[data-part="refusal"]')?.textContent ?? '').toBe('')
})

test('D3 a second window follows Reset all through the live path', async () => {
  const source: FakeStore = { image: imageFor(), values: [...mine(), ...others()] }
  const first = await open(source)
  const second = render(<App />)
  const there = () => second.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)
  await waitFor(() => expect(within(there()!).getByRole('spinbutton')).toHaveValue(360))
  fireEvent.click(first.all())
  await waitFor(() => expect(first.fake.changeSets()).toHaveLength(1))
  await act(async () => live.publish(BigInt(first.fake.world.revision), BigInt(first.fake.world.revision)))
  await waitFor(() => expect(within(there()!).getByRole('spinbutton')).toHaveValue(300))
  expect(second.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '300px' })
})

// ---------- Implement-stage regressions (ticket 2029, round 1): added cases only ----------
test('Edge: a save still in flight counts, so the other field\'s Reset all says (1) before the store is read again', async () => {
  const view = await open({ image: imageFor(), values: others() })
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  // Hold the write itself: a real 150 ms delay can expire before the assertion runs on a starved machine.
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/apply_change_set')) await pending
    return view.fake.fetcher(input, init)
  }))
  try {
    fireEvent.change(view.thickness(), { target: { value: '320' } })
    fireEvent.keyDown(view.thickness(), { key: 'Enter' }); fireEvent.keyUp(view.thickness(), { key: 'Enter' })
    await waitFor(() => expect(view.all(FIELD2).textContent).toMatch(/^Reset all\b.*\b1\b/))
    expect(view.all(FIELD2)).toBeEnabled()
    expect(view.source.values!.some(v => v.capsule === NAV && v.scope === 'personal' && v.person === PROFILE),
      'the store hasn\'t kept the save yet').toBe(false)
  } finally { await act(async () => release()) }
  await waitFor(() => expect(view.source.values!.some(v => v.capsule === NAV && v.scope === 'personal' && v.person === PROFILE)).toBe(true))
})

// Round 2 (review finding task-2041-finding-1): a confirmed live redraw keeps the keyboard on the same Reset all, not on
// Reset and not on the field's capsule, so Enter still activates it.
test.each([
  ['the bound capsule\'s name', () => stored(NAV, NAME, 'personal', 'Remote', { revision: 4 }), (view: Awaited<ReturnType<typeof open>>) =>
    waitFor(() => expect(view.name()).toHaveValue('Remote'))],
  ['another capsule\'s value', () => stored('cas.floating', 'appearance.opacity', 'personal', 50, { revision: 6 }),
    // The floating note lives on Home; its Settings field shows the new value.
    (view: Awaited<ReturnType<typeof open>>) => waitFor(() =>
      expect(within(view.at('cas.pages.settings.note-opacity')).getByRole('spinbutton')).toHaveValue(50))],
] as const)('Edge: a live update changing %s keeps the keyboard on the same Reset all', async (_, change, landed) => {
  const view = await open()
  for (const id of [FIELD, FIELD2]) {
    act(() => view.all(id).focus())
    expect(document.activeElement).toBe(view.all(id))
    view.fake.writeValue(change())
    await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
    await landed(view)
    await settle()
    expect(document.activeElement, `focus is on ${id}'s Reset all after the redraw`).toBe(view.all(id))
  }
  // Moving the keyboard on lets it go: the next redraw leaves it where the person put it.
  act(() => view.thickness().focus())
  view.fake.writeValue(stored(NAV, NAME, 'personal', 'Later', { revision: 9 }))
  await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
  await waitFor(() => expect(view.name()).toHaveValue('Later'))
  await settle()
  expect(document.activeElement).not.toBe(view.all())
})

// ---------- Done 4: a refused or failed reset changes nothing ----------
test.each(['refused', 'unreachable'] as const)('D4 a %s Reset all keeps every value and shows the reason on the field', async kind => {
  const values = [...mine(), ...others()]
  const source: FakeStore = kind === 'refused'
    ? { image: imageFor(), values, reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [
      { code: 'R_REPLACES_REVISION', path: 'settings', message: 'Another window changed these settings.' }] }) } } }
    : { image: imageFor(), values, unreachableWrites: true }
  const view = await open(source)
  fireEvent.click(view.all())
  await waitFor(() => expect(view.at(FIELD).querySelector('[data-part="refusal"]'))
    .toHaveTextContent(kind === 'refused' ? 'Another window changed these settings.' : /fetch|reach|network/i))
  expect(view.source.values).toEqual(values)
  expect(view.thickness()).toHaveValue(360)
  expect(view.name()).toHaveValue('Mine')
  expect(view.at(NAV)).toHaveStyle({ width: '360px' })
  expect(view.all()).toBeEnabled()
  expect(view.all().textContent).toMatch(/\b3\b/)
})
