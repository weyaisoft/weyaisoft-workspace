// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// Goal 23 (REQ-0035, decision map_layers): on CAS's Map page, the Layer choice keeps one layer's rows with their lines,
// and the focused row's Locate shows its capsule in the shell: it opens the page holding it and focuses it, or the
// nearest capsule holding it that is drawn, with a notice; a hidden capsule, or one no page or bar holds, is refused
// on its row with the reason, naming the hidden capsule it lives in, and saying when Restore can't bring it back.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { SHOWN } from './shown'
import { setFixed } from './fixtures/compiled'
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

const MAP = 'cas.pages.map', THEME = 'cas.pages.settings.theme', SETTINGS = 'cas.pages.settings', MACHINE = 'casmachines.popout'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => words[key].text
const title = (id: string) => words[(cas as unknown as AppImage).capsules[id].text.title_key]?.text ?? id
const casImage = (change?: (image: AppImage) => void) => {
  const image = structuredClone(cas) as unknown as AppImage
  change?.(image)
  return image
}
const tree = () => document.querySelector<HTMLElement>('[data-capsule-id="cas.pages.map.tree"]')!
const row = (id: string) => tree().querySelector<HTMLElement>(`[data-map-row="${CSS.escape(id)}"]`)
const rowIds = () => [...tree().querySelectorAll<HTMLElement>('[data-map-row]')].map(each => each.dataset.mapRow)
const layer = () => within(tree()).getByRole('combobox', { name: word('cas.map.layer') })
const locate = (id: string) => {
  fireEvent.focus(row(id)!)
  fireEvent.click(within(row(id)!).getByRole('button', { name: word('cas.map.locate') }))
}

test('the Layer choice offers four layers, keeps each layer\'s rows with their lines and their ancestors, and search works inside it', () => {
  render(<ImageView image={casImage()} pageId={MAP} />)
  expect(within(layer()).getAllByRole('option').map(option => option.textContent))
    .toEqual(['structure', 'logic', 'bindings', 'settings'].map(each => word(`cas.map.layers.${each}`)))
  const all = rowIds().length
  fireEvent.change(layer(), { target: { value: 'logic' } })
  expect(rowIds().length).toBeLessThan(all)
  expect(within(row(MACHINE)!).getByText(word('cas.map.logic_states').replace('{list}', 'docked, floating'))).toBeInTheDocument()
  expect(row(THEME)).toBeNull()
  // Each kept row is a logic capsule or holds one.
  const image = cas as unknown as AppImage
  for (const id of rowIds()) {
    const logic = (at: string): boolean => ['logic_graph', 'logic_node'].includes(image.capsules[at].renderer ?? '') ||
      Object.entries(image.capsules).some(([child, capsule]) => capsule.home?.capsule === at && child !== at && logic(child))
    expect(logic(id!), id).toBe(true)
  }
  fireEvent.change(within(tree()).getByRole('searchbox'), { target: { value: MACHINE } })
  expect(rowIds().every(id => id!.startsWith(MACHINE))).toBe(true)
  fireEvent.change(within(tree()).getByRole('searchbox'), { target: { value: '' } })
  fireEvent.change(layer(), { target: { value: 'settings' } })
  const appSettings = within(tree()).getByRole('region', { name: word('cas.map.app_settings') })
  expect(appSettings).toHaveTextContent('content.observability.confidential')
  expect(appSettings).toHaveTextContent(word('cas.map.confidential'))
  // Search narrows the app's own settings by setting, as it does rows, and says nothing matches only when neither shows.
  const search = within(tree()).getByRole('searchbox'), none = () => tree().querySelector('.app-map-none')
  fireEvent.change(search, { target: { value: 'OBSERVABILITY.CONFIDENTIAL' } })
  expect(within(tree()).getByRole('region', { name: word('cas.map.app_settings') }).querySelectorAll('[data-map-setting]')).toHaveLength(1)
  expect(none()).toBeNull()
  fireEvent.change(search, { target: { value: 'no such capsule or setting' } })
  expect(within(tree()).queryByRole('region', { name: word('cas.map.app_settings') })).toBeNull()
  expect(none()).toHaveTextContent(word('cas.map.none'))
  fireEvent.change(search, { target: { value: '' } })
  fireEvent.change(layer(), { target: { value: 'structure' } })
  expect(rowIds().length).toBe(all)
})

