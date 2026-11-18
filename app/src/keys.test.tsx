// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
// trace: BRN-0026 TST-0011 TST-0020
// trace: BRN-0017 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0033 IMP-0019
// trace: REQ-0034 IMP-0020 TST-0018
// trace: REQ-0029 ARC-0015 IMP-0015
// trace: REQ-0030 IMP-0017 TST-0014
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { readImage, type AppImage, type Capsule } from './image'
import demo from '../demo-image.json'

// jsdom has no PointerEvent. This stand-in carries the one field the controller reads beyond MouseEvent's.
class TestPointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 }
}
beforeEach(async () => {
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  // jsdom has no native dialog API; help-browser.test.mjs checks the actual modal and focus behavior.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
})
afterEach(() => { cleanup(); Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function capsule(id: string, renderer = 'text', parent = 'app', host = 'contents'): Capsule {
  const type = renderer === 'frame' ? 'panel' : renderer
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {},
    ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function image(...entries: Capsule[]): AppImage {
  const root = capsule('app', 'app', '')
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against, theme: demo.theme as AppImage['theme'],
    capsules: Object.fromEntries([root, ...entries].map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries([root, ...entries].map(c => [c.text.title_key, { text: `Title ${c.declaration.id}` }])) } }
}
function own(c: Capsule, key: string, value: unknown, policy = 'on') { c.settings[key] = { policy, layers: { own: { value } } }; return c }
function keymap(id: string, ...bindings: unknown[]) { return own(capsule(id, 'keymap', ''), 'content.keymap.bindings', { bindings }) }
const chord = (key: string, ...modifiers: string[]) => ({ kind: 'chord', chord: { key, modifiers } })
const act_ = (action: string) => ({ kind: 'action', action })
const input = () => window.capsuleInput!()
function draw(fixture: AppImage) {
  const view = render(<ImageView image={fixture} />)
  const at = (id: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  return { ...view, at }
}
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })

test('Tab and Shift+Tab move through drawn capsules in placement order and skip anything not drawn', () => {
  const frame = capsule('frame', 'frame'), late = own(capsule('late'), 'placement.order', 5)
  const { at } = draw(image(frame, capsule('inner', 'text', 'frame', 'children'), late, capsule('gone'),
    own(capsule('hidden'), 'placement.shown', false)))
  at('gone').style.display = 'none'
  const order: string[] = []
  for (let i = 0; i < 5; i++) { press('Tab'); order.push((document.activeElement as HTMLElement).dataset.capsuleId!) }
  expect(order).toEqual(['app', 'frame', 'inner', 'late', 'app'])
  press('Tab', { shiftKey: true })
  expect(document.activeElement).toBe(at('late'))
  expect(input().focused).toBe('late')
  // Focus that lands inside a capsule's markup moves to the capsule itself.
  const heading = at('inner').querySelector<HTMLElement>('.capsule-heading')!
  heading.tabIndex = -1
  act(() => heading.focus())
  expect(document.activeElement).toBe(at('inner'))
  expect([...document.querySelectorAll<HTMLElement>('[tabindex]')].every(e => e === heading ||
    e.hasAttribute('data-capsule-id') || (e.hasAttribute('data-docked-grip') && e.tabIndex === -1))).toBe(true)
})

// The editing bar's Undo is a focus stop and is disabled without a store: Tab stayed on the bar for good (PR 673).
test('Tab passes over a disabled focus stop instead of staying where it was', () => {
  const { at } = draw(image(capsule('first'), own(capsule('second'), 'placement.order', 5)))
  const disabled = document.createElement('button')
  disabled.setAttribute('data-focus-stop', ''); disabled.disabled = true
  at('first').append(disabled)
  act(() => at('first').focus())
  press('Tab')
  expect(document.activeElement).toBe(at('second'))
  press('Tab', { shiftKey: true })
  expect(document.activeElement).toBe(at('first'))
})

test('the emitted demo loads both keymaps without errors or clashes and Escape is focused-only', async () => {
  const compiled = await readImage(demo)
  const { at } = draw(compiled)
  expect(input()).toMatchObject({ raised: [], clashes: [], errors: [] })
  press('Escape')
  expect(input().raised).toEqual([])
  act(() => at('climate.guard').focus())
  press('Escape')
  expect(input().raised).toEqual([{ capsule: 'climate.guard', keymap: 'keymaps.default', scope: 'focused',
    trigger: chord('escape'), target: act_('close') }])
  press('d', { ctrlKey: true, shiftKey: true })
  expect(input().raised[1]).toMatchObject({ capsule: 'climate.guard', scope: 'global',
    target: { kind: 'setting', setting: 'appearance.debug_colour', do: 'cycle' } })
})

test('a capsule uses keymaps.default plus the keymap its fixed interaction.keymap layers select', () => {
  const typed = capsule('typed'); typed.settings['interaction.keymap'] = { policy: 'on', layers: { type_default: { value: 'keys.type' } } }
  const mine = capsule('mine'); mine.settings['interaction.keymap'] = { policy: 'on',
    layers: { type_default: { value: 'keys.type' }, own: { value: 'keys.own' } } }
  const { at } = draw(image(typed, mine, own(capsule('off'), 'interaction.keymap', 'keys.own', 'off'),
    keymap('keymaps.default', { trigger: chord('f1'), target: act_('help'), scope: 'focused' }),
    keymap('keys.type', { trigger: chord('t'), target: act_('fold'), scope: 'focused' }),
    keymap('keys.own', { trigger: chord('o'), target: act_('pin'), scope: 'focused' })))
  const raised = (id: string, key: string) => { act(() => at(id).focus()); const n = input().raised.length; press(key); return input().raised.slice(n).map(r => r.keymap) }
  expect(raised('typed', 't')).toEqual(['keys.type'])
  expect(raised('mine', 't')).toEqual([])
  expect(raised('mine', 'o')).toEqual(['keys.own'])
  expect(raised('mine', 'F1')).toEqual(['keymaps.default'])
  expect(raised('off', 'o')).toEqual([])
  expect(raised('off', 'F1')).toEqual(['keymaps.default'])
  expect(input().errors).toEqual([])
})

test('global, focused and hovered scopes follow focus inside and the pointer over the using capsule', () => {
  const frame = own(capsule('frame', 'frame'), 'interaction.keymap', 'keys.frame')
  const { at } = draw(image(frame, capsule('inner', 'text', 'frame', 'children'), capsule('other'),
    keymap('keys.frame', { trigger: chord('g', 'alt'), target: act_('zoom'), scope: 'global' },
      // rename only raises its target: fold would fold the frame and move focus off inner (src/fold.tsx).
      { trigger: chord('f', 'alt'), target: act_('rename'), scope: 'focused' },
      { trigger: chord('h', 'alt'), target: act_('help'), scope: 'hovered' })))
  const fired = (key: string) => { const n = input().raised.length; press(key, { altKey: true }); return input().raised.slice(n).map(r => r.capsule) }
  // A global key acts on the focused capsule, or the app when nothing has focus.
  expect(fired('g')).toEqual(['app'])
  expect(fired('f')).toEqual([])
  act(() => at('inner').focus())
  expect(fired('f')).toEqual(['frame'])
  expect(fired('g')).toEqual(['inner'])
  act(() => at('other').focus())
  expect(fired('f')).toEqual([])
  expect(fired('h')).toEqual([])
  fireEvent.pointerOver(at('inner'))
  expect(input().hovered).toBe('inner')
  expect(fired('h')).toEqual(['frame'])
  fireEvent.pointerOut(at('inner'), { relatedTarget: at('other') })
  expect(fired('h')).toEqual([])
})

test.each(['keymaps.default', 'keys.a'])('pointer movement restores %s hovered bindings after window refocus', keymapId => {
  const { at } = draw(image(own(capsule('a'), 'interaction.keymap', keymapId),
    keymap(keymapId, { trigger: { kind: 'hold_wheel', hold: ['ctrl'] }, target: act_('zoom'), scope: 'hovered' })))
  fireEvent.pointerOver(at('a'))
  expect(input().hovered).toBe('a')
  act(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')) })
  expect(input().hovered).toBeUndefined()
  fireEvent.pointerMove(at('a'))
  expect(input().hovered).toBe('a')
  expect(fireEvent.wheel(at('a'), { deltaY: 100, ctrlKey: true })).toBe(false)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 'a', keymap: keymapId,
    scope: 'hovered', target: act_('zoom'), direction: 'forward', steps: 1 })])
})

