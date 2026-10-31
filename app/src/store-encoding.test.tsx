// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// Ticket 1786 acceptance tests. The lead recorded positional SATS-JSON on Fork standalone build 97,
// 2026-10-31: app_image [0,[0,0,"{...}"]], setting_values [[id,59,"*","logic.max_nodes",
// "system",[1,[]],[1,[]],1,"{...}"]]. Full JSON payloads below replace the recording's ellipses.
// PersonState's six positions come from fork/capsule-store/src/lib.rs, not a separate live recording.
// Expected red: the client accepts named objects and rejects these arrays; the shared fake emits named objects.
// read_world_revision (recorded [0,[0,0,[0,0]]]) is read over HTTP since 1741; the generated SDK path is outside this ticket.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { loadPersonState, loadStore, loadStoredValues, loadWorldRevision, saveState } from './store'
import { readImage } from './image'
import cas from '../cas-image.json'
import { DB, STORE, fakeStore, stored } from './fixtures/store'

beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => vi.unstubAllGlobals())
const address = { store: STORE, db: DB, profile: 'ann' }
const imageText = JSON.stringify(cas)
const imageReply = [0, [0, 0, imageText]]
const namedImage = { singleton: 0, revision: 0, image: imageText }
const system = stored('*', 'logic.max_nodes', 'system', 1000)
// SettingValue: id, document, capsule, setting, scope, person, locale, revision, body.
const systemRow = ['["*","logic.max_nodes","system",null,null]', 59, '*', 'logic.max_nodes', 'system',
  [1, []], [1, []], 1, JSON.stringify(system)]
// PersonState: id, profile, capsule, field, revision, value (JSON text).
const stateRow = ['["cas.navigation","folded","ann"]', 'ann', 'cas.navigation', 'folded', 2, 'true']

// Raw HTTP replies, independent of the shared fake and of any production encoder/decoder.
function replies(overrides: Record<string, unknown> = {}) {
  const bodies: Record<string, unknown> = { app_image: imageReply, setting_values: [], person_state: [], ...overrides }
  return vi.fn(async (input: string, init: RequestInit) => {
    const name = new URL(input).pathname.split('/').at(-1)!
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    if (!Object.hasOwn(bodies, name)) throw Error(`Unexpected HTTP call: ${name}`)
    return new Response(JSON.stringify(bodies[name]), { status: 200 })
  })
}

test('AppImage decoder accepts the recorded Some row at world revision zero', async () => {
  const fetch = replies()
  const loaded = await loadStore(address, fetch)
  expect(loaded).toEqual({ image: await readImage(structuredClone(cas)), revision: 0, values: [] })
  expect(fetch.mock.calls.map(([url]) => new URL(url).pathname.split('/').at(-1))).toEqual(['app_image', 'setting_values'])
})