test('Locate opens the page holding the capsule and focuses it there', () => {
  render(<ImageView image={casImage()} pageId={MAP} />)
  locate(THEME)
  const theme = document.querySelector<HTMLElement>(`[data-capsule-id="${THEME}"]`)
  expect(theme).not.toBeNull()
  expect(document.activeElement).toBe(theme)
  expect(document.querySelector('[data-capsule-id="cas.pages.map.tree"]')).toBeNull()
  expect(screen.queryByText(word('cas.map.located_in'), { exact: false })).toBeNull()
})

test('a capsule not drawn on its page focuses the nearest one holding it, with a notice whose Dismiss focuses it again', () => {
  undrawn = new Set([THEME])
  render(<ImageView image={casImage()} pageId={MAP} />)
  locate(THEME)
  const holder = document.querySelector<HTMLElement>(`[data-capsule-id="${(cas as unknown as AppImage).capsules[THEME].home!.capsule}"]`)!
  expect(document.activeElement).toBe(holder)
  const notice = document.querySelector<HTMLElement>('[data-locate-notice]')!
  // A focus stop, so the keyboard reaches it (keys.ts hands focus on anything else back to its capsule).
  expect(within(notice).getByRole('button', { name: word('cas.effect.dismiss') })).toHaveAttribute('data-focus-stop')
  expect(notice).toHaveTextContent(word('cas.map.located_in').replace('{capsule}', title(THEME))
    .replace('{place}', title(holder.dataset.capsuleId!)))
  act(() => (document.body as HTMLElement).focus())
  fireEvent.click(within(notice).getByRole('button', { name: word('cas.effect.dismiss') }))
  expect(document.querySelector('[data-locate-notice]')).toBeNull()
  expect(document.activeElement).toBe(holder)
})

test('Locate refuses a capsule no page or bar holds, and one that is hidden or lives in a hidden one, on its row', () => {
  const PARENT = 'cas.pages.showcase.compact', CHILD = 'cas.pages.showcase.compact.count'
  render(<ImageView image={casImage(image => setFixed(image.capsules[PARENT], SHOWN, false))} pageId={MAP} />)
  locate(MACHINE)
  expect(within(row(MACHINE)!).getByRole('alert')).toHaveTextContent(word('cas.map.locate_undrawn'))
  expect(within(row(MACHINE)!).getByRole('button', { name: word('cas.map.locate') })).toHaveAccessibleDescription(word('cas.map.locate_undrawn'))
  locate(CHILD)
  expect(within(row(MACHINE)!).queryByRole('alert')).toBeNull()
  expect(within(row(CHILD)!).getByRole('alert')).toHaveTextContent(word('cas.map.locate_inside_hidden').replace('{place}', title(PARENT)))
  locate(PARENT)
  expect(within(row(PARENT)!).getByRole('alert')).toHaveTextContent(word('cas.map.locate_hidden'))
  expect(document.querySelector(`[data-capsule-id="${SETTINGS}"]`)).toBeNull()
})

test('a hidden capsule Restore cannot bring back says so rather than offering Restore', () => {
  const PARENT = 'cas.pages.showcase.compact'
  render(<ImageView image={casImage(image => {
    setFixed(image.capsules[PARENT], SHOWN, false)
    setFixed(image.capsules[PARENT], 'lifecycle.restorable', false)
  })} pageId={MAP} />)
  locate(PARENT)
  expect(within(row(PARENT)!).getByRole('alert')).toHaveTextContent(word('cas.map.locate_final'))
})
