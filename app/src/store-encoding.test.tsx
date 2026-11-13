// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// The store's wire contract (issue 563): the Convex deployment's HTTP API, as recorded from the self-hosted backend
// scripts/cas.py starts, 2026-11-13 - POST <store>/api/query with {path: "store:setting_values", args: [{capsule: "*",
// person: null}], format: "convex_encoded_json"} replied {"status": "success", "value": [{"body": "{...}", "capsule": "*",
// "document": 89.0, "id": "[\"*\",\"logic.max_nodes\",\"system\",null,null]", "locale": null, "person": null,
// "revision": 1.0, "scope": "system", "setting": "logic.max_nodes"}]}, and read_world_revision {"image_revision": 1.0,
// "singleton": 0.0, "world_revision": 1.0}. Rows are the Rust structs in crates/capsule-store/src/lib.rs with named
// fields and null for an absent value. The Fork's positional SATS-JSON, which the store used to send, is refused.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { loadPersonState, loadStore, loadStoredValues, loadWorldRevision, saveState } from './store'
import { readImage } from './image'
import cas from '../cas-image.json'
import { DB, STORE, fakeStore, stored } from './fixtures/store'

beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => vi.unstubAllGlobals())
const address = { store: STORE, db: DB, profile: 'ann' }
const imageText = JSON.stringify(cas)
const imageRow = { singleton: 0, revision: 0, image: imageText }
const system = stored('*', 'logic.max_nodes', 'system', 1000)
// SettingValue as recorded: id, document, capsule, setting, scope, person, locale, revision, body.
const systemRow = { id: '["*","logic.max_nodes","system",null,null]', document: 89, capsule: '*', setting: 'logic.max_nodes', scope: 'system',
  person: null, locale: null, revision: 1, body: JSON.stringify(system) }
// PersonState: id, profile, capsule, field, revision, value (JSON text).
const stateRow = { id: '["cas.navigation","folded","ann"]', profile: 'ann', capsule: 'cas.navigation', field: 'folded', revision: 2, value: 'true' }

// Raw Convex replies, independent of the shared fake and of any production encoder/decoder.
function replies(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = { app_image: imageRow, setting_values: [], person_state: [], ...overrides }
  return vi.fn(async (input: string, init: RequestInit) => {
    const { path, args } = JSON.parse(String(init.body)) as { path: string; args: unknown[] }
    const name = path.replace(/^store:/, '')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(input).toBe(`${STORE}/api/query`)
    expect(args).toHaveLength(1)
    if (!Object.hasOwn(values, name)) throw Error(`Unexpected call: ${name}`)
    return new Response(JSON.stringify({ status: 'success', value: values[name], logLines: [] }), { status: 200 })
  })
}
const argsOf = (fetch: ReturnType<typeof replies>, call: number) => JSON.parse(String(fetch.mock.calls[call][1].body)).args[0]

test('AppImage decoder accepts the row at world revision zero', async () => {
  const fetch = replies()
  const loaded = await loadStore(address, fetch)
  expect(loaded).toEqual({ image: await readImage(structuredClone(cas)), revision: 0, values: [] })
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).path)).toEqual(['store:app_image', 'store:setting_values'])
})

