// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
// trace: BRN-0026 TST-0011 TST-0020
// trace: REQ-0033 IMP-0019
// trace: BRN-0017 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0028 IMP-0014 TST-0012
// trace: REQ-0031 IMP-0016 TST-0015
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView, measureCapsules } from './App'
import { givenImage, numberSetting, readImage, refusedEntriesOf, rendererContracts, resolveProps, setting, type AppImage, type Capsule } from './image'
import { fittedImage } from './store'
import type { BarRuntime } from './bar-runtime'
import { renderers, type RendererView } from './renderers'
import { floatingPriorities, stackingPriority } from './stacking'
import { capsuleOpacity } from './theme'
import demo from '../demo-image.json'
import casImage from '../cas-image.json'
import synthetic from '../../capsuleer-schemas/examples/renderer-props/synthetic-contracts.json'
import defaultsCase from '../../capsuleer-schemas/examples/renderer-props/valid/sample-label-defaults.json'
import { machineStub } from './fixtures/machines'

// jsdom has Crypto but no SubtleCrypto. Use the host's real SHA-256 implementation.
beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })
function capsule(id: string, renderer = 'text', parent = 'app', host = 'contents'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer === 'logic_node' ? 'rule' : renderer === 'logic_graph' ? 'program' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {},
    ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function image(...entries: Capsule[]): AppImage {
  const root = capsule('app', 'app', '')
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against, theme: demo.theme as AppImage['theme'],
    capsules: Object.fromEntries([root, ...entries].map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries([root, ...entries].map(c => [c.text.title_key, { text: c.declaration.id === 'app' ? 'My app' : `Title ${c.declaration.id}` }])) } }
}
// Issue #659 hid the header, the bottom and right bars, the floating note and Home's text from CAS; these tests use them
// as fixtures for where errors and capsules land, so their copy of the image draws them again.
const cas = (() => {
  const image = structuredClone(casImage) as unknown as { capsules: Record<string, { settings: Record<string, { layers: { own: { value: unknown } } }> }> }
  for (const id of ['cas.header', 'cas.bar.bottom', 'cas.bar.right', 'cas.floating', 'cas.pages.home.text'])
    image.capsules[id].settings['placement.shown'].layers.own.value = true
  return image as unknown as typeof casImage
})()
function own(c: Capsule, key: string, value: unknown) { c.settings[key] = { policy: 'on', layers: { own: { value } } }; return c }
function element(container: HTMLElement, id: string): HTMLElement { return container.querySelector(`[data-capsule-id="${id}"]`)! }
function quietErrors() { return vi.spyOn(console, 'error').mockImplementation(() => {}) }

test('100% capsule opacity preserves Design opacity and an off setting ignores its layers', () => {
  const panel = own(capsule('panel', 'frame'), 'design.parts', { frame: { base: { opacity: 25 } } })
  own(panel, 'appearance.opacity', 100)
  const view = render(<ImageView image={image(panel)} />)
  expect(getComputedStyle(element(view.container, 'panel')).opacity).toBe('0.25')
  panel.settings['appearance.opacity'] = { policy: 'off', layers: { own: { value: 0 } } }
  view.rerender(<ImageView image={image(panel)} />)
  expect(getComputedStyle(element(view.container, 'panel')).opacity).toBe('0.25')
})

test('capsule opacity follows the final override layer', () => {
  const panel = own(capsule('panel', 'frame'), 'appearance.opacity', 0)
  panel.settings['appearance.opacity'].layers!.personal = { value: 25 }
  panel.settings['appearance.opacity'].layers!.global_override = { value: 50 }
  const { container } = render(<ImageView image={image(panel)} />)
  expect(getComputedStyle(element(container, 'panel')).opacity).toBe('0.5')
})

test('50% capsule opacity multiplies the outer Design opacity and leaves inner parts independent', () => {
  const panel = own(capsule('panel', 'frame'), 'design.parts', {
    frame: { base: { opacity: 25 } }, title: { base: { opacity: 50 } },
  })
  own(panel, 'appearance.opacity', 50)
  const { container } = render(<ImageView image={image(panel)} />)
  expect(getComputedStyle(element(container, 'panel')).opacity).toBe('0.125')
  expect(getComputedStyle(element(container, 'panel').querySelector('[data-part="title"]')!).opacity).toBe('0.5')
})

test('the emitted demo renders its app and placed descendants without errors or invented capsules', async () => {
  const errors = vi.spyOn(console, 'error')
  const compiled = await readImage(demo)
  const { container } = render(<ImageView image={compiled} />)
  const ids = [...container.querySelectorAll('[data-capsule-id]')].map(e => e.getAttribute('data-capsule-id')!)
  expect(ids).toContain('climate.app')
  expect(ids).toContain('climate.guard')
  expect(ids.length).toBeGreaterThan(2)
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids.every(id => Object.hasOwn(compiled.capsules, id))).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(errors).not.toHaveBeenCalled()
})

