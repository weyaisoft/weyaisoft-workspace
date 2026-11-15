// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 ARC-0012 IMP-0014 TST-0012
// trace: REQ-0033 REQ-0036 IMP-0012 IMP-0019 IMP-0005
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { frameImage, pages } from './fixtures/frame'
import { arrange, frameProps, lastStop, pageName, pageNamed, type Frame } from './frame'
import type { AppImage, Capsule } from './image'

let width = 1440
beforeEach(() => { width = 1440; vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => width) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); history.replaceState(null, '', '/') })

type Values = Parameters<typeof frameImage>[0]
function draw(values?: Values, pageId?: string) {
  const view = render(<ImageView image={frameImage(values)} pageId={pageId} />)
  const at = (id: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
  return { ...view, at }
}
const heading = (element: HTMLElement) => element.querySelector<HTMLElement>(':scope > .capsule-heading')!
const ids = (element: Element, selector = '[data-capsule-id]') => [...element.querySelectorAll(selector)].map(e => e.getAttribute('data-capsule-id'))
// A bar's slot sits in its edge's container.
const containerOf = (element: HTMLElement) => element.closest('.bar-slot')!.parentElement!.className
const slotted = (edge: Element) => [...edge.children].map(e => e.getAttribute('data-slot-for'))
// Every element the app draws sits inside a capsule's outer element (the app's own included).
// Every drawn element belongs to a capsule, except the setting fields' two screen-reader live regions, which are drawn
// beside the capsules so a redraw never re-inserts them (setting-field.tsx SettingAnnouncer). Each is a bare text holder
// with the class that clips it to nothing, so nothing visible can hide behind the mark.
function allTagged(container: HTMLElement) {
  return [...container.querySelectorAll('*')].every(element => element.closest('[data-capsule-id]') ||
    (element.matches('.setting-announce[data-setting-announce]') && !element.firstElementChild))
}

test('bars sit on their layout.edge in layout.edge_order at layout.thickness', () => {
  const { at } = draw()
  expect(['cas.header', 'cas.bar.top', 'cas.bar.left', 'cas.navigation', 'cas.bar.right', 'cas.bar.bottom'].map(id => at(id)!.dataset.edge))
    .toEqual(['top', 'top', 'left', 'left', 'right', 'bottom'])
  const top = at('cas.app')!.querySelector<HTMLElement>('.edge-top')!, left = at('cas.app')!.querySelector<HTMLElement>('.edge-left')!
  expect(slotted(top)).toEqual(['cas.header', 'cas.bar.top'])
  expect(slotted(left)).toEqual(['cas.bar.left', 'cas.navigation'])
  // An open top or bottom bar's thickness is its least height: it grows to hold its content (ticket 2785).
  expect([at('cas.header')!.style.minHeight, at('cas.header')!.style.height]).toEqual(['72px', ''])
  expect(at('cas.navigation')!.style.width).toBe('224px')
  expect(at('cas.bar.right')!.style.width).toBe('264px')
  expect([at('cas.bar.bottom')!.style.minHeight, at('cas.bar.bottom')!.style.height]).toEqual(['48px', ''])
  const moved = draw({ 'cas.bar.left': { 'layout.edge_order': 9 } })
  expect(slotted(moved.at('cas.app')!.querySelector('.edge-left')!)).toEqual(['cas.navigation', 'cas.bar.left'])
})

test('a press on a manual bar grip toggles it, while a resize consumes its following click', () => {
  const { at } = draw({ 'cas.bar.bottom': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual' } })
  const bar = at('cas.bar.bottom')!
  fireEvent.click(bar)
  const grip = bar.querySelector<HTMLElement>('.bar-grip')!
  fireEvent.mouseDown(grip, { clientY: 800 }); fireEvent.mouseUp(window)
  fireEvent.click(grip)
  expect(bar.dataset.state).toBe('closed')
  fireEvent.click(bar)
  const resizing = bar.querySelector<HTMLElement>('.bar-grip')!
  fireEvent.mouseDown(resizing, { clientY: 800 }); fireEvent.mouseMove(window, { clientY: 750 }); fireEvent.mouseUp(window)
  fireEvent.click(resizing)
  expect(bar.dataset.state).toBe('open')
})

test('a resizable bar is resized by dragging its grip within its min and max thickness; a fixed one has no grip', () => {
  const { at } = draw({ 'cas.bar.left': { 'layout.min_thickness': 100, 'layout.max_thickness': 320 }, 'cas.bar.right': { 'layout.resizable': false } })
  const grip = at('cas.bar.left')!.querySelector<HTMLElement>('.bar-grip')!
  fireEvent.mouseDown(grip, { clientX: 200 })
  fireEvent.mouseMove(window, { clientX: 260 })
  expect(at('cas.bar.left')!.style.width).toBe('260px')
  fireEvent.mouseMove(window, { clientX: 900 })
  expect(at('cas.bar.left')!.style.width).toBe('320px')
  fireEvent.mouseMove(window, { clientX: 0 })
  expect(at('cas.bar.left')!.style.width).toBe('100px')
  fireEvent.mouseUp(window)
  fireEvent.mouseMove(window, { clientX: 300 })
  expect(at('cas.bar.left')!.style.width).toBe('100px')
  cleanup()
  // A bottom bar grows as its grip moves up.
  const bottom = draw().at
  fireEvent.mouseDown(bottom('cas.bar.bottom')!.querySelector('.bar-grip')!, { clientY: 500 })
  fireEvent.mouseMove(window, { clientY: 450 })
  expect(bottom('cas.bar.bottom')!.style.minHeight).toBe('98px')
  fireEvent.mouseUp(window)
  cleanup()
  expect(draw({ 'cas.bar.right': { 'layout.resizable': false } }).at('cas.bar.right')!.querySelector('.bar-grip')).toBeNull()
})

test('behaviour.show: always stays open, slide opens and closes by hand, hover opens under the pointer', () => {
  const always = draw().at
  fireEvent.click(heading(always('cas.bar.left')!))
  expect(always('cas.bar.left')!.dataset.state).toBe('open')
  expect(always('cas.bar.left.text')!.dataset.form).toBe('full')
  cleanup()
  const slide = draw({ 'cas.bar.left': { 'behaviour.show': 'slide' } }).at
  expect(slide('cas.bar.left')!.dataset).toMatchObject({ state: 'closed', show: 'slide', form: 'rail' })
  fireEvent.click(heading(slide('cas.bar.left')!))
  expect(slide('cas.bar.left')!.dataset).toMatchObject({ state: 'open', form: 'full' })
  fireEvent.click(heading(slide('cas.bar.left')!))
  expect(slide('cas.bar.left')!.dataset.state).toBe('closed')
  cleanup()
  const hover = draw({ 'cas.bar.left': { 'behaviour.show': 'hover' } }).at
  expect(hover('cas.bar.left')!.dataset.state).toBe('closed')
  const hoverSlot = hover('cas.bar.left')!.closest('.bar-slot')!
  fireEvent.pointerEnter(hoverSlot)
  expect(hover('cas.bar.left')!.dataset).toMatchObject({ state: 'open', show: 'hover', form: 'full' })
  fireEvent.pointerLeave(hoverSlot)
  expect(hover('cas.bar.left')!.dataset.state).toBe('closed')
  cleanup()
  // A slide bar opened by hand also closes when the pointer leaves its slot, and every slide or hover bar closes
  // when the window loses focus.
  const left = draw({ 'cas.bar.left': { 'behaviour.show': 'slide' }, 'cas.bar.right': { 'behaviour.show': 'hover' } }).at
  fireEvent.click(heading(left('cas.bar.left')!))
  fireEvent.pointerLeave(left('cas.bar.left')!.closest('.bar-slot')!)
  expect(left('cas.bar.left')!.dataset.state).toBe('closed')
  fireEvent.click(heading(left('cas.bar.left')!))
  fireEvent.pointerEnter(left('cas.bar.right')!.closest('.bar-slot')!)
  expect([left('cas.bar.left')!.dataset.state, left('cas.bar.right')!.dataset.state]).toEqual(['open', 'open'])
  act(() => { window.dispatchEvent(new Event('blur')) })
  expect([left('cas.bar.left')!.dataset.state, left('cas.bar.right')!.dataset.state]).toEqual(['closed', 'closed'])
  expect(left('cas.header')!.dataset.state).toBe('open')
})

test('behaviour.opens: by hand toggles on the bar itself only; on selection opens with focus and closes when it leaves', () => {
  const manual = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual' } }).at
  act(() => manual('cas.bar.left.text')!.focus())
  expect(manual('cas.bar.left')!.dataset.state).toBe('closed')
  fireEvent.click(manual('cas.bar.left.text')!)
  expect(manual('cas.bar.left')!.dataset.state).toBe('closed')
  fireEvent.click(heading(manual('cas.bar.left')!))
  expect(manual('cas.bar.left')!.dataset.state).toBe('open')
  cleanup()
  const selection = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'selection' } }).at
  const child = selection('cas.bar.left.text')!
  expect(child.dataset.form).toBe('compact')
  act(() => child.focus())
  expect(selection('cas.bar.left')!.dataset.state).toBe('open')
  // The same element stays drawn and focused: opening redraws in place.
  expect(selection('cas.bar.left.text')).toBe(child)
  expect(document.activeElement).toBe(child)
  expect(child.dataset.form).toBe('full')
  act(() => selection('cas.pages.home')!.focus())
  expect(selection('cas.bar.left')!.dataset.state).toBe('closed')
})