test('stationary hovered wheel and click bindings recover after window refocus', () => {
  const { at } = draw(image(own(capsule('a'), 'interaction.keymap', 'keys.a'),
    keymap('keys.a', { trigger: { kind: 'hold_wheel', hold: ['ctrl'] }, target: act_('zoom'), scope: 'hovered' },
      { trigger: { kind: 'hold_click', hold: ['alt'], button: 'left' }, target: act_('pin'), scope: 'hovered' })))
  const refocus = () => act(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')) })
  fireEvent.pointerOver(at('a')); refocus()
  const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100, ctrlKey: true })
  fireEvent(at('a'), wheel)
  expect(wheel.defaultPrevented).toBe(true)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 'a', target: act_('zoom'), steps: 1 })])
  refocus()
  expect(fireEvent.click(at('a'), { altKey: true })).toBe(false)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 'a', target: act_('zoom') }),
    expect.objectContaining({ capsule: 'a', target: act_('pin') })])
})

test('a wheel over a gap clears stale hover and raises no hovered binding after refocus', () => {
  const { at } = draw(image(capsule('a'), capsule('b'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl'] }, target: act_('zoom'), scope: 'hovered' })))
  fireEvent.pointerOver(at('a'))
  act(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')) })
  expect(fireEvent.wheel(document.body, { deltaY: 100, ctrlKey: true })).toBe(true)
  expect(input().raised).toEqual([])
  // A gap must also clear an existing capsule hover without needing a boundary event.
  fireEvent.pointerOver(at('a'))
  expect(fireEvent.wheel(document.body, { deltaY: 100, ctrlKey: true })).toBe(true)
  expect(input().hovered).toBeUndefined()
  expect(input().raised).toEqual([])
})

test.each(['wheel', 'pointerdown', 'pointerup', 'click', 'auxclick', 'contextmenu', 'pointermove', 'pointerover'])(
  '%s refreshes hover from its target capsule or gap without intervening movement', type => {
    const { at } = draw(image(capsule('a'), capsule('b')))
    fireEvent.pointerOver(at('a'))
    act(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')) })
    const event = () => type.startsWith('pointer') ? new PointerEvent(type, { bubbles: true, button: 0 }) :
      type === 'wheel' ? new WheelEvent(type, { bubbles: true, deltaY: 100 }) : new MouseEvent(type, { bubbles: true })
    fireEvent(at('b').querySelector('.capsule-heading')!, event())
    expect(input().hovered).toBe('b')
    fireEvent(document.body, event())
    expect(input().hovered).toBeUndefined()
    expect(input().raised).toEqual([])
  })

test('pointer movement refreshes stale hover scope before a wheel gesture', () => {
  const { at } = draw(image(capsule('a'), capsule('b'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl'], preview: true }, target: act_('zoom'), scope: 'hovered' })))
  const turn = (id: string) => fireEvent.wheel(at(id), { deltaY: 100, ctrlKey: true })
  fireEvent.pointerOver(at('a')); turn('a'); turn('a')
  expect(input().preview).toMatchObject({ capsule: 'a', steps: 2 })
  fireEvent.pointerMove(at('b'))
  expect(input().hovered).toBe('b')
  expect(input().preview).toBeUndefined()
  turn('b'); fireEvent.keyUp(document.body, { key: 'Control' })
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 'b', scope: 'hovered', steps: 1 })])
})

test('chords use the physical key for shifted characters and sequences need each step within a second', () => {
  let now = 1000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'),
    keymap('keys.t', { trigger: chord('1', 'shift'), target: act_('pin'), scope: 'focused' },
      { trigger: { kind: 'sequence', steps: [{ key: 'g' }, { key: 'r' }] }, target: { kind: 'capsule', capsule: 't', do: 'focus' }, scope: 'global' })))
  act(() => at('t').focus())
  press('!', { code: 'Digit1', shiftKey: true })
  expect(input().raised.map(r => r.target)).toEqual([act_('pin')])
  expect(press('g')).toBe(false)
  now += 900; press('r')
  expect(input().raised[1].target).toEqual({ kind: 'capsule', capsule: 't', do: 'focus' })
  press('g'); now += 1100; press('r')
  expect(input().raised).toHaveLength(2)
  press('g', { repeat: true }); press('r')
  expect(input().raised).toHaveLength(2)
})

test('held wheel steps each notch, and with preview acts once when the held keys are let go', () => {
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl', 'alt'], preview: true }, target: act_('switch_layout'), scope: 'global' }),
    keymap('keys.t', { trigger: { kind: 'hold_wheel', hold: ['shift'] }, target: { kind: 'setting', setting: 'content.table.page_size', do: 'step', step: 25 }, scope: 'hovered' })))
  fireEvent.pointerOver(at('t'))
  expect(fireEvent.wheel(at('t'), { deltaX: 100, shiftKey: true })).toBe(false)
  fireEvent.wheel(at('t'), { deltaY: -100, shiftKey: true })
  expect(input().raised.map(r => [r.direction, r.steps])).toEqual([['forward', 1], ['back', 1]])
  fireEvent.wheel(at('t'), { deltaY: 100, shiftKey: true, ctrlKey: true })
  expect(input().raised).toHaveLength(2)
  for (const deltaY of [100, 100, 100, -100]) fireEvent.wheel(at('t'), { deltaY, ctrlKey: true, altKey: true })
  expect(input().preview).toMatchObject({ target: act_('switch_layout'), direction: 'forward', steps: 2 })
  expect(input().raised).toHaveLength(2)
  fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
  expect(input().preview).toBeUndefined()
  expect(input().raised[2]).toMatchObject({ capsule: 'app', target: act_('switch_layout'), direction: 'forward', steps: 2 })
  fireEvent.wheel(at('t'), { deltaY: 100, ctrlKey: true, altKey: true })
  act(() => { window.dispatchEvent(new Event('blur')) })
  fireEvent.keyUp(document.body, { key: 'Control' })
  expect(input().raised).toHaveLength(3)
})

