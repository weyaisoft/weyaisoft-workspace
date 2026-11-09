// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0032 TST-0016
// Ticket 2019 spec: a capsule's menu Move item opens a Place-in list of the places its resolved placement.moves allows,
// and choosing one puts the capsule there. The contract these tests read, through ImageView and App as a person meets
// them (menu.test.tsx's conventions):
// - Move is the menu's `action: move` item. With placement.moves "nowhere" it stays aria-disabled with the text table's
//   action.unavailable reason, and nothing more opens. Otherwise activating it (Enter, or a click) opens the Place-in
//   list: the last open role menu, its places as role menuitem, reachable by the same keys as the rest of the menu.
// - Home and Float are named from CAS's text keys cas.place.home and cas.place.float. A host is named with its capsule's
//   title and its host's label_key text, both in the item's name.
// - "anywhere": Home (when there's a compiled home), Float, and each host of every loaded capsule whose type's host
//   accepts the capsule's type (or "*"), isn't full (max_children) and isn't the capsule or inside it. "only": exactly
//   the placement.move_to entries naming such a place, in their order; others are left out with no error. The place
//   the capsule is in now is never listed.
// - Choosing saves placement.target as the profile's personal value in one change set (saveSettings) and the capsule
//   draws there from the live update; a refused save leaves it where it was with the reason on it. Without a store the
//   choice lasts for the session.
// Expected red on the base commit: Move is always disabled (menu.tsx WORKING holds only fold and help), so every test
// that opens the list fails at "Move is enabled"; the CAS text test fails because cas.place.* don't exist yet. The
// nowhere test passes on the base and guards that Move stays unavailable there.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { placesFor } from './place-in'
import { settingEntry, type AppImage, type Capsule } from './image'
import { schemaDigests } from './schema-digest'
import { fakeStore, PROFILE, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import demo from '../demo-image.json'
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

// jsdom has no PointerEvent (as menu.test.tsx).
class TestPointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 }
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  vi.spyOn(console, 'error').mockImplementation(() => {}) // the table's missing content is a contained error
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const HOME = 'cas.place.home', FLOAT = 'cas.place.float', UNAVAILABLE = 'action.unavailable'
function capsule(id: string, renderer = 'text', parent = 'app', host = 'contents'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {},
    ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function own(c: Capsule, key: string, value: unknown) {
  // A target with an own value still has the compiler's open personal layer.
  c.settings[key] = { policy: 'on', layers: { own: { value }, ...(key === 'placement.target' ? { personal: {} } : {}) } }
  return c
}
const action = (name: string) => ({ kind: 'action', action: name })
const chord = (key: string, ...modifiers: string[]) => ({ kind: 'chord', chord: { key, modifiers } })

// The workspace: crate (the capsule that moves, a group holding inner) sits at its compiled home, shelf's members.
// dest is a panel with room; full is a dock whose tabs host is at its max_children (64); grid is a table whose hosts
// accept only controls (and setting fields). Titles share no words, so a place's name tells which capsule it is.
const TITLES: Record<string, string> = { app: 'Workspace', shelf: 'Home shelf', crate: 'Crate', inner: 'Inner tray',
  dest: 'Destination', full: 'Full dock', grid: 'Grid', 'menus.default': 'Capsule menu' }
const HOSTS: Record<string, string> = { contents: 'Contents', members: 'Members', children: 'Children', tabs: 'Tabs',
  toolbar: 'Toolbar', filters: 'Filters' }
function fixture(change?: (capsules: Record<string, Capsule>) => void): AppImage {
  const full = capsule('full', 'dock')
  full.settings['behaviour.tabs'] = { policy: 'on', layers: { type_default: { value: true } } }
  const entries = [capsule('app', 'app', ''), capsule('shelf', 'group'), capsule('crate', 'group', 'shelf', 'members'),
    capsule('inner', 'group', 'crate', 'members'), capsule('dest', 'frame'), full, capsule('grid', 'table'),
    ...Array.from({ length: 64 }, (_, n) => capsule(`tab${n}`, 'text', 'full', 'tabs')),
    own(capsule('menus.default', 'menu', ''), 'content.menu.items', { items: [action('move'), action('help')] }),
    own(capsule('keymaps.default', 'keymap', ''), 'content.keymap.bindings', { bindings: [
      { trigger: chord('f10', 'shift'), target: action('open_menu'), scope: 'focused' },
      { trigger: chord('escape'), target: action('close'), scope: 'focused' }] })]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  change?.(capsules)
  const words: Record<string, string> = { 'action.move.label': 'Move', 'action.help.label': 'Help', 'keys.close': 'Close',
    [UNAVAILABLE]: 'Not available yet', [HOME]: 'At home', [FLOAT]: 'Floating over',
    ...Object.fromEntries(Object.entries(HOSTS).map(([host, label]) => [`host.${host}`, label])) }
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against, theme: demo.theme as AppImage['theme'],
    capsules, text: { 'en-GB': Object.fromEntries([
      ...entries.map(c => [c.text.title_key, { text: TITLES[c.declaration.id] ?? `Title ${c.declaration.id}` }]),
      ...Object.entries(words).map(([key, value]) => [key, { text: value }])]) } }
}
const moving = (moves: string, extra: Record<string, unknown> = {}) => fixture(capsules => {
  own(capsules.crate, 'placement.moves', moves)
  for (const [key, value] of Object.entries(extra)) own(capsules.crate, key, value)
})