test('behaviour.closed: a rail keeps compact children at min thickness, a strip is a thin bare edge, nothing leaves an edge zone', () => {
  const rail = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'layout.min_thickness': 60 } }).at
  expect(rail('cas.bar.left')!.dataset.form).toBe('rail')
  expect(rail('cas.bar.left')!.style.width).toBe('60px')
  expect(rail('cas.bar.left.text')!.dataset.form).toBe('compact')
  cleanup()
  const strip = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'strip' } }).at
  expect(strip('cas.bar.left')!.dataset.form).toBe('strip')
  expect(strip('cas.bar.left')!.style.width).toBe('8px')
  expect(strip('cas.bar.left.text')).toBeNull()
  fireEvent.click(strip('cas.bar.left')!)
  expect(strip('cas.bar.left')!.dataset.state).toBe('open')
  cleanup()
  const hidden = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'hidden' } })
  expect(hidden.at('cas.bar.left')).toBeNull()
  expect(hidden.at('cas.bar.left.text')).toBeNull()
  const zone = hidden.container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')!
  expect(zone.className).toContain('zone-left')
  // The zone holds the bar's ordered place on its edge, before the navigation (edge order 4).
  expect(slotted(hidden.container.querySelector('.edge-left')!)).toEqual(['cas.bar.left', 'cas.navigation'])
  expect(zone.parentElement!.dataset.slotFor).toBe('cas.bar.left')
  expect(allTagged(hidden.container)).toBe(true)
  fireEvent.click(zone)
  expect(hidden.at('cas.bar.left')!.dataset.state).toBe('open')
  expect(hidden.container.querySelector('[data-zone-for]')).toBeNull()
  cleanup()
  const hovered = draw({ 'cas.bar.right': { 'behaviour.show': 'hover', 'behaviour.closed': 'hidden' } })
  const slot = hovered.container.querySelector('[data-slot-for="cas.bar.right"]')!
  fireEvent.pointerEnter(slot)
  expect(hovered.at('cas.bar.right')!.dataset.state).toBe('open')
  expect(hovered.at('cas.dock')).not.toBeNull()
  fireEvent.pointerLeave(slot)
  expect(hovered.at('cas.bar.right')).toBeNull()
  expect(slot.querySelector('[data-zone-for="cas.bar.right"]')).not.toBeNull()
})

