// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0032 REQ-0036 ARC-0012 ARC-0015 IMP-0012 IMP-0018 TST-0016
// trace: REQ-0030 IMP-0017 TST-0014
//! Ticket 1517 acceptance tests: a right-click, the context-menu key or Shift+F10 on a capsule opens the menu capsule
//! its interaction.menu resolves to (capsuleer-schemas/README.md, "Right-click menus"). The menu is drawn from that
//! capsule's content.menu.items as an ARIA menu; fold and help work, every other item is disabled with a reason.
//! Production code is unchanged: on main nothing opens a menu, so every test fails at its first menu query.
//!
//! The contract these tests read, all through ImageView as a person meets it:
//! - One open menu is role menu, named by its menu capsule's title. Its items are role menuitem, in content.menu.items
//!   order, with role separator between them. A submenu item has aria-haspopup="menu" and aria-expanded; opening it
//!   draws a second role menu.
//! - An item's name comes from the text table: its own label_key, else the conventions the catalogue uses for these
//!   things (an action's label is action.<action>.label, the lead's decision on task 1518; a setting's is
//!   setting.<id>.label; a part's is part.<name>; a linked menu's is that menu capsule's title).
//! - A disabled item is aria-disabled="true", stays focusable (WAI-ARIA menu pattern), and carries the text table's
//!   action.unavailable reason in its text or its aria-describedby description. UNAVAILABLE names that key once here.
//! - The menu's own Design parts are marked data-part / data-part-of with the menu capsule's id, so the existing
//!   designSheet path (src/theme.ts) styles them.
// Where the menu sits (pointer or anchored), the viewport and the theme's colours need layout: menu-browser.test.mjs.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage, Capsule } from './image'
import demo from '../demo-image.json'

// The text key of a disabled item's reason (see the contract above).
const UNAVAILABLE = 'action.unavailable'

