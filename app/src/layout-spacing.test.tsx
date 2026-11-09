// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// Ticket 2159 spec: a host spaces its children by its resolved layout.child_gap, and a capsule's layout.gap_before,
// layout.gap_after and layout.padding change the space around and inside it inside its host. The contract these tests
// read, through ImageView and App as a person meets them:
// - The drawn spacing is what the app puts on the drawn elements, as it does for a bar's layout.thickness and the
//   floating geometry: the host element (.capsule-host) declares its gap inline in px, and a capsule's own element
//   ([data-capsule-id]) declares the space before and after it as an inline margin-block-start / margin-block-end
//   (margin-top / margin-bottom are read too) and its inner padding inline. jsdom has no layout, so each case reads
//   those declarations and checks the space they add up to: the host's gap plus the facing sides' margins. The browser
//   test, layout-spacing-browser.test.mjs, measures the drawn boxes and computed padding in a real browser.
// - layout.child_gap resolves from the catalogue's default (16) or any layer; it spaces the children at every width,
//   replacing the theme's --theme-pad. A capsule's gap_before / gap_after, when not -1, replace child_gap on that side
//   of it; -1 (the default) keeps child_gap there. layout.padding, when not -1, sets the capsule's inner padding; -1
//   declares nothing, so style.css's var(--theme-pad) and its two-thirds rule under 700 px still draw. Each case sets
//   at most one side of a boundary and measures the space between two neighbouring children, as the ticket's "replacing
//   child_gap on that side" leaves both-set tie-breaking, and the space before a host's first child, out.
// - Shared and personal values saved through the store draw the same way; a value outside 0-200 or not an integer is
//   refused as other settings are, its reason shows on the capsule that names it, and the drawn spacing keeps the next
//   layer's value. A live update redraws the spacing with no reload and saves nothing.
// Expected red on the base commit: the app reads none of the four settings, so no drawn element declares a gap, margin
// or padding from them - every drawn space reads NaN (no host gap) and every padding reads ''. The -1 padding guard
// passes (nothing is declared then either) and the refusal's own message comes from the store layer, which is why each
// refusal case also checks that the next layer's spacing still draws.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { AppImage, Capsule } from './image'
import { schemaDigests } from './schema-digest'
import { setFixed } from './fixtures/compiled'
import { live } from './fixtures/live-connection'
import { fakeStore, stored, storeQuery, type FakeStore, type ValueDocument } from './fixtures/store'
import demo from '../demo-image.json'

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false, has: () => false, draw() {},
  isOpen: () => false, setOpen() {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false,
  hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(console, 'error').mockImplementation(() => {}) // a fixture is not the whole catalogue
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
})

const TITLES: Record<string, string> = { app: 'Workspace', dest: 'Destination', one: 'One', two: 'Two', three: 'Three' }
const CHILD_GAP = 'layout.child_gap', GAP_BEFORE = 'layout.gap_before', GAP_AFTER = 'layout.gap_after', PADDING = 'layout.padding'
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const host = (container: HTMLElement, name = 'children') => container.querySelector<HTMLElement>(`.capsule-host[data-host="${name}"]`)!
const number = (raw: string | undefined): number => raw && raw.trim() !== '' ? Number.parseFloat(raw) : NaN
// The host's own inline gap, or the custom property it draws from. rowGap/columnGap are read too, in case the app
// declares one axis.
const gapOf = (element: HTMLElement) => {
  const style = element.style
  return number(style.gap || style.rowGap || style.columnGap || style.getPropertyValue('--child-gap'))
}
// A capsule's inline space on one side, or the custom property it draws from; a side the app declares nothing for
// reads 0.
const side = (element: HTMLElement, which: 'start' | 'end') => {
  const style = element.style
  const raw = which === 'start'
    ? style.marginBlockStart || style.marginTop || style.getPropertyValue('--gap-before')
    : style.marginBlockEnd || style.marginBottom || style.getPropertyValue('--gap-after')
  return raw && raw.trim() !== '' ? Number.parseFloat(raw) || 0 : 0
}
const before = (element: HTMLElement) => side(element, 'start')
const after = (element: HTMLElement) => side(element, 'end')
// The space two neighbouring children draw between them inside their host.
const space = (container: HTMLElement, above: string, below: string) =>
  gapOf(host(container)) + after(at(container, above)) + before(at(container, below))
