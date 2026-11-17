// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0028 REQ-0040 IMP-0010 IMP-0014 TST-0025
// Decision variable_lifetimes (12d): the page keeps each value a run leaves where its lifetime says. Session values last
// as long as the page; device values are this device's, per store, for every profile; person values are saved for the
// profile and world values for everyone, one change set at a time against the newest store rows.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { FoldStore } from './fold'
import { LastingHost } from './lasting'
import { isState, type Kept, type Lasting } from './runtime'
import { loadLasting, loadPersonState, type StoreAddress, type StoredValueError } from './store'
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
  // A kept value a session refused is forgotten by this page; the device keeps it for a page whose image still declares it.
  restarted.forget([{ variable: 'demo.bar', instance: 'cas.bar.right' }])
  expect(restarted.kept()).toEqual([{ variable: 'demo.device', instance: null, value: 5 }])
  const again = new LastingHost(window.localStorage)
  again.adopt(store)
  expect(again.kept()).toHaveLength(2)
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

test('two pages on one device keep each other\'s device values, and a read that changes the page\'s values says so', async () => {
  const { read } = connect()
  const first = new LastingHost(window.localStorage), second = new LastingHost(window.localStorage)
  expect(first.adopt(await read())).toBe(false)
  expect(second.adopt(await read())).toBe(false)
  first.record([value('demo.first', 'device', 1)])
  second.record([value('demo.second', 'device', 2)])
  // The second page's write kept the first page's value, and a later write of the first page keeps the second's.
  first.record([value('demo.first', 'device', 3)])
  const restarted = new LastingHost(window.localStorage)
  restarted.adopt(await read())
  expect(restarted.kept()).toEqual(expect.arrayContaining([{ variable: 'demo.first', instance: null, value: 3 },
    { variable: 'demo.second', instance: null, value: 2 }]))
  expect(restarted.kept()).toHaveLength(2)
  // The second page's next store read brings the first page's value; reading the same snapshot again changes nothing.
  const store = await read()
  expect(second.adopt(store)).toBe(true)
  expect(second.kept()).toEqual(expect.arrayContaining([{ variable: 'demo.first', instance: null, value: 3 }]))
  expect(second.adopt(store)).toBe(false)
  expect(second.adopt(await read())).toBe(false)
  // A value one page's image refuses is forgotten by that page only; the device and the other page keep it.
  first.forget([{ variable: 'demo.first', instance: null }])
  expect(first.kept()).toEqual(expect.not.arrayContaining([expect.objectContaining({ variable: 'demo.first' })]))
  const again = new LastingHost(window.localStorage)
  again.adopt(await read())
  expect(again.kept()).toHaveLength(2)
})

test('a save that reads the store first hands the session on screen what changed there', async () => {
  const { fake, read } = connect()
  const taken = vi.fn()
  const page = new LastingHost(window.localStorage, undefined, taken)
  page.adopt(await read())
  expect(taken).not.toHaveBeenCalled()
  page.record([value('demo.person', 'person', 1), value('demo.world', 'world', 1)])
  await settled(page)
  // Another page resets the world value; nothing hands this page that read before its next save reads the store itself.
  fake.world.lasting = fake.world.lasting.filter(row => row.variable !== 'demo.world'); fake.world.revision += 1
  page.record([value('demo.person', 'person', 2)])
  await settled(page)
  expect(taken).toHaveBeenCalledTimes(1)
  expect(page.kept()).toEqual([{ variable: 'demo.person', instance: null, value: 2 }])
  expect(sent(fake)[1]).toEqual([{ variable: 'demo.person', profile: 'ann', value: 2, replaces_revision: 1 }])
})

