// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// trace: REQ-0038 TST-0023
// Ticket 1596: the app's store client (app/src/store.ts). storeAddress reads ?store, ?db and ?profile, refusing a store
// that isn't loopback; loadStore reads the image and the stored values through the store's read procedures. Ticket
// 1666 adds the world revision, loadPersonState and saveState. Goal 10 adds the address's layout-switch fault and the code
// at the head of each refusal. The store is a Convex deployment: calls go to its HTTP API, and rows come back named.
import { beforeEach, expect, test, vi } from 'vitest'
import { loadPersonState, loadStore, loadStoredValues, loadWorldRevision, saveState, storeAddress } from './store'
import { readImage } from './image'
import cas from '../cas-image.json'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'
import { said } from './words'

// jsdom has Crypto but no SubtleCrypto; readImage checks the schema digest with SHA-256.
beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
const query = (store: string, db: string | null = DB, profile: string | null = PROFILE) => new URLSearchParams(
  [['store', store], ...(db === null ? [] : [['db', db]]), ...(profile === null ? [] : [['profile', profile]])])
const address = (store = STORE, db = DB) => {
  const found = storeAddress(query(store, db))
  if (!found) throw Error('expected a store address')
  return found
}

test('without a store parameter there is no store address, so the app keeps its static image', () => {
  expect(storeAddress(new URLSearchParams(''))).toBeUndefined()
  expect(storeAddress(new URLSearchParams('image=/saved-image.json&locale=en-GB'))).toBeUndefined()
})

test.each([
  'http://127.0.0.1:3000', 'http://127.0.0.1', 'https://127.0.0.1:3000', 'http://localhost:3000', 'https://localhost',
  'http://[::1]:3000', 'http://127.0.0.1:3000/', 'HTTP://LOCALHOST:3000',
])('a loopback store %s is accepted', store => {
  expect(storeAddress(query(store))).toBeDefined()
})

test.each([
  'http://example.com:3000', 'https://example.com', 'http://10.0.0.1:3000', 'http://192.0.2.2:3000', 'http://0.0.0.0:3000',
  'http://127.0.0.2:3000', 'http://127.0.0.1.example.com:3000', 'http://localhost.example.com', 'http://[::2]:3000',
  'ftp://127.0.0.1', 'ws://127.0.0.1:3000', 'file:///tmp/store', 'javascript:alert(1)', '127.0.0.1:3000', 'not a url', '',
])('a store %s that is not loopback http(s) is refused', store => {
  expect(() => storeAddress(query(store))).toThrow()
})

// trace: REQ-0016
test("a store at the page's own origin is accepted, as the tailnet gate serves it at /store; any other origin is refused", () => {
  vi.stubGlobal('location', new URL('http://100.64.0.26:5174/?page=history'))
  try {
    expect(storeAddress(query('http://100.64.0.26:5174/store'))).toMatchObject({ store: 'http://100.64.0.26:5174/store', profile: PROFILE })
    for (const other of ['http://100.64.0.26:5175/store', 'http://100.64.0.69:5174/store', 'https://100.64.0.26:5174/store',
      'http://user:pass@100.64.0.26:5174/store'])
      expect(() => storeAddress(query(other)), other).toThrow(said('cas.store.address.own'))
  } finally { vi.unstubAllGlobals() }
})

test.each([[null, PROFILE], [DB, null], ['', PROFILE], [DB, '']])('db %s and profile %s are both required with a store', (db, profile) => {
  expect(() => storeAddress(query(STORE, db, profile))).toThrow(/db|database|profile/i)
})

test('&fault=layout-switch joins the store address; any other fault is refused before any request', () => {
  const faulty = (fault: string) => new URLSearchParams(`${query(STORE).toString()}&fault=${fault}`)
  expect(storeAddress(faulty('layout-switch'))).toEqual({ ...address(), fault: 'layout-switch' })
  expect(address()).not.toHaveProperty('fault')
  for (const fault of ['', 'layout', 'Layout-switch', 'save'])
    expect(() => storeAddress(faulty(fault)), fault).toThrow(`The app knows no fault ${JSON.stringify(fault)}; the one it has is layout-switch.`)
})

test('the image and stored values load through the app_image and setting_values queries on Convex\'s query route', async () => {
  const values = [
    stored('cas.navigation', 'layout.thickness', 'shared', 240),
    stored('cas.navigation', 'layout.thickness', 'personal', 260),
    stored('cas.navigation', 'layout.edge', 'override', 'right', { enabled: true }),
  ]
  const store = fakeStore({ image: cas, values })
  const loaded = await loadStore(address(), store.fetch)
  // The image is the store's emitted image, read and checked as a static one is.
  expect(loaded.image).toEqual(await readImage(structuredClone(cas)))
  // Every stored value the active profile resolves with arrives: the shared value, its own personal value and the override.
  expect(loaded.values).toEqual(expect.arrayContaining(values))
  expect(store.procedures()).toContain('app_image')
  expect(store.procedures()).toContain('setting_values')
  expect(store.procedures().every(name => name === 'app_image' || name === 'setting_values')).toBe(true)
  for (const call of store.calls) {
    expect(call.method).toBe('POST')
    expect(call.url).toBe(`${STORE}/api/query`)
    expect(['store:app_image', 'store:setting_values']).toContain((call.body as { path: string }).path)
    expect(call.headers['content-type']).toMatch(/^application\/json/)
  }
  // Personal values are read with the profile as the person.
  expect(store.valueReads().some(([, person]) => person === PROFILE)).toBe(true)
})