const paddingOf = (element: HTMLElement) => element.style.padding || element.style.paddingTop ||
  element.style.getPropertyValue('--capsule-padding') || ''
const alertsOn = (element: HTMLElement) => [...element.querySelectorAll('[role="alert"]')].map(alert => alert.textContent ?? '')

function capsule(id: string, renderer = 'text', parent = 'app', hostName = 'contents'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {},
    ...(parent ? { home: { capsule: parent, revision: 1, host: hostName } } : {}) }
}
// The workspace: dest is a panel inside the app's contents, with three text children in its children host, drawn in the
// order one, two, three. The order is the placement.order own layer, as a compiled image carries it.
function fixture(change?: (capsules: Record<string, Capsule>) => void): AppImage {
  const entries = [capsule('app', 'app', ''), capsule('dest', 'frame'), capsule('one', 'text', 'dest', 'children'),
    capsule('two', 'text', 'dest', 'children'), capsule('three', 'text', 'dest', 'children')]
  for (const [order, id] of ['one', 'two', 'three'].entries())
    entries.find(c => c.declaration.id === id)!.settings['placement.order'] = { policy: 'on', layers: { own: { value: order } } }
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  change?.(capsules)
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against as AppImage['built_against'],
    theme: demo.theme as AppImage['theme'], capsules,
    text: { 'en-GB': Object.fromEntries(entries.map(c => [c.text.title_key, { text: TITLES[c.declaration.id] }])) } }
}
// The app against the fake store, with the image's schema digest stamped as a compiled image has it.
async function withStore(image: AppImage, values: ValueDocument[] = []) {
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source: FakeStore = { image, values }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(at(view.container, 'dest')).not.toBeNull())
  await waitFor(() => expect(live.connections.some(connection => connection.queries.length > 0)).toBe(true))
  return { ...view, fake, source }
}

// ---------- Done 1: a host spaces its children by layout.child_gap ----------
test.each([[undefined, 16], [0, 0], [24, 24], [200, 200]] as const)(
  'D1 child_gap %s spaces the host\'s children by %s px', (value, expected) => {
    const image = fixture(capsules => { if (value !== undefined) setFixed(capsules.dest, CHILD_GAP, value) })
    const { container } = render(<ImageView image={image} />)
    expect(space(container, 'one', 'two'), 'the space between the first two children').toBe(expected)
    expect(space(container, 'two', 'three'), 'the space between the next two').toBe(expected)
  })
test('D1 and D4 child_gap draws the same at 1440 and 375 px, not the narrow theme rule', () => {
  const image = fixture(capsules => setFixed(capsules.dest, CHILD_GAP, 24))
  for (const width of [1440, 375]) {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
    const view = render(<ImageView image={image} />)
    expect(space(view.container, 'one', 'two'), `${width} px`).toBe(24)
    expect(space(view.container, 'two', 'three'), `${width} px`).toBe(24)
    view.unmount()
  }
})

// ---------- Done 2: gap_before, gap_after and padding, set and -1 ----------
test.each([[0, 0], [8, 8], [40, 40], [200, 200]] as const)(
  'D2 gap_before %s spaces only that side of the capsule by %s px', (value, expected) => {
    const image = fixture(capsules => setFixed(capsules.two, GAP_BEFORE, value))
    const { container } = render(<ImageView image={image} />)
    expect(space(container, 'one', 'two'), 'the space before the capsule').toBe(expected)
    expect(space(container, 'two', 'three'), 'the capsule\'s other side keeps child_gap').toBe(16)
  })