test('every catalogue renderer draws through its own registry component', () => {
  const entries = Object.keys(renderers).filter(id => id !== 'app').map(id => capsule(id, id))
  // Ticket 1877: a setting field draws only with a setting to bind; without one it reports that error.
  entries.find(c => c.renderer === 'setting_field')!.family = { binding: { kind: 'setting', key: 'app/appearance.show_status_line' } }
  const fixture = image(...entries)
  fixture.text['en-GB']['setting.appearance.show_status_line.label'] = { text: 'Show status line' }
  // Ticket 2497: so are its button words.
  // Ticket 2707: and the app map's search field.
  // Ticket 2763: and its zoom's words.
  for (const [key, text] of [['cas.setting.reset', 'Reset'], ['cas.setting.reset_all', 'Reset all ({count})'], ['cas.setting.make_default', 'Make default'],
    ['cas.map.search', 'Search by name or id'], ['cas.map.zoom_in', 'Zoom in'], ['cas.map.all', 'Map'], ['cas.map.path', 'Zoom path'],
    ['cas.map.no_children', 'This capsule has no children.'], ['cas.map.in', 'In: {ports}'], ['cas.map.out', 'Out: {ports}'],
    ['cas.map.wires', 'Wires'], ['cas.map.wire', '{from} to {to}'], ['cas.map.stub_in', '{port} from outside: {end}'],
    ['cas.map.stub_out', '{port} to outside: {end}']])
    fixture.text['en-GB'][key] = { text }
  const { container } = render(<ImageView image={fixture} />)
  for (const id of Object.keys(renderers)) expect(element(container, id)?.dataset.renderer).toBe(id)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('placement moves, visibility, order and hosts determine the nested tree', () => {
  const group = capsule('group', 'group'), frame = capsule('frame', 'frame')
  const moved = own(capsule('moved', 'text', 'group', 'members'), 'placement.target', 'frame/children')
  const hidden = own(capsule('hidden'), 'placement.shown', false)
  const last = own(capsule('last', 'text', 'frame', 'children'), 'placement.order', 9)
  const { container } = render(<ImageView image={image(group, frame, moved, hidden, last, capsule('unplaced', 'text', ''))} />)
  expect(element(container, 'hidden')).toBeNull()
  expect(element(container, 'unplaced')).toBeNull()
  expect(element(container, 'group').contains(element(container, 'moved'))).toBe(false)
  expect(element(container, 'frame').contains(element(container, 'moved'))).toBe(true)
  expect([...element(container, 'frame').querySelectorAll('[data-capsule-id]')].map(e => e.getAttribute('data-capsule-id'))).toEqual(['moved', 'last'])
})

test('a page selection shows only that page, while dock siblings remain labelled compact capsules', () => {
  // capc emits the dock type's behaviour.tabs default (on) as the type_default layer.
  const dock = capsule('dock', 'dock', 'b', 'main')
  dock.settings['behaviour.tabs'] = { policy: 'on', layers: { type_default: { value: true } } }
  const fixture = image(capsule('a', 'page'), capsule('b', 'page'), dock,
    capsule('first', 'frame', 'dock', 'tabs'), capsule('second', 'frame', 'dock', 'tabs'),
    capsule('first_body', 'text', 'first', 'children'), capsule('second_body', 'text', 'second', 'children'))
  const { container } = render(<ImageView image={fixture} pageId="b" />)
  expect(element(container, 'a')).toBeNull()
  expect(element(container, 'b')).not.toBeNull()
  expect(element(container, 'first_body')).not.toBeNull()
  expect(element(container, 'second_body')).toBeNull()
  expect(element(container, 'second').dataset.form).toBe('compact')
})

test('a renderer exception stays at that capsule and its siblings still draw', () => {
  quietErrors()
  const registry = { ...renderers, text: (v: RendererView) => {
    if (v.title === 'Title broken') throw Error('Renderer failed here.')
    return <p>{v.title}</p>
  } }
  const { container } = render(<ImageView image={image(capsule('broken'), capsule('sibling'))} registry={registry} />)
  expect(within(element(container, 'broken')).getByRole('alert').textContent).toBe('Renderer failed here.')
  expect(within(element(container, 'sibling')).getByText('Title sibling')).not.toBeNull()
})

test('missing required inputs are contained and optional inputs take contract defaults', () => {
  quietErrors()
  const contract = synthetic.renderers.sample_label
  const bad = capsule('bad'), good = capsule('good')
  good.declaration.content = { props: defaultsCase.props }
  const read = vi.fn((v: RendererView) => <p>{String(v.inputs.size)}</p>)
  const { container } = render(<ImageView image={image(bad, good)} registry={{ ...renderers, text: read }}
    contracts={{ ...rendererContracts, text: contract }} />)
  expect(within(element(container, 'bad')).getByRole('alert').textContent).toContain('missing required input key')
  expect(within(element(container, 'good')).getByText('14')).not.toBeNull()
  expect(read.mock.calls[0][0].inputs).toEqual(defaultsCase.resolved)
  expect(Object.isFrozen(read.mock.calls[0][0].inputs)).toBe(true)
})

test('the contract reader refuses undeclared and mistyped inputs, with no undeclared field reads', () => {
  const forbidden = { get surprise() { throw Error('An undeclared value was read.') } }
  expect(() => resolveProps('text', rendererContracts.text, forbidden)).toThrow('unknown input surprise')
  const contract = synthetic.renderers.sample_label
  expect(resolveProps('sample_label', contract, defaultsCase.props)).toEqual(defaultsCase.resolved)
  expect(() => resolveProps('sample_label', contract, { ...defaultsCase.props, size: 73 })).toThrow('invalid input size')
  expect(() => resolveProps('sample_label', contract, null)).toThrow('must be an object')
})

test('null props are refused inside their capsule, and inherited ops use the type', () => {
  quietErrors()
  const bad = capsule('bad'); bad.declaration.content = { props: null as unknown as Record<string, unknown> }
  const variable = capsule('variable', 'logic_node'); variable.declaration.type.id = 'variable'
  const { container } = render(<ImageView image={image(bad, variable)} />)
  expect(within(element(container, 'bad')).getByRole('alert').textContent).toContain('props must be an object')
  expect(within(element(container, 'variable')).getByText('variable')).not.toBeNull()
})

test('text uses the selected locale, and a missing key errors locally without displaying the raw key', () => {
  quietErrors()
  const fixture = image(capsule('missing'), capsule('translated'))
  fixture.text.fr = { 'capsule.app.title': { text: 'Mon application' }, 'capsule.translated.title': { text: 'Traduit' } }
  const { container } = render(<ImageView image={fixture} locale="fr" />)
  expect(screen.getByText('Mon application')).not.toBeNull()
  expect(screen.getByText('Traduit')).not.toBeNull()
  expect(within(element(container, 'missing')).getByRole('alert').textContent).toBe('Missing text in fr.')
  expect(container.textContent).not.toContain('capsule.missing.title')
  expect(container.textContent).not.toContain('Title missing')
})

test('bad placement and missing compiled inputs leave siblings working', () => {
  quietErrors()
  const bad = own(capsule('bad'), 'placement.target', 'unknown/host/extra')
  const incomplete = capsule('incomplete'); delete (incomplete as Partial<Capsule>).ports
  const { container } = render(<ImageView image={image(bad, incomplete, capsule('good'))} />)
  expect(within(element(container, 'bad')).getByRole('alert').textContent).toContain('Placement target must be home, float, a dialog (about, help, rename, hide, save_layout, settings, missing, redraw, rollback, file_save, web_call) or capsule-id/host.')
  expect(within(element(container, 'incomplete')).getByRole('alert').textContent).toContain('ports have not arrived')
  expect(screen.getByText('Title good')).not.toBeNull()
})

test('box map measures current page pixels, includes errors, and cleans up removed capsules', () => {
  quietErrors()
  const fixture = image(capsule('child'))
  delete fixture.text['en-GB']['capsule.child.title']
  const view = render(<ImageView image={fixture} />)
  const child = element(view.container, 'child')
  const rect = vi.spyOn(child, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 100, height: 40 } as DOMRect)
  vi.stubGlobal('scrollX', 3); vi.stubGlobal('scrollY', 7)
  expect(window.capsuleBoxes!().find(b => b.id === 'child')).toEqual({ id: 'child', box: { x: 13, y: 27, width: 100, height: 40 },
    centre: { x: 63, y: 47 }, corners: { topLeft: { x: 13, y: 27 }, topRight: { x: 113, y: 27 }, bottomRight: { x: 113, y: 67 }, bottomLeft: { x: 13, y: 67 } } })
  rect.mockReturnValue({ left: 20, top: 30, width: 50, height: 20 } as DOMRect)
  expect(window.capsuleBoxes!().find(b => b.id === 'child')!.box.x).toBe(23)
  view.rerender(<ImageView image={image()} />)
  expect(window.capsuleBoxes!().map(b => b.id)).toEqual(['app'])
  view.unmount(); expect(window.capsuleBoxes).toBeUndefined()
})

test('a placement cycle is contained before it can draw a capsule twice', () => {
  quietErrors()
  const fixture = image(capsule('frame', 'frame'), capsule('sibling'))
  own(fixture.capsules.app, 'placement.target', 'frame/children')
  const { container } = render(<ImageView image={fixture} />)
  // Goal 6: the loop is found as placements are worked out. Only the app's own placement is wrong (it is drawn as the
  // root whatever it says), so the app alone is placed nowhere, the loop shows once on it, and the frame draws.
  expect(placed(container)).toEqual([['app', 'Placement contains a cycle: app, frame.']])
  expect(element(container, 'frame')).not.toBeNull()
  expect(screen.getByText('Title sibling')).not.toBeNull()
  expect(container.querySelectorAll('[data-capsule-id="app"]').length).toBe(1)
})

test('raw worlds and incompatible image versions are refused', async () => {
  await expect(readImage({ schema: 'capsuleer/package@1' })).rejects.toThrow('compiled app image')
  await expect(readImage({ ...demo, format_version: 2 })).rejects.toThrow('compiled app image')
  await expect(readImage({ ...demo, built_against: { ...demo.built_against, core: -1 } })).rejects.toThrow('catalogue versions differ')
})

test.each([undefined, null, '', 'not-a-digest', 'A'.repeat(64), 123])('missing or malformed schema digest %s is refused', async schema_index => {
  await expect(readImage({ ...demo, built_against: { ...demo.built_against, schema_index } })).rejects.toThrow('valid schema digest')
})

// Goal 6 (REQ-0036): a capsule entry too broken to draw is left out on its own. The rest of the image is read and
// drawn, its error shows on the capsule its compiled home names (or once on the app root when it has no such place),
// and the runtime still opens the image as given.
const LIMIT = 'climate.guard.limit'
const breaks: [string, (entry: Record<string, unknown>) => unknown][] = [
  ['a null declaration', entry => ({ ...entry, declaration: null })],
  ['no declaration', ({ declaration: _, ...entry }) => entry],
  ['a declaration with another id', entry => ({ ...entry, declaration: { ...(entry.declaration as object), id: 'climate.guard.other' } })],
]
test.each(breaks)('an entry with %s is left out on its own, its error on its home', async (_, broken) => {
  const given = structuredClone(demo) as unknown as { capsules: Record<string, unknown> }
  given.capsules[LIMIT] = broken(given.capsules[LIMIT] as Record<string, unknown>)
  const read = await readImage(given)
  expect(Object.hasOwn(read.capsules, LIMIT)).toBe(false)
  expect(Object.keys(read.capsules)).toHaveLength(Object.keys(demo.capsules).length - 1)
  expect(refusedEntriesOf(read)).toEqual([{ id: LIMIT, message: `Invalid compiled capsule entry: ${LIMIT}.`, place: 'climate.guard' }])
  expect(givenImage(read)).toBe(given)
  const { container } = render(<ImageView image={read} />)
  const alerts = [...container.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)
  expect(alerts).toEqual([`Invalid compiled capsule entry: ${LIMIT}.`])
  expect(within(element(container, 'climate.guard')).getByRole('alert').textContent).toBe(`Invalid compiled capsule entry: ${LIMIT}.`)
  expect(element(container, 'climate.guard.pick')).not.toBeNull()
})

test('an entry with no place to draw it reports once on the app root, and whole-image problems still refuse', async () => {
  const given = structuredClone(demo) as unknown as { capsules: Record<string, unknown> }
  given.capsules[LIMIT] = null
  const read = await readImage(given)
  expect(refusedEntriesOf(read)).toEqual([{ id: LIMIT, message: `Invalid compiled capsule entry: ${LIMIT}.` }])
  const { container } = render(<ImageView image={read} />)
  expect([...container.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)).toEqual([`Invalid compiled capsule entry: ${LIMIT}.`])
  expect(within(element(container, 'climate.app')).getAllByRole('alert')).toHaveLength(1)
  // An image read whole has nothing left out, and opens as it is.
  const whole = await readImage(demo)
  expect(refusedEntriesOf(whole)).toEqual([])
  expect(givenImage(whole)).toBe(whole)
  // No entry left to draw, or no capsule table, is the image's own problem.
  const none = structuredClone(demo) as unknown as { capsules: Record<string, unknown> }
  for (const id of Object.keys(none.capsules)) none.capsules[id] = null
  await expect(readImage(none)).rejects.toThrow('no valid capsule entry')
  await expect(readImage({ ...demo, capsules: [] })).rejects.toThrow('no capsule or text table')
})

// The schema digest reads every capsule before readImage leaves a broken one out, so per-capsule data it can't read
// is skipped or counted as untyped (as the runtime's digest.rs does), never a refusal of the whole image.
test('a null settings entry is read, not a whole-image refusal', async () => {
  const nullEntry = structuredClone(demo) as unknown as { capsules: Record<string, { settings: Record<string, unknown> }> }
  nullEntry.capsules['climate.guard.pick'].settings['content.probe'] = null
  const read = await readImage(nullEntry)
  expect(Object.hasOwn(read.capsules, 'climate.guard.pick')).toBe(true)
  const { container } = render(<ImageView image={read} />)
  expect(element(container, 'climate.guard.limit')).not.toBeNull()
})

test('a keymap target naming no setting is counted as untyped, not a whole-image refusal', async () => {
  const keymap = structuredClone(demo) as unknown as { capsules: Record<string, { declaration: { values: Record<string, { bindings: { target: unknown }[] }> } }> }
  keymap.capsules['keymaps.tables'].declaration.values['content.keymap.bindings'].bindings[0].target = { kind: 'setting', setting: 5, value: 1 }
  expect(Object.keys((await readImage(keymap)).capsules)).toHaveLength(Object.keys(demo.capsules).length)
})

// A left-out entry whose home isn't drawn shows on the root, naming its home, as a stored-value error does; a hidden bar
// holding one draws to show it.
test('a left-out entry whose home is on another page or a hidden bar still shows its error', async () => {
  const TEXT = 'cas.pages.home.text', COMMAND = 'cas.bar.bottom.command'
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { declaration: unknown }> }
  given.capsules[TEXT].declaration = null
  const read = await readImage(given)
  const { container } = render(<ImageView image={read} pageId="cas.pages.settings" />)
  const alerts = () => [...container.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)
  expect(alerts()).toEqual([`cas.pages.home: Invalid compiled capsule entry: ${TEXT}.`])
  expect(within(element(container, 'cas.app')).getAllByRole('alert')).toHaveLength(1)
  cleanup()
  const bar = structuredClone(cas) as unknown as { capsules: Record<string, { declaration: unknown }> }
  bar.capsules[COMMAND].declaration = null
  const view = render(<ImageView image={await readImage(bar)} />)
  // Issue #659: the command line is homed in the shell's side bar.
  expect(within(element(view.container, 'cas.sidebar')).getByRole('alert').textContent).toBe(`Invalid compiled capsule entry: ${COMMAND}.`)
  expect(view.container.querySelectorAll('[role="alert"]')).toHaveLength(1)
})