test('a key a binding took stays held back from the browser while it repeats, and raises once', () => {
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'),
    keymap('keys.t', { trigger: chord('space'), target: act_('activate'), scope: 'focused' })))
  act(() => at('t').focus())
  const down = (init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ', code: 'Space', ...init })
    at('t').dispatchEvent(event); return event
  }
  expect(down().defaultPrevented).toBe(true)
  expect(down({ repeat: true }).defaultPrevented).toBe(true)
  expect(down({ repeat: true }).defaultPrevented).toBe(true)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 't', target: act_('activate') })])
  fireEvent.keyUp(at('t'), { key: ' ', code: 'Space' })
  expect(down({ repeat: true }).defaultPrevented).toBe(false)
  expect(down().defaultPrevented).toBe(true)
  expect(input().raised).toHaveLength(2)
})

test.each([undefined, 'a'])('a global wheel preview keeps its count across hovered capsules with focus %s', focused => {
  const { at } = draw(image(capsule('a'), capsule('b'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl', 'alt'], preview: true }, target: act_('switch_layout'), scope: 'global' })))
  if (focused) act(() => at(focused).focus())
  const turn = (id: string) => fireEvent.wheel(at(id), { deltaY: 100, ctrlKey: true, altKey: true })
  fireEvent.pointerOver(at('a')); turn('a'); turn('a')
  expect(input().preview).toMatchObject({ capsule: focused ?? 'app', steps: 2 })
  fireEvent.pointerOut(at('a'), { relatedTarget: at('b') }); fireEvent.pointerOver(at('b'))
  expect(input().preview).toMatchObject({ capsule: focused ?? 'app', steps: 2 })
  turn('b')
  expect(input().preview).toMatchObject({ capsule: focused ?? 'app', steps: 3 })
  expect(input().raised).toEqual([])
  fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
  expect(input().preview).toBeUndefined()
  expect(input().raised).toEqual([expect.objectContaining({ capsule: focused ?? 'app', scope: 'global',
    target: act_('switch_layout'), direction: 'forward', steps: 3 })])
})

// Ticket 2618: the app hears each step of a held preview (capsule-preview, null when it ends) to draw the chosen layout.
// Escape while held ends it with nothing raised. A redraw that removes the focused capsule's element, as a preview does,
// fires focusout while the element is still in the document; that doesn't end the hold, but focus really leaving does.
test('2618 a held preview is raised at each step, Escape ends it, and only real focus loss ends it', async () => {
  const { at } = draw(image(capsule('a'), capsule('b'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl', 'alt'], preview: true }, target: act_('switch_layout'), scope: 'global' })))
  const seen: unknown[] = [], heard = (event: Event) => seen.push((event as CustomEvent).detail?.steps ?? null)
  document.addEventListener('capsule-preview', heard)
  try {
    const turn = (deltaY = 100) => fireEvent.wheel(at('a'), { deltaY, ctrlKey: true, altKey: true })
    act(() => at('a').focus())
    turn(); turn(); turn(-100)
    expect(seen).toEqual([1, 2, 1])
    press('Escape', { ctrlKey: true, altKey: true })
    expect(seen).toEqual([1, 2, 1, null])
    expect(input().preview).toBeUndefined()
    fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
    expect(input().raised, 'letting go after Escape raises nothing').toEqual([])
    // A focusout raised while the focused element is being removed, then the element gone: the hold carries on.
    turn()
    const removed = at('a'), parent = removed.parentElement!
    fireEvent.focusOut(removed, { relatedTarget: null })
    parent.removeChild(removed)
    await act(async () => {})
    parent.appendChild(removed)
    expect(input().preview).toMatchObject({ steps: 1 })
    // Focus leaving the app with the element still there ends it.
    fireEvent.focusOut(at('a'), { relatedTarget: null })
    await act(async () => {})
    expect(input().preview).toBeUndefined()
    expect(seen.at(-1)).toBeNull()
  } finally { document.removeEventListener('capsule-preview', heard) }
})

test('a built-in hovered wheel preview or sequence belongs to its hovered capsule', () => {
  const { at } = draw(image(capsule('a'), capsule('b'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl', 'alt'], preview: true }, target: act_('switch_layout'), scope: 'hovered' },
      { trigger: { kind: 'sequence', steps: [{ key: 'h' }, { key: 'j' }] }, target: act_('help'), scope: 'hovered' })))
  const turn = (id: string) => fireEvent.wheel(at(id), { deltaY: 100, ctrlKey: true, altKey: true })
  const release = () => fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
  fireEvent.pointerOver(at('a')); turn('a')
  expect(input().preview).toMatchObject({ target: act_('switch_layout'), steps: 1 })
  fireEvent.pointerOver(at('b'))
  expect(input().preview).toBeUndefined()
  release()
  expect(input().raised).toEqual([])
  turn('b'); fireEvent.pointerOver(at('b')); turn('b'); release()
  expect(input().raised).toEqual([expect.objectContaining({ target: act_('switch_layout'), direction: 'forward', steps: 2 })])
  fireEvent.pointerOver(at('a')); press('h'); fireEvent.pointerOver(at('b')); press('j')
  expect(input().raised).toHaveLength(1)
  press('h'); press('j')
  expect(input().raised[1]).toMatchObject({ capsule: 'b', target: act_('help') })
})

test('a built-in hovered wheel preview is cancelled when pointer movement changes its capsule', () => {
  const { at } = draw(image(capsule('a'), capsule('b'),
    keymap('keymaps.default', { trigger: { kind: 'hold_wheel', hold: ['ctrl', 'alt'], preview: true }, target: act_('switch_layout'), scope: 'hovered' })))
  const release = () => fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
  fireEvent.pointerOver(at('a'))
  fireEvent.wheel(at('a'), { deltaY: 100, ctrlKey: true, altKey: true })
  expect(input().preview).toMatchObject({ capsule: 'a', steps: 1 })
  fireEvent.pointerMove(at('b'))
  expect(input().preview).toBeUndefined()
  release()
  expect(input().raised).toEqual([])
})

test.each(['focused', 'hovered'])('a %s wheel preview stays active while the pointer moves within its using capsule', scope => {
  const frame = own(capsule('frame', 'frame'), 'interaction.keymap', 'keys.frame')
  const { at } = draw(image(frame, capsule('inner', 'text', 'frame', 'children'), capsule('other'),
    keymap('keys.frame', { trigger: { kind: 'hold_wheel', hold: ['ctrl', 'alt'], preview: true }, target: act_('switch_layout'), scope })))
  act(() => at('frame').focus())
  const turn = (id: string) => fireEvent.wheel(at(id), { deltaY: 100, ctrlKey: true, altKey: true })
  fireEvent.pointerOver(at('frame')); turn('frame')
  fireEvent.pointerOver(at('inner')); turn('inner')
  expect(input().preview).toMatchObject({ capsule: 'frame', steps: 2 })
  fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 'frame', scope, steps: 2 })])
  turn('inner')
  if (scope === 'focused') act(() => at('other').focus())
  else fireEvent.pointerOver(at('other'))
  expect(input().preview).toBeUndefined()
  fireEvent.keyUp(document.body, { key: 'Alt', ctrlKey: true })
  expect(input().raised).toHaveLength(1)
})

test('held keys with a click raise only with exactly those keys, and record the pointer', () => {
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'),
    keymap('keys.t', { trigger: { kind: 'hold_click', hold: ['alt'], button: 'left' }, target: act_('move'), scope: 'hovered' },
      { trigger: { kind: 'hold_click', hold: ['ctrl'], button: 'right' }, target: { kind: 'menu', menu: 'menus.t' }, scope: 'focused' })))
  fireEvent.pointerOver(at('t'))
  fireEvent.click(at('t'), { altKey: true, shiftKey: true })
  fireEvent.click(at('t'))
  expect(input().raised).toEqual([])
  expect(fireEvent.click(at('t'), { altKey: true })).toBe(false)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 't', target: act_('move'), pointer: { x: 0, y: 0 } })])
  act(() => at('t').focus())
  expect(fireEvent.contextMenu(at('t'), { button: 2, ctrlKey: true })).toBe(false)
  fireEvent(at('t'), new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2, ctrlKey: true }))
  expect(input().raised[1].target).toEqual({ kind: 'menu', menu: 'menus.t' })
})

