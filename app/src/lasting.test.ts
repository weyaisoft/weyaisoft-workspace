// trace: REQ-0022 REQ-0040 IMP-0010 IMP-0014 TST-0025
// Decision variable_lifetimes (12d): the page keeps each value a run leaves where its lifetime says. Session values last
// as long as the page; device values are this device's, per store, for every profile; person values are saved for the
// profile and world values for everyone, one change set at a time against the newest store rows.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { FoldStore } from './fold'
import { LastingHost } from './lasting'
import type { Lasting } from './runtime'
import { loadLasting, type StoreAddress, type StoredValueError } from './store'
import { DB, STORE, fakeStore, type LastingRow } from './fixtures/store'

beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear() })

const ann: StoreAddress = { store: STORE, db: DB, profile: 'ann' }
// A store the page reads as live-store does: its revision and the profile's lasting rows, and a refresh that reads again.
function connect(lasting: LastingRow[] = [], address = ann) {
  const fake = fakeStore({ image: { capsules: {} }, lasting })
  vi.stubGlobal('fetch', fake.fetch)
  const read = async (): Promise<FoldStore> => ({ address, revision: fake.world.revision, rows: [],
    lasting: await loadLasting(address, fake.fetch), refresh: read })
  return { fake, read }
}
const value = (variable: string, lifetime: Lasting['lifetime'], v: unknown, instance: string | null = null): Lasting =>
  ({ variable, instance, lifetime, value: v })
const sent = (fake: ReturnType<typeof fakeStore>) => fake.changeSets().map(change => (change as { lasting?: unknown }).lasting)
const settled = (host: LastingHost) => (host as unknown as { queue: Promise<void> }).queue

test('session values last as long as the page and device values outlast it on this device only', async () => {
  const { read } = connect()
  const store = await read()
  const page = new LastingHost(window.localStorage)
  page.adopt(store)
  page.record([value('demo.session', 'session', 3), value('demo.device', 'device', 5), value('demo.bar', 'device', { x: 1 }, 'cas.bar.right')])
  expect(page.kept()).toEqual([{ variable: 'demo.session', instance: null, value: 3 }, { variable: 'demo.device', instance: null, value: 5 },
    { variable: 'demo.bar', instance: 'cas.bar.right', value: { x: 1 } }])
  // An app restart: a new page on this device starts from its device values; session values are gone.
  const restarted = new LastingHost(window.localStorage)
  restarted.adopt(store)
  expect(restarted.kept()).toEqual([{ variable: 'demo.device', instance: null, value: 5 }, { variable: 'demo.bar', instance: 'cas.bar.right', value: { x: 1 } }])
  // Another profile on this device shares them; another store, or another device (no storage), doesn't.
  const bob = new LastingHost(window.localStorage)
  bob.adopt({ ...store, address: { ...ann, profile: 'bob' } })
  expect(bob.kept()).toHaveLength(2)
  const elsewhere = new LastingHost(window.localStorage)
  elsewhere.adopt({ ...store, address: { ...ann, db: 'other' } })
  expect(elsewhere.kept()).toEqual([])
  const device = new LastingHost(undefined)
  device.adopt(store)
  expect(device.kept()).toEqual([])
  // A kept value a session refused is forgotten here and on the device.
  restarted.forget([{ variable: 'demo.bar', instance: 'cas.bar.right' }])
  const again = new LastingHost(window.localStorage)
  again.adopt(store)
  expect(again.kept()).toEqual([{ variable: 'demo.device', instance: null, value: 5 }])
})

test('person and world values are saved to the store and come back after a restart', async () => {
  const { fake, read } = connect()
  const page = new LastingHost(window.localStorage)
  page.adopt(await read())
  const reads = () => fake.procedures().filter(name => name === 'lasting').length, before = reads()
  page.record([value('demo.person', 'person', 1), value('demo.world', 'world', 1), value('demo.count', 'person', 2, 'demo.machine'),
    value('demo.session', 'session', 1)])
  // An unchanged value isn't saved again.
  page.record([value('demo.person', 'person', 1)])
  await settled(page)
  expect(sent(fake)).toEqual([[
    { variable: 'demo.person', profile: 'ann', value: 1, replaces_revision: null },
    { variable: 'demo.world', value: 1, replaces_revision: null },
    { variable: 'demo.count', instance: 'demo.machine', profile: 'ann', value: 2, replaces_revision: null }]])
  // Once the save settled, the store was read again.
  expect(reads()).toBeGreaterThan(before)
  expect(fake.world.lasting).toEqual([
    { variable: 'demo.person', instance: '', profile: 'ann', value: 1, revision: 1 },
    { variable: 'demo.world', instance: '', profile: '', value: 1, revision: 1 },
    { variable: 'demo.count', instance: 'demo.machine', profile: 'ann', value: 2, revision: 1 }])
  // The next save reads the store first and replaces the revisions it holds.
  page.record([value('demo.person', 'person', 2), value('demo.world', 'world', 1)])
  await settled(page)
  expect(sent(fake)[1]).toEqual([{ variable: 'demo.person', profile: 'ann', value: 2, replaces_revision: 1 }])
  // A restart reads the profile's values and the world's back; another profile gets only the world's.
  const restarted = new LastingHost(window.localStorage)
  restarted.adopt(await read())
  expect(restarted.kept()).toEqual(expect.arrayContaining([{ variable: 'demo.person', instance: null, value: 2 },
    { variable: 'demo.world', instance: null, value: 1 }, { variable: 'demo.count', instance: 'demo.machine', value: 2 }]))
  expect(restarted.kept()).toHaveLength(3)
  const bob = new LastingHost(window.localStorage)
  bob.adopt(await connect(fake.world.lasting, { ...ann, profile: 'bob' }).read())
  expect(bob.kept()).toEqual([{ variable: 'demo.world', instance: null, value: 1 }])
})

test('a refused save shows under the variable and the store puts the value back', async () => {
  // The page's snapshot has no row, but the store holds revision 1: the save names the wrong revision.
  const { fake, read } = connect()
  const stale = await read()
  fake.world.lasting.push({ variable: 'demo.world', instance: '', profile: '', value: 7, revision: 1 })
  let errors: StoredValueError[] = []
  const page = new LastingHost(window.localStorage, shown => { errors = shown })
  page.adopt(stale)
  page.record([value('demo.world', 'world', 8)])
  await settled(page)
  expect(errors).toEqual([{ capsule: 'demo.world', setting: '',
    message: expect.stringMatching(/^The value of demo\.world was not kept, so it goes back to what the store holds\..*current revision 1/) }])
  // The store's next read (which the settled save asked for) brings its own value back.
  page.adopt(await read())
  expect(page.kept()).toEqual([{ variable: 'demo.world', instance: null, value: 7 }])
  // A save that then succeeds clears the error.
  page.record([value('demo.world', 'world', 9)])
  await settled(page)
  expect(errors).toEqual([])
  // A row reset in the store sends the value back to its declared value.
  fake.world.lasting = []
  page.adopt(await read())
  expect(page.kept()).toEqual([])
})