// The frame reads a capsule's type, title key and home from outside its boundary while placing and labelling it, so an
// entry missing one is left out too, its error on its home (or the root); and a bar whose title can't be resolved
// reports it inside itself, never taking down the app it is drawn in.
test.each([
  ['a null type', (entry: Record<string, any>) => { entry.declaration.type = null }, 'cas.header'],
  ['a null text', (entry: Record<string, any>) => { entry.text = null }, 'cas.header'],
  ['a null home', (entry: Record<string, any>) => { entry.home = null }, 'cas.app'],
])('an entry with %s is left out with its error on its place', async (_, edit, place) => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, Record<string, any>> }
  edit(given.capsules['cas.header.home'])
  const read = await readImage(given)
  expect(refusedEntriesOf(read).map(entry => entry.id)).toEqual(['cas.header.home'])
  const { container } = render(<ImageView image={read} />)
  const alerts = [...container.querySelectorAll('[role="alert"]')]
  expect(alerts.map(alert => [alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'), alert.textContent]))
    .toEqual([[place, 'Invalid compiled capsule entry: cas.header.home.']])
  expect(element(container, 'cas.header.settings')).not.toBeNull()
  expect(element(container, 'cas.floating')).not.toBeNull()
})

test('a bar whose title has no text reports it inside itself and the app still draws', async () => {
  quietErrors()
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { text: { title_key: string } }> }
  given.capsules['cas.bar.bottom'].text.title_key = 'no.such.key'
  const { container } = render(<ImageView image={await readImage(given)} />)
  const alerts = [...container.querySelectorAll('[role="alert"]')]
  expect(alerts.map(alert => [alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'), alert.textContent]))
    .toEqual([['cas.bar.bottom', 'Missing text in en-GB.']])
  expect(element(container, 'cas.floating')).not.toBeNull()
  expect(element(container, 'cas.header')).not.toBeNull()
})

// Goal 6: where every alert shows, by the capsule drawing it.
const placed = (container: HTMLElement) => [...container.querySelectorAll('[role="alert"]')]
  .map(alert => [alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'), alert.textContent])

// A home naming a host its capsule doesn't have, or a capsule that isn't there, leaves the capsule nowhere the frame
// draws. It isn't drawn, and its placement error shows once on the app root, naming it.
test.each([
  ['a host its capsule does not have', (home: Record<string, unknown>) => { home.host = 'nohost' }],
  ['a capsule that is not there', (home: Record<string, unknown>) => { home.capsule = 'no.such.capsule' }],
])('a capsule whose home names %s shows its error once on the root', async (_, edit) => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { home: Record<string, unknown> }> }
  edit(given.capsules['cas.header.home'].home)
  const { container } = render(<ImageView image={await readImage(given)} />)
  expect(element(container, 'cas.header.home')).toBeNull()
  expect(placed(container)).toEqual([['cas.app', 'cas.header.home: Placement names an unknown capsule or host.']])
  expect(element(container, 'cas.header.settings')).not.toBeNull()
})

// A placement that loops back (a capsule homed in itself, or two homed in each other) is drawn nowhere: the loop shows
// once on the root, naming every capsule in it, and the rest of the app draws.
test.each([
  ['a capsule homed in itself', (capsules: Record<string, { home: Record<string, unknown> }>) => {
    capsules['cas.pages.showcase.full'].home = { capsule: 'cas.pages.showcase.full', host: 'children', revision: 1 } },
  'cas.pages.showcase.full: Placement contains a cycle: cas.pages.showcase.full.'],
  ['two capsules homed in each other', (capsules: Record<string, { home: Record<string, unknown> }>) => {
    capsules['cas.pages.showcase.full'].home = { capsule: 'cas.pages.showcase.icon', host: 'children', revision: 1 }
    capsules['cas.pages.showcase.icon'].home = { capsule: 'cas.pages.showcase.full', host: 'children', revision: 1 } },
  'cas.pages.showcase.full: Placement contains a cycle: cas.pages.showcase.full, cas.pages.showcase.icon.'],
])('%s shows its loop once on the root', async (_, edit, alert) => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { home: Record<string, unknown> }> }
  edit(given.capsules)
  const { container } = render(<ImageView image={await readImage(given)} pageId="cas.pages.showcase" />)
  expect(placed(container)).toEqual([['cas.app', alert]])
  expect(element(container, 'cas.pages.showcase.full')).toBeNull()
  expect(element(container, 'cas.pages.showcase')).not.toBeNull()
})

// The app capsule homed in its own page: the app is still the root it was (an app placed nowhere can only be drawn as
// one), and only its placement is wrong: it alone is placed nowhere, the loop shows once on it, and the page and
// everything on it draw.
test('an app homed in its own page still draws, with its loop shown once', async () => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { home?: Record<string, unknown>; declaration: { revision: number } }> }
  given.capsules['cas.app'].home = { capsule: 'cas.pages.home', host: 'main', revision: given.capsules['cas.pages.home'].declaration.revision }
  const { container } = render(<ImageView image={await readImage(given)} />)
  expect(element(container, 'climate.app')).toBeNull()
  expect(placed(container)).toEqual([['cas.app', 'Placement contains a cycle: cas.app, cas.pages.home.']])
  for (const id of ['cas.pages.home', 'cas.pages.home.text', 'cas.header.settings']) expect(element(container, id), id).not.toBeNull()
})