// jsdom has no PointerEvent. This stand-in carries the one field the key controller reads beyond MouseEvent's.
class TestPointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 }
}
beforeEach(async () => {
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  // jsdom has no native dialog API; help-browser.test.mjs checks the real modal.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})

function capsule(id: string, renderer = 'text', parent = 'app', host = 'contents'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {},
    ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function own(c: Capsule, key: string, value: unknown) { c.settings[key] = { policy: 'on', layers: { own: { value } } }; return c }
// A menu capsule is unplaced, as CAS's menus are: it is drawn only when it opens.
function menu(id: string, items: unknown[]) { return own(capsule(id, 'menu', ''), 'content.menu.items', { items }) }
const chord = (key: string, ...modifiers: string[]) => ({ kind: 'chord', chord: { key, modifiers } })
const action = (name: string) => ({ kind: 'action', action: name })
// keymaps.default's bindings as CAS ships them (app/cas-image.json): the menu opens through the key controller.
const keys = [
  { trigger: chord('context_menu'), target: action('open_menu'), scope: 'focused' },
  { trigger: chord('f10', 'shift'), target: action('open_menu'), scope: 'focused' },
  { trigger: chord('escape'), target: action('close'), scope: 'focused' },
  { trigger: chord('f1'), target: action('help'), scope: 'focused' },
]

// panel folds and holds inner; plain doesn't fold; own names its own menu. menus.default is what interaction.menu's
// catalogue default resolves to (capsuleer-schemas/catalogue/settings.json), so panel, inner and plain all use it.
const DEFAULT_ITEMS = [
  action('fold'), action('help'), { kind: 'separator' }, action('rename'),
  { kind: 'submenu', label_key: 'menu.look', items: [action('pin'), { kind: 'part_style', part: 'head' }] },
  { kind: 'menu', menu: 'menus.place' },
  { kind: 'setting', setting: 'placement.shown', show: 'field' },
]
const DEFAULT_NAMES = ['Fold', 'Help', 'Rename', 'Look', 'Place', 'Shown']
const text: Record<string, string> = {
  'action.fold.label': 'Fold', 'action.help.label': 'Help', 'action.rename.label': 'Rename', 'action.pin.label': 'Pin',
  'action.move.label': 'Move', 'action.hide.label': 'Hide', 'keys.close': 'Close', 'menu.look': 'Look', 'part.head': 'Head', 'menu.own_help': 'About this',
  'setting.placement.shown.label': 'Shown', [UNAVAILABLE]: 'Not available yet',
}
function fixture(change?: (capsules: Record<string, Capsule>) => void): AppImage {
  const entries = [capsule('app', 'app', ''), own(capsule('panel', 'frame'), 'behaviour.foldable', true),
    capsule('inner', 'text', 'panel', 'children'), capsule('plain'),
    own(capsule('own'), 'interaction.menu', 'menus.own'),
    menu('menus.default', DEFAULT_ITEMS), menu('menus.place', [action('move')]),
    menu('menus.own', [{ kind: 'action', action: 'help', label_key: 'menu.own_help' }, action('hide')]),
    own(capsule('keymaps.default', 'keymap', ''), 'content.keymap.bindings', { bindings: keys })]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  change?.(capsules)
  const titles: Record<string, string> = { app: 'My app', 'menus.default': 'Capsule menu', 'menus.place': 'Place', 'menus.own': 'Own menu' }
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against, theme: demo.theme as AppImage['theme'],
    capsules, text: { 'en-GB': Object.fromEntries([
      ...entries.map(c => [c.text.title_key, { text: titles[c.declaration.id] ?? `Title ${c.declaration.id}` }]),
      ...Object.entries(text).map(([key, value]) => [key, { text: value }])]) } }
}
function draw(image = fixture()) {
  const view = render(<ImageView image={image} />)
  const at = (id: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  return { ...view, at }
}

const menus = () => screen.queryAllByRole('menu')
const only = () => { const open = menus(); expect(open).toHaveLength(1); return open[0] }
// The items a menu draws itself, not those of a submenu opened inside it.
const items = (m: HTMLElement) => within(m).queryAllByRole('menuitem').filter(item => item.closest('[role="menu"]') === m)
// A disabled item may say its reason in its own text, so its name only has to start with its label.
const named = (label: string) => new RegExp('^' + label.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&') + '(\\s|$)')
const item = (m: HTMLElement, label: string) => {
  const found = within(m).queryAllByRole('menuitem', { name: named(label) }).filter(i => i.closest('[role="menu"]') === m)
  expect(found, `menu item ${label}`).toHaveLength(1)
  return found[0]
}
const labelled = (m: HTMLElement, labels: string[]) => labels.map(label => item(m, label))
// What a person hears or sees for an item: its own text and its aria-describedby description.
const said = (element: HTMLElement) => [element.textContent ?? '', ...(element.getAttribute('aria-describedby') ?? '').split(/\s+/)
  .filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '')].join(' ')
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })
const rightClick = (element: HTMLElement, x = 40, y = 30) => fireEvent.contextMenu(element, { button: 2, clientX: x, clientY: y })
const focusOn = (element: HTMLElement) => act(() => element.focus())

for (const percent of [0, 50, 100]) test(`an opened menu applies its owner's ${percent}% opacity`, () => {
  const { at } = draw(fixture(capsules => { own(capsules['menus.default'], 'appearance.opacity', percent) }))
  rightClick(at('panel'))
  expect(Number(getComputedStyle(only()).opacity || '1')).toBe(percent / 100)
})

for (const percent of [0, 50, 100]) test(`a known menu owner's error view retains ${percent}% opacity`, () => {
  const { at } = draw(fixture(capsules => {
    own(capsules['menus.default'], 'appearance.opacity', percent)
    own(capsules['menus.default'], 'content.menu.items', { items: [
      { kind: 'action', action: 'help', label_key: 'missing.menu.label' },
    ] })
  }))
  rightClick(at('panel'))
  const error = screen.getByRole('alert')
  expect(error.textContent).toContain('Missing text')
  expect(Number(getComputedStyle(error).opacity || '1')).toBe(percent / 100)
  expect(document.activeElement).toBe(error)
  press('Escape')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.activeElement).toBe(at('panel'))
})

