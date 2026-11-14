// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0030 REQ-0032 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// Ticket 1657. Expected red: none of these four settings affects drawing yet. Explicit false/true defaults are guards.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { setting, type AppImage } from './image'
import { renderers, type RendererView } from './renderers'
import { frameImage } from './fixtures/frame'
import { setFixed } from './fixtures/compiled'
import { PROFILE, stored } from './fixtures/store'
import { withStoredValues } from './store'
import cas from './fixtures/cas-unlocked'

const PAGE = 'cas.pages.home', PANEL = 'cas.bar.left', TEXT = 'cas.bar.left.text', BAR = 'cas.bar.bottom'
const FRAMELESS = 'appearance.frameless', TITLE = 'appearance.show_title', LAYER = 'layout.layer', TOP = 'layout.on_top'
let sheet: HTMLStyleElement
beforeEach(async () => {
  const css = await vi.importActual<{ default: string }>('./style.css?raw')
  sheet = document.createElement('style'); sheet.textContent = css.default; document.head.append(sheet)
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); sheet.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const visible = (element: HTMLElement) => {
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    const style = getComputedStyle(current)
    if (current.hidden || style.display === 'none' || style.visibility === 'hidden') return false
  }
  return true
}
function image() {
  const result = frameImage({ [BAR]: { 'behaviour.show': 'always', 'behaviour.push': 'float' },
    [PANEL]: { 'placement.target': `${PAGE}/main`,
      'design.parts': { bar: { base: { background: '#123456', border_width: 4, border_style: 'solid', shadow: 'deep' } } } },
    [TEXT]: { 'design.parts': { frame: { base: { background: '#254667', border_width: 2, border_style: 'solid' } } } } })
  return result
}
function expectFrame(element: HTMLElement, framed: boolean) {
  const style = getComputedStyle(element)
  if (framed) {
    expect(style.backgroundColor).toBe('rgb(18, 52, 86)')
    expect(style.borderTopWidth).toBe('4px')
    expect(style.boxShadow).not.toBe('none')
  } else {
    expect(['transparent', 'rgba(0, 0, 0, 0)']).toContain(style.backgroundColor)
    expect(['', 'none']).toContain(style.backgroundImage)
    for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const)
      expect(parseFloat(style[`border${side}Width`]) === 0 || style[`border${side}Style`] === 'none').toBe(true)
    expect(['', 'none']).toContain(style.boxShadow)
  }
}
for (const enabled of [false, true]) test(`frameless ${enabled} changes only the capsule's own decorations`, () => {
  const fixture = image(); setFixed(fixture.capsules[PANEL], FRAMELESS, enabled)
  const { container } = render(<ImageView image={fixture} />)
  expectFrame(at(container, PANEL), !enabled)
  expect(getComputedStyle(at(container, TEXT)).backgroundColor).toBe('rgb(37, 70, 103)')
  expect(getComputedStyle(at(container, TEXT)).borderTopWidth).toBe('2px')
  expect(visible(at(container, TEXT))).toBe(true)
  expect(screen.queryAllByText('Title cas.bar.left', { exact: true }).filter(visible)).toHaveLength(1)
})

for (const [name, Renderer] of Object.entries(renderers)) for (const shown of [true, false]) {
  test(`${name}: show_title ${shown} controls its heading`, () => {
    const capsule = frameImage().capsules[PAGE]
    setFixed(capsule, TITLE, shown)
    const view: RendererView = { title: 'A capsule title', form: 'full', inputs: {}, hosts: {}, ports: [],
      readSetting: id => setting(capsule, id), word: key => key, part: name => ({ 'data-part': name, 'data-part-of': 'probe' }) }
    render(<Renderer {...view} />)
    expect(screen.queryAllByText(view.title, { exact: true }).filter(visible)).toHaveLength(shown ? 1 : 0)
  })
}

// Read the first stacking context on each branch below the common frame-main, rather than demanding that z-index
// live on the capsule itself. A fixed float wrapper must not defeat the content capsule's resolved priority.
function priority(element: HTMLElement) {
  const branch: HTMLElement[] = []
  for (let current: HTMLElement | null = element; current && !current.classList.contains('frame-main'); current = current.parentElement)
    branch.unshift(current)
  for (const current of branch) {
    const value = getComputedStyle(current).zIndex
    if (value && value !== 'auto') return Number(value)
  }
  return 0
}
for (const [label, pageTop, pageLayer, barTop, barLayer, above] of [
  ['higher layer', false, 99, false, 1, true],
  ['lower layer', false, 1, false, 99, false],
  ['on_top outranks layer 99', true, 1, false, 99, true],
  ['on_top off loses to on_top on', false, 99, true, 1, false],
  ['layers still order two on_top capsules', true, 99, true, 1, true],
] as const) test(`stacking: ${label}`, () => {
  const fixture = image()
  for (const [id, top, layer] of [[PAGE, pageTop, pageLayer], [BAR, barTop, barLayer]] as const) {
    const target = id === PAGE ? PANEL : id
    setFixed(fixture.capsules[target], TOP, top); setFixed(fixture.capsules[target], LAYER, layer)
  }
  const { container } = render(<ImageView image={fixture} />)
  expect(priority(at(container, PANEL)) > priority(at(container, BAR))).toBe(above)
})