// A stored placement.target that loops back (say one Move saved before a later image changed homes) is treated as a
// target whose place is gone: the capsule draws at home, with everything it holds, and says so once. Only a home that
// loops too places it nowhere, its loop shown once on the root.
test.each([
  ['naming itself', (capsules: Record<string, Record<string, any>>) => {
    capsules['cas.navigation'].settings['placement.target'] = { policy: 'on', layers: { own: { value: 'cas.navigation/members' } } } },
  [['cas.navigation', 'Placement target loops back to it (cas.navigation), so it is drawn at home.']]],
  ['into a frame homed in it', (capsules: Record<string, Record<string, any>>) => {
    capsules['cas.navigation'].settings['placement.target'] = { policy: 'on', layers: { own: { value: 'cas.pages.showcase.full/children' } } }
    capsules['cas.pages.showcase.full'].home = { capsule: 'cas.navigation', host: 'members', revision: capsules['cas.navigation'].declaration.revision } },
  [['cas.navigation', 'Placement target loops back to it (cas.navigation, cas.pages.showcase.full), so it is drawn at home.']]],
])('a placement.target %s draws the capsule at home', async (_, edit, alerts) => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, Record<string, any>> }
  edit(given.capsules)
  const { container } = render(<ImageView image={await readImage(given)} />)
  expect(placed(container)).toEqual(alerts)
  const navigation = element(container, 'cas.navigation')
  // Issue #659: navigation is a group (its host is members) holding the Pages and Workspace groups; Settings and Help
  // sit in the side bar's foot.
  for (const id of ['cas.navigation.home', 'cas.navigation.wholesale', 'cas.navigation.map',
    'cas.navigation.history', 'cas.navigation.gallery']) expect(navigation.querySelector(`[data-capsule-id="${id}"]`), id).not.toBeNull()
})