test('AppImage decoder reads null as no image yet and stops before reading values', async () => {
  const fetch = replies({ app_image: null })
  await expect(loadStore(address, fetch)).rejects.toThrow(/no app image yet/i)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test.each([
  ['the Fork\'s positional Some', [0, [0, 0, imageText]]], ['the Fork\'s positional None', [1, []]],
  ['a named Some', { some: imageRow }], ['a row without its image', { singleton: 0, revision: 0 }],
  ['an image that is already parsed', { singleton: 0, revision: 0, image: cas }], ['a non-singleton key', { ...imageRow, singleton: 1 }],
])('AppImage decoder refuses %s', async (_, app_image) => {
  await expect(loadStore(address, replies({ app_image }))).rejects.toThrow(/app_image row/i)
})

test.each([-1, 1.5, '0', null, Number.MAX_SAFE_INTEGER + 1])('AppImage decoder refuses an unusable revision %s', async revision => {
  await expect(loadStore(address, replies({ app_image: { ...imageRow, revision } }))).rejects.toThrow(/world revision/i)
})

test('AppImage decoder still checks the image JSON and schema digest after decoding', async () => {
  await expect(loadStore(address, replies({ app_image: { ...imageRow, image: '{' } }))).rejects.toThrow(/image is not JSON/i)
  const incompatible = { ...cas, built_against: { ...cas.built_against, schema_index: '0'.repeat(64) } }
  await expect(loadStore(address, replies({ app_image: { ...imageRow, image: JSON.stringify(incompatible) } }))).rejects.toThrow(/schema/i)
})

test('SettingValue decoder accepts the recorded row and a person or locale', async () => {
  const personal = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ann' })
  const locale = stored('cas.navigation', 'layout.thickness', 'locale', 240, { locale: 'en-GB' })
  const fetch = replies({ setting_values: [systemRow,
    { ...systemRow, id: 'personal-id', document: 60, capsule: personal.capsule, setting: personal.setting, scope: 'personal', person: 'ann', body: JSON.stringify(personal) },
    { ...systemRow, id: 'locale-id', document: 61, capsule: locale.capsule, setting: locale.setting, scope: 'locale', locale: 'en-GB', body: JSON.stringify(locale) }] })
  expect((await loadStore(address, fetch)).values).toEqual([system, personal, locale])
  // Personal data continues to come from the profile-filtered query, never a table read.
  expect(argsOf(fetch, 1)).toEqual({ capsule: null, person: 'ann' })
})

test.each<[string, unknown]>([
  ['the Fork\'s positional row', ['v', 59, '*', 'logic.max_nodes', 'system', [1, []], [1, []], 1, JSON.stringify(system)]],
  ['a missing body', { ...systemRow, body: undefined }], ['an option-shaped person', { ...systemRow, person: { none: [] } }],
  ['a locale that isn\'t text', { ...systemRow, locale: ['en-GB'] }], ['a body already parsed', { ...systemRow, body: system }],
  ['a body that isn\'t JSON', { ...systemRow, body: '{' }], ['a body that isn\'t a setting document', { ...systemRow, body: '[]' }],
  ['no id', { ...systemRow, id: null }], ['a negative document', { ...systemRow, document: -1 }], ['a fractional document', { ...systemRow, document: 1.5 }],
  ['a capsule that isn\'t text', { ...systemRow, capsule: 7 }], ['no setting', { ...systemRow, setting: null }], ['a scope that isn\'t text', { ...systemRow, scope: [] }],
  ['revision zero', { ...systemRow, revision: 0 }], ['a fractional revision', { ...systemRow, revision: 1.5 }],
  ['an unsafe revision', { ...systemRow, revision: Number.MAX_SAFE_INTEGER + 1 }],
])('SettingValue decoder refuses %s', async (_, row) => {
  await expect(loadStore(address, replies({ setting_values: [row] }))).rejects.toThrow(/stored setting value|setting_values/i)
})

test('SettingValue decoder still refuses another person in the decoded body', async () => {
  const other = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ben' })
  const row = { ...systemRow, id: 'other', capsule: other.capsule, setting: other.setting, scope: 'personal', person: 'ben', body: JSON.stringify(other) }
  await expect(loadStore(address, replies({ setting_values: [row] }))).rejects.toThrow(/another person/i)
})

test('PersonState decoder parses each JSON value exactly once', async () => {
  const values = [true, false, 0, null, 'quoted "text"', { nested: ['value'] }]
  const rows = values.map((value, i) => ({ ...stateRow, id: `state-${i}`, capsule: `capsule${i}`, revision: i + 1, value: JSON.stringify(value) }))
  const fetch = replies({ person_state: [stateRow, ...rows] })
  expect(await loadPersonState(address, fetch)).toEqual([
    { capsule: 'cas.navigation', field: 'folded', revision: 2, value: true },
    ...values.map((value, i) => ({ capsule: `capsule${i}`, field: 'folded', revision: i + 1, value }))])
  expect(argsOf(fetch, 0)).toEqual({ profile: 'ann', capsule: null })
})

test.each<[string, unknown]>([
  ['the Fork\'s positional row', ['s', 'ann', 'cas.navigation', 'folded', 2, 'true']],
  ['revision zero', { ...stateRow, revision: 0 }], ['a negative revision', { ...stateRow, revision: -1 }],
  ['a fractional revision', { ...stateRow, revision: 1.5 }], ['a string revision', { ...stateRow, revision: '2' }],
  ['an unsafe revision', { ...stateRow, revision: Number.MAX_SAFE_INTEGER + 1 }], ['a parsed value instead of text', { ...stateRow, value: true }],
  ...(['id', 'profile', 'capsule', 'field'] as const).map(key => [`no ${key}`, { ...stateRow, [key]: null }] as [string, unknown]),
])('PersonState decoder refuses %s', async (_, row) => {
  await expect(loadPersonState(address, replies({ person_state: [row] }))).rejects.toThrow(/person-state row.*malformed/i)
})

test('PersonState decoder refuses invalid JSON text with the existing contextual error, and another profile\'s row', async () => {
  await expect(loadPersonState(address, replies({ person_state: [{ ...stateRow, value: 'tru' }] }))).rejects.toThrow(/cas.navigation.folded.*not JSON/i)
  await expect(loadPersonState(address, replies({ person_state: [{ ...stateRow, profile: 'ben' }] }))).rejects.toThrow(/another profile/i)
})

// A world-only refresh reads setting_values through the same SettingValue decoder.
test('SettingValue decoder serves the world-only values read and refuses the Fork\'s positional row', async () => {
  expect(await loadStoredValues(address, replies({ setting_values: [systemRow] }))).toEqual([system])
  await expect(loadStoredValues(address, replies({ setting_values: [Object.values(systemRow)] }))).rejects.toThrow(/stored setting value/i)
})

test('WorldRevision decoder accepts the recorded row and a null image revision', async () => {
  expect(await loadWorldRevision(address, replies({ read_world_revision: { singleton: 0, world_revision: 1, image_revision: 1 } })))
    .toEqual({ world: 1, image: 1 })
  expect(await loadWorldRevision(address, replies({ read_world_revision: { singleton: 0, world_revision: 5, image_revision: null } })))
    .toEqual({ world: 5, image: -1 })
})

test.each<[string, unknown]>([
  ['the Fork\'s positional row', [0, [0, 0, [0, 0]]]], ['an option-shaped row', { some: { singleton: 0, world_revision: 0, image_revision: { some: 0 } } }],
  ['no row', null], ['no image revision', { singleton: 0, world_revision: 0 }], ['a non-singleton key', { singleton: 1, world_revision: 0, image_revision: 0 }],
  ['a negative world revision', { singleton: 0, world_revision: -1, image_revision: 0 }], ['a string image revision', { singleton: 0, world_revision: 0, image_revision: '0' }],
])('WorldRevision decoder refuses %s', async (_, reply) => {
  await expect(loadWorldRevision(address, replies({ read_world_revision: reply }))).rejects.toThrow(/world revision row/i)
})

// These inspect the shared fake's wire output directly: a matching wrong client and wrong fake cannot pass.
async function wire(store: ReturnType<typeof fakeStore>, name: string, args: Record<string, unknown> = {}) {
  const response = await store.fetch(`${STORE}/api/query`, { method: 'POST', body: JSON.stringify({ path: `store:${name}`, args: [args], format: 'convex_encoded_json' }) })
  expect(response.status).toBe(200)
  const reply = await response.json() as { status: string; value: unknown }
  expect(reply.status).toBe('success')
  return reply.value
}
test('the fake\'s AppImage replies are the row or null', async () => {
  expect(await wire(fakeStore({ image: cas, revision: 0 }), 'app_image')).toEqual(imageRow)
  expect(await wire(fakeStore({ image: null }), 'app_image')).toBeNull()
})

test('the fake\'s SettingValue replies are the recorded row shape and filter personal values', async () => {
  const ann = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ann' })
  const ben = stored('cas.navigation', 'layout.thickness', 'personal', 280, { person: 'ben' })
  const rows = await wire(fakeStore({ values: [system, ann, ben] }), 'setting_values', { capsule: null, person: 'ann' }) as Record<string, unknown>[]
  expect(rows.map(row => Object.keys(row).sort())).toEqual([Object.keys(systemRow).sort(), Object.keys(systemRow).sort()])
  expect(rows.map(({ person, locale, body }) => ({ person, locale, body }))).toEqual([
    { person: null, locale: null, body: JSON.stringify(system) }, { person: 'ann', locale: null, body: JSON.stringify(ann) }])
})

test('the fake\'s PersonState replies are named rows and filter profiles', async () => {
  const state = { capsule: 'cas.navigation', field: 'folded', profile: 'ann', revision: 2, value: true }
  const store = fakeStore({ state: [state, { ...state, profile: 'ben', value: false }] })
  expect(await wire(store, 'person_state', { profile: 'ann', capsule: null })).toEqual([stateRow])
  expect(await wire(store, 'person_state', { profile: null, capsule: null })).toEqual([])
})

test('reads provide the world and row revisions used by a fold save and read-back', async () => {
  const image = structuredClone(cas)
  image.capsules['cas.navigation'].declaration.state_fields = {
    folded: { value_type: { kind: 'bool' }, default: false, lifetime: 'person', audience: 'local' } }
  const store = fakeStore({ image, revision: 7,
    state: [{ capsule: 'cas.navigation', field: 'folded', profile: 'ann', revision: 2, value: false }] })
  expect(await wire(store, 'app_image')).toEqual({ singleton: 0, revision: 7, image: JSON.stringify(image) })
  const loaded = await loadStore(address, store.fetch)
  const [state] = await loadPersonState(address, store.fetch)
  await saveState(address, loaded.revision, { capsule: state.capsule, field: state.field,
    value: true, replaces_revision: state.revision }, 'Fold navigation', store.fetch)
  expect(store.changeSets()[0]).toMatchObject({ base_world_revision: 7,
    state: [{ profile: 'ann', capsule: 'cas.navigation', field: 'folded', value: true, replaces_revision: 2 }] })
  expect(await loadPersonState(address, store.fetch)).toEqual([{ ...state, value: true, revision: 3 }])
  expect((await loadStore(address, store.fetch)).revision).toBe(8)
})
