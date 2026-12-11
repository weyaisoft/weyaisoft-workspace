// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// Ticket 1596. withStoredValues puts the store's values into an image's shared, personal and global_override layers for
// the active profile, so setting() resolves all six layers in the image's order; and the app, started with ?store=,
// draws the store's image with those values, or an error in place of the frame.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { setting, type AppImage, type Capsule, type Fields } from './image'
import { withStoredValues } from './store'
import cas from './fixtures/cas-unlocked'
import demo from '../demo-image.json'
import { PROFILE, STORE, fakeStore, storeQuery, stored, type ValueDocument } from './fixtures/store'

beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const source = { catalogue: 'settings', path: '/settings/x' }
// A capsule's setting with all six layers, as capc emits one that is on: catalogue default 280, own 300 unless given
// (null for none).
function open(own: unknown = 300, layers: Record<string, Fields> = {}, policy = 'on') {
  return { policy, source, layers: { catalogue_default: { value: 280, source }, type_default: { empty: true },
    own: own === null ? { empty: true } : { value: own, source },
    shared: { store: 'shared', source }, personal: { store: 'personal', source }, global_override: { store: 'override', source }, ...layers } }
}
const closedByScope = { closed: 'scope', source }, closedByLock = { closed: 'locked', source }
function capsule(id: string, settings: Record<string, unknown>): Capsule {
  return { declaration: { id, revision: 1, type: { id: 'bar', version: 1 } }, renderer: 'bar', text: { title_key: `capsule.${id}.title` },
    ports: [], settings: settings as Capsule['settings'], home: { capsule: 'app', revision: 1, host: 'contents' } }
}
function image(...capsules: Capsule[]): AppImage {
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against, theme: demo.theme as AppImage['theme'],
    capsules: Object.fromEntries(capsules.map(c => [c.declaration.id, c])), text: { 'en-GB': {} } }
}
const BAR = 'bar', THICKNESS = 'layout.thickness'
const shared = (value: unknown, extra?: Partial<ValueDocument>) => stored(BAR, THICKNESS, 'shared', value, extra)
const personal = (value: unknown, extra?: Partial<ValueDocument>) => stored(BAR, THICKNESS, 'personal', value, extra)
const override = (value: unknown, enabled: boolean) => stored(BAR, THICKNESS, 'override', value, { enabled })
function resolved(entry: unknown, values: ValueDocument[], id = THICKNESS) {
  const applied = withStoredValues(image(capsule(BAR, { [id]: entry })), values, PROFILE)
  return { value: setting(applied.image.capsules[BAR], id), errors: applied.errors }
}

test('a static image resolves as before, and applying values leaves the given image unchanged', () => {
  const plain = image(capsule(BAR, { [THICKNESS]: open() }))
  const before = structuredClone(plain)
  expect(setting(plain.capsules[BAR], THICKNESS)).toBe(300)
  const none = withStoredValues(plain, [], PROFILE)
  expect(setting(none.image.capsules[BAR], THICKNESS)).toBe(300)
  expect(none.errors).toEqual([])
  const applied = withStoredValues(plain, [shared(310), personal(320), override(330, true)], PROFILE)
  expect(setting(applied.image.capsules[BAR], THICKNESS)).toBe(330)
  expect(plain).toEqual(before)
  expect(setting(plain.capsules[BAR], THICKNESS)).toBe(300)
})

test.each<[string, ValueDocument[], unknown]>([
  ['own over the defaults, with nothing stored', [], 300],
  ['shared over own', [shared(310)], 310],
  ['personal over own', [personal(320)], 320],
  ['personal over shared', [shared(310), personal(320)], 320],
  ['an enabled override over everything', [shared(310), personal(320), override(330, true)], 330],
  ['an enabled override alone', [override(330, true)], 330],
  ['a disabled override has no effect', [shared(310), personal(320), override(330, false)], 320],
  ['another person\'s personal value has no effect', [personal(340, { person: 'person.two' })], 300],
  ['another person\'s personal value under a shared one', [shared(310), personal(340, { person: 'person.two' })], 310],
  ['values for another capsule or setting have no effect', [stored('other', THICKNESS, 'shared', 350), stored(BAR, 'layout.edge', 'shared', 'right')], 300],
  ['the layers apply in resolution order, not list order', [override(330, true), personal(320), shared(310)], 330],
])('layers: %s', (_, values, expected) => {
  const { value, errors } = resolved(open(), values)
  expect(value).toBe(expected)
  expect(errors).toEqual([])
})

