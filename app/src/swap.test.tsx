// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: BRN-0012
// trace: REQ-0032 TST-0016
// Ticket 2083 spec. Exercise the public menu and real store client, without prescribing a new swap API.
// Expected red: Place-in has no Swap with submenu; CAS has no Swap with text yet. Negative-only controls pass.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, getConfig, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { BarRuntime } from './bar-runtime'
import { settingEntry, type AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { ORDER, TARGET, parcel, swapFixture } from './fixtures/swap'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import { schemaDigests } from './schema-digest'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'

test('D1 unit waitFor uses shared machine patience', () => {
  expect(getConfig().asyncUtilTimeout).toBe(10000)
})

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
vi.mock('./bar-runtime', () => ({ useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {} }) }))
const floating = (...ids: string[]): BarRuntime => ({ ready: true, hasBindings: false, has: () => false, draw() {},
  isOpen: () => false, setOpen() {}, errorFor: () => undefined, popOut: id => ids.includes(id) ? 'floating' : undefined,
  floating: id => ids.includes(id), hasPopOut: () => false, menuEntry() {}, ...machineStub() })
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const sequence = (container: HTMLElement, host: string) => [...at(container, host).querySelectorAll<HTMLElement>('[data-capsule-id]')]
  .filter(c => c.parentElement?.closest('[data-capsule-id]') === at(container, host)).map(c => c.dataset.capsuleId!)
const lists = () => screen.getAllByRole('menu')
// A submenu's own items: ticket 2287's Back entry (data-index -1) is a way out, not one of them.
const items = (list: HTMLElement) => within(list).queryAllByRole('menuitem').filter(item => item.dataset.index !== '-1')
const label = (item: HTMLElement) => item.querySelector('.menu-label')?.textContent ?? ''
function places(container: HTMLElement, id = 'alpha') {
  fireEvent.contextMenu(at(container, id), { button: 2, clientX: 30, clientY: 30 })
  const move = screen.getByRole('menuitem', { name: /^Move/ })
  if (move.getAttribute('aria-disabled') === 'true') return undefined
  fireEvent.click(move)
  return lists().at(-1)!
}
function partners(container: HTMLElement, id = 'alpha') {
  const list = places(container, id)
  expect(list, 'Move can open Place-in').toBeDefined()
  const swap = within(list!).queryByRole('menuitem', { name: /^Swap with\b/ })
  expect(swap, 'Place-in offers Swap with').not.toBeNull()
  expect(swap).toHaveAttribute('aria-haspopup', 'menu')
  expect(swap).not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(swap!)
  return lists().at(-1)!
}
function choose(container: HTMLElement, title = 'Blue parcel') {
  const list = partners(container)
  const partner = items(list).find(item => label(item).includes(title))
  expect(partner, `partner list includes ${title}`).toBeDefined()
  fireEvent.click(partner!)
}
function noSwap(container: HTMLElement, id = 'alpha') {
  const list = places(container, id)
  if (list) expect(within(list).queryByRole('menuitem', { name: /^Swap with\b/ })).toBeNull()
  expect(screen.queryAllByRole('alert')).toEqual([])
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })
async function open(source: FakeStore = { image: swapFixture(), values: [] }) {
  const image = source.image as AppImage
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery()); vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(sequence(view.container, 'left')).toEqual(['before', 'alpha', 'after']))
  return { ...view, source, fake }
}

test('D1 Swap with follows Earlier, Later and every place, and labels a partner by title and host words', () => {
  const { container } = render(<ImageView image={swapFixture()} />)
  const list = places(container)!, labels = items(list).map(label)
  expect(labels.slice(0, 2)).toEqual(['Earlier', 'Later'])
  expect(labels).toContain('Float')
  expect(labels.at(-1)).toBe('Swap with')
  fireEvent.click(within(list).getByRole('menuitem', { name: /^Swap with\b/ }))
  const offered = items(lists().at(-1)!)
  expect(offered).toHaveLength(1)
  expect(label(offered[0])).toContain('Blue parcel')
  expect(label(offered[0])).toContain('Members')
})

test.each(['alpha', 'beta'] as const)('D1 %s only permits the swap when move_to names the other current host', id => {
  const image = swapFixture()
  setFixed(image.capsules[id], 'placement.moves', 'only')
  setFixed(image.capsules[id], 'placement.move_to', [id === 'alpha' ? 'right/members' : 'left/members'])
  const { container } = render(<ImageView image={image} />)
  expect(items(partners(container)).map(label).join(' ')).toContain('Blue parcel')
})

test.each(['alpha', 'beta'] as const)('D1 %s cannot swap with nowhere, or only naming an unrelated place', id => {
  for (const rule of ['nowhere', 'only']) {
    const image = swapFixture(); setFixed(image.capsules[id], 'placement.moves', rule)
    setFixed(image.capsules[id], 'placement.move_to', ['float', 'app/contents'])
    const view = render(<ImageView image={image} />); noSwap(view.container); cleanup()
  }
})