test('a hidden manual bar returns focus to its zone when Enter or Space closes it', () => {
  const hidden = draw({
    'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual', 'behaviour.closed': 'hidden' },
  })
  const zone = () => hidden.container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')!
  const section = () => hidden.at('cas.bar.left')!

  act(() => zone().focus())
  expect(section().dataset.state).toBe('open')
  expect(document.activeElement).toBe(section())
  fireEvent.keyDown(section(), { key: 'Enter' })
  expect(section()).toBeNull()
  expect(document.activeElement).toBe(zone())

  fireEvent.keyDown(zone(), { key: ' ' })
  expect(section().dataset.state).toBe('open')
  expect(document.activeElement).toBe(section())
  fireEvent.keyDown(section(), { key: ' ' })
  expect(section()).toBeNull()
  expect(document.activeElement).toBe(zone())
})

test('a hidden manual bar returns focus to its zone when a focused section is clicked closed', () => {
  const hidden = draw({
    'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual', 'behaviour.closed': 'hidden' },
  })
  const zone = hidden.container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')!
  act(() => zone.focus())
  const section = hidden.at('cas.bar.left')!
  expect(section.dataset.state).toBe('open')
  act(() => section.querySelector<HTMLElement>('.capsule-heading')!.focus())
  fireEvent.click(section.querySelector<HTMLElement>('.capsule-heading')!)
  expect(hidden.at('cas.bar.left')).toBeNull()
  expect(document.activeElement).toBe(
    hidden.container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]'),
  )
})

test('behaviour.push: push takes space beside the page, float lies over it', () => {
  const pushed = draw().at
  expect(containerOf(pushed('cas.bar.right')!)).toContain('edge-right')
  expect(pushed('cas.bar.right')!.dataset.push).toBe('push')
  cleanup()
  const floated = draw({ 'cas.bar.right': { 'behaviour.push': 'float' } }).at
  expect(containerOf(floated('cas.bar.right')!)).toContain('float-right')
  expect(floated('cas.bar.right')!.closest('.frame-float')!.parentElement!.className).toBe('frame-main')
  expect(floated('cas.bar.right')!.dataset.push).toBe('float')
})

test('below 700 px a floating bar the phone rule moves takes its own space, and one it keeps still floats', () => {
  width = 375
  try {
    const { at } = draw({ 'cas.bar.bottom': { 'behaviour.push': 'float', 'placement.phone': 'top' },
      'cas.bar.top': { 'behaviour.push': 'float', 'placement.phone': 'keep' },
      'cas.bar.left': { 'behaviour.push': 'float', 'placement.phone': 'keep' } })
    expect([at('cas.bar.bottom')!.dataset.edge, at('cas.bar.bottom')!.dataset.push]).toEqual(['top', 'push'])
    expect(containerOf(at('cas.bar.bottom')!)).toContain('edge-top')
    for (const [id, edge] of [['cas.bar.top', 'top'], ['cas.bar.left', 'left']]) {
      expect(at(id)!.dataset.push).toBe('float')
      expect(containerOf(at(id)!)).toContain(`float-${edge}`)
    }
  } finally { width = 1440 }
})