test('with no own value, the stored layers still sit above the defaults', () => {
  expect(resolved(open(null), []).value).toBe(280)
  expect(resolved(open(null), [shared(310)]).value).toBe(310)
  expect(resolved(open(null, { type_default: { value: 290, source } }), []).value).toBe(290)
  expect(resolved(open(null, { type_default: { value: 290, source } }), [personal(320)]).value).toBe(320)
})

test('a layer the image marks closed stays closed', () => {
  expect(resolved(open(300, { shared: closedByScope }), [shared(310)]).value).toBe(300)
  expect(resolved(open(300, { shared: closedByScope }), [shared(310), personal(320)]).value).toBe(320)
  expect(resolved(open(300, { personal: closedByScope }), [shared(310), personal(320)]).value).toBe(310)
  // A locked setting resolves to its type default (or the catalogue default) whatever is stored.
  const locked = (typeDefault?: number) => ({ policy: 'locked', source, layers: { catalogue_default: { value: 280, source },
    type_default: typeDefault === undefined ? { empty: true } : { value: typeDefault, source },
    own: closedByLock, shared: closedByLock, personal: closedByLock, global_override: closedByLock } })
  const all = [shared(310), personal(320), override(330, true)]
  expect(resolved(locked(200), all).value).toBe(200)
  expect(resolved(locked(), all).value).toBe(280)
})

test('a setting whose policy is off stays off whatever is stored', () => {
  expect(resolved({ policy: 'off', source }, [shared(310), personal(320), override(330, true)]).value).toBeUndefined()
})

test.each<[string, ValueDocument[], unknown]>([
  ['a text value for a whole number', [shared('wide')], 300],
  ['a value below the setting\'s minimum', [shared(310), personal(5)], 310],
  ['a value above the setting\'s maximum', [personal(5000)], 300],
  ['a fraction for a whole number', [override(330.5, true)], 300],
  ['a boolean override', [shared(310), override(true, true)], 310],
])('a stored value whose type does not fit is ignored, with an error on its capsule: %s', (_, values, expected) => {
  const { value, errors } = resolved(open(), values)
  expect(value).toBe(expected)
  expect(errors).toEqual(expect.arrayContaining([expect.objectContaining({ capsule: BAR, setting: THICKNESS })]))
})

test('a choice setting refuses a value outside its choices', () => {
  const edge = { ...open('left'), layers: { ...open('left').layers, catalogue_default: { value: 'left', source } } }
  const { value, errors } = resolved(edge, [stored(BAR, 'layout.edge', 'personal', 'diagonal')], 'layout.edge')
  expect(value).toBe('left')
  expect(errors).toEqual([expect.objectContaining({ capsule: BAR, setting: 'layout.edge' })])
})

test('a package setting is checked against the value type the image carries for it', () => {
  const zoom = 'content.acme.zoom'
  const packaged = image(capsule(BAR, { [zoom]: open(12) }))
  packaged.settings = { [zoom]: { definition: { value_type: { kind: 'int', min: 1, max: 20 }, default: 5 }, layers: {} } }
  const fits = withStoredValues(packaged, [stored(BAR, zoom, 'shared', 15)], PROFILE)
  expect(setting(fits.image.capsules[BAR], zoom)).toBe(15)
  expect(fits.errors).toEqual([])
  const over = withStoredValues(packaged, [stored(BAR, zoom, 'shared', 50)], PROFILE)
  expect(setting(over.image.capsules[BAR], zoom)).toBe(12)
  expect(over.errors).toEqual([expect.objectContaining({ capsule: BAR, setting: zoom })])
})