test('AppImage decoder recognises recorded None and stops before reading values', async () => {
  const fetch = replies({ app_image: [1, []] })
  await expect(loadStore(address, fetch)).rejects.toThrow(/no app image yet/i)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test.each([
  ['named Some', { some: namedImage }], ['named None', { none: [] }],
])('AppImage decoder refuses the old %s encoding', async (_, app_image) => {
  await expect(loadStore(address, replies({ app_image }))).rejects.toThrow(/optional image/i)
})

test.each([
  ['unknown tag', [2, []]], ['string tag', ['0', [0, 0, imageText]]],
  ['None with a payload', [1, [0]]], ['extra Option field', [0, [0, 0, imageText], 9]],
  ['named row inside Some', [0, namedImage]], ['missing row field', [0, [0, imageText]]],
  ['extra row field', [0, [0, 0, imageText, 9]]], ['reordered revision and image', [0, [0, imageText, 0]]],
])('AppImage decoder refuses malformed positional encoding: %s', async (_, app_image) => {
  await expect(loadStore(address, replies({ app_image }))).rejects.toThrow(/image|revision/i)
})

test.each([-1, 1.5, '0', null, Number.MAX_SAFE_INTEGER + 1])('AppImage decoder refuses an unusable revision %s', async revision => {
  await expect(loadStore(address, replies({ app_image: [0, [0, revision, imageText]] }))).rejects.toThrow(/world revision/i)
})

test('AppImage decoder still checks the image JSON and schema digest after decoding', async () => {
  await expect(loadStore(address, replies({ app_image: [0, [0, 0, '{']] }))).rejects.toThrow(/image is not JSON/i)
  const incompatible = { ...cas, built_against: { ...cas.built_against, schema_index: '0'.repeat(64) } }
  await expect(loadStore(address, replies({ app_image: [0, [0, 0, JSON.stringify(incompatible)]] }))).rejects.toThrow(/schema/i)
})

test('SettingValue decoder accepts the recorded nine positions and both Option variants', async () => {
  const personal = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ann' })
  const locale = stored('cas.navigation', 'layout.thickness', 'locale', 240, { locale: 'en-GB' })
  const fetch = replies({ setting_values: [systemRow,
    ['personal-id', 60, personal.capsule, personal.setting, 'personal', [0, 'ann'], [1, []], 1, JSON.stringify(personal)],
    ['locale-id', 61, locale.capsule, locale.setting, 'locale', [1, []], [0, 'en-GB'], 1, JSON.stringify(locale)]] })
  expect((await loadStore(address, fetch)).values).toEqual([system, personal, locale])
  // Personal data continues to come from the profile-filtered procedure, never a table read.
  expect(JSON.parse(fetch.mock.calls[1][1].body as string)).toEqual([{ none: [] }, { some: 'ann' }])
})

test.each([
  ['old named row', { id: 'v', document: 59, capsule: '*', setting: 'logic.max_nodes', scope: 'system',
    person: { none: [] }, locale: { none: [] }, revision: 1, body: JSON.stringify(system) }],
  ['missing body', systemRow.slice(0, 8)], ['extra field', [...systemRow, 9]],
  ['body in the wrong position', [...systemRow.slice(0, 7), JSON.stringify(system), 1]],
  ['named person Option', [...systemRow.slice(0, 5), { none: [] }, ...systemRow.slice(6)]],
  ['malformed locale Option', [...systemRow.slice(0, 6), [1, ['en-GB']], ...systemRow.slice(7)]],
  ['body already parsed', [...systemRow.slice(0, 8), system]],
  ['body not JSON', [...systemRow.slice(0, 8), '{']],
  ['body not a setting document', [...systemRow.slice(0, 8), '[]']],
])('SettingValue decoder refuses %s', async (_, row) => {
  await expect(loadStore(address, replies({ setting_values: [row] }))).rejects.toThrow(/stored setting value|setting_values/i)
})

test('SettingValue decoder still refuses another person in the decoded body', async () => {
  const other = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ben' })
  const row = ['other', 60, other.capsule, other.setting, 'personal', [0, 'ben'], [1, []], 1, JSON.stringify(other)]
  await expect(loadStore(address, replies({ setting_values: [row] }))).rejects.toThrow(/another person/i)
})

test('PersonState decoder reads Rust field order and parses each JSON value exactly once', async () => {
  const values = [true, false, 0, null, 'quoted "text"', { nested: ['value'] }]
  const rows = values.map((value, i) => [`state-${i}`, 'ann', `capsule${i}`, 'folded', i + 1, JSON.stringify(value)])
  const fetch = replies({ person_state: [stateRow, ...rows] })
  expect(await loadPersonState(address, fetch)).toEqual([
    { capsule: 'cas.navigation', field: 'folded', revision: 2, value: true },
    ...values.map((value, i) => ({ capsule: `capsule${i}`, field: 'folded', revision: i + 1, value }))])
  expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual([{ some: 'ann' }, { none: [] }])
})

test('PersonState decoder refuses the old named row encoding', async () => {
  const row = { id: 's', profile: 'ann', capsule: 'cas.navigation', field: 'folded', revision: 2, value: 'true' }
  await expect(loadPersonState(address, replies({ person_state: [row] }))).rejects.toThrow(/person-state row.*malformed/i)
})

test.each([
  ['missing field', stateRow.slice(0, 5)], ['extra field', [...stateRow, 9]],
  ['revision zero', [...stateRow.slice(0, 4), 0, 'true']],
  ['negative revision', [...stateRow.slice(0, 4), -1, 'true']],
  ['fractional revision', [...stateRow.slice(0, 4), 1.5, 'true']],
  ['string revision', [...stateRow.slice(0, 4), '2', 'true']],
  ['unsafe revision', [...stateRow.slice(0, 4), Number.MAX_SAFE_INTEGER + 1, 'true']],
  ['parsed value instead of text', [...stateRow.slice(0, 5), true]],
])('PersonState decoder refuses malformed positional row: %s', async (_, row) => {
  await expect(loadPersonState(address, replies({ person_state: [row] }))).rejects.toThrow(/person-state row.*malformed/i)
})

// Merge with 1741: a world-only refresh reads setting_values through the same SettingValue decoder.
test('SettingValue decoder serves the world-only values read and refuses its old named row', async () => {
  expect(await loadStoredValues(address, replies({ setting_values: [systemRow] }))).toEqual([system])
  const named = { id: 'v', document: 59, capsule: '*', setting: 'logic.max_nodes', scope: 'system',
    person: { none: [] }, locale: { none: [] }, revision: 1, body: JSON.stringify(system) }
  await expect(loadStoredValues(address, replies({ setting_values: [named] }))).rejects.toThrow(/stored setting value/i)
})

// Merge with 1741: read_world_revision is now read over HTTP (a saved fold is read back at it), so it decodes too.
test('WorldRevision decoder accepts the recorded reply and a None image revision', async () => {
  expect(await loadWorldRevision(address, replies({ read_world_revision: [0, [0, 0, [0, 0]]] }))).toEqual({ world: 0, image: 0 })
  expect(await loadWorldRevision(address, replies({ read_world_revision: [0, [0, 5, [1, []]]] }))).toEqual({ world: 5, image: -1 })
})

test.each([
  ['old named row', { some: { singleton: 0, world_revision: 0, image_revision: { some: 0 } } }],
  ['named row inside Some', [0, { singleton: 0, world_revision: 0, image_revision: [0, 0] }]],
  ['named image Option', [0, [0, 0, { some: 0 }]]], ['None', [1, []]], ['bare image revision', [0, [0, 0, 0]]],
  ['missing field', [0, [0, 0]]], ['extra field', [0, [0, 0, [0, 0], 9]]], ['non-singleton key', [0, [1, 0, [0, 0]]]],
  ['negative world revision', [0, [0, -1, [0, 0]]]], ['string image revision', [0, [0, 0, [0, '0']]]],
])('WorldRevision decoder refuses %s', async (_, reply) => {
  await expect(loadWorldRevision(address, replies({ read_world_revision: reply }))).rejects.toThrow(/world revision row/i)
})

test('PersonState decoder refuses invalid JSON text with the existing contextual error', async () => {
  await expect(loadPersonState(address, replies({ person_state: [[...stateRow.slice(0, 5), 'tru']] })))
    .rejects.toThrow(/cas.navigation.folded.*not JSON/i)
})

test('PersonState decoder refuses another profile after reading the positional profile field', async () => {
  const row = [stateRow[0], 'ben', ...stateRow.slice(2)]
  await expect(loadPersonState(address, replies({ person_state: [row] }))).rejects.toThrow(/another profile/i)
})

// These inspect the shared fake's wire output directly: a matching wrong client and wrong fake cannot pass.
async function wire(store: ReturnType<typeof fakeStore>, name: string, args: unknown[] = []) {
  const response = await store.fetch(`${STORE}/v1/database/${DB}/call/${name}`,
    { method: 'POST', body: JSON.stringify(args) })
  expect(response.status).toBe(200)
  return response.json()
}
test('fake HTTP AppImage replies use positional Some and None', async () => {
  expect(await wire(fakeStore({ image: cas, revision: 0 }), 'app_image')).toEqual(imageReply)
  expect(await wire(fakeStore({ image: null }), 'app_image')).toEqual([1, []])
})

test('fake HTTP SettingValue replies use nine positions and filter personal values', async () => {
  const ann = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ann' })
  const ben = stored('cas.navigation', 'layout.thickness', 'personal', 280, { person: 'ben' })
  const store = fakeStore({ values: [system, ann, ben] })
  const rows = await wire(store, 'setting_values', [{ none: [] }, { some: 'ann' }])
  expect(rows).toEqual([
    [expect.any(String), expect.any(Number), '*', 'logic.max_nodes', 'system', [1, []], [1, []], 1, JSON.stringify(system)],
    [expect.any(String), expect.any(Number), ann.capsule, ann.setting, 'personal', [0, 'ann'], [1, []], 1, JSON.stringify(ann)]])
})

test('fake HTTP PersonState replies use six positions and filter profiles', async () => {
  const state = { capsule: 'cas.navigation', field: 'folded', profile: 'ann', revision: 2, value: true }
  const store = fakeStore({ state: [state, { ...state, profile: 'ben', value: false }] })
  expect(await wire(store, 'person_state', [{ some: 'ann' }, { none: [] }])).toEqual([stateRow])
  expect(await wire(store, 'person_state', [{ none: [] }, { none: [] }])).toEqual([])
})

test('positional reads provide the world and row revisions used by a fold save and read-back', async () => {
  const image = structuredClone(cas)
  image.capsules['cas.navigation'].declaration.state_fields = {
    folded: { value_type: { kind: 'bool' }, default: false, lifetime: 'person', audience: 'local' } }
  const store = fakeStore({ image, revision: 7,
    state: [{ capsule: 'cas.navigation', field: 'folded', profile: 'ann', revision: 2, value: false }] })
  // Require real wire encoding before exercising the existing write path.
  expect(await wire(store, 'app_image')).toEqual([0, [0, 7, JSON.stringify(image)]])
  const loaded = await loadStore(address, store.fetch)
  const [state] = await loadPersonState(address, store.fetch)
  await saveState(address, loaded.revision, { capsule: state.capsule, field: state.field,
    value: true, replaces_revision: state.revision }, 'Fold navigation', store.fetch)
  expect(store.changeSets()[0]).toMatchObject({ base_world_revision: 7,
    state: [{ profile: 'ann', capsule: 'cas.navigation', field: 'folded', value: true, replaces_revision: 2 }] })
  expect(await loadPersonState(address, store.fetch)).toEqual([{ ...state, value: true, revision: 3 }])
  expect((await loadStore(address, store.fetch)).revision).toBe(8)
})

test.each(['0', 1, null])('AppImage decoder refuses a non-singleton key %s', async singleton => {
  await expect(loadStore(address, replies({ app_image: [0, [singleton, 0, imageText]] }))).rejects.toThrow(/app_image row/i)
})

test.each<[string, number, unknown]>([
  ['id', 0, null], ['document', 1, -1], ['fractional document', 1, 1.5],
  ['unsafe document', 1, Number.MAX_SAFE_INTEGER + 1], ['capsule', 2, 7], ['setting', 3, null], ['scope', 4, []],
  ['zero revision', 7, 0], ['fractional revision', 7, 1.5], ['unsafe revision', 7, Number.MAX_SAFE_INTEGER + 1],
  ['Some person with nontext', 5, [0, 7]], ['Some locale with null', 6, [0, null]],
  ['unknown person tag', 5, [2, []]], ['extra locale Option field', 6, [1, [], 0]],
])('SettingValue decoder refuses malformed %s metadata', async (_, index, value) => {
  const row: unknown[] = [...systemRow]
  row[index] = value
  await expect(loadStore(address, replies({ setting_values: [row] }))).rejects.toThrow(/stored setting value row/i)
})

test.each([0, 1, 2, 3])('PersonState decoder refuses a nontext field at position %i', async index => {
  const row: unknown[] = [...stateRow]
  row[index] = null
  await expect(loadPersonState(address, replies({ person_state: [row] }))).rejects.toThrow(/person-state row.*malformed/i)
})

test('fake HTTP optional filters also accept the host\'s positional argument encoding', async () => {
  const value = stored('cas.navigation', 'layout.thickness', 'personal', 260, { person: 'ann' })
  const store = fakeStore({ values: [value], state: [
    { capsule: 'cas.navigation', field: 'folded', profile: 'ann', revision: 2, value: true }] })
  expect(await wire(store, 'setting_values', [[1, []], [0, 'ann']])).toEqual([
    [expect.any(String), expect.any(Number), value.capsule, value.setting, value.scope,
      [0, 'ann'], [1, []], value.revision, JSON.stringify(value)]])
  expect(await wire(store, 'person_state', [[0, 'ann'], [1, []]])).toEqual([stateRow])
})