const menus = () => screen.queryAllByRole('menu')
const items = (m: HTMLElement) => within(m).queryAllByRole('menuitem').filter(item => item.closest('[role="menu"]') === m)
const name = (element: HTMLElement) => element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })
// A place item's name as the place it names: home, float or capsule-id/host (both the capsule's title and the host's
// label in its name); anything else is kept as its text, so an unexpected entry shows in the failure.
function place(label: string) {
  if (label.startsWith('At home')) return 'home'
  if (label.startsWith('Floating over')) return 'float'
  for (const [id, title] of Object.entries(TITLES)) for (const [host, word] of Object.entries(HOSTS))
    if (label.includes(title) && label.includes(word)) return `${id}/${host}`
  return label
}
const where = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-capsule-id="${id}"]`)?.parentElement?.closest<HTMLElement>('[data-capsule-id]')?.dataset.capsuleId

function moveItem() {
  const open = menus()
  expect(open, 'the capsule menu is open').toHaveLength(1)
  const found = items(open[0]).filter(i => name(i).startsWith('Move'))
  expect(found, 'the menu has one Move item').toHaveLength(1)
  return found[0]
}
// Opens crate's menu and its Place-in list, by keyboard (Shift+F10, arrows to Move, Enter) or by mouse (a right-click,
// then a click on Move). Returns the list and the places it names, in its order.
function openPlaces(container: HTMLElement, by: 'keyboard' | 'mouse' = 'keyboard') {
  const crate = container.querySelector<HTMLElement>('[data-capsule-id="crate"]')!
  if (by === 'keyboard') {
    act(() => crate.focus())
    press('F10', { shiftKey: true })
    const move = moveItem()
    for (let n = 0; n < 5 && document.activeElement !== move; n++) press('ArrowDown')
    expect(document.activeElement, 'the arrow keys reach Move').toBe(move)
    expect(move.getAttribute('aria-disabled'), 'Move is enabled').not.toBe('true')
    press('Enter')
  } else {
    fireEvent.contextMenu(crate, { button: 2, clientX: 40, clientY: 30 })
    const move = moveItem()
    expect(move.getAttribute('aria-disabled'), 'Move is enabled').not.toBe('true')
    fireEvent.click(move)
  }
  const list = menus().at(-1)!
  expect(list, 'Move opened the Place-in list').toBeDefined()
  expect(items(list).some(i => name(i).startsWith('Move')), 'the last open menu is the Place-in list, not the capsule menu').toBe(false)
  // Ticket 2287's Back is the list's first entry and isn't a place; ticket 2083's Swap with ends the list when a
  // partner exists and opens partners, not a place, so neither is listed here.
  return { list, places: items(list).filter(i => i.dataset.index !== '-1' && !name(i).startsWith('Swap with')).map(i => place(name(i))) }
}
const choose = (list: HTMLElement, target: string) => {
  const found = items(list).find(i => place(name(i)) === target)
  expect(found, `the Place-in list offers ${target}`).toBeDefined()
  fireEvent.click(found!)
}

// ---------- Done 1: the move rule decides whether Move works ----------
test('D1 placement.moves "nowhere" leaves Move unavailable with the existing reason, and opens nothing', () => {
  const { container } = render(<ImageView image={moving('nowhere')} />)
  fireEvent.contextMenu(container.querySelector('[data-capsule-id="crate"]')!, { button: 2, clientX: 40, clientY: 30 })
  const move = moveItem()
  expect(move.getAttribute('aria-disabled')).toBe('true')
  const said = [move.textContent ?? '', ...(move.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '')].join(' ')
  expect(said).toContain('Not available yet')
  fireEvent.click(move)
  act(() => move.focus()); press('Enter'); press('ArrowRight')
  expect(menus(), 'no Place-in list').toHaveLength(1)
})

test.each(['keyboard', 'mouse'] as const)('D1 with %s, Move opens a Place-in list the menu keys work in, and Escape gives focus back', by => {
  const { container } = render(<ImageView image={moving('anywhere')} />)
  const { list } = openPlaces(container, by)
  expect(list.contains(document.activeElement) || by === 'mouse', 'the keyboard opening focuses the list').toBe(true)
  act(() => items(list)[0].focus())
  press('ArrowDown')
  expect(document.activeElement).toBe(items(list)[1])
  for (let n = 0; n < 3 && menus().length; n++) press('Escape')
  expect(menus()).toEqual([])
  expect(document.activeElement).toBe(container.querySelector('[data-capsule-id="crate"]'))
})

// ---------- Done 2: which places the list holds ----------
test('D2 "anywhere" lists Float and every host that accepts it, isn\'t full and isn\'t itself or inside it; never where it is', () => {
  const { container } = render(<ImageView image={moving('anywhere')} />)
  const { places } = openPlaces(container)
  // At home (shelf's members): Home and shelf/members are where it is. crate/members and inner/members are itself and
  // inside it; full/tabs holds 64 of 64; grid's toolbar and filters don't accept a group.
  expect([...places].sort()).toEqual(['app/contents', 'dest/children', 'float'])
})

test.each([
  ['a host', 'dest/children', ['app/contents', 'float', 'home']],
  ['float', 'float', ['app/contents', 'dest/children', 'home']],
])('D2 "anywhere" from %s lists Home and leaves out the place it is in now', (_, target, expected) => {
  const { container } = render(<ImageView image={moving('anywhere', { 'placement.target': target })} />)
  const { places } = openPlaces(container)
  // Home is shelf's members, so that host may be listed as Home only; it isn't counted twice here.
  expect(places.filter(p => p !== 'shelf/members').sort()).toEqual(expected)
  expect(places).not.toContain(target)
})

test('D2 a capsule with no compiled home has no Home entry', () => {
  const image = moving('anywhere', { 'placement.target': 'dest/children' })
  delete image.capsules.crate.home
  const { container } = render(<ImageView image={image} />)
  expect(openPlaces(container).places).not.toContain('home')
})

test('D2 "only" lists exactly the move_to entries that name an accepting place, in their order, with no error', () => {
  const move_to = ['dest/children', 'gone/children', 'grid/toolbar', 'full/tabs', 'inner/members', 'crate/members',
    'home', 'float', 'not a place', 'app/contents', 'dest/nohost']
  const { container } = render(<ImageView image={moving('only', { 'placement.move_to': move_to })} />)
  expect(openPlaces(container).places).toEqual(['dest/children', 'float', 'app/contents'])
  expect(within(container.querySelector<HTMLElement>('[data-capsule-id="crate"]')!).queryByRole('alert')).toBeNull()
})

test('D2 each host entry names its capsule\'s title and its host\'s label', () => {
  const { container } = render(<ImageView image={moving('only', { 'placement.move_to': ['dest/children', 'float'] })} />)
  // Ticket 2287's Back is the list's first entry, so the places start after it.
  const names = items(openPlaces(container).list).filter(item => item.dataset.index !== '-1').map(name)
  expect(names[0]).toMatch(/Destination/); expect(names[0]).toMatch(/Children/)
  expect(names[1]).toMatch(/^Floating over/)
})

test('D2 CAS\'s text and the committed image carry the Home and Float words', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../packages/cas/frame/text.en-GB.json', 'utf8')) as { entries: Record<string, string> }
  for (const key of [HOME, FLOAT]) {
    expect(source.entries[key], `${key} in packages/cas/frame/text.en-GB.json`).toMatch(/\S/)
    expect((cas as unknown as AppImage).text['en-GB'][key]?.text, `${key} in cas-image.json`).toBe(source.entries[key])
  }
})

// ---------- Done 3: choosing a place ----------
test('D3 without a store, choosing a place moves the capsule there for the session, closes the menu and keeps focus on it', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
  const { container } = render(<ImageView image={moving('anywhere')} />)
  choose(openPlaces(container).list, 'dest/children')
  expect(where(container, 'crate')).toBe('dest')
  expect(menus()).toEqual([])
  await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-capsule-id="crate"]')))
  expect(within(container.querySelector<HTMLElement>('[data-capsule-id="crate"]')!).queryByRole('alert')).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

async function withStore(overrides: Partial<FakeStore> = {}) {
  const image = moving('anywhere')
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source: FakeStore = { image, values: [], ...overrides }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(view.container.querySelector('[data-capsule-id="crate"]')).not.toBeNull())
  await waitFor(() => expect(live.connections.some(c => c.queries.length > 0)).toBe(true))
  return { ...view, fake, source }
}

test('D3 with a store, choosing saves placement.target once as the person\'s value and the live update draws it there', async () => {
  const { container, fake, source } = await withStore()
  const documentBefore = window.document, connection = live.connections[0]
  choose(openPlaces(container).list, 'dest/children')
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const change = fake.changeSets()[0] as Record<string, unknown>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE }, check_only: false,
    put: [], delete: [], state: [], base_world_revision: 3 })
  expect(change.reset ?? []).toEqual([])
  expect(change.set).toEqual([{ replaces_revision: null, value: { schema: 'capsuleer/setting-value@1', capsule: 'crate',
    setting: 'placement.target', scope: 'personal', person: PROFILE, value: 'dest/children', revision: 1,
    changed_ms: expect.any(Number), changed_by: PROFILE } }])
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(where(container, 'crate')).toBe('dest'))
  expect(screen.queryAllByRole('alert')).toEqual([])
  expect(window.document).toBe(documentBefore)
  expect(live.connections).toEqual([connection])
  expect(source.values?.map(v => [v.capsule, v.setting, v.scope, v.value])).toEqual([['crate', 'placement.target', 'personal', 'dest/children']])
  await new Promise(resolve => setTimeout(resolve, 100))
  expect(fake.changeSets(), 'saved once').toHaveLength(1)
})

test('D3 a refused save leaves the capsule where it was and shows the store\'s reason on it', async () => {
  const { container, fake, source } = await withStore({ reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_WORLD_REVISION', path: 'settings', message: 'Another window moved things.' }] }) } } })
  choose(openPlaces(container).list, 'dest/children')
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const crate = () => container.querySelector<HTMLElement>('[data-capsule-id="crate"]')!
  await waitFor(() => expect(within(crate()).getByRole('alert')).toHaveTextContent('Another window moved things.'))
  expect(where(container, 'crate')).toBe('shelf')
  expect(source.values).toEqual([])
  expect(within(container.querySelector<HTMLElement>('[data-capsule-id="dest"]')!).queryByRole('alert')).toBeNull()
})

// ---------- Implement-stage edges (ticket 2019, round 1): additions only, the spec's cases above are unchanged ----------
test('Edge: without a store, Float floats the capsule for the session, and the next list offers Home but not Float', async () => {
  const { container } = render(<ImageView image={moving('anywhere')} />)
  choose(openPlaces(container).list, 'float')
  expect(container.querySelector('[data-capsule-id="crate"]')).toHaveAttribute('data-floating', 'true')
  await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-capsule-id="crate"]')))
  const { places } = openPlaces(container)
  expect(places).toContain('home'); expect(places).not.toContain('float')
})

// Goal 6: a move_to that isn't a list doesn't fit the setting, so it is ignored before anything reads it and the capsule
// says so once (src/store.ts fittedImage); Move is still disabled.
test('Edge: "only" entries naming inherited names, nothing usable or no list at all leave Move disabled; a move_to that is not a list says so once', () => {
  for (const [move_to, alerts] of [[['constructor/children', 'toString/members', '__proto__/children', 'home'], []],
    ['dest/children', ['placement.move_to: the compiled own value is ignored: value: expected a list, got "dest/children".']], [[], []]] as const) {
    const { container, unmount } = render(<ImageView image={moving('only', { 'placement.move_to': move_to })} />)
    fireEvent.contextMenu(container.querySelector('[data-capsule-id="crate"]')!, { button: 2, clientX: 40, clientY: 30 })
    expect(moveItem().getAttribute('aria-disabled')).toBe('true')
    expect(screen.queryAllByRole('alert').map(alert => alert.textContent)).toEqual(alerts)
    unmount()
  }
})

test('Edge: an unreachable store leaves the capsule where it was and says so on it', async () => {
  const { container, fake } = await withStore({ unreachableWrites: true })
  choose(openPlaces(container).list, 'dest/children')
  await waitFor(() => expect(within(container.querySelector<HTMLElement>('[data-capsule-id="crate"]')!).getByRole('alert'))
    .toHaveTextContent(/not saved.*Cannot reach the store/))
  expect(where(container, 'crate')).toBe('shelf')
  expect(fake.changeSets(), 'one attempt, which never reached the store').toHaveLength(1)
})

// Round 2: Home is an alias for its host, so every host eligibility check applies to it too.
test.each(['anywhere', 'only'])('D2 %s: Home cannot cycle after its parent moves inside the capsule (task-2033-finding-1)', moves => {
  const image = moving(moves, { 'placement.move_to': ['dest/children', 'home', 'shelf/members', 'float', 'app/contents'] })
  own(image.capsules.shelf, 'placement.moves', 'anywhere')
  const { container } = render(<ImageView image={image} />)
  choose(openPlaces(container).list, 'dest/children')
  expect(where(container, 'crate')).toBe('dest')
  fireEvent.contextMenu(container.querySelector('[data-capsule-id="shelf"]')!, { button: 2, clientX: 40, clientY: 30 })
  fireEvent.click(moveItem())
  choose(menus().at(-1)!, 'crate/members')
  expect(where(container, 'shelf')).toBe('crate')
  const { list, places } = openPlaces(container)
  expect(places, 'Home must not put crate inside its own child shelf').not.toContain('home')
  expect(places).not.toContain('shelf/members')
  expect(places, 'Float retains its compiled home as its DOM parent').not.toContain('float')
  choose(list, 'app/contents')
  expect(where(container, 'crate')).toBe('app')
  expect(where(container, 'shelf')).toBe('crate')
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test.each(['anywhere', 'only'])('D2 %s: Home and its explicit host share existence, accepts and capacity checks', moves => {
  for (const [parent, host] of [['gone', 'members'], ['shelf', 'gone'], ['grid', 'toolbar'], ['full', 'tabs']]) {
    const image = moving(moves, { 'placement.target': 'dest/children',
      'placement.move_to': ['home', `${parent}/${host}`, 'float'] })
    image.capsules.crate.home = { capsule: parent, revision: 1, host }
    const targets = placesFor(image, 'crate', 'en-GB', new Set(Object.keys(image.capsules)))!.map(place => place.target)
    expect(targets, `Home at ${parent}/${host} must be eligible`).not.toContain('home')
    expect(targets).not.toContain(`${parent}/${host}`)
    // Round 3: Float needs its retained home to exist too, or the capsule would disappear.
    expect(targets.includes('float')).toBe(parent !== 'gone' && host !== 'gone')
  }
})

// Round 3: the Place-in list must be both writable and reachable from the current app.
test.each(['policy lock', 'personal lock', 'override', 'no personal layer', 'closed scope', 'off'])
('D1 Move is unavailable when placement.target has %s, with its read-only reason', kind => {
  const image = moving('anywhere'), crate = image.capsules.crate
  const entry = structuredClone(settingEntry(image, crate, 'placement.target')!)
  crate.settings['placement.target'] = entry
  if (kind === 'policy lock') entry.policy = 'locked'
  if (kind === 'personal lock') Object.assign(entry.layers!.personal, { closed: 'locked' })
  if (kind === 'override') entry.layers!.global_override = { value: 'home' }
  if (kind === 'no personal layer') delete entry.layers!.personal
  if (kind === 'closed scope') Object.assign(entry.layers!.personal, { closed: 'scope' })
  if (kind === 'off') entry.policy = 'off'
  const { container } = render(<ImageView image={image} />)
  fireEvent.contextMenu(container.querySelector('[data-capsule-id="crate"]')!, { button: 2 })
  const move = moveItem()
  expect(move).toHaveAttribute('aria-disabled', 'true')
  expect(move).toHaveTextContent(kind.includes('lock') ? 'Locked by its type'
    : kind === 'override' ? 'Pinned by a global override' : "Can't take a personal value")
  fireEvent.click(move); act(() => move.focus()); press('Enter'); press('ArrowRight')
  expect(menus()).toHaveLength(1)
  expect(where(container, 'crate')).toBe('shelf')
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test.each(['anywhere', 'only'])('D2 %s leaves out accepting hosts outside the drawn app, hidden capsules and their children', moves => {
  const image = moving(moves, { 'placement.move_to': ['ghost/children', 'dest/children', 'hidden/members',
    'nested/children', 'other-app/contents', 'float', 'app/contents'] })
  image.capsules.ghost = capsule('ghost', 'frame', '')
  image.capsules.hidden = own(capsule('hidden', 'group'), 'placement.shown', false)
  image.capsules.nested = capsule('nested', 'frame', 'hidden', 'members')
  image.capsules['other-app'] = capsule('other-app', 'app', '')
  const { container } = render(<ImageView image={image} />)
  for (const id of ['ghost', 'hidden', 'nested', 'other-app']) expect(container.querySelector(`[data-capsule-id="${id}"]`)).toBeNull()
  const { places } = openPlaces(container)
  expect(places).toEqual(moves === 'only' ? ['dest/children', 'float', 'app/contents'] : ['float', 'app/contents', 'dest/children'])
})

test('D2 Home and Float cannot return a capsule to its undrawn retained parent', () => {
  const image = moving('anywhere', { 'placement.target': 'dest/children' })
  own(image.capsules.shelf, 'placement.shown', false)
  const { container } = render(<ImageView image={image} />)
  expect(where(container, 'crate')).toBe('dest')
  const { places } = openPlaces(container)
  expect(places).not.toContain('home'); expect(places).not.toContain('float')
  expect(places).toContain('app/contents')
})