test('below 700 px placement.phone keeps, hides or moves a bar to the top or bottom; at 375 px', () => {
  width = 375
  const phone = draw({ 'cas.bar.left': { 'placement.phone': 'keep' }, 'cas.bar.right': { 'placement.phone': 'hide' },
    'cas.bar.bottom': { 'placement.phone': 'top' } })
  expect(phone.at('cas.bar.left')!.dataset.edge).toBe('left')
  expect(phone.at('cas.bar.right')).toBeNull()
  expect(phone.at('cas.dock')).toBeNull()
  expect(phone.container.querySelector('[data-zone-for="cas.bar.right"]')).toBeNull()
  expect(phone.at('cas.bar.bottom')!.dataset.edge).toBe('top')
  // Ticket 2707: on a phone an open top or bottom bar's thickness is its least height, so controls that wrap to
  // another row stay inside it.
  expect(phone.at('cas.bar.bottom')!.style.minHeight).toBe('48px')
  expect(phone.at('cas.bar.bottom')!.style.height).toBe('')
  expect(phone.at('cas.navigation')!.dataset.edge).toBe('bottom')
  // A side bar moved to the bottom fits its contents: its 224 px thickness is a width, never a height, and it has no grip.
  expect(phone.at('cas.navigation')!.style.height).toBe('')
  expect(phone.at('cas.navigation')!.style.width).toBe('')
  expect(phone.at('cas.navigation')!.querySelector(':scope > .bar-grip')).toBeNull()
  expect(allTagged(phone.container)).toBe(true)
  // Widening past 700 px puts them back.
  width = 1440
  act(() => { window.dispatchEvent(new Event('resize')) })
  expect(phone.at('cas.bar.right')!.dataset.edge).toBe('right')
  expect(phone.at('cas.bar.bottom')!.dataset.edge).toBe('bottom')
  expect(phone.at('cas.navigation')!.dataset.edge).toBe('left')
  expect(phone.at('cas.navigation')!.style.width).toBe('224px')
})

test('a dock shows one child in full and the others as tabs; choosing another shows that one instead', () => {
  const { at } = draw()
  const forms = () => ['notes', 'activity', 'reference'].map(name => at(`cas.dock.${name}`)!.dataset.form)
  expect(forms()).toEqual(['full', 'compact', 'compact'])
  fireEvent.click(at('cas.dock.activity')!)
  expect(forms()).toEqual(['compact', 'full', 'compact'])
  expect(at('cas.dock.activity')!.dataset.selected).toBe('true')
  fireEvent.keyDown(at('cas.dock.reference')!, { key: 'Enter' })
  expect(forms()).toEqual(['compact', 'compact', 'full'])
  cleanup()
  const icons = draw({ 'cas.dock': { 'behaviour.tabs': false } }).at
  expect(['notes', 'activity', 'reference'].map(name => icons(`cas.dock.${name}`)!.dataset.form)).toEqual(['full', 'icon', 'icon'])
  fireEvent.click(icons('cas.dock.reference')!)
  expect(['notes', 'activity', 'reference'].map(name => icons(`cas.dock.${name}`)!.dataset.form)).toEqual(['icon', 'icon', 'full'])
})

test('header tabs and navigation switch the shown page, and only the selected page is drawn', () => {
  const { at, container } = draw()
  const shown = () => pages.filter(page => at(page))
  expect(shown()).toEqual(['cas.pages.home'])
  expect(at('cas.header.tab0')!.getAttribute('aria-current')).toBe('page')
  fireEvent.click(at('cas.header.tab1')!)
  expect(shown()).toEqual(['cas.pages.settings'])
  expect(at('cas.pages.settings.text')).not.toBeNull()
  expect(at('cas.pages.home.text')).toBeNull()
  expect([at('cas.header.tab1')!.dataset.selected, at('cas.navigation.tab1')!.dataset.selected]).toEqual(['true', 'true'])
  expect(at('cas.header.tab0')!.dataset.selected).toBe('false')
  fireEvent.click(at('cas.navigation.tab2')!)
  expect(shown()).toEqual(['cas.pages.support'])
  fireEvent.keyDown(at('cas.navigation.tab0')!, { key: ' ' })
  expect(shown()).toEqual(['cas.pages.home'])
  expect(ids(container).filter(id => id?.startsWith('cas.pages.'))).toEqual(['cas.pages.home', 'cas.pages.home.text'])
  cleanup()
  expect(pages.filter(page => draw(undefined, 'cas.pages.support').at(page))).toEqual(['cas.pages.support'])
})

// Issue 703: choosing a page is a page change, recorded in the address (?page=, which a reload or shared link opens), so
// the browser's Back and Forward return to the page before and after it.
test('choosing a page records it in the address, and Back and Forward show the page they return to', async () => {
  const { at } = draw()
  const shown = () => pages.filter(page => at(page))
  const entries = history.length
  fireEvent.click(at('cas.header.tab1')!)
  expect(new URLSearchParams(location.search).get('page')).toBe('settings')
  // Choosing the page already shown adds no entry.
  fireEvent.click(at('cas.navigation.tab1')!)
  expect(history.length).toBe(entries + 1)
  const traverse = (go: () => void) => act(() => new Promise<void>(done => { addEventListener('popstate', () => done(), { once: true }); go() }))
  await traverse(() => history.back())
  expect(shown()).toEqual(['cas.pages.home'])
  expect(at('cas.header.tab0')!.getAttribute('aria-current')).toBe('page')
  await traverse(() => history.forward())
  expect(shown()).toEqual(['cas.pages.settings'])
})