test('every call but the revision notice carries the store\'s access key that scripts/cas.py gives the app', async () => {
  vi.stubEnv('VITE_CAS_STORE_KEY', 'k'.repeat(64))
  try {
    const store = fakeStore({ image: cas, revision: 7 })
    await loadStore(address(), store.fetch)
    await loadWorldRevision(address(), store.fetch)
    expect(store.calls.map(c => [c.name, c.args?.key])).toEqual(expect.arrayContaining([['app_image', 'k'.repeat(64)],
      ['setting_values', 'k'.repeat(64)], ['read_world_revision', undefined]]))
  } finally { vi.unstubAllEnvs() }
})

test('stored values can be read for the active profile without rereading the image', async () => {
  const values = [stored('cas.navigation', 'layout.thickness', 'personal', 260)]
  const store = fakeStore({ image: cas, values })
  expect(await loadStoredValues(address(), store.fetch)).toEqual(values)
  expect(store.procedures()).toEqual(['setting_values'])
  expect(store.valueReads()).toEqual([[undefined, PROFILE]])
})

// Ticket 1741 round 4: the store's current revisions, which a saved fold is read back at.
test('loadWorldRevision reads the store\'s world_revision row and refuses a malformed one', async () => {
  expect(await loadWorldRevision(address(), fakeStore({ image: cas, revision: 7 }).fetch)).toEqual({ world: 7, image: 7 })
  expect(await loadWorldRevision(address(), fakeStore({ image: null, revision: 2 }).fetch)).toEqual({ world: 2, image: -1 })
  // No row, a negative revision, no image revision, a revision that isn't whole, and the Fork's positional and option
  // shapes are refused.
  for (const body of ['null', '[]', '{"singleton":0,"world_revision":-1,"image_revision":null}', '{"singleton":0,"world_revision":3}',
    '{"singleton":0,"world_revision":3.5,"image_revision":3}', '[0,[0,3,[0,3]]]', 'nope',
    '{"some":{"singleton":0,"world_revision":3,"image_revision":{"some":3}}}'])
    await expect(loadWorldRevision(address(), fakeStore({ image: cas, reply: { read_world_revision: { body } } }).fetch), body).rejects.toThrow(/\S/)
})

test('a trailing slash on the store adds no empty segment to the route', async () => {
  const store = fakeStore({ image: cas, values: [] })
  await loadStore(address(`${STORE}/`), store.fetch)
  expect(store.calls.length).toBeGreaterThan(0)
  for (const call of store.calls) expect(call.url).toBe(`${STORE}/api/query`)
})

test('a store that has emitted no image yet is refused, not guessed', async () => {
  await expect(loadStore(address(), fakeStore({ image: null, values: [] }).fetch)).rejects.toThrow(/image/i)
})

test('an unreachable store is refused with a reason', async () => {
  await expect(loadStore(address(), fakeStore({ unreachable: true }).fetch)).rejects.toThrow(/\S/)
})

const incompatible = { ...cas, built_against: { ...cas.built_against, schema_index: '0'.repeat(64) } }
// A SettingValue row but its body; malformed bodies below still reach the document checks.
const valueRow = { id: 'v', document: 0, capsule: 'cas.app', setting: 'layout.thickness', scope: 'shared', person: null, locale: null, revision: 1 }
test.each<[string, Parameters<typeof fakeStore>[0]]>([
  ['an HTTP error from app_image', { image: cas, reply: { app_image: { status: 500, body: 'internal error' } } }],
  ['an HTTP error from setting_values', { image: cas, reply: { setting_values: { status: 530, body: 'no such procedure' } } }],
  ['app_image text that is not JSON', { image: cas, reply: { app_image: { body: '<html>' } } }],
  ['an app_image reply that is not a row', { image: cas, reply: { app_image: { body: JSON.stringify([0, 3, JSON.stringify(cas)]) } } }],
  ['an AppImage row without its image', { image: cas, reply: { app_image: { body: JSON.stringify({ singleton: 0, revision: 3 }) } } }],
  ['an image that is not JSON text', { image: cas, reply: { app_image: { body: JSON.stringify({ singleton: 0, revision: 3, image: '{"schema":' }) } } }],
  ['an image the reader refuses', { image: incompatible }],
  ['setting_values text that is not JSON', { image: cas, reply: { setting_values: { body: 'nope' } } }],
  ['setting_values that is not a list', { image: cas, reply: { setting_values: { body: 'null' } } }],
  ['a SettingValue row without its body', { image: cas, reply: { setting_values: { body: JSON.stringify([valueRow]) } } }],
  ['a SettingValue body that is not JSON', { image: cas, reply: { setting_values: { body: JSON.stringify([{ ...valueRow, body: '{' }]) } } }],
  ['a SettingValue body that is not a setting value', { image: cas, reply: { setting_values: { body: JSON.stringify([{ ...valueRow, body: '[1,2]' }]) } } }],
])('a malformed reply is refused: %s', async (_, store) => {
  await expect(loadStore(address(), fakeStore(store).fetch)).rejects.toThrow(/\S/)
})