test('focus a click gives keeps the focus ring off until a key is pressed or focus moves on', () => {
  const { at } = draw(image(capsule('t'), capsule('u')))
  fireEvent.pointerDown(at('t'), { button: 0, pointerId: 1 })
  expect([document.activeElement, at('t').hasAttribute('data-pointer-focus')]).toEqual([at('t'), true])
  fireEvent.keyDown(at('t'), { key: 'Shift' })
  expect(at('t').hasAttribute('data-pointer-focus')).toBe(false)
  fireEvent.pointerDown(at('t'), { button: 0, pointerId: 1 })
  act(() => { at('u').focus() })
  expect([at('t').hasAttribute('data-pointer-focus'), at('u').hasAttribute('data-pointer-focus')]).toEqual([false, false])
})

test('a click on another capsule leaves the first one no click mark, so keys bring its focus ring back', () => {
  const { at } = draw(image(capsule('t'), capsule('u')))
  fireEvent.pointerDown(at('t'), { button: 0, pointerId: 1 })
  fireEvent.pointerDown(at('u'), { button: 0, pointerId: 1 })
  fireEvent.keyDown(at('u'), { key: 'Tab' })
  act(() => { at('t').focus() })
  expect([at('t').hasAttribute('data-pointer-focus'), at('u').hasAttribute('data-pointer-focus')]).toEqual([false, false])
})