// Fernhouse's walkthrough: the address showed its world's ids (?page=blank.today) and the tab said Capsuleer. A page is
// written by the shortest end of its id no other page shares, an address naming a page by that name or by its id opens
// it, and the tab takes the app's title.
test('the address names a page by the end of its id, either opens it, and the tab is named after the app', () => {
  expect(['blank.today', 'blank.plants'].map(id => pageName(['blank.today', 'blank.plants'], id))).toEqual(['today', 'plants'])
  const shared = ['shop.pages.home', 'cas.pages.home', 'cas.pages.map']
  expect(shared.map(id => pageName(shared, id))).toEqual(['shop.pages.home', 'cas.pages.home', 'map'])
  expect(pageName(['home', 'cas.home'], 'cas.home')).toBe('cas.home')
  expect([pageNamed(shared, 'map'), pageNamed(shared, 'cas.pages.map'), pageNamed(shared, 'home'), pageNamed(shared, null)])
    .toEqual(['cas.pages.map', 'cas.pages.map', undefined, undefined])
  const { at } = draw(undefined, 'settings')
  expect(pages.filter(page => at(page))).toEqual(['cas.pages.settings'])
  expect(document.title).toBe('Title cas.app')
})

// Issue 703: CAS writes ?page= itself now, so an address can outlive its page; it opens on the first page, not an error.
test('an address naming a page this app does not hold shows the first page', () => {
  const { at, container } = draw(undefined, 'cas.pages.removed')
  expect(pages.filter(page => at(page))).toEqual(['cas.pages.home'])
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('a tab bound to a record that is not a placed page stays a plain tab', () => {
  const image = frameImage()
  image.capsules['cas.header.tab0'].family = { binding: { kind: 'record', key: 'lounge' } }
  const { container } = render(<ImageView image={image} />)
  const plain = container.querySelector<HTMLElement>('[data-capsule-id="cas.header.tab0"]')!
  expect(plain.dataset.selected).toBeUndefined()
  fireEvent.click(plain)
  expect(container.querySelector('[data-capsule-id="cas.pages.home"]')).not.toBeNull()
})

// Goal 6: a compiled value that doesn't fit its setting is ignored before the frame reads it (src/store.ts fittedImage),
// so the bar draws with the catalogue default and says once, on itself, what was ignored and why.
test('a bad bar setting is reported at that bar and the rest of the frame still draws', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { at } = draw({ 'cas.bar.left': { 'behaviour.show': 'sideways' } })
  expect([...at('cas.bar.left')!.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)).toEqual(
    ['behaviour.show: the compiled own value is ignored: value: expected one of always, slide, hover, got "sideways".'])
  expect(screen.getByText('Title cas.bar.right')).not.toBeNull()
})

test.each([
  {}, { 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'rail' } },
  { 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'strip' } },
  { 'cas.bar.left': { 'behaviour.show': 'hover', 'behaviour.closed': 'hidden' } },
  { 'cas.bar.right': { 'behaviour.push': 'float' } },
] as Values[])('every drawn element stays inside a capsule (%o)', values => {
  const { container } = draw(values)
  expect(allTagged(container)).toBe(true)
})

test('a zone is a named button: focus opens its bar and moves focus in; Escape or focus leaving closes it', () => {
  const { at, container } = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'hidden' } })
  const zone = () => container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')
  expect([zone()!.getAttribute('role'), zone()!.tabIndex, zone()!.getAttribute('aria-label')]).toEqual(['button', 0, 'Title cas.bar.left'])
  act(() => zone()!.focus())
  expect(at('cas.bar.left')!.dataset.state).toBe('open')
  expect(document.activeElement).toBe(at('cas.bar.left'))
  fireEvent.keyDown(at('cas.bar.left')!, { key: 'Escape' })
  expect(at('cas.bar.left')).toBeNull()
  // Focus goes back to the zone, and that doesn't reopen the bar.
  expect(document.activeElement).toBe(zone())
  fireEvent.keyDown(zone()!, { key: 'Enter' })
  expect(document.activeElement).toBe(at('cas.bar.left'))
  act(() => at('cas.pages.home')!.focus())
  expect(at('cas.bar.left')).toBeNull()
  expect(zone()).not.toBeNull()
})

// Goal 8: Shift+Tab walks into a bar that opens on focus from its far end, the mirror of Tab, then leaves it closed.
test('Shift+Tab onto a zone opens its bar at its last stop and walks back through it; Tab opens it at the bar itself', () => {
  const { at, container } = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'hidden' } })
  const zone = () => container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')
  const press = (shiftKey: boolean) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey })
  const focusKey = () => {
    const element = document.activeElement as HTMLElement
    return `${element.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}${element.hasAttribute('data-capsule-id') ? '' : ` ${element.className}`}`
  }
  act(() => at('cas.navigation')!.focus())
  press(true)
  expect(at('cas.bar.left')!.dataset.state).toBe('open')
  const bar = at('cas.bar.left')!, inside = [bar, ...bar.querySelectorAll<HTMLElement>('[data-capsule-id], [data-focus-stop]')]
  expect(inside.length).toBeGreaterThan(1)
  expect(document.activeElement).toBe(inside[inside.length - 1])
  // Each Shift+Tab steps back one stop inside the bar, reaching the bar itself last; the next leaves and closes it.
  const walked = [focusKey()]
  for (let i = 1; i < inside.length; i++) { press(true); walked.push(focusKey()) }
  expect(walked).toEqual(inside.reverse().map(element => {
    const owner = element.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')
    return element.hasAttribute('data-capsule-id') ? owner : `${owner} ${element.className}`
  }))
  expect(document.activeElement).toBe(at('cas.bar.left'))
  press(true)
  expect(at('cas.bar.left')).toBeNull()
  expect(zone()).not.toBeNull()
  // Tab forward onto the zone opens the bar with focus on the bar itself, as before.
  press(false)
  expect(at('cas.bar.left')!.dataset.state).toBe('open')
  expect(document.activeElement).toBe(at('cas.bar.left'))
})