// Ticket 1666: the world revision a change set names as its base, the profile's person state, and one state write.
const ann = () => ({ ...address(), profile: 'ann' })
test('loadStore gives the world revision of the app_image row; a row without a whole revision is refused', async () => {
  expect((await loadStore(address(), fakeStore({ image: cas, values: [], revision: 9 }).fetch)).revision).toBe(9)
  for (const revision of [undefined, -1, 1.5, '3', null]) {
    const body = JSON.stringify({ singleton: 0, revision, image: JSON.stringify(cas) })
    await expect(loadStore(address(), fakeStore({ image: cas, values: [], reply: { app_image: { body } } }).fetch), String(revision))
      .rejects.toThrow(/world revision/)
  }
})

// A PersonState row as the store returns it, with the fields given changed.
const state = (fields: Record<string, unknown>) => ({ id: 'x', profile: 'ann', capsule: 'cas.navigation', field: 'folded', revision: 1, value: 'true', ...fields })
test('loadPersonState reads person_state with the profile only and decodes each row\'s value', async () => {
  const store = fakeStore({ image: cas, state: [
    { capsule: 'cas.navigation', field: 'folded', profile: 'ann', value: true, revision: 2 },
    { capsule: 'cas.navigation', field: 'folded', profile: 'ben', value: false, revision: 1 }] })
  expect(await loadPersonState(ann(), store.fetch)).toEqual([{ capsule: 'cas.navigation', field: 'folded', value: true, revision: 2 }])
  expect(store.stateReads()).toEqual([['ann', undefined]])
})

test.each<[string, unknown]>([
  ['a reply that is not a list', null],
  ['a row for another profile', [state({ profile: 'ben' })]],
  ['a row without its profile', [state({ profile: null })]],
  ['a row without a revision', [state({ revision: null })]],
  ['a row at revision 0', [state({ revision: 0 })]],
  ['a row whose value is not JSON text', [state({ value: true })]],
  ['a row whose value text is not JSON', [state({ value: 'tru' })]],
  ['a row without its field', [state({ field: null })]],
  ['a row in the Fork\'s positional form', [['x', 'ann', 'cas.navigation', 'folded', 1, 'true']]],
])('a malformed person_state reply is refused: %s', async (_, reply) => {
  const store = fakeStore({ image: cas, reply: { person_state: { body: JSON.stringify(reply) } } })
  await expect(loadPersonState(ann(), store.fetch)).rejects.toThrow(/\S/)
})

test('saveState names the store\'s refusal; a profile that is not a Token sends nothing', async () => {
  const entry = { capsule: 'cas.navigation', field: 'folded', value: true, replaces_revision: 4 }
  const store = fakeStore({ image: cas })
  await expect(saveState(ann(), 3, entry, 'Fold cas.navigation', store.fetch)).rejects.toThrow(
    /^The store refused the change: R_REPLACES_REVISION: state .* replaces revision 4, current revision null\.$/)
  await expect(saveState(address(), 3, entry, 'Fold cas.navigation', store.fetch)).rejects.toThrow(/not a Token/)
  expect(store.changeSets()).toHaveLength(1)
  expect(store.world.state).toEqual([])
})

test.each<[string, unknown[], string]>([
  ['each refusal is led by its code', [{ code: 'R_ONE', message: 'one' }, { code: 'R_TWO', message: 'two' }], 'R_ONE: one; R_TWO: two'],
  ['a message that starts with its code keeps it once', [{ code: 'T_CONTRAST', message: 'T_CONTRAST: low contrast' }], 'T_CONTRAST: low contrast'],
  ['a message that only begins like its code still gets it', [{ code: 'R_UNDO', message: 'R_UNDO_X happened' }], 'R_UNDO: R_UNDO_X happened'],
  ['a refusal with no code, an empty one or one that is not text is its message', [{ message: 'one' }, { code: '', message: 'two' },
    { code: 7, message: 'three' }], 'one; two; three'],
])('a store refusal names its code: %s', async (_, refusals, named) => {
  const store = fakeStore({ image: cas, reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals }) } } })
  const entry = { capsule: 'cas.navigation', field: 'folded', value: true, replaces_revision: null }
  await expect(saveState(ann(), 3, entry, 'Fold cas.navigation', store.fetch)).rejects.toThrow(`The store refused the change: ${named}.`)
})
