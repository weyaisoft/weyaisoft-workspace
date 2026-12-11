// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// Ticket 2058 spec: Earlier/Later precede the destinations in Move's Place-in menu. They swap adjacent drawn
// siblings, persisting the new zero-based indexes through the real store client in one personal change set.
// Only order values that differ from the new indexes are written; every value needing a write must be writable.
// Tests use the UI, not a proposed reorder API. Expected red: no Earlier/Later items exist on the base commit.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { BarRuntime } from './bar-runtime'
import { settingEntry, type AppImage, type Capsule } from './image'
import { stepsFor } from './place-in'
import { setFixed } from './fixtures/compiled'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import { schemaDigests } from './schema-digest'
import demo from '../demo-image.json'
import cas from '../cas-image.json'
import { machineStub } from './fixtures/machines'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
// A machine-driven float for the regressions below: useBarRuntime reports afloat whatever this list holds.
const floated = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock('./bar-runtime', () => ({ useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: (id: string) => floated.ids.includes(id), hasPopOut: () => false, menuEntry() {} }) }))

// The runtime a direct ImageView draws with: a machine-driven float for the ids given, as useBarRuntime reports it.
const floats = (...ids: string[]): BarRuntime => ({ ready: true, hasBindings: false, has: () => false, draw: () => {},
  isOpen: () => false, setOpen: () => {}, errorFor: () => undefined, popOut: id => ids.includes(id) ? 'floating' : undefined,
  floating: id => ids.includes(id), hasPopOut: () => false, menuEntry: () => {}, ...machineStub() })

const ORDER = 'placement.order', IDS = ['alpha', 'beta', 'gamma']
function fixture(): AppImage {
  const template = Object.values(demo.capsules as unknown as AppImage['capsules']).find(c => c.renderer === 'app' && !c.home)!
  const capsule = (id: string, renderer = 'group', parent = 'shelf', host = 'members') => {
    const c = structuredClone(template) as unknown as Capsule
    c.declaration.id = id; c.declaration.type = { id: renderer, version: 1 }
    c.renderer = renderer; c.settings = {}; c.text.title_key = `${id}.title`
    if (parent) c.home = { capsule: parent, revision: 1, host }; else delete c.home
    setFixed(c, 'behaviour.pop_out', false)
    setFixed(c, 'placement.moves', 'anywhere')
    return c
  }
  // Deliberately insert the siblings backwards: scene order, not object insertion, is the contract.
  const entries = [capsule('app', 'app', ''), capsule('shelf', 'group', 'app', 'contents'),
    ...[...IDS].reverse().map(id => { const c = capsule(id); setFixed(c, ORDER, IDS.indexOf(id)); return c }),
    capsule('dest', 'group', 'app', 'contents'), capsule('outsider', 'group', 'dest', 'members'),
    capsule('menus.default', 'menu', ''), capsule('keymaps.default', 'keymap', '')]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  setFixed(capsules['menus.default'], 'content.menu.items', { items: [{ kind: 'action', action: 'move' }] })
  setFixed(capsules['keymaps.default'], 'content.keymap.bindings', { bindings: [
    { trigger: { kind: 'chord', chord: { key: 'f10', modifiers: ['shift'] } }, target: { kind: 'action', action: 'open_menu' }, scope: 'focused' },
    { trigger: { kind: 'chord', chord: { key: 'escape', modifiers: [] } }, target: { kind: 'action', action: 'close' }, scope: 'focused' }] })
  const words: Record<string, string> = { 'action.move.label': 'Move', 'action.unavailable': 'Not available yet', 'keys.close': 'Close',
    'cas.place.home': 'Home', 'cas.place.float': 'Float', 'cas.place.earlier': 'Earlier', 'cas.place.later': 'Later',
    'host.contents': 'Contents', 'host.members': 'Members', ...Object.fromEntries(entries.map(c => [c.text.title_key, c.declaration.id])) }
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    theme: demo.theme as AppImage['theme'], capsules,
    text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([key, text]) => [key, { text,
      source: { text: 'en-GB', path: `/entries/${key}` } }])) } }
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const order = (container: HTMLElement, parent = 'shelf') => [...at(container, parent).querySelectorAll<HTMLElement>('[data-capsule-id]')]
  .filter(c => c.parentElement?.closest('[data-capsule-id]') === at(container, parent)).map(c => c.dataset.capsuleId!)