test('D2 gap_before -1 keeps child_gap and declares no margin', () => {
  const image = fixture(capsules => setFixed(capsules.two, GAP_BEFORE, -1))
  const { container } = render(<ImageView image={image} />)
  expect(space(container, 'one', 'two')).toBe(16)
  expect(before(at(container, 'two')), 'a from-place side declares nothing').toBe(0)
})
test.each([[0, 0], [24, 24], [40, 40], [200, 200]] as const)(
  'D2 gap_after %s spaces only that side of the capsule by %s px', (value, expected) => {
    const image = fixture(capsules => setFixed(capsules.one, GAP_AFTER, value))
    const { container } = render(<ImageView image={image} />)
    expect(space(container, 'one', 'two'), 'the space after the capsule').toBe(expected)
    expect(before(at(container, 'two')), 'the following capsule\'s own side stays from place').toBe(0)
  })
test('D2 gap_after -1 keeps child_gap and declares no margin', () => {
  const image = fixture(capsules => setFixed(capsules.one, GAP_AFTER, -1))
  const { container } = render(<ImageView image={image} />)
  expect(space(container, 'one', 'two')).toBe(16)
  expect(after(at(container, 'one'))).toBe(0)
})
test.each([[0, '0px'], [4, '4px'], [200, '200px']] as const)(
  'D2 padding %s px sets the capsule\'s inner padding', (value, expected) => {
    const image = fixture(capsules => setFixed(capsules.one, PADDING, value))
    const { container } = render(<ImageView image={image} />)
    expect(paddingOf(at(container, 'one'))).toBe(expected)
    expect(paddingOf(at(container, 'two')), 'an unset padding keeps today\'s theme padding').toBe('')
  })
test('D2 padding -1 keeps today\'s padding and declares none', () => {
  const image = fixture(capsules => setFixed(capsules.one, PADDING, -1))
  const { container } = render(<ImageView image={image} />)
  expect(paddingOf(at(container, 'one')), 'the theme padding, with its narrow rule, still draws').toBe('')
})
test('Edge: a capsule outside a host draws no gap margins, though its padding still applies', () => {
  const image = fixture(capsules => {
    setFixed(capsules.app, GAP_BEFORE, 40); setFixed(capsules.app, GAP_AFTER, 40); setFixed(capsules.app, PADDING, 8)
  })
  const { container } = render(<ImageView image={image} />)
  expect(before(at(container, 'app')), 'the app root has no host to space it within').toBe(0)
  expect(after(at(container, 'app'))).toBe(0)
  expect(paddingOf(at(container, 'app'))).toBe('8px')
})

// ---------- Done 3: stored values, and a refused value keeping the next layer ----------
test('D3 a shared child_gap and a personal padding saved through the store are drawn', async () => {
  const { container } = await withStore(fixture(), [stored('dest', CHILD_GAP, 'shared', 30),
    stored('one', PADDING, 'personal', 4)])
  await waitFor(() => expect(space(container, 'one', 'two')).toBe(30))
  expect(paddingOf(at(container, 'one'))).toBe('4px')
  expect(alertsOn(at(container, 'dest'))).toEqual([])
  expect(alertsOn(at(container, 'one'))).toEqual([])
})
test('D3 a stored personal gap_before and gap_after replace child_gap on their sides', async () => {
  const { container } = await withStore(fixture(), [stored('two', GAP_BEFORE, 'personal', 40),
    stored('two', GAP_AFTER, 'personal', 4)])
  await waitFor(() => expect(space(container, 'one', 'two')).toBe(40))
  expect(space(container, 'two', 'three')).toBe(4)
})
test.each([
  ['a personal value over 200', 'personal', 250, 'outside 0..200 px'],
  ['a shared value below 0', 'shared', -5, 'outside 0..200 px'],
  ['a personal value that is not a whole number', 'personal', 12.5, 'expected a whole number'],
] as const)('D3 %s is refused on its capsule and the drawn spacing keeps the next layer', async (_, scope, value, why) => {
  const image = fixture(capsules => setFixed(capsules.dest, CHILD_GAP, 24))
  const { container } = await withStore(image, [stored('dest', CHILD_GAP, scope, value)])
  let refused: HTMLElement | undefined
  await waitFor(() => {
    refused = [...at(container, 'dest').querySelectorAll<HTMLElement>('[role="alert"]')]
      .find(alert => (alert.textContent ?? '').includes(CHILD_GAP))
    expect(refused).toBeDefined()
  })
  expect(refused!.textContent).toContain(why)
  expect(refused!.closest('[data-capsule-id]'), 'the reason shows on the capsule the setting names').toBe(at(container, 'dest'))
  expect(space(container, 'one', 'two'), 'the own value still draws').toBe(24)
})
test('D3 a stored padding outside 0..200 is refused and the own padding still draws', async () => {
  const image = fixture(capsules => setFixed(capsules.one, PADDING, 2))
  const { container } = await withStore(image, [stored('one', PADDING, 'personal', 201)])
  await waitFor(() => expect(alertsOn(at(container, 'one')).some(text => text.includes(PADDING))).toBe(true))
  expect(alertsOn(at(container, 'one')).join('\n')).toContain('outside 0..200 px')
  expect(paddingOf(at(container, 'one')), 'the own value still draws').toBe('2px')
})

