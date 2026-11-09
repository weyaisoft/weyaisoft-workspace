// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// Ticket 2373 spec: a setting field's Make default turns the person's own value into the shared value. Through App, its
// layer resolver and the real store client; only the transport and the generated live connection are fake (as
// reset-all.test.tsx). The contract these tests read:
// - Make default is a button in the field beside Reset, whose visible name starts "Make default".
// - It's enabled (and a focus stop, data-focus-stop) only with a store, when the field's value is the person's own
//   (layer personal), the image's shared layer for the setting is open, the setting isn't type-locked, and the field has no
//   save pending. Otherwise it's disabled, with a non-empty accessible description saying why (as the field's reason does).
// - Activating it sends ONE change set: `set` has one entry that puts the person's value as the shared value (scope
//   'shared', no person, revision = the stored shared revision + 1, replaces_revision = that stored revision or null), and
//   `reset` has one entry removing the person's value at its stored revision. The field then shows the value with the shared
//   tag, Reset and Make default are disabled, and nothing is read from a reload.
// - A refused or failed write shows its reason in the field's refusal part and changes nothing.
// Expected red on the base commit: no button named "Make default" exists, so every test fails at its first lookup.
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

const NAV = 'cas.navigation', PAGE = 'cas.pages.settings', THICKNESS = 'layout.thickness', FIELD = 'spec.thickness', OTHER = 'person.two'
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)))
type Variant = 'plain' | 'personal_only' | 'locked'
// CAS with one extra field on Settings bound to cas.navigation's thickness. 'personal_only' closes the shared layer as the
// compiler does for a setting whose scopes lack shared; 'locked' is a type lock.
function imageFor(variant: Variant = 'plain') {
  const image = structuredClone(cas) as unknown as AppImage
  const sample = image.capsules['cas.pages.settings.text']
  image.capsules[FIELD] = { ...structuredClone(sample), declaration: { ...sample.declaration, id: FIELD,
    type: { id: 'setting_field', version: 1 } }, renderer: 'setting_field', settings: {},
    home: { capsule: PAGE, revision: 1, host: 'main' }, family: { binding: { kind: 'setting', key: `${NAV}/${THICKNESS}` } } }
  setFixed(image.capsules[FIELD], 'placement.display', 'full')
  const open = { catalogue_default: { value: 280 }, type_default: { empty: true }, own: { empty: true },
    shared: { store: 'shared' }, personal: { store: 'personal' }, global_override: { store: 'override' } }
  if (variant === 'personal_only') image.capsules[NAV].settings[THICKNESS] = { policy: 'on', layers: { ...open, shared: { closed: 'scope' } } } as never
  if (variant === 'locked') image.capsules[NAV].settings[THICKNESS] = { policy: 'locked', layers: { catalogue_default: { value: 280 },
    type_default: { value: 260 }, ...Object.fromEntries(['own', 'shared', 'personal', 'global_override'].map(name => [name, { closed: 'locked' }])) } } as never
  return image
}
const mine = () => stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })
const shared = () => stored(NAV, THICKNESS, 'shared', 300, { revision: 4 })
// Values Make default must never touch: another person's personal value and the person's own value on another capsule.
const others = () => [stored(NAV, THICKNESS, 'personal', 400, { revision: 9, person: OTHER, changed_by: OTHER }),
  stored('cas.floating', 'appearance.opacity', 'personal', 45, { revision: 5 })]