// The backward flag lasts only while the Shift+Tab is down: after its key-up, or a lost window focus, a zone focused
// some other way (a screen reader, the window coming back) opens at the bar itself; Ctrl+Shift+Tab is not a step back.
test.each([
  ['after the key comes up', () => fireEvent.keyUp(window, { key: 'Tab', shiftKey: true })],
  ['after the window loses focus', () => fireEvent.blur(window)],
  ['for Ctrl+Shift+Tab', () => {}],
])('a zone focused %s opens at the bar itself', (_, between) => {
  const { at, container } = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'hidden' } })
  const zone = container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')!
  fireEvent.keyDown(window, { key: 'Tab', shiftKey: true, ctrlKey: _ === 'for Ctrl+Shift+Tab' })
  between()
  act(() => zone.focus())
  expect(at('cas.bar.left')!.dataset.state).toBe('open')
  expect(document.activeElement).toBe(at('cas.bar.left'))
})

test('Shift+Tab onto a strip bar that opens on focus opens it at its last stop; one opened by hand keeps focus', () => {
  const selection = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'selection', 'behaviour.closed': 'strip' } }).at
  act(() => selection('cas.navigation')!.focus())
  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
  expect(selection('cas.bar.left')!.dataset.state).toBe('open')
  const bar = selection('cas.bar.left')!, inside = bar.querySelectorAll<HTMLElement>('[data-capsule-id], [data-focus-stop]')
  expect(document.activeElement).toBe(inside[inside.length - 1])
  cleanup()
  const manual = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual', 'behaviour.closed': 'strip' } }).at
  act(() => manual('cas.navigation')!.focus())
  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(manual('cas.bar.left'))
  expect(manual('cas.bar.left')!.dataset.state).toBe('closed')
  // Opening it by hand afterwards leaves focus on the bar.
  fireEvent.keyDown(manual('cas.bar.left')!, { key: 'Enter' })
  expect(manual('cas.bar.left')!.dataset.state).toBe('open')
  expect(document.activeElement).toBe(manual('cas.bar.left'))
})

test('lastStop is the last drawn capsule or focus stop in a bar, or the bar itself when it holds none', () => {
  const bar = document.createElement('section')
  bar.innerHTML = '<section data-capsule-id="a" tabindex="0"><button data-focus-stop="">x</button></section>' +
    '<button>plain</button><section data-capsule-id="b" tabindex="0" hidden></section>' +
    '<div style="display: none"><button data-focus-stop="">gone</button></div>'
  document.body.append(bar)
  expect(lastStop(bar)).toBe(bar.querySelector('[data-focus-stop]'))
  const empty = document.createElement('section')
  document.body.append(empty)
  expect(lastStop(empty)).toBe(empty)
  bar.remove(); empty.remove()
})

test('Enter and Space open and close a bar that opens by hand, as a click does', () => {
  const { at } = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual' } })
  fireEvent.keyDown(at('cas.bar.left')!, { key: 'Enter' })
  expect(at('cas.bar.left')!.dataset.state).toBe('open')
  fireEvent.keyDown(at('cas.bar.left')!, { key: ' ' })
  expect(at('cas.bar.left')!.dataset.state).toBe('closed')
  // A key on a child capsule is the child's, not the bar's.
  fireEvent.keyDown(at('cas.bar.left.text')!, { key: 'Enter' })
  expect(at('cas.bar.left')!.dataset.state).toBe('closed')
})

test('Enter closes a manual hidden bar and returns focus to its zone', () => {
  const { at, container } = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'manual', 'behaviour.closed': 'hidden' } })
  const zone = () => container.querySelector<HTMLElement>('[data-zone-for="cas.bar.left"]')
  act(() => zone()!.focus())
  expect(document.activeElement).toBe(at('cas.bar.left'))
  fireEvent.keyDown(at('cas.bar.left')!, { key: 'Enter' })
  expect(at('cas.bar.left')).toBeNull()
  expect(document.activeElement).toBe(zone())
})

test('page and dock tabs ignore a key a keymap binding already took', () => {
  const { at } = draw()
  // keys.ts consumes a bound key in a capture listener on the document and prevents its default.
  const consume = (event: KeyboardEvent) => { if (event.key === 'Enter') event.preventDefault() }
  document.addEventListener('keydown', consume, true)
  try {
    fireEvent.keyDown(at('cas.header.tab1')!, { key: 'Enter' })
    fireEvent.keyDown(at('cas.dock.activity')!, { key: 'Enter' })
    expect(at('cas.pages.home')).not.toBeNull()
    expect(at('cas.dock.notes')!.dataset.form).toBe('full')
  } finally { document.removeEventListener('keydown', consume, true) }
  fireEvent.keyDown(at('cas.header.tab1')!, { key: 'Enter' })
  expect(at('cas.pages.settings')).not.toBeNull()
})