test('a long press raises after its time unless released or moved off the capsule first', () => {
  vi.useFakeTimers()
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'), capsule('u'),
    keymap('keys.t', { trigger: { kind: 'long_press', ms: 500 }, target: act_('behaviours'), scope: 'focused' })))
  const down = () => fireEvent.pointerDown(at('t'), { button: 0, pointerId: 1 })
  down(); vi.advanceTimersByTime(499); fireEvent.pointerUp(at('t'))
  vi.advanceTimersByTime(10)
  down(); fireEvent.pointerMove(at('u'), { pointerId: 1 }); vi.advanceTimersByTime(600)
  expect(input().raised).toEqual([])
  down(); fireEvent.pointerMove(at('t'), { pointerId: 1 }); vi.advanceTimersByTime(500)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 't', target: act_('behaviours') })])
  expect(fireEvent.click(at('t'))).toBe(false)
})

test.each(['pointerout', 'pointerleave', 'blur'])('a pending focused long press cancels on %s', event => {
  vi.useFakeTimers()
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'),
    keymap('keys.t', { trigger: { kind: 'long_press', ms: 500 }, target: act_('behaviours'), scope: 'focused' })))
  const down = () => fireEvent.pointerDown(at('t'), { button: 0, pointerId: 1 })
  down(); vi.advanceTimersByTime(200)
  if (event === 'blur') act(() => { window.dispatchEvent(new Event('blur')) })
  else fireEvent(at('t'), new PointerEvent(event, { pointerId: 1, relatedTarget: null }))
  vi.advanceTimersByTime(600)
  expect(input().raised).toEqual([])
  if (event === 'blur') act(() => { window.dispatchEvent(new Event('focus')) })
  // Cancelling a press leaves the next gesture usable.
  down(); vi.advanceTimersByTime(500)
  expect(input().raised).toEqual([expect.objectContaining({ capsule: 't', target: act_('behaviours') })])
})