// fakeStore implements set; reset is modelled in this transport only, as reset-all.test.tsx does.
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
async function open(source: FakeStore = { image: imageFor(), values: [mine(), shared(), ...others()] }, offline = false) {
  window.history.replaceState(null, '', offline ? `/?page=${PAGE}` : storeQuery(`&page=${PAGE}`))
  const fake = transport(source)
  vi.stubGlobal('fetch', offline ? vi.fn(async () => new Response(JSON.stringify(source.image))) : fake.fetcher)
  const view = render(<App />)
  const at = () => view.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  await waitFor(() => expect(at()).not.toBeNull())
  await settle()
  const make = () => {
    const found = within(at()).queryAllByRole('button', { name: /^Make default\b/ })
    expect(found, 'the field has one Make default button').toHaveLength(1)
    return found[0]
  }
  const reset = () => within(at()).getByRole('button', { name: /^Reset$/ })
  const thickness = () => within(at()).getByRole('spinbutton')
  const tag = () => at().querySelector('[data-part="provenance_tag"]')!.textContent ?? ''
  const refusal = () => at().querySelector('[data-part="refusal"]')
  const personal = () => (source.values ?? []).filter(v => v.scope === 'personal' && v.person === PROFILE && v.capsule === NAV && v.setting === THICKNESS)
  return { ...view, fake, source, at, make, reset, thickness, tag, refusal, personal }
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

// ---------- Done 1: the button and its states ----------
test('D1 Make default sits beside Reset and, with the person\'s own value on an open shared layer, is an enabled focus stop', async () => {
  const view = await open()
  expect(view.thickness()).toHaveValue(360)
  expect(view.make()).toBeEnabled()
  expect(view.make().hasAttribute('data-focus-stop')).toBe(true)
  expect(view.make().parentElement, 'next to Reset').toBe(view.reset().parentElement)
})

test.each([
  ['no personal value (the field shows the shared one)', () => ({ image: imageFor(), values: [shared(), ...others()] })],
  ['a personal-only setting (its shared layer is closed)', () => ({ image: imageFor('personal_only'), values: [mine(), ...others()] })],
  ['a type-locked setting', () => ({ image: imageFor('locked'), values: [mine(), shared(), ...others()] })],
] as const)('D1 Make default is disabled, with its reason announced, for %s', async (_, source) => {
  const view = await open(source())
  expect(view.make()).toBeDisabled()
  expect(view.make().hasAttribute('data-focus-stop')).toBe(false)
  expect(view.make(), 'a disabled Make default says why').toHaveAccessibleDescription()
})

test('D1 without a store Make default is disabled and the field says why', async () => {
  const view = await open({ image: imageFor(), values: [] }, true)
  expect(view.make()).toBeDisabled()
  expect(view.make()).toHaveAccessibleDescription()
  expect(view.at().querySelector('.setting-reason')?.textContent ?? '').toMatch(/\S/)
})

test('D1 while a save of the field is pending Make default is disabled, and enabled again once it lands', async () => {
  const view = await open()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/apply_change_set')) await pending
    return view.fake.fetcher(input, init)
  }))
  try {
    fireEvent.change(view.thickness(), { target: { value: '320' } })
    fireEvent.keyDown(view.thickness(), { key: 'Enter' }); fireEvent.keyUp(view.thickness(), { key: 'Enter' })
    await waitFor(() => expect(view.make()).toBeDisabled())
    expect(view.make()).toHaveAccessibleDescription()
  } finally { await act(async () => release()) }
  await waitFor(() => expect(view.make()).toBeEnabled())
  expect(view.fake.changeSets(), 'only the save was sent').toHaveLength(1)
})

// ---------- Done 2: the change set and what the field shows ----------
test('D2 Make default sends one change set: the shared value put over the stored shared revision, the personal value reset', async () => {
  const view = await open()
  fireEvent.click(view.make())
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Record<string, any>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE }, check_only: false,
    put: [], delete: [], state: [], text: {}, base_world_revision: 3 })
  expect(change.set).toHaveLength(1)
  expect(change.set[0].replaces_revision).toBe(4)
  expect(change.set[0].value).toMatchObject({ schema: 'capsuleer/setting-value@1', capsule: NAV, setting: THICKNESS, scope: 'shared',
    value: 360, revision: 5, changed_by: PROFILE })
  expect(change.set[0].value, 'a shared value belongs to no person').not.toHaveProperty('person')
  expect(change.reset).toEqual([{ capsule: NAV, setting: THICKNESS, scope: 'personal', person: PROFILE, revision: 7 }])
  await settle()
  expect(view.fake.changeSets(), 'one change set').toHaveLength(1)
  // The store keeps the new shared value, the person's is gone, and the other values are untouched.
  const key = (v: { capsule: string; setting: string; scope: string; person?: string; value: unknown; revision: number }) =>
    [v.capsule, v.setting, v.scope, v.person ?? null, v.value, v.revision]
  expect(view.source.values!.map(key).sort()).toEqual([[NAV, THICKNESS, 'shared', null, 360, 5], ...others().map(key)].sort())
})