test.each(['destination rejects mover', 'source rejects partner'] as const)('D1 anywhere requires mutual type acceptance: %s', side => {
  const image = swapFixture(), restricted = side === 'destination rejects mover' ? 'right' : 'left'
  image.capsules[restricted].declaration.type.id = 'table'; image.capsules[restricted].renderer = 'table'
  const control = side === 'destination rejects mover' ? 'beta' : 'alpha'
  image.capsules[control].declaration.type.id = 'control'; image.capsules[control].renderer = 'control'
  image.capsules[control].home = { capsule: restricted, revision: 1, host: 'toolbar' }
  // A table has no members host: the shelf's other members move to the other shelf, so none is left with nowhere to be
  // drawn (goal 6 shows such a capsule's error on the root).
  for (const entry of Object.values(image.capsules))
    if (entry.home?.capsule === restricted && entry.home.host === 'members')
      entry.home = { ...entry.home, capsule: restricted === 'left' ? 'right' : 'left' }
  const { container } = render(<ImageView image={image} />)
  expect(at(container, 'alpha')).not.toBeNull(); expect(at(container, 'beta')).not.toBeNull()
  noSwap(container)
})

test('D1 different hosts of the same capsule are eligible when each accepts both types', () => {
  const image = swapFixture()
  image.capsules.right.declaration.type.id = 'table'; image.capsules.right.renderer = 'table'
  for (const [id, host] of [['alpha', 'toolbar'], ['beta', 'filters']] as const) {
    image.capsules[id].declaration.type.id = 'control'; image.capsules[id].renderer = 'control'
    image.capsules[id].home = { capsule: 'right', revision: 1, host }
  }
  const { container } = render(<ImageView image={image} />)
  expect(items(partners(container)).map(label).join(' ')).toContain('Blue parcel')
})

test('D1 a full destination remains eligible: a swap replaces its occupant rather than adding one', () => {
  const image = swapFixture()
  image.capsules.right.declaration.type.id = 'table'; image.capsules.right.renderer = 'table'
  for (const id of ['alpha', 'beta']) {
    image.capsules[id].declaration.type.id = 'control'; image.capsules[id].renderer = 'control'
  }
  image.capsules.beta.home = { capsule: 'right', revision: 1, host: 'toolbar' }
  image.capsules.spare.home = { capsule: 'left', revision: 1, host: 'members' }
  for (let n = 0; n < 31; n++) {
    const id = `filler${n}`; image.capsules[id] = parcel(id, 'right', 'toolbar', 'control')
    image.text['en-GB'][`${id}.title`] = { text: id }
  }
  const { container } = render(<ImageView image={image} />)
  expect(sequence(container, 'right')).toHaveLength(32)
  expect(items(partners(container)).map(label).join(' ')).toContain('Blue parcel')
})

type Block = 'type lock' | 'personal lock' | 'override' | 'no personal layer' | 'closed scope' | 'off'
const blocks: Block[] = ['type lock', 'personal lock', 'override', 'no personal layer', 'closed scope', 'off']
test.each(['alpha', 'beta'].flatMap(id => [TARGET, ORDER].flatMap(setting => blocks.map(block => ({ id, setting, block })))))
('D1 $id $setting with $block cannot participate', ({ id, setting, block }) => {
  const image = swapFixture(), entry = structuredClone(settingEntry(image, image.capsules[id], setting)!)
  image.capsules[id].settings[setting] = entry
  if (block === 'type lock') entry.policy = 'locked'
  if (block === 'personal lock') Object.assign(entry.layers!.personal!, { closed: 'locked' })
  if (block === 'override') entry.layers!.global_override = { value: setting === TARGET ? 'home' : 0 }
  if (block === 'no personal layer') delete entry.layers!.personal
  if (block === 'closed scope') Object.assign(entry.layers!.personal!, { closed: 'scope' })
  if (block === 'off') entry.policy = 'off'
  const { container } = render(<ImageView image={image} />); noSwap(container)
})