const label = (item: HTMLElement) => item.querySelector('.menu-label')?.textContent ?? item.textContent ?? ''
const entries = (list: HTMLElement) => within(list).queryAllByRole('menuitem')
const directions = (list: HTMLElement) => entries(list).filter(item => /^(Earlier|Later)\b/.test(label(item)))
const enabled = (list: HTMLElement) => directions(list).filter(item => item.getAttribute('aria-disabled') !== 'true').map(label)
function places(container: HTMLElement, id = 'beta') {
  fireEvent.contextMenu(at(container, id), { button: 2, clientX: 30, clientY: 30 })
  const move = screen.getByRole('menuitem', { name: /^Move/ })
  expect(move, 'Move opens even when reordering is the only available operation').not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(move)
  const list = screen.getAllByRole('menu').at(-1)!
  expect(entries(list).some(item => /^Move/.test(label(item))), 'Place-in opened').toBe(false)
  return list
}
function choose(container: HTMLElement, id: string, direction: 'Earlier' | 'Later') {
  const list = places(container, id)
  const item = within(list).queryByRole('menuitem', { name: new RegExp(`^${direction}\\b`) })
  expect(item, `Place-in offers ${direction}`).not.toBeNull()
  expect(item).not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(item!)
}
type Block = 'type lock' | 'personal lock' | 'override' | 'no personal layer' | 'closed scope' | 'off'
function block(image: AppImage, id: string, kind: Block) {
  const entry = structuredClone(settingEntry(image, image.capsules[id], ORDER)!)
  image.capsules[id].settings[ORDER] = entry
  if (kind === 'type lock') entry.policy = 'locked'
  if (kind === 'personal lock') Object.assign(entry.layers!.personal!, { closed: 'locked' })
  if (kind === 'override') entry.layers!.global_override = { value: IDS.indexOf(id) }
  if (kind === 'no personal layer') delete entry.layers!.personal
  if (kind === 'closed scope') Object.assign(entry.layers!.personal!, { closed: 'scope' })
  if (kind === 'off') entry.policy = 'off'
}
async function open(source: FakeStore = { image: fixture(), values: [] }) {
  const image = source.image as AppImage
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(order(view.container)).toEqual(IDS))
  return { ...view, fake, source }
}
beforeEach(async () => {
  floated.ids = []
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

test.each([
  ['alpha', ['Later']], ['beta', ['Earlier', 'Later']], ['gamma', ['Earlier']],
] as const)('D1 %s offers only its possible directions, above the places', (id, expected) => {
  const { container } = render(<ImageView image={fixture()} />)
  expect(order(container)).toEqual(IDS)
  const list = places(container, id)
  expect(enabled(list)).toEqual(expected)
  // Ticket 2287 draws Back first in every submenu, so the reorder directions start after it.
  expect(entries(list).filter(item => item.dataset.index !== '-1').slice(0, expected.length).map(label)).toEqual(expected)
  expect(entries(list).some(item => label(item) === 'Float'), 'ordinary destinations remain below').toBe(true)
})

test('D1 a sole drawn sibling has no Earlier or Later; hidden siblings do not count', () => {
  const image = fixture()
  for (const id of ['alpha', 'gamma']) setFixed(image.capsules[id], 'placement.shown', false)
  const { container } = render(<ImageView image={image} />)
  expect(order(container)).toEqual(['beta'])
  expect(directions(places(container))).toHaveLength(0)
})

test('D1 nowhere still disables Move and no reorder opens or writes', () => {
  const image = fixture(); setFixed(image.capsules.beta, 'placement.moves', 'nowhere')
  const { container } = render(<ImageView image={image} />)
  fireEvent.contextMenu(at(container, 'beta'), { button: 2 })
  const move = screen.getByRole('menuitem', { name: /^Move/ })
  expect(move).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(move)
  expect(screen.getAllByRole('menu')).toHaveLength(1)
  expect(order(container)).toEqual(IDS)
})

test.each<Block>(['type lock', 'personal lock', 'override', 'no personal layer', 'closed scope', 'off'])
('D1 %s on the moving order makes both directions unavailable', kind => {
  const image = fixture(); block(image, 'beta', kind)
  const { container } = render(<ImageView image={image} />)
  const list = places(container)
  expect(enabled(list)).toEqual([])
  for (const item of directions(list)) fireEvent.click(item)
  expect(order(container)).toEqual(IDS)
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test('D1 only containing the current Home still permits reordering when no destination remains', () => {
  const image = fixture()
  setFixed(image.capsules.beta, 'placement.moves', 'only'); setFixed(image.capsules.beta, 'placement.move_to', ['home'])
  const { container } = render(<ImageView image={image} />)
  expect(enabled(places(container))).toEqual(['Earlier', 'Later'])
})

test('D1 a locked target does not hide writable order actions in the current host', () => {
  const image = fixture()
  setFixed(image.capsules.beta, 'placement.target', 'home')
  image.capsules.beta.settings['placement.target'].policy = 'locked'
  const { container } = render(<ImageView image={image} />)
  expect(enabled(places(container))).toEqual(['Earlier', 'Later'])
})

test.each<Block>(['type lock', 'personal lock', 'override', 'no personal layer', 'closed scope'])
('D2 a neighbour with %s omits only the direction that must write it', kind => {
  const image = fixture(); block(image, 'alpha', kind)
  const { container } = render(<ImageView image={image} />)
  const list = places(container)
  expect(directions(list).map(label)).not.toContain('Earlier')
  expect(enabled(list)).toEqual(['Later'])
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test('D2 an unchanged locked sibling does not prevent a move; another host is untouched', () => {
  const image = fixture(); block(image, 'gamma', 'type lock'); block(image, 'outsider', 'type lock')
  const { container } = render(<ImageView image={image} />)
  choose(container, 'alpha', 'Later')
  expect(order(container)).toEqual(['beta', 'alpha', 'gamma'])
  expect(order(container, 'dest')).toEqual(['outsider'])
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test('D2 equal orders use capsule id, and Later passes the next id rather than doing nothing', () => {
  const image = fixture(); for (const id of IDS) setFixed(image.capsules[id], ORDER, 0)
  const { container } = render(<ImageView image={image} />)
  expect(order(container), 'ties ignore backwards insertion order').toEqual(IDS)
  choose(container, 'alpha', 'Later')
  expect(order(container)).toEqual(['beta', 'alpha', 'gamma'])
})

test('D2 tied values save the indexes needed for the whole new sequence, skipping values already correct', async () => {
  const image = fixture(); for (const id of IDS) setFixed(image.capsules[id], ORDER, 0)
  const { container, fake } = await open({ image, values: [] })
  choose(container, 'alpha', 'Later')
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, any>
  const writes = change.set.map((entry: any) => [entry.value.capsule, entry.value.value, entry.replaces_revision]).sort()
  expect(writes).toEqual([['alpha', 1, null], ['gamma', 2, null]])
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(order(container)).toEqual(['beta', 'alpha', 'gamma']))
})

test('D2 normalization cannot write a locked value even on a sibling beyond the neighbour', () => {
  const image = fixture(); IDS.forEach((id, index) => setFixed(image.capsules[id], ORDER, 10 + index * 10))
  block(image, 'gamma', 'type lock')
  const { container } = render(<ImageView image={image} />)
  expect(order(container)).toEqual(IDS)
  expect(directions(places(container, 'alpha'))).toHaveLength(0)
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test('D2 siblings come from the current target host rather than the compiled home', () => {
  const image = fixture()
  for (const id of IDS) setFixed(image.capsules[id], 'placement.target', 'dest/members')
  setFixed(image.capsules.outsider, 'placement.shown', false)
  const { container } = render(<ImageView image={image} />)
  expect(order(container, 'dest')).toEqual(IDS)
  choose(container, 'beta', 'Earlier')
  expect(order(container, 'dest')).toEqual(['beta', 'alpha', 'gamma'])
  expect(order(container)).toEqual([])
})

test('D2 one exact personal change set writes only changed indexes at their stored revisions', async () => {
  const values = IDS.map((id, index) => stored(id, ORDER, 'personal', index, { revision: [4, 7, 9][index] }))
  values.push(stored('beta', ORDER, 'personal', 90, { person: 'person.two', changed_by: 'person.two' }),
    stored('outsider', ORDER, 'personal', 10), stored('alpha', ORDER, 'shared', 20))
  const { container, fake, source } = await open({ image: fixture(), values })
  choose(container, 'beta', 'Earlier')
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, any>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE },
    base_world_revision: 3, check_only: false, put: [], delete: [], state: [], text: {} })
  // Implement round 1: saveSettings (store.ts, out of scope here) leaves the optional reset list out, as for Place-in
  // (place-in.test.tsx) and setting fields; what matters is that no reset entry is sent.
  expect(change.reset ?? []).toEqual([])
  const writes = change.set.map((entry: any) => ({ capsule: entry.value.capsule, setting: entry.value.setting,
    scope: entry.value.scope, person: entry.value.person, value: entry.value.value, replaces_revision: entry.replaces_revision }))
    .sort((a: any, b: any) => a.capsule.localeCompare(b.capsule))
  expect(writes).toEqual([
    { capsule: 'alpha', setting: ORDER, scope: 'personal', person: PROFILE, value: 1, replaces_revision: 4 },
    { capsule: 'beta', setting: ORDER, scope: 'personal', person: PROFILE, value: 0, replaces_revision: 7 },
  ])
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(order(container)).toEqual(['beta', 'alpha', 'gamma']))
  await waitFor(() => expect(document.activeElement).toBe(at(container, 'beta')))
  expect(source.values!.filter(v => v.scope !== 'personal' || v.person !== PROFILE || v.capsule === 'outsider'))
    .toEqual(values.filter(v => v.scope !== 'personal' || v.person !== PROFILE || v.capsule === 'outsider'))
  expect(fake.changeSets()).toHaveLength(1)
})

test.each(['refused', 'unreachable'] as const)('D3 a %s reorder changes nothing and shows the reason only on the mover', async kind => {
  const source: FakeStore = { image: fixture(), values: IDS.map((id, index) => stored(id, ORDER, 'personal', index)) }
  if (kind === 'refused') source.reply = { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [
    { code: 'R_REPLACES_REVISION', path: 'set', message: 'Another window changed the order.' }] }) } }
  else source.unreachableWrites = true
  const kept = structuredClone(source.values)
  const { container, fake } = await open(source)
  choose(container, 'beta', 'Later')
  await waitFor(() => expect(within(at(container, 'beta')).getByRole('alert')).toHaveTextContent(
    kind === 'refused' ? 'Another window changed the order.' : /reach|fetch|network/i))
  expect(order(container)).toEqual(IDS); expect(source.values).toEqual(kept)
  expect(within(at(container, 'alpha')).queryByRole('alert')).toBeNull()
  expect(within(at(container, 'gamma')).queryByRole('alert')).toBeNull()
  expect(fake.changeSets()).toHaveLength(1)
})

test('D3 a second window follows the saved sequence through a confirmed live update', async () => {
  const { container, fake } = await open()
  const second = render(<App />)
  await waitFor(() => expect(order(second.container)).toEqual(IDS))
  choose(container, 'beta', 'Later')
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(order(second.container)).toEqual(['alpha', 'gamma', 'beta']))
  expect(order(container)).toEqual(['alpha', 'gamma', 'beta'])
})

test('D3 without a store, repeated Earlier/Later moves keep focus and last only for this session', () => {
  const image = fixture(), original = structuredClone(image)
  const view = render(<ImageView image={image} />)
  choose(view.container, 'beta', 'Later')
  expect(order(view.container)).toEqual(['alpha', 'gamma', 'beta'])
  expect(document.activeElement).toBe(at(view.container, 'beta'))
  choose(view.container, 'beta', 'Earlier')
  expect(order(view.container)).toEqual(IDS)
  choose(view.container, 'beta', 'Earlier')
  expect(order(view.container)).toEqual(['beta', 'alpha', 'gamma'])
  expect(image, 'session state never mutates the compiled image').toEqual(original)
  view.unmount()
  const fresh = render(<ImageView image={image} />)
  expect(order(fresh.container), 'a new session starts from the compiled order').toEqual(IDS)
})

// Implement round 1 edge (an added case only): a float holds no place in its host, so it has no Earlier or Later, and
// its siblings step past it as if it weren't there.
test('Edge: a floating capsule has no Earlier or Later, and its host-mates order without it', () => {
  const image = fixture(); setFixed(image.capsules.beta, 'placement.target', 'float')
  const { container } = render(<ImageView image={image} />)
  const list = places(container, 'beta')
  expect(directions(list)).toHaveLength(0)
  expect(entries(list).some(item => label(item) === 'Home'), 'its places remain').toBe(true)
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  expect(enabled(places(container, 'alpha'))).toEqual(['Later'])
  choose(container, 'alpha', 'Later')
  expect(order(container).filter(id => id !== 'beta')).toEqual(['gamma', 'alpha'])
})

test('D4 emitted CAS supplies the Earlier and Later words', () => {
  const words = Object.values(cas.text['en-GB']).map(entry => entry.text)
  expect(words).toContain('Earlier'); expect(words).toContain('Later')
})

// Review round 1 (task-2067-finding-1): a capsule its machine pops out floats as a declared one does (App.tsx draws
// both with data-floating). It holds no place in its host, so its host-mates reorder without it and it gets no steps.
test('D2 a machine-floated capsule is no neighbour: Later passes it by', () => {
  floated.ids = ['beta']
  const { container } = render(<ImageView image={fixture()} barRuntime={floats('beta')} />)
  expect(at(container, 'beta'), 'beta is drawn afloat').toHaveAttribute('data-floating', 'true')
  choose(container, 'alpha', 'Later')
  expect(order(container).filter(id => at(container, id).dataset.floating !== 'true'),
    'the docked sequence swaps, leaving the floating capsule out').toEqual(['gamma', 'alpha'])
  expect(at(container, 'beta'), 'beta stays afloat').toHaveAttribute('data-floating', 'true')
})

test('D2 a machine-floated capsule offers no Earlier or Later and keeps its places', () => {
  floated.ids = ['beta']
  const { container } = render(<ImageView image={fixture()} barRuntime={floats('beta')} />)
  const list = places(container, 'beta')
  expect(directions(list)).toHaveLength(0)
  expect(entries(list).some(item => label(item) === 'Float'), 'ordinary destinations remain').toBe(true)
})

// Review of PR 695 (#688): pages that share a host are drawn one at a time in one place (frame.tsx arrange), so the page
// on screen stands for all of them. Later on the banner beside page gamma must not lift gamma above the hidden page beta,
// or the host opens on gamma from then on.
test('PR 695 Later beside a page keeps the hidden pages of its host in their order', () => {
  const image = fixture()
  for (const id of ['beta', 'gamma']) Object.assign(image.capsules[id], { renderer: 'page' })
  const drawn = new Set(['app', 'shelf', 'alpha', 'gamma'])
  const later = stepsFor(image, 'alpha', 'en-GB', drawn).find(step => step.label === 'Later')
  expect(later?.writes).toEqual([{ capsule: 'beta', value: 0 }, { capsule: 'gamma', value: 1 }, { capsule: 'alpha', value: 2 }])
})

test('D2 the saved sequence leaves a machine-floated capsule out', async () => {
  floated.ids = ['beta']
  const { container, fake } = await open({ image: fixture(), values: [] })
  choose(container, 'alpha', 'Later')
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, any>
  const writes = change.set.map((entry: any) => [entry.value.capsule, entry.value.value]).sort()
  expect(writes).toEqual([['alpha', 1], ['gamma', 0]])
})
