// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0030 REQ-0032 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { setting, type AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import cas from './fixtures/cas-unlocked'
import css from './style.css?raw'
let sheet: HTMLStyleElement
beforeEach(async () => {
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  sheet = document.createElement('style'); sheet.textContent = css; document.head.append(sheet)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); sheet.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})
const at = (id: string) => document.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
function fixture() {
  const image = structuredClone(cas) as unknown as AppImage
  setFixed(image.capsules['cas.bar.right'], 'behaviour.show', 'always')
  setFixed(image.capsules['cas.bar.right'], 'placement.phone', 'keep')
  setFixed(image.capsules['cas.dock'], 'appearance.show_title', false)
  const bindings = setting(image.capsules['keymaps.default'], 'content.keymap.bindings') as { bindings: unknown[] }
  setFixed(image.capsules['keymaps.default'], 'content.keymap.bindings', { bindings: [...bindings.bindings,
    { trigger: { kind: 'chord', chord: { key: 'f', modifiers: ['alt'] } }, target: { kind: 'action', action: 'fold' }, scope: 'focused' }] })
  return image
}

test('native keyboard commands commit Fold and Help before the next command on a title-less capsule', () => {
  render(<ImageView image={fixture()} />)
  const panel = at('cas.dock')
  act(() => panel.focus())
  act(() => {
    panel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'f', altKey: true }))
    expect(at('cas.dock.notes')).toBeNull()
    panel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'F1' }))
    expect(screen.getByRole('dialog')).toBeDefined()
  })
})

test('an opened frameless menu leaves a linked menu capsule framed', () => {
  const image = fixture(), menu = image.capsules['menus.default']
  const linked = structuredClone(menu)
  linked.declaration.id = 'menus.frameless_probe'
  image.capsules[linked.declaration.id] = linked
  setFixed(menu, 'appearance.frameless', true)
  setFixed(menu, 'design.parts', { menu: { base: { background: '#123456', border_width: 4, shadow: 'deep' } } })
  setFixed(linked, 'appearance.frameless', false)
  setFixed(linked, 'content.menu.items', { items: [{ kind: 'action', action: 'help' }] })
  setFixed(menu, 'content.menu.items', { items: [{ kind: 'menu', menu: linked.declaration.id }] })
  render(<ImageView image={image} />)
  fireEvent.contextMenu(at('cas.dock'))
  const top = screen.getByRole('menu')
  expect(getComputedStyle(top).backgroundColor).toBe('rgba(0, 0, 0, 0)')
  expect(getComputedStyle(top).borderTopWidth).toBe('0px')
  expect(getComputedStyle(top).boxShadow).toBe('none')
  act(() => screen.getByRole('menuitem').focus())
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
  const sub = screen.getAllByRole('menu').find(element => element !== top)!
  expect(sub.getAttribute('data-part-of')).toBe(linked.declaration.id)
  expect(sub.getAttribute('data-frameless')).toBeNull()
  expect(sub.style.border).toBe('')
})