test.each(['same host', 'inside mover', 'contains mover', 'hidden', 'hidden ancestor', 'other app', 'unplaced', 'declared float', 'machine float'] as const)
('D1 leaves out a %s candidate while retaining a valid partner', kind => {
  const image = swapFixture(), candidate = kind === 'contains mover' ? image.capsules.left : parcel('delta')
  const id = candidate.declaration.id
  image.capsules[id] = candidate; image.text['en-GB'][candidate.text.title_key] = { text: 'Rejected candidate' }
  setFixed(candidate, 'placement.moves', 'anywhere')
  if (kind === 'same host') candidate.home = { capsule: 'left', revision: 1, host: 'members' }
  if (kind === 'inside mover') candidate.home = { capsule: 'alpha', revision: 1, host: 'members' }
  if (kind === 'hidden') setFixed(candidate, 'placement.shown', false)
  if (kind === 'hidden ancestor' || kind === 'other app') {
    image.capsules.other = parcel('other', kind === 'other app' ? '' : 'app', 'contents', kind === 'other app' ? 'app' : 'group')
    if (kind === 'hidden ancestor') setFixed(image.capsules.other, 'placement.shown', false)
    candidate.home = { capsule: 'other', revision: 1, host: kind === 'other app' ? 'contents' : 'members' }
  }
  if (kind === 'unplaced') delete candidate.home
  if (kind === 'declared float') setFixed(candidate, TARGET, 'float')
  const { container } = render(<ImageView image={image} barRuntime={floating(...(kind === 'machine float' ? [id] : []))} />)
  if (kind === 'machine float' || kind === 'declared float') expect(at(container, id)).toHaveAttribute('data-floating', 'true')
  const labels = items(partners(container)).map(label)
  expect(labels).toHaveLength(1); expect(labels[0]).toContain('Blue parcel')
  expect(labels.join(' ')).not.toContain('Red parcel'); expect(labels.join(' ')).not.toContain('Rejected candidate')
})

test.each(['declared', 'machine'] as const)('D1 an afloat mover (%s) has no Swap with', kind => {
  const image = swapFixture(); if (kind === 'declared') setFixed(image.capsules.alpha, TARGET, 'float')
  const { container } = render(<ImageView image={image} barRuntime={floating(...(kind === 'machine' ? ['alpha'] : []))} />)
  expect(at(container, 'alpha')).toHaveAttribute('data-floating', 'true'); noSwap(container)
})

test('D1 no eligible partner means no Swap with, while ordinary places remain', () => {
  const image = swapFixture(); setFixed(image.capsules.beta, 'placement.moves', 'nowhere')
  const { container } = render(<ImageView image={image} />), list = places(container)!
  expect(items(list).map(label)).toContain('Float')
  expect(within(list).queryByRole('menuitem', { name: /^Swap with\b/ })).toBeNull()
})

test('D2 one change set exchanges both actual home hosts and exact orders at all four stored revisions', async () => {
  const values = [stored('alpha', TARGET, 'personal', 'home', { revision: 4 }),
    stored('alpha', ORDER, 'personal', 5, { revision: 7 }), stored('beta', TARGET, 'personal', 'home', { revision: 9 }),
    stored('beta', ORDER, 'personal', 17, { revision: 12 }), stored('spare', ORDER, 'personal', 30),
    stored('alpha', ORDER, 'shared', 99), stored('beta', ORDER, 'personal', 80, { person: 'person.two' })]
  const unchanged = structuredClone(values.slice(4)), { container, fake, source } = await open({ image: swapFixture(), values })
  choose(container)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, any>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE },
    base_world_revision: 3, check_only: false, put: [], delete: [], state: [], text: {} })
  expect(change.reset ?? []).toEqual([]); expect(change.state_reset ?? []).toEqual([])
  const writes = change.set.map((e: any) => [e.value.capsule, e.value.setting, e.value.scope, e.value.person,
    e.value.value, e.replaces_revision, e.value.revision]).sort()
  expect(writes).toEqual([
    ['alpha', ORDER, 'personal', PROFILE, 17, 7, 8], ['alpha', TARGET, 'personal', PROFILE, 'right/members', 4, 5],
    ['beta', ORDER, 'personal', PROFILE, 5, 12, 13], ['beta', TARGET, 'personal', PROFILE, 'left/members', 9, 10],
  ])
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(sequence(container, 'left')).toEqual(['before', 'beta', 'after']))
  expect(sequence(container, 'right')).toEqual(['alpha', 'spare'])
  await waitFor(() => expect(document.activeElement).toBe(at(container, 'alpha')))
  expect(source.values!.filter(v => v.capsule === 'spare' || v.scope === 'shared' || v.person === 'person.two')).toEqual(unchanged)
  expect(fake.changeSets()).toHaveLength(1)
})

test('D2 swaps the current resolved hosts, not the two compiled homes', async () => {
  const image = swapFixture()
  image.capsules.third = parcel('third', 'app', 'contents')
  image.text['en-GB']['third.title'] = { text: 'Third shelf' }
  const values = [stored('alpha', TARGET, 'personal', 'right/members'), stored('beta', TARGET, 'personal', 'third/members')]
  const fake = fakeStore({ image, values }); vi.stubGlobal('fetch', fake.fetch)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  window.history.replaceState(null, '', storeQuery())
  const { container } = render(<App />)
  await waitFor(() => expect(sequence(container, 'right')).toEqual(['alpha', 'spare']))
  choose(container)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, any>
  expect(change.set.filter((e: any) => e.value.setting === TARGET).map((e: any) => [e.value.capsule, e.value.value]).sort())
    .toEqual([['alpha', 'third/members'], ['beta', 'right/members']])
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(sequence(container, 'third')).toEqual(['alpha']))
  expect(sequence(container, 'right')).toEqual(['beta', 'spare'])
})