test('D2 with no shared value stored yet the shared value is a first write: replaces nothing, revision 1', async () => {
  const view = await open({ image: imageFor(), values: [mine(), ...others()] })
  fireEvent.click(view.make())
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Record<string, any>
  expect(change.set[0].replaces_revision).toBeNull()
  expect(change.set[0].value).toMatchObject({ scope: 'shared', value: 360, revision: 1 })
})

test('D2 afterwards the field shows the value as the shared default, with Reset and Make default disabled, no reload', async () => {
  const view = await open()
  fireEvent.click(view.make())
  await waitFor(() => expect(view.tag()).toMatch(/shared/i))
  expect(view.thickness()).toHaveValue(360)
  await waitFor(() => expect(view.reset()).toBeDisabled())
  await waitFor(() => expect(view.make()).toBeDisabled())
  expect(view.personal()).toEqual([])
  expect(view.refusal()?.textContent ?? '').toBe('')
  // Implement (ticket 2373): the store re-emits its image after every accepted change set (apply_change_set sets
  // image_pending in fork/capsule-store/src/lib.rs) and the fake reports it at every world revision, so the read after
  // the write takes the image once more, as after any Save or Reset. That's the live path, not a reload: the image is
  // read exactly twice.
  expect(view.fake.procedures().filter(name => name === 'app_image'), 'at start, then once by the read after the write').toHaveLength(2)
})

test('D2 a second window follows Make default through the live path and shows the shared tag', async () => {
  const source: FakeStore = { image: imageFor(), values: [mine(), shared(), ...others()] }
  const first = await open(source)
  const second = render(<App />)
  const there = () => second.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)
  await waitFor(() => expect(within(there()!).getByRole('spinbutton')).toHaveValue(360))
  fireEvent.click(first.make())
  await waitFor(() => expect(first.fake.changeSets()).toHaveLength(1))
  await act(async () => live.publish(BigInt(first.fake.world.revision), BigInt(first.fake.world.revision)))
  await waitFor(() => expect(there()!.querySelector('[data-part="provenance_tag"]')!.textContent).toMatch(/shared/i))
  expect(within(there()!).getByRole('spinbutton')).toHaveValue(360)
  expect(within(there()!).getByRole('button', { name: /^Make default\b/ })).toBeDisabled()
})

// ---------- Done 3: a refused or failed write changes nothing ----------
test.each(['refused', 'unreachable'] as const)('D3 a %s Make default keeps every stored value and shows the reason on the field', async kind => {
  const values = [mine(), shared(), ...others()]
  const source: FakeStore = kind === 'refused'
    ? { image: imageFor(), values, reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [
      { code: 'R_REPLACES_REVISION', path: 'settings', message: 'Another window changed this setting.' }] }) } } }
    : { image: imageFor(), values, unreachableWrites: true }
  const view = await open(source)
  fireEvent.click(view.make())
  await waitFor(() => expect(view.refusal()).toHaveTextContent(kind === 'refused' ? 'Another window changed this setting.' : /fetch|reach|network/i))
  expect(view.source.values).toEqual(values)
  expect(view.thickness()).toHaveValue(360)
  expect(view.tag()).toMatch(/yours/i)
  expect(view.make()).toBeEnabled()
  expect(view.reset()).toBeEnabled()
})

test('D3 a Make default over a shared value another window already replaced is refused by revision and writes nothing', async () => {
  const view = await open()
  // Another window changed the stored shared value after this one read the store.
  view.fake.writeValue(stored(NAV, THICKNESS, 'shared', 310, { revision: 5 }))
  const before = structuredClone(view.source.values)
  fireEvent.click(view.make())
  await waitFor(() => expect(view.refusal()?.textContent ?? '').toMatch(/\S/))
  expect(view.source.values).toEqual(before)
  expect(view.personal()).toHaveLength(1)
})
