// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// Goal 23 (REQ-0035, decision map_minimap): on CAS's Map page a minimap above the tree draws one bar per shown row,
// follows search and the Layer choice, marks the current row, shades the rows on screen, and a click on it makes the row
// under the pointer current, shown and focused.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'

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

// jsdom lays nothing out, so a connected capsule counts as drawn unless the test says otherwise.
let undrawn = new Set<string>()
beforeEach(async () => {
  live.reset()
  undrawn = new Set()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (undrawn.has(this.dataset.capsuleId ?? '') ? [] : [{}]) as unknown as DOMRectList
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const MAP = 'cas.pages.map'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => words[key].text
const tree = () => document.querySelector<HTMLElement>('[data-capsule-id="cas.pages.map.tree"]')!
const rowIds = () => [...tree().querySelectorAll<HTMLElement>('[data-map-row]')].map(each => each.dataset.mapRow!)
const minimap = () => tree().querySelector<SVGSVGElement>('[data-map-minimap]')
const bars = () => (minimap()!.querySelector('.app-map-minimap-rows')!.getAttribute('d')!.match(/M /g) ?? []).length

test('the minimap draws a bar per shown row, follows search and the layer, and marks the current row', () => {
  render(<ImageView image={structuredClone(cas) as unknown as AppImage} pageId={MAP} />)
  expect(minimap()).toHaveAttribute('aria-hidden', 'true')
  expect(bars()).toBe(rowIds().length)
  expect(minimap()!.querySelector('[data-map-minimap-current]')!.getAttribute('data-map-minimap-current')).toBe(rowIds()[0])
  fireEvent.change(within(tree()).getByRole('searchbox'), { target: { value: 'climate.guard' } })
  expect(bars()).toBe(rowIds().length)
  fireEvent.change(within(tree()).getByRole('combobox', { name: word('cas.map.layer') }), { target: { value: 'logic' } })
  expect(bars()).toBe(rowIds().length)
  // One row or none needs no minimap.
  fireEvent.change(within(tree()).getByRole('combobox', { name: word('cas.map.layer') }), { target: { value: 'structure' } })
  fireEvent.change(within(tree()).getByRole('searchbox'), { target: { value: 'acme.kilolux' } })
  expect(rowIds()).toEqual(['acme.kilolux'])
  expect(minimap()).toBeNull()
  fireEvent.change(within(tree()).getByRole('searchbox'), { target: { value: 'no such capsule' } })
  expect(rowIds()).toEqual([])
  expect(minimap()).toBeNull()
})

test('a click on the minimap makes the row under it current, a focus stop with focus; the rows on screen are shaded', () => {
  render(<ImageView image={structuredClone(cas) as unknown as AppImage} pageId={MAP} />)
  const ids = rowIds()
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 100, width: ids.length * 2, top: 0, bottom: 40, height: 40 } as DOMRect)
  const target = Math.floor(ids.length * 0.6)
  fireEvent.click(minimap()!, { clientX: 100 + target * 2 + 1 })
  const row = tree().querySelector<HTMLElement>(`[data-map-row="${CSS.escape(ids[target])}"]`)!
  expect(document.activeElement).toBe(row)
  expect(row).toHaveAttribute('tabindex', '0')
  expect(row).toHaveAttribute('data-focus-stop')
  expect(minimap()!.querySelector('[data-map-minimap-current]')!.getAttribute('data-map-minimap-current')).toBe(ids[target])
  // A click past either end picks the first or last row.
  fireEvent.click(minimap()!, { clientX: 100 + ids.length * 2 })
  expect(document.activeElement).toBe(tree().querySelector(`[data-map-row="${CSS.escape(ids.at(-1)!)}"]`))
  fireEvent.click(minimap()!, { clientX: 50 })
  expect(document.activeElement).toBe(tree().querySelector(`[data-map-row="${CSS.escape(ids[0])}"]`))
  // Rows 3 to 9 are in the window, but rows 3 and 4 are under the minimap (its bottom at 40): a resize reads 5 to 9.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = ids.indexOf(this.dataset.mapRow ?? '')
    return (index < 0 ? { top: 0, bottom: 0, height: 0 } : { top: (index - 3) * 20, bottom: (index - 2) * 20, height: 20 }) as DOMRect
  })
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(140)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { callback(0); return 1 })
  act(() => { window.dispatchEvent(new Event('resize')) })
  const seen = minimap()!.querySelector('[data-map-minimap-seen]')!
  expect([seen.getAttribute('x'), seen.getAttribute('width')]).toEqual(['5', '5'])
  // The current row's mark is 12px across whatever the row count: the strip is two pixels a row, so six rows.
  const mark = minimap()!.querySelector('[data-map-minimap-mark]')!.getAttribute('d')!.match(/h (-?[\d.]+)/)![1]
  expect(Number(mark)).toBe(6)
})