test('D2 equal order numbers still save all four personal entries, including both order values', async () => {
  const image = swapFixture(); setFixed(image.capsules.beta, ORDER, 5)
  const { container, fake } = await open({ image, values: [] })
  choose(container)
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, any>
  expect(change.set.map((e: any) => [e.value.capsule, e.value.setting, e.value.value]).sort()).toEqual([
    ['alpha', ORDER, 5], ['alpha', TARGET, 'right/members'], ['beta', ORDER, 5], ['beta', TARGET, 'left/members'],
  ])
})

test.each(['refused', 'unreachable'] as const)('D3 a %s save leaves both capsules and stored values unchanged, with the reason on the mover only', async kind => {
  const source: FakeStore = { image: swapFixture(), values: [] }
  if (kind === 'refused') source.reply = { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [
    { code: 'R_REPLACES_REVISION', path: 'set', message: 'Another window moved the blue parcel.' }] }) } }
  else source.unreachableWrites = true
  const kept = structuredClone(source.values), { container, fake } = await open(source)
  choose(container)
  await waitFor(() => expect(within(at(container, 'alpha')).getByRole('alert')).toHaveTextContent(
    kind === 'refused' ? 'Another window moved the blue parcel.' : /reach|fetch|network/i))
  expect(sequence(container, 'left')).toEqual(['before', 'alpha', 'after'])
  expect(sequence(container, 'right')).toEqual(['beta', 'spare'])
  expect(source.values).toEqual(kept); expect(fake.world.revision).toBe(3)
  expect(within(at(container, 'beta')).queryByRole('alert')).toBeNull(); expect(fake.changeSets()).toHaveLength(1)
})

test('D3 a second window follows both halves of the swap after a confirmed live update', async () => {
  const first = await open(), second = render(<App />)
  await waitFor(() => expect(sequence(second.container, 'right')).toEqual(['beta', 'spare']))
  choose(first.container)
  await waitFor(() => expect(first.fake.changeSets()).toHaveLength(1))
  await act(async () => live.publish(BigInt(first.fake.world.revision), BigInt(first.fake.world.revision)))
  for (const container of [first.container, second.container]) {
    await waitFor(() => expect(sequence(container, 'left')).toEqual(['before', 'beta', 'after']))
    expect(sequence(container, 'right')).toEqual(['alpha', 'spare'])
  }
})

test('D3 without a store, both placements and orders swap for this session, focus stays, and swapping again reverses it', async () => {
  const image = swapFixture(), original = structuredClone(image), view = render(<ImageView image={image} />)
  choose(view.container)
  expect(sequence(view.container, 'left')).toEqual(['before', 'beta', 'after'])
  expect(sequence(view.container, 'right')).toEqual(['alpha', 'spare'])
  await waitFor(() => expect(document.activeElement).toBe(at(view.container, 'alpha')))
  choose(view.container)
  expect(sequence(view.container, 'left')).toEqual(['before', 'alpha', 'after'])
  expect(sequence(view.container, 'right')).toEqual(['beta', 'spare'])
  choose(view.container); expect(image).toEqual(original)
  view.unmount()
  const fresh = render(<ImageView image={image} />)
  expect(sequence(fresh.container, 'left')).toEqual(['before', 'alpha', 'after'])
  expect(sequence(fresh.container, 'right')).toEqual(['beta', 'spare'])
})

// ---------- Implement-stage edges (ticket 2083, round 1): added cases only ----------
test.each([true, false])('Edge: "only" naming home allows a partner in its compiled home host (%s)', named => {
  const image = swapFixture()
  image.capsules.third = parcel('third', 'app', 'contents'); image.text['en-GB']['third.title'] = { text: 'Third shelf' }
  setFixed(image.capsules.alpha, TARGET, 'third/members')
  setFixed(image.capsules.alpha, 'placement.moves', 'only')
  setFixed(image.capsules.alpha, 'placement.move_to', named ? ['home'] : ['right/members'])
  image.capsules.beta.home = { capsule: 'left', revision: 1, host: 'members' }
  const { container } = render(<ImageView image={image} />)
  expect(sequence(container, 'third')).toEqual(['alpha'])
  if (!named) return noSwap(container)
  expect(items(partners(container)).map(label).join(' ')).toContain('Blue parcel')
})

test('D4 the emitted CAS publishes the Swap with words', () => {
  expect(Object.values(cas.text['en-GB']).map(entry => entry.text)).toContain('Swap with')
})