for (const scope of ['own', 'shared', 'personal']) for (const percent of [0, 50, 100])
  test(`opened menus compose ${scope} ${percent}% opacity for top, inline and linked levels`, () => {
    const { at } = draw(fixture(capsules => {
      const top = own(capsules['menus.default'], 'appearance.opacity', 100)
      top.settings['appearance.opacity'].layers![scope] = { value: percent }
      own(top, 'design.parts', { menu: { base: { opacity: 25 }, focus: { opacity: 100 } }, item: { base: { opacity: 50 } } })
      own(capsules['menus.place'], 'appearance.opacity', 100 - percent)
      own(capsules['menus.place'], 'design.parts', { menu: { base: { opacity: 50 } } })
    }))
    rightClick(at('panel'))
    const top = only(), opacity = (element: HTMLElement) => Number(getComputedStyle(element).opacity || '1')
    expect(opacity(top)).toBe(percent / 100 * 0.25)
    expect(opacity(items(top)[0])).toBe(0.5)
    // Focus-state opacity is checked in the browser; jsdom caches computed styles across focus changes.
    fireEvent.click(item(top, 'Look'))
    expect(menus()).toHaveLength(2)
    expect(opacity(menus()[1])).toBe(percent / 100 * 0.25)
    press('ArrowLeft')
    fireEvent.click(item(top, 'Place'))
    expect(menus()).toHaveLength(2)
    expect(opacity(menus()[1])).toBe((100 - percent) / 100 * 0.5)
    expect(opacity(top)).toBe(percent / 100 * 0.25)
    press('Escape'); press('Escape')
    expect(menus()).toHaveLength(0)
    expect(document.activeElement).toBe(at('panel'))
  })

// The built-in actions raised while a test runs (keys.ts and the menu both raise capsule-dispatch).
const listening: ((event: Event) => void)[] = []
afterEach(() => { for (const listener of listening.splice(0)) document.removeEventListener('capsule-dispatch', listener, true) })
const dispatched = () => {
  const seen: string[] = [], listener = (event: Event) => seen.push(String((event as CustomEvent).detail?.target?.action))
  document.addEventListener('capsule-dispatch', listener, true)
  listening.push(listener)
  return seen
}

test('separator-only menus retain keyboard focus and return it on Escape or Left', () => {
  const image = fixture(capsules => {
    own(capsules['menus.default'], 'content.menu.items', { items: [{ kind: 'separator' }] })
  })
  const { at, unmount } = draw(image)
  focusOn(at('plain'))
  press('F10', { shiftKey: true })
  expect(document.activeElement).toBe(only())
  press('Escape')
  expect(menus()).toHaveLength(0)
  expect(document.activeElement).toBe(at('plain'))
  unmount()

  const nested = fixture(capsules => {
    own(capsules['menus.default'], 'content.menu.items', { items: [
      { kind: 'submenu', label_key: 'menu.look', items: [{ kind: 'separator' }] }] })
  })
  const view = draw(nested)
  rightClick(view.at('plain'))
  const parent = item(only(), 'Look')
  for (const closeKey of ['ArrowLeft', 'Escape']) {
    press('ArrowRight')
    expect(menus()).toHaveLength(2)
    // A submenu with no entries of its own keeps focus on the list, as before ticket 2287's Back entry; Back is still
    // reachable with the arrow keys, which the next test checks.
    expect(document.activeElement).toBe(menus()[1])
    press('ArrowDown')
    expect(document.activeElement, 'Back is one ArrowDown away').toBe(items(menus()[1])[0])
    press(closeKey)
    expect(menus()).toHaveLength(1)
    expect(document.activeElement).toBe(parent)
  }
  press('Escape')
  expect(document.activeElement).toBe(view.at('plain'))
})

// Done line 1: a right-click opens the capsule's menu in place of the browser's own.
test('a right-click on a capsule opens the menu its interaction.menu resolves to, and focus moves into it', () => {
  const { at } = draw()
  expect(menus()).toEqual([])
  const native = rightClick(at('plain'))
  expect(native, 'the browser\'s own context menu is prevented').toBe(false)
  const open = only()
  expect(open.getAttribute('aria-label') ?? (open.getAttribute('aria-labelledby') &&
    document.getElementById(open.getAttribute('aria-labelledby')!)?.textContent)).toBe('Capsule menu')
  expect(items(open)).toEqual(labelled(open, DEFAULT_NAMES))
  expect(document.activeElement).toBe(items(open)[0])
  // A capsule naming its own menu gets that one, drawn from its own items with its own label_key.
  press('Escape')
  rightClick(at('own'))
  expect(items(only())).toEqual(labelled(only(), ['About this', 'Hide']))
})