test('a person value whose save had not landed when the page closed is saved by the next page, never over a newer one (#599)', async () => {
  const { fake, read } = connect([{ variable: 'shop.items', instance: '', profile: 'ann', value: [{ id: 1 }, { id: 2 }], revision: 3 }])
  // The page removes item 1 and then closes: its save never reaches the store.
  const closing = async (page: LastingHost, lasting: Lasting[]) => {
    const hang = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', hang)
    page.adopt(await read())
    page.record(lasting)
    await vi.waitFor(() => expect(hang).toHaveBeenCalled())
    vi.stubGlobal('fetch', fake.fetch)
  }
  await closing(new LastingHost(window.localStorage), [value('shop.items', 'person', [{ id: 2 }])])
  expect(fake.world.lasting[0].value).toEqual([{ id: 1 }, { id: 2 }])
  // The reloaded page shows the removal at once and saves it over the revision it was made over.
  const reloaded = new LastingHost(window.localStorage)
  reloaded.adopt(await read())
  expect(reloaded.kept()).toEqual([{ variable: 'shop.items', instance: null, value: [{ id: 2 }] }])
  await settled(reloaded)
  expect(sent(fake)).toEqual([[{ variable: 'shop.items', profile: 'ann', value: [{ id: 2 }], replaces_revision: 3 }]])
  expect(fake.world.lasting[0]).toMatchObject({ value: [{ id: 2 }], revision: 4 })
  // Sent once: a later page has nothing left to send.
  const later = new LastingHost(window.localStorage)
  later.adopt(await read())
  await settled(later)
  expect(sent(fake)).toHaveLength(1)

  // A value left unsaved while another device changed the list is refused and shows as not kept, never overwriting it.
  await closing(new LastingHost(window.localStorage), [value('shop.items', 'person', [])])
  fake.world.lasting[0] = { ...fake.world.lasting[0], value: [{ id: 2 }, { id: 3 }], revision: 5 }
  let errors: StoredValueError[] = []
  const next = new LastingHost(window.localStorage, shown => { errors = shown })
  next.adopt(await read())
  await settled(next)
  expect(fake.world.lasting[0]).toMatchObject({ value: [{ id: 2 }, { id: 3 }], revision: 5 })
  expect(errors).toEqual([expect.objectContaining({ capsule: 'shop.items', message: expect.stringMatching(/was not kept/) })])
  next.adopt(await read())
  expect(next.kept()).toEqual([{ variable: 'shop.items', instance: null, value: [{ id: 2 }, { id: 3 }] }])
})

test('a save goes out with keepalive, so it is kept though the page closes while it is under way, and a leave is held until it settles (#935)', async () => {
  const { fake, read } = connect()
  const page = new LastingHost(window.localStorage)
  page.adopt(await read())
  // The store answers each save only once let go, as a slow store would.
  const saves: RequestInit[] = [], gates: (() => void)[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    if (JSON.parse(init.body as string).path === 'store:apply_change_set') {
      saves.push(init)
      await new Promise<void>(go => gates.push(go))
    }
    return fake.fetch(input, init)
  }))
  expect(page.unsettled).toBe(false)
  page.record([value('demo.person', 'person', 1)])
  expect(page.unsettled).toBe(true)
  await vi.waitFor(() => expect(saves).toHaveLength(1))
  // Under way with keepalive: the browser delivers it past a closed tab or a reload.
  expect(saves[0].keepalive).toBe(true)
  expect(page.unsettled).toBe(true)
  // A change made meanwhile waits behind it, and goes with keepalive too.
  page.record([value('demo.person', 'person', 2)])
  gates.shift()!()
  await vi.waitFor(() => expect(saves).toHaveLength(2))
  expect(saves[1].keepalive).toBe(true)
  expect(page.unsettled).toBe(true)
  gates.shift()!()
  await settled(page)
  expect(page.unsettled).toBe(false)
  expect(fake.world.lasting).toEqual([{ variable: 'demo.person', instance: '', profile: 'ann', value: 2, revision: 2 }])
  // A value too large for the browser's keepalive limit goes as a plain call.
  page.record([value('demo.person', 'person', 'x'.repeat(70000))])
  await vi.waitFor(() => expect(saves).toHaveLength(3))
  expect(saves[2].keepalive).toBeUndefined()
  gates.shift()!()
  await settled(page)
  expect(page.unsettled).toBe(false)
})

