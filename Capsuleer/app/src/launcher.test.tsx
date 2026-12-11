// trace: BRN-0015 BRN-0024 REQ-0028
// Goal 28f (issue #629): which apps CAS's image lists, which one an address naming none opens, the tiles a launcher draws
// and the address each opens, and the tab that goes back to another app.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { appRoots } from './App'
import { appTab, type Frame } from './frame'
import { focusStop } from './keys'
import { appHref, appOf, appTiles, listedApps, openingApp } from './launcher'
import { renderers, type RendererView } from './renderers'
import { text, type AppImage } from './image'
import cas from '../cas-image.json'

afterEach(cleanup)
const image = cas as unknown as AppImage
const roots = appRoots(image)

test('the launcher lists the apps that say what they are for, and an address naming none opens the one holding it', () => {
  // The schema examples the store holds beside them (climate.app, pair.jot.app, ...) are apps too, but say no purpose.
  expect(roots).toEqual(expect.arrayContaining(['cas.app', 'tea.app', 'shop.app', 'climate.app', 'pair.jot.app']))
  expect(listedApps(image, 'en-GB', roots)).toEqual(['cas.app', 'expenses.app', 'shop.app', 'tea.app'])
  expect(openingApp(image, 'en-GB', roots)).toBe('cas.app')
  // An app's logic sits in its logic host, so it is that app's; a loose script is no app's.
  expect([appOf(image, 'cas.pages.tea.brew_script.start'), appOf(image, 'cas.pages.shop.items'), appOf(image, 'cas.pages.tally.tally_script')])
    .toEqual(['tea.app', 'shop.app', undefined])
})

test("each tile has the app's mark in its own colours, its name and purpose, and the address that opens it", () => {
  const tiles = appTiles(image, 'en-GB', 'cas.app', roots)
  expect(tiles.map(tile => [tile.id, tile.name, tile.icon, tile.current])).toEqual([
    ['cas.app', 'CAS', 'capsule', true], ['expenses.app', 'Expenses', 'receipt', false], ['shop.app', 'Shopping', 'basket', false],
    ['tea.app', 'Tea', 'cup', false]])
  expect(tiles.find(tile => tile.id === 'tea.app')!.look).toMatchObject({ surface: '#1a241f', accent: '#d9a441' })
  expect(tiles.find(tile => tile.id === 'shop.app')!.look).toMatchObject({ surface: '#ffffff', accent: '#1b6e43' })
  expect(appHref('tea.app', 'http://127.0.0.1:5173/?store=http://127.0.0.1:3299&db=dev&profile=owner&app=cas.app&page=cas.pages.map'))
    .toBe('/?store=http%3A%2F%2F127.0.0.1%3A3299&db=dev&profile=owner&app=tea.app')

  const capsule = image.capsules['cas.pages.home.apps']
  const view = { title: text(image, 'en-GB', capsule.text.title_key), form: 'full', hosts: {}, ports: [], inputs: {}, apps: tiles,
    readSetting: () => undefined, word: (key: string) => text(image, 'en-GB', key),
    part: (name: string) => ({ 'data-part': name, 'data-part-of': 'cas.pages.home.apps' }) } as RendererView
  const { container } = render(<renderers.launcher {...view} />)
  const links = within(container).getAllByRole('link')
  // Issue #659: each tile's band names its look, then the app, its purpose and its pages.
  expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Ledger lookExpensesImport a bank statement from a CSV file, keep its rows as your expenses, and export them to a CSV file.Expenses, How it works', tiles[1].href],
    ['Market lookShoppingA shopping list that stays with you between visits.List, How it works', tiles[2].href],
    ['Steeped lookTeaTime a pot to the second and breathe while it steeps.Brew, Guide', tiles[3].href]])
  // Each link is a Tab stop, so the keyboard reaches it (keys.ts moves Tab through capsules and focus stops only).
  expect(links.map(link => focusStop(link))).toEqual([true, true, true])
  // The app open now is marked, not offered as a link.
  const here = container.querySelector('[aria-current="page"]')!
  expect([here.tagName, here.textContent]).toEqual(['SPAN',
    'Open nowDark lookCASYour workspace: settings, the app map, history and the demo pages.Home, Wholesale, Door, Map, History, Gallery, Settings, Help'])
})

test("a tab bound to another app's root opens that app; one bound to a page of its own doesn't", () => {
  const frame = { root: 'tea.app', pages: ['cas.pages.tea', 'tea.pages.guide'] } as Frame
  expect(appTab(image, image.capsules['tea.header.apps'], frame)).toBe('cas.app')
  expect(appTab(image, image.capsules['tea.header.guide'], frame)).toBeUndefined()
  // In CAS, a tab bound to CAS itself is no way out.
  expect(appTab(image, image.capsules['tea.header.apps'], { ...frame, root: 'cas.app' })).toBeUndefined()
})