// The app against a fake store, drawing CAS. cas.navigation is a left bar shown always, its width its resolved
// layout.thickness (own value 248px; issue #659 made it the shell's side bar), with every layer open.
const NAV = 'cas.sidebar'
const nav = (scope: ValueDocument['scope'], value: unknown, extra?: Partial<ValueDocument>) => stored(NAV, THICKNESS, scope, value, extra)
const section = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
function start(store: Parameters<typeof fakeStore>[0], query = storeQuery()) {
  window.history.replaceState(null, '', query)
  const fake = fakeStore(store)
  vi.stubGlobal('fetch', fake.fetch)
  return { ...fake, ...render(<App />) }
}

test('started with a store, the app draws the store\'s image with the shared, personal and override values resolved', async () => {
  const { container, calls } = start({ image: cas, values: [nav('shared', 240), nav('personal', 260), nav('personal', 300, { person: 'person.two' }),
    nav('override', 400, { enabled: false })] })
  await waitFor(() => expect(section(container, NAV)?.style.width).toBe('260px'))
  expect(section(container, 'cas.header')).not.toBeNull()
  // The static image is never read when a store is given.
  expect(calls.some(call => call.url.includes('cas-image.json'))).toBe(false)
  expect(calls.filter(call => call.url.startsWith(STORE)).length).toBeGreaterThan(0)
})

test('an enabled override shows over the person\'s own value', async () => {
  const { container } = start({ image: cas, values: [nav('personal', 260), nav('override', 250, { enabled: true })] })
  await waitFor(() => expect(section(container, NAV)?.style.width).toBe('250px'))
})

test('a stored value of the wrong type is ignored with a visible error on that capsule, and the rest still draws', async () => {
  const { container } = start({ image: cas, values: [nav('personal', 'wide')] })
  await waitFor(() => expect(section(container, NAV)).not.toBeNull())
  await waitFor(() => expect([...section(container, NAV)!.querySelectorAll('[role="alert"]')].some(alert => alert.textContent?.includes(THICKNESS))).toBe(true))
  expect(section(container, NAV)!.style.width).toBe('248px')
  expect(section(container, 'cas.header')).not.toBeNull()
})

test.each<[string, string]>([
  ['a store that is not loopback', `/?store=${encodeURIComponent('http://example.com:3000')}&db=capsules&profile=${PROFILE}`],
  ['a store on another loopback-looking host', `/?store=${encodeURIComponent('http://127.0.0.1.example.com')}&db=capsules&profile=${PROFILE}`],
  ['a store with no database', `/?store=${encodeURIComponent(STORE)}&profile=${PROFILE}`],
  ['a store with no profile', `/?store=${encodeURIComponent(STORE)}&db=capsules`],
])('%s is refused with a visible error and no request', async (_, query) => {
  const { container, fetch } = start({ image: cas, values: [] }, query)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/\S/))
  expect(fetch).not.toHaveBeenCalled()
  expect(section(container, NAV)).toBeNull()
})

test.each<[string, Parameters<typeof fakeStore>[0], RegExp]>([
  ['an unreachable store', { unreachable: true }, /\S/],
  ['a store with no image yet', { image: null, values: [] }, /image/i],
  ['a malformed image reply', { image: cas, reply: { app_image: { body: '<html>' } } }, /\S/],
  ['a malformed values reply', { image: cas, reply: { setting_values: { status: 500, body: 'internal error' } } }, /\S/],
])('%s shows an error in place of the frame, drawing no image', async (_, store, reason) => {
  const { container, calls } = start(store)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(reason))
  expect(container.querySelector('[data-capsule-id]')).toBeNull()
  expect(calls.some(call => call.url.includes('cas-image.json'))).toBe(false)
})

test('without a store parameter the app reads its static image and never calls a store', async () => {
  window.history.replaceState(null, '', '/?image=/saved-image.json')
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => cas })
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<App />)
  await waitFor(() => expect(section(container, NAV)?.style.width).toBe('248px'))
  expect(fetcher.mock.calls[0][0]).toBe('/saved-image.json')
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/api/'))).toBe(false)
})
