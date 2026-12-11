// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0014
// Ticket 2188 spec. Separate act calls force the view update and the replacement into different commits, without
// timers, load or a mocked focus hook. The four placement snapshots go through the real ImageView; existing gesture
// suites keep proving how those snapshots are produced. Expected red: useKeepFocus only restores on a view change.
import '@testing-library/jest-dom/vitest'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { useKeepFocus } from './live-store'
import type { AppImage, Capsule } from './image'
import { withTargets, type Session } from './place-in'
import { setFixed } from './fixtures/compiled'
import demo from '../demo-image.json'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function Keeper({ view, children }: { view: unknown; children: ReactNode }) {
  useKeepFocus(view)
  return children
}

function fixture(): AppImage {
  const template = Object.values(demo.capsules as unknown as AppImage['capsules']).find(c => c.renderer === 'app' && !c.home)!
  const make = (id: string, renderer = 'group', parent = 'shelf', host = 'members') => {
    const c = structuredClone(template) as Capsule
    c.declaration.id = id; c.declaration.type = { id: renderer, version: 1 }
    c.renderer = renderer; c.settings = {}; c.text.title_key = `${id}.title`
    if (parent) c.home = { capsule: parent, revision: 1, host }; else delete c.home
    setFixed(c, 'behaviour.pop_out', false)
    setFixed(c, 'placement.moves', 'anywhere')
    return c
  }
  const entries = [make('app', 'app', ''), make('shelf', 'group', 'app', 'contents'),
    make('dest', 'group', 'app', 'contents'), make('alpha'), make('beta'), make('gamma'), make('outsider', 'group', 'dest')]
  for (const [index, id] of ['alpha', 'beta', 'gamma'].entries()) setFixed(entries.find(c => c.declaration.id === id)!, 'placement.order', index)
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    theme: demo.theme as AppImage['theme'], capsules: Object.fromEntries(entries.map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries(entries.map(c => [c.text.title_key, { text: c.declaration.id }])) } }
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const childrenOf = (container: HTMLElement, id: string) => [...at(container, id).querySelectorAll<HTMLElement>('[data-capsule-id]')]
  .filter(child => child.parentElement?.closest('[data-capsule-id]') === at(container, id)).map(child => child.dataset.capsuleId)

// This child owns the later commit, as the runtime/drawing child of App can. Advancing it never changes Keeper's
// view prop or remounts Keeper. No focus call is injected into the redraw.
function LateImage({ initial, gate }: { initial: AppImage; gate: { draw?: (image: AppImage) => void } }) {
  const [image, setImage] = useState(initial)
  useLayoutEffect(() => { gate.draw = setImage; return () => { delete gate.draw } }, [gate])
  return <ImageView image={image} />
}

// kept: the capsule stays in its parent, so the image redrawn in place (App.tsx's drawing) keeps its element rather than
// replacing it (reorder Later moves that element itself; jsdom keeps focus on a moved element where a browser drops it,
// so reorder-browser.test.mjs's D4 proves focus follows it); a capsule given a new parent is drawn anew there.
const moves: { name: string; values: [string, Session][]; shelf: string[]; dest: string[]; kept?: true }[] = [
  { name: 'reorder Earlier', values: [['alpha', { order: 1 }], ['beta', { order: 0 }]],
    shelf: ['beta', 'alpha', 'gamma'], dest: ['outsider'], kept: true },
  { name: 'reorder Later', values: [['beta', { order: 2 }], ['gamma', { order: 1 }]],
    shelf: ['alpha', 'gamma', 'beta'], dest: ['outsider'], kept: true },
  { name: 'Swap with', values: [['beta', { target: 'dest/members', order: 0 }], ['outsider', { target: 'shelf/members', order: 1 }]],
    shelf: ['alpha', 'outsider', 'gamma'], dest: ['beta'] },
  { name: 'Place-in', values: [['beta', { target: 'dest/members' }]],
    shelf: ['alpha', 'gamma'], dest: ['outsider', 'beta'] },
  { name: 'drag drop', values: [['beta', { target: 'dest/members', order: 0 }], ['outsider', { order: 1 }]],
    shelf: ['alpha', 'gamma'], dest: ['beta', 'outsider'] },
]
test.each(moves)('D1 $name: focus survives a replacement or move committed after the view update', async move => {
  const before = fixture(), after = withTargets(before, new Map(move.values)), gate: { draw?: (image: AppImage) => void } = {}
  const drawing = <LateImage initial={before} gate={gate} />
  const view = render(<Keeper view={before}>{drawing}</Keeper>)
  expect(childrenOf(view.container, 'shelf')).toEqual(['alpha', 'beta', 'gamma'])
  const original = at(view.container, 'beta')
  act(() => original.focus())
  expect(original).toHaveFocus()
  // Commit one: the parent's live view changes, but the old focused element is still connected.
  view.rerender(<Keeper view={after}>{drawing}</Keeper>)
  expect(original).toHaveFocus()
  expect(at(view.container, 'beta')).toBe(original)
  // Commit two: only the drawing child updates. Even an effect on every Keeper render cannot handle this case.
  act(() => gate.draw!(after))
  if (move.kept) expect(at(view.container, 'beta'), 'the same element').toBe(original)
  else {
    expect(original.isConnected).toBe(false)
    expect(at(view.container, 'beta')).not.toBe(original)
  }
  expect(childrenOf(view.container, 'shelf')).toEqual(move.shelf)
  expect(childrenOf(view.container, 'dest')).toEqual(move.dest)
  expect(view.container.querySelectorAll('[role="alert"]')).toHaveLength(0)
  await waitFor(() => expect(at(view.container, 'beta')).toHaveFocus())
})