test('clashes are reported with their keys and keymaps, and the clashing keys raise nothing', () => {
  const clashes: unknown[] = []
  document.addEventListener('capsule-keymap-clash', (e => clashes.push((e as CustomEvent).detail)) as EventListener)
  const { at } = draw(image(own(capsule('a'), 'interaction.keymap', 'keys.a'), own(capsule('b'), 'interaction.keymap', 'keys.b'),
    keymap('keys.a', { trigger: chord('k', 'ctrl'), target: act_('pin'), scope: 'global' },
      { trigger: chord('g'), target: act_('fold'), scope: 'focused' },
      { trigger: chord('x'), target: act_('hide'), scope: 'focused' }, { trigger: chord('x'), target: act_('help'), scope: 'focused' }),
    keymap('keys.b', { trigger: chord('k', 'ctrl'), target: act_('zoom'), scope: 'global' },
      { trigger: { kind: 'sequence', steps: [{ key: 'g' }, { key: 'o' }] }, target: act_('close'), scope: 'global' })))
  expect(input().clashes).toEqual([{ keys: ['ctrl+k'], keymaps: ['keys.a', 'keys.b'], capsules: ['a', 'b'] }])
  press('k', { ctrlKey: true })
  act(() => at('a').focus())
  expect(input().clashes.slice(1)).toEqual([{ keys: ['x'], keymaps: ['keys.a'], capsules: ['a'] }])
  press('x'); press('g')
  expect(input().clashes[2]).toEqual({ keys: ['g', 'g → o'], keymaps: ['keys.a', 'keys.b'], capsules: ['a', 'b'] })
  expect(input().clashes).toHaveLength(3)
  expect(input().raised).toEqual([])
  expect(clashes).toEqual(input().clashes)
})

