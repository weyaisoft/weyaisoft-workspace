// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// Ticket 1981: vanished places return home silently, preserving order and the desired target for later revisions.
// Expected red: D1 reports an error/order zero; D2 fallback masks a stale home; D3 disappearance reports an error.
// Malformed targets and explicit-home revision errors are preservation guards and already pass.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { type AppImage, type Capsule } from './image'
import { schemaDigests } from './schema-digest'
import demo from '../demo-image.json'
import { fakeStore, stored, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import { setFixed } from './fixtures/compiled'

// Exercise 1741's real loader/subscription path; replace only the generated transport boundary.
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

function capsule(id: string, renderer = 'text', parent = 'home', host = 'members'): Capsule {
  return { declaration: { id, revision: 1, type: { id: renderer === 'frame' ? 'panel' : renderer, version: 1 } },
    renderer, ports: [], settings: {}, text: { title_key: `${id}.title` },
    ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function own(c: Capsule, key: string, value: unknown) {
  setFixed(c, key, value); return c
}
function fixture(target: unknown = 'removed/children'): AppImage {
  const entries = [capsule('app', 'app', ''), capsule('home', 'group', 'app', 'contents'),
    capsule('destination', 'frame', 'app', 'contents'),
    own(capsule('before'), 'placement.order', 2),
    own(own(capsule('lost'), 'placement.target', target), 'placement.order', 5),
    own(capsule('z-tie'), 'placement.order', 5), own(capsule('after'), 'placement.order', 9)]
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    theme: demo.theme as AppImage['theme'], capsules: Object.fromEntries(entries.map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries(entries.map(c => [c.text.title_key, { text: `Title ${c.declaration.id}` }])) } }
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const children = (container: HTMLElement, id: string) => [...at(container, id).querySelectorAll('[data-capsule-id]')]
  .map(c => c.getAttribute('data-capsule-id'))
const targets = ['removed/children', 'destination/removed-host']
async function loadableFixture() {
  const image = fixture('home')
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  // Error-preservation cases intentionally exercise React's contained boundary.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
})

test.each(targets)('D1 %s draws normal content at home without an error and remains focusable', target => {
  const image = fixture(target), before = structuredClone(image)
  const { container } = render(<ImageView image={image} />)
  const lost = at(container, 'lost')
  expect(at(container, 'home')).toContainElement(lost)
  expect(within(lost).queryByRole('alert')).toBeNull()
  expect(within(lost).getByText('Title lost')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(lost.tabIndex).toBe(0)
  lost.focus(); expect(document.activeElement).toBe(lost)
  expect(image).toEqual(before) // Fallback must not rewrite the saved target to "home".
})

test.each(targets)('D1 %s keeps placement order and capsule-id ties at home', target => {
  const { container } = render(<ImageView image={fixture(target)} />)
  expect(children(container, 'home')).toEqual(['before', 'lost', 'z-tie', 'after'])
})

// Round 2 (review finding task-1995-finding-1): a target naming an inherited object property is a capsule that isn't
// loaded, so it returns home silently too, rather than reading Object.prototype as a capsule.
test.each(['constructor/children', 'toString/members', '__proto__/children', 'hasOwnProperty/contents', 'valueOf/main'])(
  'D1 inherited-name target %s is not a loaded capsule: draws at home in order without an error', target => {
    const image = fixture(target), before = structuredClone(image)
    const { container } = render(<ImageView image={image} />)
    const lost = at(container, 'lost')
    expect(at(container, 'home')).toContainElement(lost)
    expect(within(lost).getByText('Title lost')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(children(container, 'home')).toEqual(['before', 'lost', 'z-tie', 'after'])
    expect(image).toEqual(before)
  })

test('D2 an explicit home that names an inherited property is an unknown capsule, not a TypeError', () => {
  const image = fixture('home'), lost = image.capsules.lost
  setFixed(lost, 'placement.target', 'constructor/children')
  lost.home = { capsule: 'constructor', revision: 1, host: 'children' }
  // Nowhere to draw it: it isn't drawn, and (goal 6) its placement error shows once on the app root, naming it, as any
  // capsule's does whose home is missing; the rest of the app draws.
  const { container } = render(<ImageView image={image} />)
  expect(at(container, 'lost')).toBeNull()
  expect(screen.getAllByRole('alert').map(alert => [alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'), alert.textContent]))
    .toEqual([['app', 'lost: Placement names an unknown capsule or host.']])
  expect(children(container, 'home')).toEqual(['before', 'z-tie', 'after'])
})

test.each(['', 'destination', '/children', 'destination/', 'destination/children/extra'])(
  'D2 malformed target %j remains a contained error', target => {
    const { container } = render(<ImageView image={fixture(target)} />)
    expect(within(at(container, 'lost')).getByRole('alert')).toHaveTextContent('Placement target must be home, float or capsule-id/host.')
    expect(within(at(container, 'before')).getByText('Title before')).toBeVisible()
    expect(within(at(container, 'after')).getByText('Title after')).toBeVisible()
  })
// Goal 6: a target that isn't text doesn't fit the setting, so it is ignored before anything reads it (src/store.ts
// fittedImage): the capsule draws at home and says so once.
test.each([42, null])(
  'D2 a target of the wrong type %j is ignored with a contained error', target => {
    const { container } = render(<ImageView image={fixture(target)} />)
    expect(within(at(container, 'lost')).getByRole('alert'))
      .toHaveTextContent(`placement.target: the compiled own value is ignored: value: expected text, got ${JSON.stringify(target)}.`)
    expect(children(container, 'home')).toContain('lost')
    expect(within(at(container, 'after')).getByText('Title after')).toBeVisible()
  })

test('D2 an explicit home with the wrong revision is still a contained error', () => {
  const image = fixture('home'); image.capsules.lost.home!.revision = 99
  const { container } = render(<ImageView image={image} />)
  expect(within(at(container, 'lost')).getByRole('alert')).toHaveTextContent('The compiled home revision does not match its capsule.')
  expect(within(at(container, 'before')).getByText('Title before')).toBeVisible()
})

test.each(targets)('D2 fallback from %s must not hide a home revision mismatch', target => {
  const image = fixture(target); image.capsules.lost.home!.revision = 99
  const { container } = render(<ImageView image={image} />)
  expect(within(at(container, 'lost')).getByRole('alert')).toHaveTextContent('The compiled home revision does not match its capsule.')
})

test.each(['capsule', 'host'])('D3 a returning %s is used on the next loaded image and can disappear again', kind => {
  const missing = fixture(kind === 'capsule' ? 'removed/children' : 'destination/members')
  const restored = structuredClone(missing)
  if (kind === 'capsule') {
    restored.capsules.removed = capsule('removed', 'frame', 'app', 'contents')
    restored.text['en-GB']['removed.title'] = { text: 'Title removed' }
  } else {
    restored.capsules.destination.renderer = 'group'
    restored.capsules.destination.declaration.type.id = 'group'
    restored.capsules.destination.declaration.revision = 2
  }
  const view = render(<ImageView image={missing} />)
  expect(at(view.container, 'home')).toContainElement(at(view.container, 'lost'))
  view.rerender(<ImageView image={restored} />)
  expect(at(view.container, kind === 'capsule' ? 'removed' : 'destination')).toContainElement(at(view.container, 'lost'))
  expect(children(view.container, 'home')).toEqual(['before', 'z-tie', 'after'])
  expect(screen.queryByRole('alert')).toBeNull()
  view.rerender(<ImageView image={structuredClone(missing)} />)
  expect(at(view.container, 'home')).toContainElement(at(view.container, 'lost'))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(children(view.container, 'home')).toEqual(['before', 'lost', 'z-tie', 'after'])
})

test('D3 a personal stored target follows removal and return through live world revisions without writes or reload', async () => {
  const value = stored('lost', 'placement.target', 'personal', 'destination/children', { revision: 7 })
  const source: FakeStore = { image: await loadableFixture(), values: [value] }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const { container } = render(<App />)
  await waitFor(() => expect(at(container, 'destination')).toContainElement(at(container, 'lost')))
  await waitFor(() => expect(live.connections.some(c => c.queries.length > 0)).toBe(true))
  const connection = live.connections[0], documentBefore = window.document
  const missing = await loadableFixture(); delete missing.capsules.destination
  source.image = missing; fake.world.revision = 4
  act(() => live.publish(4n, 4n))
  await waitFor(() => expect(at(container, 'destination')).toBeNull())
  expect(at(container, 'home')).toContainElement(at(container, 'lost'))
  // Record the intermediate state so the same test also exercises the returning place on the red base.
  const whileMissing = { alerts: screen.queryAllByRole('alert').map(e => e.textContent), order: children(container, 'home') }
  source.image = await loadableFixture(); fake.world.revision = 5
  act(() => live.publish(5n, 5n))
  await waitFor(() => expect(at(container, 'destination')).toContainElement(at(container, 'lost')))
  expect(within(at(container, 'lost')).getByText('Title lost')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(window.document).toBe(documentBefore)
  expect(live.connections).toEqual([connection])
  expect(fake.changeSets()).toEqual([])
  expect(source.values).toEqual([value])
  expect(whileMissing).toEqual({ alerts: [], order: ['before', 'lost', 'z-tie', 'after'] })
})