// Small DOM fixtures isolate the remaining focus contract from menus' and dialogs' own focus-return mechanisms.
function Target({ generation }: { generation: number }) {
  return <section data-capsule-id="target" tabIndex={0}>
    <input aria-label="Title" data-part="title" data-part-of="target" />
    <input key={generation} aria-label="Editor" data-part="editor" data-part-of="target" />
  </section>
}
function surroundings(target: ReactNode) {
  return <>{target}<section data-capsule-id="other" tabIndex={0}>
    <textarea aria-label="Other editor" /></section>
    <div role="menu"><button role="menuitem">Menu choice</button></div>
    <div role="dialog"><input aria-label="Dialog editor" /></div>
    <input aria-label="Outside editor" /></>
}
function start() {
  let viewKey = {}
  const tree = (node: ReactNode) => <Keeper view={viewKey}>{surroundings(node)}</Keeper>
  const view = render(tree(<Target generation={0} />))
  return { ...view, draw: (node: ReactNode, key?: object) => { if (key) viewKey = key; view.rerender(tree(node)) },
    target: () => at(view.container, 'target'), editor: () => view.getByRole('textbox', { name: 'Editor' }) }
}

test('D1 the same part, rather than the capsule or its first part, regains focus with an unchanged view', async () => {
  const view = start(), original = view.editor(), section = view.target()
  act(() => original.focus())
  view.draw(<Target generation={1} />)
  expect(original.isConnected).toBe(false)
  expect(view.target()).toBe(section)
  expect(section.isConnected).toBe(true)
  await waitFor(() => expect(view.editor()).toHaveFocus())
})

test('D1 focus returns when a missing target is drawn in a later commit without another view change', async () => {
  const view = start()
  act(() => view.target().focus())
  view.draw(null, {})
  expect(document.body).toHaveFocus()
  view.draw(<Target generation={1} />)
  await waitFor(() => expect(view.target()).toHaveFocus())
})

test.each(['other capsule', 'menu', 'dialog', 'outside control', 'typing in another capsule'])(
  'D2 a person who moves to %s while the target is absent keeps that focus', async destination => {
    const view = start()
    act(() => view.target().focus())
    view.draw(null)
    const chosen = destination === 'other capsule' ? at(view.container, 'other')
      : destination === 'menu' ? view.getByRole('menuitem')
      : destination === 'dialog' ? view.getByRole('textbox', { name: 'Dialog editor' })
      : destination === 'outside control' ? view.getByRole('textbox', { name: 'Outside editor' })
      : view.getByRole('textbox', { name: 'Other editor' })
    act(() => chosen.focus())
    if (chosen instanceof HTMLInputElement || chosen instanceof HTMLTextAreaElement) fireEvent.change(chosen, { target: { value: 'still typing' } })
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    view.draw(<Target generation={1} />)
    // Flush asynchronous DOM observers too, so an eager or delayed focus thief fails this control.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(chosen).toHaveFocus()
    expect(focus).not.toHaveBeenCalled()
    if (chosen instanceof HTMLInputElement || chosen instanceof HTMLTextAreaElement) expect(chosen.value).toBe('still typing')
  })

test.each(['removed', 'hidden', 'folded away'])('D2 a target %s and not drawn again leaves focus on the body', async reason => {
  const before = fixture(), after = structuredClone(before)
  if (reason === 'removed') delete after.capsules.beta
  if (reason === 'hidden') setFixed(after.capsules.beta, 'placement.shown', false)
  if (reason === 'folded away') {
    setFixed(after.capsules.shelf, 'behaviour.foldable', true)
    setFixed(after.capsules.shelf, 'behaviour.folded_default', true)
  }
  const view = render(<Keeper view={before}><ImageView image={before} /></Keeper>)
  const original = at(view.container, 'beta')
  act(() => original.focus())
  view.rerender(<Keeper view={after}><ImageView image={after} /></Keeper>)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(original.isConnected).toBe(false)
  expect(at(view.container, 'beta')).toBeNull()
  expect(document.body).toHaveFocus()
})

test('D2 moving outside and then blurring does not revive the old capsule focus', async () => {
  const view = start()
  act(() => view.target().focus())
  view.draw(null)
  const outside = view.getByRole('textbox', { name: 'Outside editor' })
  act(() => { outside.focus(); outside.blur() })
  view.draw(<Target generation={1} />, {})
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(document.body).toHaveFocus()
})

test.each(['capsule', 'part'])('D3 unchanged %s focus causes no extra focus calls on redraws', async which => {
  const view = start(), focused = which === 'capsule' ? view.target() : view.editor()
  act(() => focused.focus())
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  for (let revision = 0; revision < 3; revision++) view.draw(<Target generation={0} />, {})
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(focused).toHaveFocus()
  expect(focus).not.toHaveBeenCalled()
})

test('D3 unmounting the focus keeper cancels pending restoration', async () => {
  const view = start()
  act(() => view.target().focus())
  view.draw(null)
  view.unmount()
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  render(<Target generation={1} />)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(document.body).toHaveFocus()
  expect(focus).not.toHaveBeenCalled()
})