test('a looping placement.target whose home loops too places the capsule nowhere', async () => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, Record<string, any>> }
  given.capsules['cas.navigation'].settings['placement.target'] = { policy: 'on', layers: { own: { value: 'cas.navigation/members' } } }
  given.capsules['cas.navigation'].home = { capsule: 'cas.navigation', host: 'members', revision: given.capsules['cas.navigation'].declaration.revision }
  const { container } = render(<ImageView image={await readImage(given)} />)
  expect(element(container, 'cas.navigation')).toBeNull()
  expect(placed(container)).toEqual([['cas.app', 'cas.navigation: Placement contains a cycle: cas.navigation.']])
})

// A loop whose first capsule's compiled home was left out by the reader still shows, on the root, beside that home's
// own error.
test('a loop through a capsule whose home was left out still shows on the root', async () => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, Record<string, any>> }
  given.capsules['cas.pages.home.text'].declaration = null
  given.capsules['cas.pages.showcase.full'].home = { capsule: 'cas.pages.home.text', host: 'children', revision: 1 }
  given.capsules['cas.pages.showcase.full'].settings['placement.target'] = { policy: 'on', layers: { own: { value: 'cas.pages.showcase.icon/children' } } }
  given.capsules['cas.pages.showcase.icon'].home = { capsule: 'cas.pages.showcase.full', host: 'children', revision: 1 }
  const { container } = render(<ImageView image={await readImage(given)} pageId="cas.pages.showcase" />)
  expect(placed(container)).toContainEqual(['cas.app', 'cas.pages.showcase.full: Placement target loops back to it '
    + '(cas.pages.showcase.full, cas.pages.showcase.icon), and its home is not a place the frame draws.'])
})