for (const scope of ['shared', 'personal'] as const) for (const [key, value, own] of [
  [FRAMELESS, true, false], [FRAMELESS, false, true], [TITLE, false, true], [TITLE, true, false],
  [LAYER, 99, 1], [LAYER, 1, 99], [TOP, true, false], [TOP, false, true],
] as const) test(`${scope} ${key}=${value} overrides own ${own}`, () => {
  const original = image()
  setFixed(original.capsules[PANEL], key, own)
  setFixed(original.capsules[BAR], LAYER, 2)
  const applied = withStoredValues(original, [stored(PANEL, key, scope, value),
    stored(PANEL, key, 'personal', own, { person: 'person.two' })], PROFILE)
  expect(applied.errors).toEqual([])
  expect(setting(applied.image.capsules[PANEL], key)).toBe(value)
  const { container } = render(<ImageView image={applied.image} />), element = at(container, PANEL)
  if (key === FRAMELESS) expectFrame(element, !value)
  if (key === TITLE) expect(screen.queryAllByText('Title cas.bar.left', { exact: true }).filter(visible)).toHaveLength(value ? 1 : 0)
  if (key === LAYER) expect(priority(element) > priority(at(container, BAR))).toBe(value === 99)
  if (key === TOP) expect(priority(element) > priority(at(container, BAR))).toBe(value)
})

test('stored stacking values do not reopen the page type policies that are off', () => {
  const original = structuredClone(cas) as unknown as AppImage
  const applied = withStoredValues(original, [stored(PAGE, LAYER, 'personal', 99), stored(PAGE, TOP, 'shared', true)], PROFILE)
  expect(applied.errors).toEqual([])
  expect(setting(applied.image.capsules[PAGE], LAYER)).toBeUndefined()
  expect(setting(applied.image.capsules[PAGE], TOP)).toBeUndefined()
  expect(applied.image.capsules[PAGE].settings[LAYER].policy).toBe('off')
  expect(applied.image.capsules[PAGE].settings[TOP].policy).toBe('off')
})

for (const shown of [true, false]) test(`a foldable capsule with show_title ${shown} keeps Fold and Help through its keymap and menu`, () => {
  const fixture = structuredClone(cas) as unknown as AppImage, id = 'cas.dock'
  for (const [key, value] of Object.entries({ 'behaviour.show': 'always', 'placement.phone': 'keep' }))
    setFixed(fixture.capsules['cas.bar.right'], key, value)
  for (const [key, value] of Object.entries({ [FRAMELESS]: true, [TITLE]: shown, 'behaviour.foldable': true }))
    setFixed(fixture.capsules[id], key, value)
  const bindings = setting(fixture.capsules['keymaps.default'], 'content.keymap.bindings') as { bindings: unknown[] }
  setFixed(fixture.capsules['keymaps.default'], 'content.keymap.bindings', { bindings: [...bindings.bindings,
    { trigger: { kind: 'chord', chord: { key: 'f', modifiers: ['alt'] } }, target: { kind: 'action', action: 'fold' }, scope: 'focused' }] })
  const { container } = render(<ImageView image={fixture} />), panel = at(container, id)
  const title = fixture.text['en-GB'][fixture.capsules[id].text.title_key].text
  expect(screen.queryAllByText(title, { exact: true }).filter(visible)).toHaveLength(shown ? 1 : 0)
  act(() => panel.focus())
  fireEvent.keyDown(panel, { key: 'f', altKey: true })
  expect(at(container, 'cas.dock.notes')).toBeNull()
  fireEvent.keyDown(panel, { key: 'f', altKey: true })
  expect(at(container, 'cas.dock.notes')).not.toBeNull()
  fireEvent.keyDown(panel, { key: 'F10', shiftKey: true })
  const fold = screen.getByRole('menuitem', { name: /^Fold/ })
  expect(fold.getAttribute('aria-disabled')).not.toBe('true')
  fireEvent.click(fold)
  expect(at(container, 'cas.dock.notes')).toBeNull()
  act(() => panel.focus()); fireEvent.keyDown(panel, { key: 'F1' })
  expect(screen.getByRole('dialog')).toBeDefined()
})

test('README explains how Fold and Help remain reachable when show_title is off', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const text = await readFile('README.md', 'utf8')
  const section = text.split(/\r?\n(?=## )/).find(section => /appearance\.show_title/.test(section))
  expect(section).toBeDefined()
  expect(section).toMatch(/fold/i); expect(section).toMatch(/help/i)
  expect(section).toMatch(/keyboard|keymap/i); expect(section).toMatch(/menu/i)
})