test('one dispatch point records declared targets as copies and runs nothing', () => {
  const fixture = image(own(capsule('t'), 'interaction.keymap', 'keys.t'), capsule('u'),
    keymap('keys.t', { trigger: chord('u'), target: { kind: 'capsule', capsule: 'u', do: 'focus' }, scope: 'focused' },
      { trigger: chord('p', 'alt'), target: { kind: 'setting', setting: 'placement.shown', do: 'toggle' }, scope: 'focused' }))
  const before = structuredClone(fixture), events: unknown[] = []
  const { at, container } = draw(fixture)
  container.addEventListener('capsule-dispatch', e => events.push((e as CustomEvent).detail))
  act(() => at('t').focus())
  press('u'); press('p', { altKey: true })
  expect(document.activeElement).toBe(at('t'))
  expect(at('t')).not.toBeNull()
  expect(fixture).toEqual(before)
  const first = input()
  expect(events).toEqual(first.raised)
  first.raised[0].target.capsule = 'changed'
  expect(input().raised[0].target).toEqual({ kind: 'capsule', capsule: 'u', do: 'focus' })
  expect(typeof window.capsuleBoxes).toBe('function')
})

test('a started sequence survives focus and pointer moves while its binding stays active, and only then', () => {
  const frame = own(capsule('frame', 'frame'), 'interaction.keymap', 'keys.frame')
  const { at } = draw(image(frame, capsule('inner', 'text', 'frame', 'children'), capsule('other'),
    keymap('keys.frame', { trigger: { kind: 'sequence', steps: [{ key: 'g' }, { key: 'r' }] }, target: act_('zoom'), scope: 'global' },
      { trigger: { kind: 'sequence', steps: [{ key: 'h' }, { key: 'j' }, { key: 'k' }] }, target: act_('help'), scope: 'hovered' })))
  const raised = () => input().raised.map(r => r.target.action)
  press('g'); fireEvent.pointerOver(at('other')); act(() => at('other').focus()); press('r')
  expect(raised()).toEqual(['zoom'])
  fireEvent.pointerOver(at('frame'))
  press('h'); fireEvent.pointerOver(at('inner')); press('j'); fireEvent.pointerOver(at('frame')); press('k')
  expect(raised()).toEqual(['zoom', 'help'])
  press('h'); fireEvent.pointerOver(at('other')); press('j'); fireEvent.pointerOver(at('frame')); press('k')
  expect(raised()).toEqual(['zoom', 'help'])
  // A step that only completes a binding which wasn't active for the earlier steps raises nothing.
  fireEvent.pointerOver(at('other')); press('h'); press('j'); fireEvent.pointerOver(at('frame')); press('k')
  expect(raised()).toEqual(['zoom', 'help'])
})

test('overlapping sequence starts stay viable, so g, g, g, r completes g → g → r once', () => {
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'), capsule('u'),
    keymap('keys.t', { trigger: { kind: 'sequence', steps: [{ key: 'g' }, { key: 'g' }, { key: 'r' }] }, target: act_('zoom'), scope: 'global' },
      { trigger: { kind: 'sequence', steps: [{ key: 'a' }, { key: 'b' }, { key: 'a' }] }, target: act_('pin'), scope: 'focused' })))
  for (const key of ['g', 'g', 'g', 'r']) press(key)
  expect(input().raised.map(r => r.target.action)).toEqual(['zoom'])
  press('g'); press('g'); press('r'); press('r')
  expect(input().raised.map(r => r.target.action)).toEqual(['zoom', 'zoom'])
  // The overlapping start still needs its binding in scope for every step.
  act(() => at('t').focus())
  for (const key of ['a', 'b', 'a', 'b', 'a']) press(key)
  expect(input().raised.map(r => r.target.action)).toEqual(['zoom', 'zoom', 'pin'])
  press('a'); press('b'); act(() => at('u').focus()); act(() => at('t').focus()); press('a')
  expect(input().raised).toHaveLength(3)
})

