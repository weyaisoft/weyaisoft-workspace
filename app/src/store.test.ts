// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// Ticket 1596: the app's store client (app/src/store.ts). storeAddress reads ?store, ?db and ?profile, refusing a store
// that isn't loopback; loadStore reads the image and the stored values through the store's read procedures.
import { beforeEach, expect, test, vi } from 'vitest'
import { loadStore, storeAddress } from './store'
import { readImage } from './image'
import cas from '../cas-image.json'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'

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

test.each([[null, PROFILE], [DB, null], ['', PROFILE], [DB, '']])('db %s and profile %s are both required with a store', (db, profile) => {
  expect(() => storeAddress(query(STORE, db, profile))).toThrow(/db|database|profile/i)
})

test('the image and stored values load through app_image and setting_values on the Fork call route', async () => {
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
    expect(call.url).toMatch(new RegExp(`^${STORE.replace(/[.]/g, '\\.')}/v1/database/${DB}/call/(app_image|setting_values)$`))
    expect(call.headers['content-type']).toMatch(/^application\/json/)
  }
  // Personal values are read with the profile as the person.
  expect(store.valueReads().some(([, person]) => person === PROFILE)).toBe(true)
})

test('the database name is encoded into the route and a trailing slash on the store adds no empty segment', async () => {
  const store = fakeStore({ image: cas, values: [] })
  await loadStore(address(`${STORE}/`, 'cap store/1'), store.fetch)
  expect(store.calls.length).toBeGreaterThan(0)
  for (const call of store.calls) expect(call.url).toMatch(new RegExp(`^${STORE.replace(/[.]/g, '\\.')}/v1/database/cap%20store%2F1/call/[a-z_]+$`))
})

test('a store that has emitted no image yet is refused, not guessed', async () => {
  await expect(loadStore(address(), fakeStore({ image: null, values: [] }).fetch)).rejects.toThrow(/image/i)
})

test('an unreachable store is refused with a reason', async () => {
  await expect(loadStore(address(), fakeStore({ unreachable: true }).fetch)).rejects.toThrow(/\S/)
})

const incompatible = { ...cas, built_against: { ...cas.built_against, schema_index: '0'.repeat(64) } }
test.each<[string, Parameters<typeof fakeStore>[0]]>([
  ['an HTTP error from app_image', { image: cas, reply: { app_image: { status: 500, body: 'internal error' } } }],
  ['an HTTP error from setting_values', { image: cas, reply: { setting_values: { status: 530, body: 'no such procedure' } } }],
  ['app_image text that is not JSON', { image: cas, reply: { app_image: { body: '<html>' } } }],
  ['an app_image reply that is not an Option', { image: cas, reply: { app_image: { body: JSON.stringify({ image: JSON.stringify(cas) }) } } }],
  ['an AppImage row without its image', { image: cas, reply: { app_image: { body: JSON.stringify({ some: { singleton: 0, revision: 3 } }) } } }],
  ['an image that is not JSON text', { image: cas, reply: { app_image: { body: JSON.stringify({ some: { singleton: 0, revision: 3, image: '{"schema":' } }) } } }],
  ['an image the reader refuses', { image: incompatible }],
  ['setting_values text that is not JSON', { image: cas, reply: { setting_values: { body: 'nope' } } }],
  ['setting_values that is not a list', { image: cas, reply: { setting_values: { body: JSON.stringify({ some: [] }) } } }],
  ['a SettingValue row without its body', { image: cas, reply: { setting_values: { body: JSON.stringify([{ id: 'v', capsule: 'cas.app' }]) } } }],
  ['a SettingValue body that is not JSON', { image: cas, reply: { setting_values: { body: JSON.stringify([{ id: 'v', capsule: 'cas.app', body: '{' }]) } } }],
  ['a SettingValue body that is not a setting value', { image: cas, reply: { setting_values: { body: JSON.stringify([{ id: 'v', capsule: 'cas.app', body: '[1,2]' }]) } } }],
])('a malformed reply is refused: %s', async (_, store) => {
  await expect(loadStore(address(), fakeStore(store).fetch)).rejects.toThrow(/\S/)
})