// ---------- Done 3 and 4: a live update redraws the spacing, with no reload ----------
test('D4 a live update redraws child_gap, gap_before and padding without a reload and saves nothing', async () => {
  const { container, fake } = await withStore(fixture())
  const page = document.documentElement
  expect(space(container, 'one', 'two')).toBe(16)
  expect(paddingOf(at(container, 'one'))).toBe('')
  fake.writeValue(stored('dest', CHILD_GAP, 'personal', 40))
  fake.writeValue(stored('two', GAP_BEFORE, 'personal', 32))
  fake.writeValue(stored('one', PADDING, 'personal', 6))
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(space(container, 'one', 'two')).toBe(32))
  expect(space(container, 'two', 'three'), 'the side two does not set keeps the new child_gap').toBe(40)
  expect(paddingOf(at(container, 'one'))).toBe('6px')
  expect(document.documentElement, 'the page does not reload').toBe(page)
  expect(fake.changeSets(), 'a live update writes nothing').toEqual([])
  expect(alertsOn(at(container, 'dest'))).toEqual([])
})
test('D4 a live update that turns a set side back to -1 restores child_gap', async () => {
  const { container, fake } = await withStore(fixture(), [stored('two', GAP_BEFORE, 'personal', 40)])
  await waitFor(() => expect(space(container, 'one', 'two')).toBe(40))
  fake.writeValue(stored('two', GAP_BEFORE, 'personal', -1, { revision: 2 }))
  await act(async () => live.publish(BigInt(fake.world.revision), BigInt(fake.world.revision)))
  await waitFor(() => expect(space(container, 'one', 'two')).toBe(16))
  expect(alertsOn(at(container, 'two'))).toEqual([])
})

// Implement edges: two facing requests share one boundary; absent and floating siblings do not consume a place.
test.each([[8, 40], [40, 8], [0, 0]])('Edge: facing gap_after %s and gap_before %s use the larger request', (a, b) => {
  const image = fixture(capsules => {
    setFixed(capsules.dest, CHILD_GAP, 24)
    setFixed(capsules.one, GAP_AFTER, a); setFixed(capsules.two, GAP_BEFORE, b)
  })
  const { container } = render(<ImageView image={image} />)
  expect(space(container, 'one', 'two')).toBe(Math.max(a, b))
  expect(space(container, 'two', 'three')).toBe(24)
})
test.each(['hidden', 'floating'])('Edge: a %s middle capsule contributes no gap to its former neighbours', kind => {
  const image = fixture(capsules => {
    setFixed(capsules.one, GAP_AFTER, 40); setFixed(capsules.three, GAP_BEFORE, 8)
    setFixed(capsules.two, GAP_BEFORE, 200); setFixed(capsules.two, GAP_AFTER, 200)
    setFixed(capsules.two, kind === 'hidden' ? 'placement.shown' : 'placement.target', kind === 'hidden' ? false : 'float')
  })
  const { container } = render(<ImageView image={image} />)
  expect(space(container, 'one', 'three')).toBe(40)
})
test('Edge: first and last explicit sides leave space inside the host, not outside its root', () => {
  const image = fixture(capsules => { setFixed(capsules.one, GAP_BEFORE, 8); setFixed(capsules.three, GAP_AFTER, 12) })
  const { container } = render(<ImageView image={image} />)
  expect(before(at(container, 'one'))).toBe(8); expect(after(at(container, 'three'))).toBe(12)
})