test('bindings, targets and keymaps are checked against the keymap schema, and malformed ones are skipped', () => {
  const good = { trigger: chord('w'), target: act_('pin'), scope: 'focused' }
  const bad = [
    { trigger: chord('a'), target: { kind: 'action' }, scope: 'focused' },
    { ...good, enabled: 'false' },
    { ...good, target: { kind: 'setting', setting: 'content.table.page_size', do: 'grow' } },
    { ...good, target: { kind: 'capsule', capsule: 'x', do: 'focus', extra: 1 } },
    { ...good, label_key: 'Not A Key' },
    { ...good, trigger: { kind: 'chord', chord: { key: 'w', modifiers: ['ctrl', 'ctrl'] } } },
    { ...good, trigger: { kind: 'sequence', steps: [{ key: 'g' }] } },
    { ...good, target: { kind: 'setting', setting: 'x', do: 'step', step: '1.5x' } },
  ]
  const odd = own(capsule('keys.odd', 'keymap', ''), 'content.keymap.bindings', { bindings: [good], extra: true })
  const { at } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.t'), own(capsule('u'), 'interaction.keymap', 'keys.odd'), odd,
    keymap('keys.t', ...bad, good, { ...good, trigger: chord('s'), target: { kind: 'setting', setting: 'x', do: 'step', step: '2.5' }, enabled: true })))
  expect(input().errors).toEqual([...bad.map((_, i) => ({ capsule: 't', keymap: 'keys.t', message: `Key binding ${i + 1} does not match the keymap schema.` })),
    { capsule: 'u', keymap: 'keys.odd', message: 'The keymap does not match the keymap schema.' }])
  act(() => at('t').focus())
  for (const key of ['a', 'w', 's']) press(key)
  expect(input().raised.map(r => r.trigger)).toEqual([chord('w'), chord('s')])
  act(() => at('u').focus())
  press('w')
  expect(input().raised).toHaveLength(2)
})

test('unknown keymaps and malformed bindings are reported, and unmounting removes the controller', () => {
  const { at, unmount } = draw(image(own(capsule('t'), 'interaction.keymap', 'keys.none'), own(capsule('u'), 'interaction.keymap', 'keys.bad'),
    keymap('keys.bad', { trigger: { kind: 'long_press', ms: 50 }, target: act_('pin'), scope: 'focused' },
      { trigger: chord('q'), target: act_('pin'), scope: 'everywhere' }, { trigger: chord('w'), target: act_('pin'), scope: 'focused' })))
  expect(input().errors).toEqual([{ capsule: 't', keymap: 'keys.none', message: 'Missing compiled keymap or bindings.' },
    { capsule: 'u', keymap: 'keys.bad', message: 'Key binding 1 does not match the keymap schema.' },
    { capsule: 'u', keymap: 'keys.bad', message: 'Key binding 2 does not match the keymap schema.' }])
  act(() => at('u').focus())
  press('w')
  const snapshot = window.capsuleInput!
  expect(snapshot().raised).toHaveLength(1)
  unmount()
  expect(window.capsuleInput).toBeUndefined()
  expect(window.capsuleBoxes).toBeUndefined()
  fireEvent.keyDown(document.body, { key: 'w' })
  expect(snapshot()).toMatchObject({ focused: undefined, raised: [expect.anything()] })
})

// Goal 2 (TST-0013): the app's own keymap, whose focused and hovered keys follow whichever capsule has them, is the one
// the root capsule's interaction.keymap names, not the id keymaps.default. Expected red on the base commit: only a
// keymap with that id followed focus, and it did so whatever the root named.
test.each(['keys.root', 'keymaps.default'])('goal 2: the keymap the root names (%s) is the app\'s, so its focused keys follow focus', id => {
  const root = (fixture: AppImage) => own(fixture.capsules.app, 'interaction.keymap', id)
  const child = own(capsule('child'), 'interaction.keymap', 'keys.unused', 'off')
  const fixture = image(child, keymap(id, { trigger: chord('f1'), target: act_('help'), scope: 'focused' }))
  root(fixture)
  const { at } = draw(fixture)
  act(() => at('child').focus())
  press('F1')
  expect(input().raised.map(r => [r.capsule, r.keymap])).toEqual([['child', id]])
  expect(input().errors).toEqual([])
})

test('goal 2: a keymap called keymaps.default is no one\'s when the root names another', () => {
  const child = own(capsule('child'), 'interaction.keymap', 'keys.unused', 'off')
  const fixture = image(child, keymap('keys.root', { trigger: chord('f1'), target: act_('help'), scope: 'focused' }),
    keymap('keymaps.default', { trigger: chord('f2'), target: act_('fold'), scope: 'focused' }))
  own(fixture.capsules.app, 'interaction.keymap', 'keys.root')
  const { at } = draw(fixture)
  act(() => at('child').focus())
  press('F2')
  expect(input().raised).toEqual([])
  press('F1')
  expect(input().raised.map(r => [r.capsule, r.keymap])).toEqual([['child', 'keys.root']])
})