// Each child a failed container draws below its alert has a boundary of its own: one that throws while drawing its
// outer element (here its pop-out state can't be read) shows its error in its place, naming it, and its siblings draw.
test('a failed container child that throws outside its own boundary leaves its siblings drawn', async () => {
  quietErrors()
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { ports: unknown }> }
  given.capsules['cas.navigation'].ports = 5
  const machines: BarRuntime = { ready: true, hasBindings: false, has: () => false, draw() {}, isOpen: () => false, setOpen() {},
    errorFor: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {}, ...machineStub(),
    popOut: id => { if (id === 'cas.navigation.map') throw Error('The pop-out state cannot be read.'); return undefined } }
  const { container } = render(<ImageView image={await readImage(given)} barRuntime={machines} />)
  // Issue #659: Map sits in the Workspace group inside navigation, which also reports the failure on itself unnamed.
  expect(placed(container)).toEqual([['cas.navigation', 'The compiled ports have not arrived.'],
    ['cas.navigation.workspace', 'The pop-out state cannot be read.'],
    ['cas.navigation.workspace', 'cas.navigation.map: The pop-out state cannot be read.']])
  expect(element(container, 'cas.navigation.map')).toBeNull()
  for (const child of ['cas.navigation.home', 'cas.navigation.history', 'cas.navigation.gallery'])
    expect(element(container, child), child).not.toBeNull()
})