test('a right-click opens the innermost capsule\'s menu, and a second right-click replaces the first menu', () => {
  const { at } = draw()
  rightClick(at('inner'))
  // inner doesn't fold, so its Fold item is disabled; panel's would be enabled.
  expect(item(only(), 'Fold').getAttribute('aria-disabled')).toBe('true')
  rightClick(at('panel').querySelector<HTMLElement>('.capsule-heading')!)
  expect(item(only(), 'Fold').getAttribute('aria-disabled')).not.toBe('true')
})

test('the context-menu key and Shift+F10 open the focused capsule\'s menu through keymaps.default', () => {
  const { at } = draw()
  for (const open of [() => press('ContextMenu'), () => press('F10', { shiftKey: true })]) {
    focusOn(at('plain'))
    open()
    const shown = only()
    expect(shown.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(items(shown)[0])
    press('Escape')
    expect(menus()).toEqual([])
    expect(document.activeElement).toBe(at('plain'))
  }
})

test('the menu keys are the keymap\'s: without an open_menu binding Shift+F10 opens nothing, and a rebinding works', () => {
  const rebound = fixture(capsules => {
    capsules['keymaps.default'] = own(capsule('keymaps.default', 'keymap', ''), 'content.keymap.bindings', { bindings: [
      { trigger: chord('m', 'alt'), target: action('open_menu'), scope: 'focused' }] })
  })
  const { at } = draw(rebound)
  focusOn(at('plain'))
  press('F10', { shiftKey: true })
  press('ContextMenu')
  expect(menus()).toEqual([])
  press('m', { altKey: true })
  expect(only().contains(document.activeElement)).toBe(true)
})

test('Escape or a click outside closes the menu and gives focus back to the capsule; it opens again after', () => {
  const { at } = draw()
  rightClick(at('plain'))
  only()
  press('Escape')
  expect(menus()).toEqual([])
  expect(document.activeElement).toBe(at('plain'))
  rightClick(at('plain'))
  only()
  fireEvent.pointerDown(document.body, { button: 0 })
  fireEvent.mouseDown(document.body, { button: 0 })
  fireEvent.click(document.body, { button: 0 })
  expect(menus()).toEqual([])
  expect(document.activeElement).toBe(at('plain'))
  rightClick(at('plain'))
  expect(menus()).toHaveLength(1)
})

// Done line 2: content.menu.items in order, with labels from the text table and its Design parts marked.
test('items draw in order with their text-table labels, separators and submenu arrows, and no raw key or id', () => {
  const { at } = draw()
  rightClick(at('panel'))
  const open = only()
  const order = labelled(open, DEFAULT_NAMES)
  expect(items(open)).toEqual(order)
  // The separator sits between Help and Rename, as the items list it.
  const separators = within(open).getAllByRole('separator')
  expect(separators).toHaveLength(1)
  expect(order[1].compareDocumentPosition(separators[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(separators[0].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  // Look is written in place and Place links menus.place; both open beside the menu.
  for (const label of ['Look', 'Place']) {
    expect(item(open, label).getAttribute('aria-haspopup')).toBe('menu')
    expect(item(open, label).getAttribute('aria-expanded')).toBe('false')
  }
  for (const label of ['Fold', 'Help', 'Rename', 'Shown']) expect(item(open, label).hasAttribute('aria-haspopup')).toBe(false)
  expect(open.textContent).not.toMatch(/keys\.|menu\.|setting\.|menus\.|placement\.shown|_key/)
})

test('the menu\'s Design parts are marked for its own capsule and its design.parts reach them', () => {
  const styled = fixture(capsules => own(capsules['menus.default'], 'design.parts', {
    menu: { base: { padding: 4 } }, item: { base: { background: { token: 'surface_2' } } },
    label: { base: { font_weight: 600 } }, separator: { base: { opacity: 50 } }, submenu_arrow: { base: { opacity: 80 } } }))
  const { at } = draw(styled)
  rightClick(at('plain'))
  const open = only()
  const part = (element: Element | null) => [element?.getAttribute('data-part'), element?.getAttribute('data-part-of')]
  expect(part(open.closest('[data-part="menu"]'))).toEqual(['menu', 'menus.default'])
  for (const entry of items(open)) expect(part(entry.closest('[data-part="item"]'))).toEqual(['item', 'menus.default'])
  expect(part(open.querySelector('[data-part="label"]'))).toEqual(['label', 'menus.default'])
  expect(part(within(open).getByRole('separator').closest('[data-part="separator"]'))).toEqual(['separator', 'menus.default'])
  expect(part(item(open, 'Look').querySelector('[data-part="submenu_arrow"]'))).toEqual(['submenu_arrow', 'menus.default'])
  // The same designSheet rules a placed capsule gets (src/theme.ts) are on the page for the menu capsule.
  const sheets = [...document.querySelectorAll('style')].map(s => s.textContent).join('\n')
  for (const name of ['menu', 'item', 'label', 'separator', 'submenu_arrow'])
    expect(sheets).toContain(`[data-part-of="menus.default"][data-part="${name}"]`)
})

// Done line 3: the keyboard, the WAI-ARIA menu pattern.
test('arrow keys move through every item, disabled ones included, and Home and End jump', () => {
  const { at } = draw()
  rightClick(at('panel'))
  const list = items(only())
  expect(list).toHaveLength(DEFAULT_NAMES.length)
  expect(document.activeElement).toBe(list[0])
  for (let n = 1; n < list.length; n++) { press('ArrowDown'); expect(document.activeElement).toBe(list[n]) }
  press('ArrowUp')
  expect(document.activeElement).toBe(list[list.length - 2])
  press('Home')
  expect(document.activeElement).toBe(list[0])
  press('End')
  expect(document.activeElement).toBe(list[list.length - 1])
  // Separators never take focus.
  expect(within(only()).getAllByRole('separator').every(s => s !== document.activeElement && !(s.tabIndex >= 0))).toBe(true)
})

test('a redraw while the menu is open leaves focus on the item the person moved to', () => {
  const image = fixture(), view = draw(image)
  rightClick(view.at('panel'))
  press('ArrowDown')
  press('ArrowDown')
  const list = items(only())
  expect(document.activeElement).toBe(list[2])
  // A new image object redraws the frame and the menu, as a live update or a fold changing a capsule's box does.
  view.rerender(<ImageView image={{ ...image }} />)
  expect(document.activeElement).toBe(items(only())[2])
})

test('Right, Enter and Space open a submenu beside it; Left and Escape close only that submenu', () => {
  const { at } = draw()
  rightClick(at('panel'))
  const top = only(), look = item(top, 'Look')
  for (const open of [() => press('ArrowRight'), () => press('Enter'), () => press(' ')]) {
    act(() => look.focus())
    open()
    expect(menus()).toHaveLength(2)
    expect(look.getAttribute('aria-expanded')).toBe('true')
    const sub = menus().find(m => m !== top)!
    expect(items(sub)).toEqual(labelled(sub, ['Back', 'Pin', 'Head']))
    expect(document.activeElement).toBe(items(sub)[0])
    press('ArrowDown')
    expect(document.activeElement).toBe(items(sub)[1])
    press('ArrowLeft')
    expect(menus()).toEqual([top])
    expect(look.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(look)
  }
  press('ArrowRight')
  press('Escape')
  expect(menus()).toEqual([top])
  expect(document.activeElement).toBe(look)
  press('Escape')
  expect(menus()).toEqual([])
  expect(document.activeElement).toBe(at('panel'))
})

test('a linked menu capsule opens as a submenu with its own items, named by its title', () => {
  const { at } = draw()
  rightClick(at('panel'))
  const top = only()
  act(() => item(top, 'Place').focus())
  press('ArrowRight')
  const sub = menus().find(m => m !== top)!
  expect(sub).toBeDefined()
  expect(items(sub)).toEqual(labelled(sub, ['Back', 'Move']))
  // Ticket 2019: Move works inside the linked menu too, opening the capsule's Place-in list (src/place-in.test.tsx).
  expect(item(sub, 'Move').getAttribute('aria-disabled')).toBeNull()
  expect(item(sub, 'Move').getAttribute('aria-haspopup')).toBe('menu')
})

// Issue 1011: thirty linked menus, each linking twice to the next, are 2^30 paths. The menu opens at once, because a
// linked menu's level is built only when it is reached, and the next link still opens.
test('menus linked by two paths open without building every path', () => {
  const link = (id: string) => ({ kind: 'menu', menu: id })
  const image = fixture(capsules => {
    capsules['menus.default'] = menu('menus.default', [link('chain.0')])
    for (let i = 0; i < 30; i++) capsules[`chain.${i}`] = menu(`chain.${i}`, [link(`chain.${i + 1}`), link(`chain.${i + 1}`)])
    capsules['chain.30'] = menu('chain.30', [action('help')])
  })
  for (let i = 0; i <= 30; i++) image.text['en-GB'][`capsule.chain.${i}.title`] = { text: `Title chain.${i}` }
  const { at } = draw(image)
  rightClick(at('panel'))
  const top = only()
  act(() => item(top, 'Title chain.0').focus())
  press('ArrowRight')
  const sub = menus().find(m => m !== top)!
  expect(items(sub).map(i => i.textContent)).toEqual(['Back', 'Title chain.1', 'Title chain.1'])
})

// Ticket 2287: every submenu draws Back first, labelled by cas.menu.back; Enter or Space leaves it for the entry that
// opened it, exactly as ArrowLeft does (REQ-0032). The demo image has no cas.menu.back entry, so this also proves the
// fallback an image built before the key keeps.
test('every submenu draws Back first, and Enter, Space or a click leaves it for the entry that opened it', () => {
  const { at } = draw()
  rightClick(at('panel'))
  const top = only(), look = item(top, 'Look')
  for (const activate of [() => press('Enter'), () => press(' ')]) {
    act(() => look.focus())
    press('ArrowRight')
    expect(menus()).toHaveLength(2)
    const sub = menus().find(m => m !== top)!
    const back = items(sub)[0]
    expect(back.textContent).toBe('Back')
    expect(back.getAttribute('data-index'), 'Back is not one of the submenu\'s entries').toBe('-1')
    expect(document.activeElement).toBe(back)
    activate()
    expect(menus()).toEqual([top])
    expect(document.activeElement).toBe(look)
  }
  press('ArrowRight')
  fireEvent.click(items(menus().find(m => m !== top)!)[0])
  expect(menus()).toEqual([top])
  expect(document.activeElement).toBe(look)
})

// Done line 4: fold and help work; everything else is disabled with a reason and does nothing.
test('Fold folds the capsule whose menu it is, by click, Enter or Space, and gives focus back to it', () => {
  const { at } = draw()
  const activations = [(entry: HTMLElement) => fireEvent.click(entry), () => press('Enter'), () => press(' ')]
  let shown = true
  for (const activate of activations) {
    rightClick(at('panel').querySelector<HTMLElement>('.capsule-heading')!)
    const fold = item(only(), 'Fold')
    expect(fold.getAttribute('aria-disabled')).not.toBe('true')
    act(() => fold.focus())
    activate(fold)
    shown = !shown
    expect(at('inner') !== null, 'inner is drawn only while panel is unfolded').toBe(shown)
    expect(menus()).toEqual([])
    expect(document.activeElement).toBe(at('panel'))
  }
})

// BRN-0124: the Help dialog is a capsule (placement.target help) whose port takes the capsule's title (src/dialog.tsx).
function withHelp(): AppImage {
  const image = fixture(), line = { kind: 'text', max_bytes: 200, format: 'plain' }
  const dialog = own(capsule('help', 'frame'), 'placement.target', 'help')
  dialog.ports = [{ name: 'title', direction: 'in', value_type: line }]
  const subject = capsule('help.subject', 'text', 'help', 'children')
  subject.ports = [{ name: 'title', direction: 'in', value_type: line }]
  Object.assign(subject.declaration, { bindings: [{ port: 'title', source: { kind: 'context', ref: 'title' } }],
    content: { props: { body_key: 'help.subject.body' } } })
  Object.assign(image.capsules, { help: dialog, 'help.subject': subject })
  Object.assign(image.text['en-GB'], { 'capsule.help.title': { text: 'Help' }, 'capsule.help.subject.title': { text: 'Capsule' },
    'help.subject.body': { text: '{title}' } })
  return image
}
test('Help opens the Help panel for the capsule whose menu it is, and closing it gives focus back', () => {
  const { at } = draw(withHelp())
  for (const [id, title] of [['plain', 'Title plain'], ['inner', 'Title inner']]) {
    rightClick(at(id))
    const help = item(only(), 'Help')
    act(() => help.focus())
    press('Enter')
    expect(menus()).toEqual([])
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('[data-capsule-id="help.subject"] .text-body')?.textContent).toBe(title)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(at(id))
  }
})

test('unavailable actions, settings and parts stay disabled with their reason and do nothing', () => {
  const { at, container } = draw()
  const seen = dispatched()
  const before = container.innerHTML
  rightClick(at('panel'))
  const top = only()
  const reason = text[UNAVAILABLE]
  for (const [label, why] of [['Rename', 'Read-only without a store'], ['Shown', reason]]) {
    const entry = item(top, label)
    expect(entry.getAttribute('aria-disabled')).toBe('true')
    expect(said(entry)).toContain(why)
    act(() => entry.focus())
    for (const activate of [() => fireEvent.click(entry), () => press('Enter'), () => press(' ')]) activate()
  }
  act(() => item(top, 'Look').focus())
  press('ArrowRight')
  const sub = menus().find(m => m !== top)!
  for (const label of ['Pin', 'Head']) {
    const entry = item(sub, label)
    expect(entry.getAttribute('aria-disabled')).toBe('true')
    expect(said(entry)).toContain(reason)
    fireEvent.click(entry)
  }
  // Nothing was raised, nothing folded, no Help opened; the enabled items carry no reason.
  expect(seen.filter(name => !['fold', 'help'].includes(name))).toEqual([])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(at('inner')).not.toBeNull()
  for (const label of ['Fold', 'Help']) expect(said(item(top, label))).not.toContain(reason)
  press('Escape'); press('Escape')
  expect(container.innerHTML).toBe(before)
})

test('Fold is disabled with the reason on a capsule that doesn\'t fold, and Help never is', () => {
  const { at } = draw()
  rightClick(at('plain'))
  const open = only()
  expect(item(open, 'Fold').getAttribute('aria-disabled')).toBe('true')
  expect(said(item(open, 'Fold'))).toContain(text[UNAVAILABLE])
  expect(item(open, 'Help').getAttribute('aria-disabled')).not.toBe('true')
})

// Goal 2 (TST-0013): the Layouts entry is a menu item of kind layouts, drawn wherever a menu lists one; no menu's id
// decides it. Expected red on the base commit: Layouts went only on menus.default, straight after its Move.
test('goal 2: any menu that lists a layouts item draws Layouts there, in a submenu too, with Save layout inside', () => {
  const { at } = draw(fixture(capsules => {
    own(capsules['menus.own'], 'content.menu.items', { items: [{ kind: 'action', action: 'help', label_key: 'menu.own_help' },
      { kind: 'layouts' }, { kind: 'submenu', label_key: 'menu.look', items: [action('pin'), { kind: 'layouts' }] }, action('hide')] })
  }))
  rightClick(at('own'))
  const top = only()
  expect(items(top).map(i => i.querySelector('.menu-label')?.textContent)).toEqual(['About this', 'Layouts', 'Look', 'Hide'])
  act(() => item(top, 'Layouts').focus())
  press('ArrowRight')
  const layouts = menus().find(m => m !== top)!
  expect(items(layouts).map(i => i.querySelector('.menu-label')?.textContent)).toEqual(['Back', 'Save layout'])
  press('ArrowLeft')
  act(() => item(top, 'Look').focus())
  press('ArrowRight')
  const look = menus().find(m => m !== top)!
  expect(items(look).map(i => i.querySelector('.menu-label')?.textContent)).toEqual(['Back', 'Pin', 'Layouts'])
})

test('goal 2: the default menu without a layouts item has no Layouts, even with Move', () => {
  const { at } = draw(fixture(capsules => {
    own(capsules['menus.default'], 'content.menu.items', { items: [action('move'), action('help')] })
  }))
  rightClick(at('plain'))
  expect(items(only()).map(i => i.querySelector('.menu-label')?.textContent)).toEqual(['Move', 'Help'])
})