// A keymap capsule in the image, as capc emits it, and its use by a capsule's interaction.keymap.
function withKeymap(values: Values, id: string, ...bindings: unknown[]) {
  const image = frameImage(values)
  image.capsules[id] = { declaration: { id, revision: 1, type: { id: 'keymap', version: 1 } }, renderer: 'keymap',
    text: { title_key: `${id}.title` }, ports: [], settings: { 'content.keymap.bindings': { policy: 'on', layers: { own: { value: { bindings } } } } } }
  image.text['en-GB'][`${id}.title`] = { text: id }
  const view = render(<ImageView image={image} />)
  return { ...view, at: (capsule: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${capsule}"]`) }
}
// jsdom has no PointerEvent; keys.ts reads pointerId beyond MouseEvent's fields (as in keys.test.tsx).
class TestPointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 }
}

test('a hold + click bound on a page tab raises its record and does not switch the page', () => {
  const { at } = withKeymap({ 'cas.header.tab1': { 'interaction.keymap': 'keys.tab' } }, 'keys.tab',
    { trigger: { kind: 'hold_click', hold: ['alt'], button: 'left' }, target: { kind: 'action', action: 'pin' }, scope: 'hovered' })
  fireEvent.pointerOver(at('cas.header.tab1')!)
  expect(fireEvent.click(at('cas.header.tab1')!, { altKey: true })).toBe(false)
  expect(window.capsuleInput!().raised).toEqual([expect.objectContaining({ capsule: 'cas.header.tab1', target: { kind: 'action', action: 'pin' } })])
  expect(at('cas.pages.home')).not.toBeNull()
  expect(at('cas.pages.settings')).toBeNull()
  fireEvent.click(at('cas.header.tab1')!)
  expect(at('cas.pages.settings')).not.toBeNull()
})

test('a completed long press on a bar that opens by hand does not toggle it', () => {
  vi.stubGlobal('PointerEvent', TestPointerEvent)
  vi.useFakeTimers()
  try {
    const { at } = withKeymap({ 'cas.bar.left': { 'behaviour.show': 'slide', 'interaction.keymap': 'keys.bar' } }, 'keys.bar',
      { trigger: { kind: 'long_press', ms: 500 }, target: { kind: 'action', action: 'behaviours' }, scope: 'focused' })
    fireEvent.pointerDown(heading(at('cas.bar.left')!), { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(500) })
    expect(window.capsuleInput!().raised).toEqual([expect.objectContaining({ capsule: 'cas.bar.left', target: { kind: 'action', action: 'behaviours' } })])
    // The click that ends the long press is the binding's; the bar stays closed.
    expect(fireEvent.click(heading(at('cas.bar.left')!))).toBe(false)
    expect(at('cas.bar.left')!.dataset.state).toBe('closed')
    fireEvent.pointerUp(heading(at('cas.bar.left')!), { pointerId: 1 })
    fireEvent.click(heading(at('cas.bar.left')!))
    expect(at('cas.bar.left')!.dataset.state).toBe('open')
  } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
})

test('a bar closing while it holds focus gives focus back to its opener, which does not reopen it', () => {
  const hidden = draw({ 'cas.bar.left': { 'behaviour.show': 'hover', 'behaviour.closed': 'hidden' } })
  const slot = () => hidden.container.querySelector('[data-slot-for="cas.bar.left"]')!
  fireEvent.pointerEnter(slot())
  act(() => hidden.at('cas.bar.left')!.focus())
  // Pointer leaving: the bar goes and focus lands on its zone, not the document body.
  fireEvent.pointerLeave(slot())
  expect(hidden.at('cas.bar.left')).toBeNull()
  expect(document.activeElement).toBe(slot().querySelector('[data-zone-for]'))
  // The window losing focus closes it the same way.
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
  expect(document.activeElement).toBe(hidden.at('cas.bar.left'))
  act(() => { window.dispatchEvent(new Event('blur')) })
  expect(hidden.at('cas.bar.left')).toBeNull()
  expect(document.activeElement).toBe(slot().querySelector('[data-zone-for]'))
  cleanup()
  // A rail that opens on selection: focus on a child comes back to the rail itself, which stays closed.
  const rail = draw({ 'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.opens': 'selection' } })
  act(() => rail.at('cas.bar.left.text')!.focus())
  expect(rail.at('cas.bar.left')!.dataset.state).toBe('open')
  fireEvent.pointerLeave(rail.container.querySelector('[data-slot-for="cas.bar.left"]')!)
  expect(rail.at('cas.bar.left')!.dataset.state).toBe('closed')
  expect(document.activeElement).toBe(rail.at('cas.bar.left'))
})