test('a page\'s settled save leaves another page\'s unsaved value over the revision that page made it over', async () => {
  const { fake, read } = connect([{ variable: 'shop.items', instance: '', profile: 'ann', value: [{ id: 1 }], revision: 1 }])
  const first = new LastingHost(window.localStorage), second = new LastingHost(window.localStorage)
  first.adopt(await read())
  second.adopt(await read())
  // The first page adds item 2; its save waits while the second page, on the same device, adds item 3 and closes.
  let open = () => {}
  const gate = new Promise<void>(resolve => { open = resolve })
  const held = vi.fn(async (...call: Parameters<typeof fetch>) => { await gate; return fake.fetch(...call) })
  vi.stubGlobal('fetch', held)
  first.record([value('shop.items', 'person', [{ id: 1 }, { id: 2 }])])
  await vi.waitFor(() => expect(held).toHaveBeenCalled())
  const hang = vi.fn(() => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', hang)
  second.record([value('shop.items', 'person', [{ id: 1 }, { id: 3 }])])
  await vi.waitFor(() => expect(hang).toHaveBeenCalled())
  vi.stubGlobal('fetch', fake.fetch)
  open()
  await settled(first)
  expect(fake.world.lasting[0]).toMatchObject({ value: [{ id: 1 }, { id: 2 }], revision: 2 })
  // The next page sends the second page's value over revision 1, so the store refuses it rather than dropping item 2.
  const next = new LastingHost(window.localStorage)
  next.adopt(await read())
  await settled(next)
  expect(fake.world.lasting[0]).toMatchObject({ value: [{ id: 1 }, { id: 2 }], revision: 2 })
})

test('two pages on one profile that change a list at once: the later save is refused, never dropping the other\'s item (#603)', async () => {
  const { fake, read } = connect([{ variable: 'shop.items', instance: '', profile: 'ann', value: [{ id: 1 }], revision: 1 }])
  let errors: StoredValueError[] = []
  const phone = new LastingHost(undefined), laptop = new LastingHost(window.localStorage, shown => { errors = shown })
  laptop.adopt(await read())
  // The laptop has saved before, so its next save reads the store first.
  laptop.record([value('shop.note', 'person', 'milk')])
  await settled(laptop)
  phone.adopt(await read())
  phone.record([value('shop.items', 'person', [{ id: 1 }, { id: 2 }])])
  await settled(phone)
  // The laptop adds item 3 to the list it showed, before it has taken the phone's save.
  laptop.record([value('shop.items', 'person', [{ id: 1 }, { id: 3 }])])
  await settled(laptop)
  expect(fake.world.lasting.find(row => row.variable === 'shop.items')).toMatchObject({ value: [{ id: 1 }, { id: 2 }], revision: 2 })
  expect(errors).toEqual([expect.objectContaining({ capsule: 'shop.items', message: expect.stringMatching(/was not kept/) })])
  laptop.adopt(await read())
  expect(laptop.kept()).toContainEqual({ variable: 'shop.items', instance: null, value: [{ id: 1 }, { id: 2 }] })
})

// A run made again over the moved value can take another path: a rename of an item another device removed adds it
// instead, taking the next id from a counter the first run never touched. The counter is saved with the list, or the
// next add takes the same id and replaces the item.
test('a run made again saves every person or world value it changes, one the first run left alone included', async () => {
  const { fake, read } = connect([{ variable: 'shop.items', instance: '', profile: 'ann', value: [{ id: 1 }, { id: 2 }], revision: 1 },
    { variable: 'shop.next', instance: '', profile: 'ann', value: 3, revision: 1 }])
  let errors: StoredValueError[] = []
  const page = new LastingHost(undefined, shown => { errors = shown })
  page.adopt(await read())
  // Another device removes item 2; this page renames it, and made again over that, its run adds it as item 3.
  fake.world.lasting[0] = { ...fake.world.lasting[0], value: [{ id: 1 }], revision: 2 }
  const rename = (kept: Kept[]) => {
    const items = kept.find(entry => !isState(entry) && entry.variable === 'shop.items')?.value as { id: number }[]
    const next = kept.find(entry => !isState(entry) && entry.variable === 'shop.next')?.value as number
    return items.some(item => item.id === 2) ? [value('shop.items', 'person', items.map(item => item.id === 2 ? { id: 2, name: 'oats' } : item)), value('shop.next', 'person', next)]
      : [value('shop.items', 'person', [...items, { id: next, name: 'oats' }]), value('shop.next', 'person', next + 1)]
  }
  page.record([value('shop.items', 'person', [{ id: 1 }, { id: 2, name: 'oats' }])], rename)
  await settled(page)
  expect(errors).toEqual([])
  expect(fake.world.lasting.map(row => [row.variable, row.value])).toEqual([['shop.items', [{ id: 1 }, { id: 3, name: 'oats' }]], ['shop.next', 4]])
})

test('a save refused because the value moved shows as not kept when its run can\'t be made again, or the value moves every time', async () => {
  const { fake, read } = connect([{ variable: 'shop.items', instance: '', profile: 'ann', value: [{ id: 1 }], revision: 1 }])
  let errors: StoredValueError[] = []
  const page = new LastingHost(undefined, shown => { errors = shown })
  page.adopt(await read())
  // Another device adds item 2; this page's run, made again over that, is refused.
  fake.world.lasting[0] = { ...fake.world.lasting[0], value: [{ id: 1 }, { id: 2 }], revision: 2 }
  page.record([value('shop.items', 'person', [{ id: 1 }, { id: 3 }])], () => undefined)
  await settled(page)
  expect(fake.world.lasting[0]).toMatchObject({ value: [{ id: 1 }, { id: 2 }], revision: 2 })
  expect(errors).toEqual([expect.objectContaining({ capsule: 'shop.items', message: expect.stringMatching(/was not kept/) })])
  // Another device saves the list between every read and send: the page sends it ATTEMPTS (3) times, then gives up.
  page.adopt(await read())
  const sends = vi.fn(async (...call: Parameters<typeof fetch>) => {
    if (String(call[0]).includes('/api/mutation')) {
      const row = fake.world.lasting[0]
      fake.world.lasting[0] = { ...row, value: [...row.value as unknown[], { id: 10 + row.revision }], revision: row.revision + 1 }
    }
    return fake.fetch(...call)
  })
  vi.stubGlobal('fetch', sends)
  const add = (kept: Kept[]) => [value('shop.items', 'person',
    [...(kept.find(entry => !isState(entry) && entry.variable === 'shop.items')?.value as unknown[]), { id: 4 }])]
  errors = []
  page.record([value('shop.items', 'person', [{ id: 1 }, { id: 2 }, { id: 4 }])], add)
  await settled(page)
  expect(sends.mock.calls.filter(([url]) => String(url).includes('/api/mutation'))).toHaveLength(3)
  expect(fake.world.lasting[0].value).not.toContainEqual({ id: 4 })
  expect(errors).toEqual([expect.objectContaining({ capsule: 'shop.items', message: expect.stringMatching(/was not kept/) })])
})

test('a device value the storage could not take stays for as long as the page, through later store reads', async () => {
  const { read } = connect()
  const full: Storage = Object.assign(Object.create(window.localStorage) as Storage, {
    getItem: (key: string) => window.localStorage.getItem(key), setItem: () => { throw new DOMException('full', 'QuotaExceededError') } })
  const page = new LastingHost(full)
  page.adopt(await read())
  page.record([value('demo.device', 'device', 7)])
  expect(page.adopt(await read())).toBe(false)
  expect(page.kept()).toEqual([{ variable: 'demo.device', instance: null, value: 7 }])
})

test('a script\'s state fields are kept as variables are: person state in the profile\'s state rows, session state in the page', async () => {
  // The store checks a state entry against the field the image declares.
  const next = { value_type: { kind: 'int', min: 1, max: 100000, unit: 'count' }, default: 1, lifetime: 'person', audience: 'local' }
  const fake = fakeStore({ image: { capsules: { 'shop.list': { declaration: { state_fields: { next } } } } } as never })
  vi.stubGlobal('fetch', fake.fetch)
  const read = async (address = ann): Promise<FoldStore> => ({ address, revision: fake.world.revision,
    rows: await loadPersonState(address, fake.fetch), lasting: await loadLasting(address, fake.fetch), refresh: () => read(address) })
  const page = new LastingHost(window.localStorage)
  page.adopt(await read())
  page.record([{ capsule: 'shop.list', field: 'next', lifetime: 'person', value: 3 }, { capsule: 'shop.list', field: 'picked', lifetime: 'session', value: '2' },
    value('shop.items', 'person', [{ id: 1 }])])
  await settled(page)
  // One change set holds the variable as a lasting entry and the person state as the profile's state entry.
  const [change] = fake.changeSets() as { lasting?: unknown; state?: unknown }[]
  expect(change.lasting).toEqual([{ variable: 'shop.items', profile: 'ann', value: [{ id: 1 }], replaces_revision: null }])
  expect(change.state).toEqual([{ capsule: 'shop.list', field: 'next', value: 3, replaces_revision: null, profile: 'ann' }])
  // The next save names the stored revision it replaces.
  page.record([{ capsule: 'shop.list', field: 'next', lifetime: 'person', value: 4 }])
  await settled(page)
  expect((fake.changeSets()[1] as { state?: unknown }).state).toEqual([{ capsule: 'shop.list', field: 'next', value: 4, replaces_revision: 1, profile: 'ann' }])
  // A restart reads the person state back with the profile's records; session state is gone; another profile has neither.
  const restarted = new LastingHost(window.localStorage)
  restarted.adopt(await read())
  expect(restarted.kept()).toEqual(expect.arrayContaining([{ capsule: 'shop.list', field: 'next', value: 4 },
    { variable: 'shop.items', instance: null, value: [{ id: 1 }] }]))
  expect(restarted.kept()).toHaveLength(2)
  const bob = new LastingHost(window.localStorage)
  bob.adopt(await read({ ...ann, profile: 'bob' }))
  expect(bob.kept()).toEqual([])
  // A state field a session refused is forgotten by the page.
  restarted.forget([{ capsule: 'shop.list', field: 'next' }])
  expect(restarted.kept()).toEqual([{ variable: 'shop.items', instance: null, value: [{ id: 1 }] }])
})

test('device state fields stay state fields when another page or a timer\'s wake reads the device again', async () => {
  const one = new LastingHost(window.localStorage), two = new LastingHost(window.localStorage)
  one.adopt(undefined)
  two.adopt(undefined)
  one.record([{ capsule: 'shop.list', field: 'picked', lifetime: 'device', value: '2' }])
  let changed: boolean | undefined
  await two.wake('demo.timer', woke => { changed = woke })
  expect([changed, two.kept()]).toEqual([true, [{ capsule: 'shop.list', field: 'picked', value: '2' }]])
  const reloaded = new LastingHost(window.localStorage)
  reloaded.adopt(undefined)
  expect(reloaded.kept()).toEqual([{ capsule: 'shop.list', field: 'picked', value: '2' }])
})