// A malformed value of a setting that guards a capsule, where it is the value that applies, is replaced by the guarding
// value, not by the layer below it (which may be the permissive default); it still says so once on its capsule.
test.each([['lifecycle.protected', true], ['layout.locked', true], ['lifecycle.removable', false], ['placement.moves', 'nowhere'],
  ['lifecycle.ask_before_remove', true]] as const)('a malformed %s falls back to %j', (id, guarded) => {
  const fit = (entry: unknown) => {
    const odd = capsule('odd', 'frame')
    ;(odd.settings as Record<string, unknown>)[id] = entry
    const fitted = fittedImage(image(odd))
    return { value: setting(fitted.image.capsules.odd, id), errors: fitted.errors.map(error => error.capsule) }
  }
  const POISON = { toString: 1, valueOf: 1 }
  expect(fit({ policy: 'on', layers: { catalogue_default: { value: !guarded }, own: { value: POISON } } }))
    .toEqual({ value: guarded, errors: ['odd'] })
  expect(fit(null)).toEqual({ value: guarded, errors: ['odd'] })
  // An entry holding no value anywhere would read as no value and fail the guard open; so would an unknown policy.
  expect(fit({ policy: 'on' })).toEqual({ value: guarded, errors: ['odd'] })
  expect(fit({ policy: 'on', layers: {} })).toEqual({ value: guarded, errors: ['odd'] })
  expect(fit({ policy: 'bogus', layers: { own: { value: !guarded } } })).toEqual({ value: guarded, errors: ['odd'] })
  // A malformed value below the one that applies changes nothing about what applies.
  const applies = id === 'placement.moves' ? 'anywhere' : !guarded
  expect(fit({ policy: 'on', layers: { own: { value: POISON }, global_override: { value: applies } } }))
    .toEqual({ value: applies, errors: ['odd'] })
})

// A ?page= naming a page the reader left out shows the first page, with that page's error once on the root.
test('a ?page= naming a left-out page shows the first page', async () => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { declaration: unknown }> }
  given.capsules['cas.pages.settings'].declaration = null
  const { container } = render(<ImageView image={await readImage(given)} pageId="cas.pages.settings" />)
  expect([...container.querySelectorAll('[data-renderer="page"]')].map(page => page.getAttribute('data-capsule-id'))).toEqual(['cas.pages.home'])
  expect(placed(container)).toEqual([['cas.app', 'Invalid compiled capsule entry: cas.pages.settings.']])
})

// With the app capsule's own entry left out there is no app to draw, and the one alert says why.
test('a left-out app entry says why there is no app', async () => {
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { declaration: unknown }> }
  given.capsules['cas.app'].declaration = null
  render(<ImageView image={await readImage(given)} appId="cas.app" />)
  expect(screen.getAllByRole('alert').map(alert => alert.textContent))
    .toEqual(['The image has no matching app capsule. Invalid compiled capsule entry: cas.app.'])
  cleanup()
  const one = structuredClone(demo) as unknown as { capsules: Record<string, { declaration: unknown; renderer?: string; home?: unknown }> }
  // The examples' own app capsules with no home (theme.follow.rules) are roots too, so one would be drawn instead: take
  // them out, leaving climate.app the only app that could be drawn.
  for (const [id, capsule] of Object.entries(one.capsules))
    if (id !== 'climate.app' && capsule.renderer === 'app' && capsule.home === undefined) delete one.capsules[id]
  one.capsules['climate.app'].declaration = null
  render(<ImageView image={await readImage(one)} />)
  expect(screen.getAllByRole('alert').map(alert => alert.textContent))
    .toEqual(['The image has no matching app capsule. Invalid compiled capsule entry: climate.app.'])
})

// Issue #648: an address naming an app the store doesn't hold (unknown, removed, or not an app) draws the app holding
// the launcher with the cas.app_missing dialog over it, naming what was asked in the table's words; All apps closes it
// and puts that app's address in place of the one asked.
test('an address naming no app of the store says so over the launcher app, and All apps takes its address', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  try {
    const image = await readImage(cas)
    for (const asked of ['nope', 'cas.pages.tea', '__proto__']) {
      window.history.replaceState(null, '', `/?app=${encodeURIComponent(asked)}`)
      const { container } = render(<ImageView image={image} appId={asked} />)
      expect(screen.queryAllByRole('alert').map(alert => alert.textContent).filter(Boolean), 'no refusal is said').toEqual([])
      const dialog = screen.getByRole('dialog', { name: "This app isn't in this store" })
      expect(within(dialog).getByRole('heading').textContent).toBe("This app isn't in this store")
      expect(dialog.querySelector('[data-capsule-id="cas.app_missing.asked"]')!.textContent).toContain(`The address asks for ${asked}.`)
      expect(container.querySelector('[data-capsule-id="cas.app"]')).not.toBeNull()
      const all = within(dialog).getByRole('button', { name: 'All apps' })
      expect(document.activeElement).toBe(all)
      fireEvent.click(all)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(new URL(window.location.href).searchParams.get('app')).toBe('cas.app')
      cleanup()
    }
  } finally {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    window.history.replaceState(null, '', '/')
  }
})