test('a page tab inside a dock is chosen in the dock and shows its page', () => {
  const image = frameImage()
  const tab = structuredClone(image.capsules['cas.header.tab2'])
  tab.declaration.id = 'cas.dock.tab'
  tab.home = { capsule: 'cas.dock', host: 'tabs', revision: 1 }
  tab.settings['placement.order'] = { policy: 'on', layers: { own: { value: 9 } } }
  tab.text = { title_key: 'cas.dock.tab.title' }
  image.capsules['cas.dock.tab'] = tab
  image.text['en-GB']['cas.dock.tab.title'] = { text: 'Title cas.dock.tab' }
  const { container } = render(<ImageView image={image} />)
  const at = (id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
  expect([at('cas.dock.tab')!.dataset.form, at('cas.dock.tab')!.dataset.selected]).toEqual(['compact', 'false'])
  fireEvent.click(at('cas.dock.tab')!)
  expect([at('cas.dock.tab')!.dataset.form, at('cas.dock.tab')!.dataset.selected]).toEqual(['full', 'true'])
  expect(at('cas.dock.notes')!.dataset.form).toBe('compact')
  expect(at('cas.pages.support')).not.toBeNull()
  expect(at('cas.dock.tab')!.getAttribute('aria-current')).toBe('page')
  fireEvent.click(at('cas.dock.notes')!)
  fireEvent.keyDown(at('cas.dock.tab')!, { key: 'Enter' })
  expect(at('cas.dock.tab')!.dataset.form).toBe('full')
})

test('a bar inside a dock is a dock child like any other: chosen in full, otherwise a tab', () => {
  const image = frameImage()
  const bar = structuredClone(image.capsules['cas.bar.top'])
  bar.declaration.id = 'cas.dock.bar'
  bar.home = { capsule: 'cas.dock', host: 'tabs', revision: 1 }
  bar.settings['placement.order'] = { policy: 'on', layers: { own: { value: 9 } } }
  bar.text = { title_key: 'cas.dock.bar.title' }
  image.capsules['cas.dock.bar'] = bar
  image.text['en-GB']['cas.dock.bar.title'] = { text: 'Title cas.dock.bar' }
  const { container } = render(<ImageView image={image} />)
  const at = (id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  const forms = () => ['notes', 'activity', 'reference', 'bar'].map(name => at(`cas.dock.${name}`).dataset.form)
  expect(forms()).toEqual(['full', 'compact', 'compact', 'compact'])
  fireEvent.click(at('cas.dock.bar'))
  expect(forms()).toEqual(['compact', 'compact', 'compact', 'full'])
})

// IMP-0005: pages inside any capsule, a capsule a script's press trigger names, and one hidden by its shown port.
test('a capsule holding pages draws one of them beside its other children; a pressed or hidden capsule follows its logic', () => {
  const capsule = (id: string, renderer: string, home?: string): Capsule => ({ declaration: { id, revision: 1, type: { id: renderer, version: 1 } },
    renderer, text: { title_key: id }, ...(home ? { home: { capsule: home, revision: 1, host: 'children' } } : {}), ports: [], settings: {} })
  const image = { capsules: Object.fromEntries([capsule('app', 'app'), capsule('view', 'frame', 'app'), capsule('banner', 'frame', 'view'),
    capsule('home', 'page', 'view'), capsule('one', 'page', 'view'), capsule('inside', 'text', 'one'), capsule('app-1', 'frame', 'home')]
    .map(c => [c.declaration.id, c])) } as unknown as AppImage
  const hidden = new Set<string>()
  const frame = (page?: string) => ({ root: 'app', pages: ['home', 'one'], page, phone: false, docked: {},
    machines: { input: (id: string, port: string) => port === 'shown' && hidden.has(id) ? false : undefined, floating: () => false,
      pressable: (id: string) => id === 'app-1', press: vi.fn() } }) as unknown as Frame
  const drawn = (page?: string) => arrange(image, 'view', 'full', ['banner', 'home', 'one'], frame(page)).map(child => child.id)
  expect(drawn()).toEqual(['banner', 'home'])
  expect(drawn('one')).toEqual(['banner', 'one'])
  // A page that lives in the selected one keeps it drawn; one the app hasn't got is refused at the root only.
  expect(arrange(image, 'view', 'full', ['banner', 'home', 'one'], { ...frame('inside'), pages: ['home', 'one', 'inside'] }).map(child => child.id))
    .toEqual(['banner', 'one'])
  expect(() => arrange(image, 'app', 'full', ['view'], frame('elsewhere'))).toThrow('The selected page is not placed in this app.')
  hidden.add('banner')
  expect(drawn('one')).toEqual(['one'])
  // A capsule a press trigger names takes a click on itself and Enter; others get nothing from the frame.
  const pressing = frame()
  const props = frameProps(image, 'app-1', 'full', 'home', pressing)
  expect(props['data-pressable']).toBe('true')
  const target = document.createElement('section')
  target.setAttribute('data-capsule-id', 'app-1')
  props.onClick!({ target, currentTarget: target, defaultPrevented: false } as never)
  props.onKeyDown!({ key: 'Enter', target, currentTarget: target, defaultPrevented: false, preventDefault() {} } as never)
  expect(pressing.machines!.press).toHaveBeenCalledTimes(2)
  expect(frameProps(image, 'banner', 'full', 'view', pressing)).toEqual({})
})
