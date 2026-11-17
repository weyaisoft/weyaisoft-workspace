// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0032 IMP-0018 TST-0016
// Ticket 2366: a floating capsule draws at its place from the first frame the page can show. Its geometry is first
// measured while the app root's content host has no ref yet, so it starts from origin 0; the correction must come in
// the same commit's microtask, not from a ResizeObserver callback in a later frame (a slowed renderer ran a
// right-click test inside that gap, and CAS's floating note was reported 140 px higher than where it settles).
// jsdom has no ResizeObserver and this test sends no resize event, so only a correction made by the product itself
// after the refs are set can move the capsule. Expected red on the base commit: it stays at the origin-0 place.
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { FLOAT, ROOT, floatingImage, floatingRegistry } from './fixtures/floating'
import cas from '../cas-image.json'

vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const ORIGIN = { left: 0, top: 140 } // CAS at 1440 px: the content starts below the header (the origin is not 0 here either)
const HEIGHT = 120

beforeEach(() => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440); vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const content = this.classList.contains('frame-main') || this.classList.contains('host-contents')
    const x = content ? ORIGIN.left : 0, y = content ? ORIGIN.top : 0, height = this.dataset.floating === 'true' ? HEIGHT : content ? 400 : 0
    return { x, y, left: x, top: y, right: x + (content ? 600 : 0), bottom: y + height, width: content ? 600 : 0, height, toJSON() {} } as DOMRect
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const draw = (values: Record<string, unknown>) => {
  const view = render(<ImageView image={floatingImage(cas as unknown as AppImage, 'float', values)} appId={ROOT} registry={floatingRegistry} />)
  return view.container.querySelector<HTMLElement>(`[data-capsule-id="${FLOAT}"]`)!
}
const place = (element: HTMLElement) => ({ left: parseFloat(element.style.left), top: parseFloat(element.style.top) })

test('2366 a floating capsule is drawn from the content origin once the first commit is done, with no later event', async () => {
  const floating = draw({ 'placement.float_x': 180, 'placement.float_y': 260, 'placement.float_width': 220 })
  expect(floating.dataset.floating).toBe('true')
  await Promise.resolve() // the commit's own microtask, before any frame, resize event or observer callback
  expect(place(floating), 'float_y 260 below a content origin of 140').toEqual({ left: 180, top: 400 })
})

test('2366 the same holds with the content origin at the top, and a position clamped to the viewport still clamps', async () => {
  ORIGIN.top = 0
  try {
    const floating = draw({ 'placement.float_x': 10000, 'placement.float_y': 10000, 'placement.float_width': 220 })
    await Promise.resolve()
    expect(place(floating), 'inside the 1440 x 900 viewport whatever the origin').toEqual({ left: 1440 - 220, top: 900 - HEIGHT })
  } finally { ORIGIN.top = 140 }
})