// PR 780 review: the launcher app drawn for an address naming a missing app runs its own scripts, as its own address does.
test('the app drawn for an address naming a missing app runs its scripts', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  try {
    window.history.replaceState(null, '', '/?app=nope&page=cas.pages.showcase')
    const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
    const runtime = await readFile('../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(String(url).endsWith('.wasm') ? runtime : JSON.stringify(cas))))
    render(<App />)
    const dialog = await screen.findByRole('dialog', { name: "This app isn't in this store" })
    fireEvent.click(within(dialog).getByRole('button', { name: 'All apps' }))
    fireEvent.click(screen.getByRole('button', { name: 'Raise a normal alert' }))
    await screen.findByText('The Gallery raised a normal alert.')
  } finally {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  }
})

// A container whose own content fails (here the navigation bar, its ports malformed) still draws its children below
// its alert, each in its own boundary.
test('a failed container still draws its children below its alert', async () => {
  quietErrors()
  const given = structuredClone(cas) as unknown as { capsules: Record<string, { ports: unknown }> }
  given.capsules['cas.navigation'].ports = 5
  const { container } = render(<ImageView image={await readImage(given)} />)
  expect(placed(container)).toEqual([['cas.navigation', 'The compiled ports have not arrived.']])
  const navigation = element(container, 'cas.navigation')
  for (const child of ['cas.navigation.home', 'cas.navigation.wholesale', 'cas.navigation.map'])
    expect(navigation.querySelector(`[data-capsule-id="${child}"]`), child).not.toBeNull()
  const alert = within(navigation).getByRole('alert'), home = element(container, 'cas.navigation.home')
  expect(alert.compareDocumentPosition(home) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

// A setting value no number conversion can read (Number() and String() both throw on it) is read as the setting's
// default by every numeric read outside a capsule's boundary, so ImageView's own drawing never throws on it.
test('numeric settings read a value that is not a finite number as the default', () => {
  const POISON = { toString: 1, valueOf: 1 }
  const odd = capsule('odd', 'frame')
  for (const [id, value] of [['placement.float_layer', POISON], ['layout.layer', POISON], ['placement.order', '7'],
    ['appearance.opacity', null], ['layout.child_gap', Infinity], ['layout.padding', [3]]] as const) own(odd, id, value)
  expect(() => Number(odd.settings['layout.layer'].layers!.own!.value)).toThrow(TypeError)
  expect(floatingPriorities(image(odd)).get('odd')).toBeTypeOf('number')
  expect(stackingPriority(odd)).toBe(1)
  expect(capsuleOpacity(odd)).toBe(1)
  expect([numberSetting(odd, 'placement.order', 0), numberSetting(odd, 'layout.child_gap', 16), numberSetting(odd, 'layout.padding', -1)])
    .toEqual([0, 16, -1])
  // A finite number is read as it is, and a setting the capsule's type turns off takes the reader's off value.
  own(odd, 'layout.layer', 3)
  odd.settings['placement.order'] = { policy: 'off', layers: { own: { value: 4 } } }
  expect([stackingPriority(odd), numberSetting(odd, 'placement.order', -5)]).toEqual([3, -5])
})

test('a mismatched schema digest is refused by the loader before any capsule draws', async () => {
  const incompatible = { ...demo, built_against: { ...demo.built_against, schema_index: '0'.repeat(64) } }
  await expect(readImage(incompatible)).rejects.toThrow('schema digests differ')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => incompatible }))
  const { container } = render(<App />)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('schema digests differ'))
  expect(container.querySelector('[data-capsule-id]')).toBeNull()
})

test('non-Error exceptions still have an in-place reason and disabled chart settings do not emit invalid CSS', () => {
  const errors = quietErrors()
  const chart = capsule('chart', 'chart'); chart.settings['content.chart.height'] = { policy: 'off' }
  const { container } = render(<ImageView image={image(chart)} />)
  expect(element(container, 'chart').querySelector<HTMLElement>('.chart-space')!.style.minHeight).toBe('')
  expect(errors).not.toHaveBeenCalled()
  cleanup()
  render(<ImageView image={image(capsule('broken'))} registry={{ ...renderers, text: () => { throw 'plain failure' } }} />)
  expect(screen.getByRole('alert').textContent).toBe('plain failure')
})

test('the loader fetches the requested image URL and reports HTTP failures', async () => {
  window.history.replaceState(null, '', '/?image=/saved-image.json')
  const fetcher = vi.fn().mockResolvedValue({ ok: false, status: 404 })
  vi.stubGlobal('fetch', fetcher)
  render(<App />)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('HTTP 404'))
  expect(fetcher.mock.calls[0][0]).toBe('/saved-image.json')
})

test('the loader accepts a compiled image supplied at load time', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => demo }))
  render(<App />)
  await waitFor(() => expect(screen.getByText(demo.text['en-GB']['capsule.climate.app.title'].text)).not.toBeNull())
})

test('the box map lists capsules in document order, however they registered (ticket 2451)', () => {
  const host = document.createElement('div')
  const [first, second] = ['first', 'second'].map((id) => {
    const element = document.createElement('div')
    element.dataset.capsule = id
    host.append(element)
    return element
  })
  document.body.append(host)
  const elements = new Map<string, HTMLElement>([['second', second], ['first', first]])
  expect(measureCapsules(elements).map((box) => box.id)).toEqual(['first', 'second'])
  // A remount deletes and re-adds the entry, so it moves to the map's end; the list keeps document order.
  elements.delete('first')
  elements.set('first', first)
  expect(measureCapsules(elements).map((box) => box.id)).toEqual(['first', 'second'])
  host.remove()
})
