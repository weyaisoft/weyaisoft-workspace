// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024 TST-0019 TST-0028
// @vitest-environment node
// Ticket 2707: CAS's Map page (packages/cas/frame/pages.map*.json) in the real browser with the real image, at 1440 px.
// Its header tab and navigation entry open it, and its app_map capsule draws one row for every capsule in the
// image, each under its home, with its title and id. Search keeps the rows whose title or id contains the text,
// ignoring case, and their ancestors; clearing it shows them all. The search field and the tree are reached by Tab,
// and the arrow keys move between rows.
// Goal 23 (decision map_layers): the Layer choice keeps one layer's rows; Locate opens the page holding a capsule and
// focuses it there after the redraw, by keyboard, and refuses on its row a capsule no page holds.
// Goal 14: the focused row of a capsule drawn on screen gives its box, the one the box map (window.capsuleBoxes, what
// agents read) measures, in layout.box's decimals. It follows a resize, a layout change that redraws nothing (as a
// header wrapping a frame later does) and a move that leaves the page's size alone, in page pixels while the page is
// scrolled; a row of a capsule not drawn, or no row at all, gives none.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'

const MAP = 'cas.pages.map', TREE = 'cas.pages.map.tree'
const outDir = tempFolder('map-browser')
let cas, server, browser, origin

beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 120000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

const word = key => cas.text['en-GB'][key].text
const titleOf = id => cas.text['en-GB'][cas.capsules[id].text?.title_key]?.text ?? id
const homeOf = id => cas.capsules[id].home?.capsule
// What the search should keep, worked out from the image: the matching capsules and their homes, up to the root.
const kept = query => {
  const out = new Set()
  for (const id of Object.keys(cas.capsules))
    if (titleOf(id).toLowerCase().includes(query.toLowerCase()) || id.toLowerCase().includes(query.toLowerCase()))
      for (let at = id; at !== undefined && !out.has(at); at = homeOf(at)) out.add(at)
  return out
}

async function open(width, image) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  if (image) await page.route(`${origin}/__map__.json`, route => route.fulfill({ json: image }))
  await page.goto(image ? `${origin}/?image=/__map__.json` : `${origin}/`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  return { page, errors }
}
const shown = page => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
// The rows drawn: each one's id, title, id text and level, and its parent row (the nearest earlier row a level up).
const rows = page => page.evaluate(TREE => [...document.querySelectorAll(`[data-capsule-id="${TREE}"] [data-map-row]`)].map(row => ({
  id: row.dataset.mapRow, title: row.querySelector('.app-map-title').textContent, shownId: row.querySelector('.app-map-id').textContent,
  level: Number(row.getAttribute('aria-level')) })), TREE)
const parents = list => Object.fromEntries(list.map((row, index) => {
  let at = index - 1
  while (at >= 0 && list[at].level >= row.level) at--
  return [row.id, row.level === 1 ? undefined : list[at]?.id]
}))

for (const width of [1440]) {
  test(`at ${width} px the header tab and the navigation entry open the Map`, async () => {
    const { page, errors } = await open(width)
    try {
      expect(await shown(page)).toEqual(['cas.pages.home'])
      // Issue #659: the bundled image draws CAS's page tabs in the shell's side bar (the header is hidden).
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      await page.locator('[data-capsule-id="cas.navigation.home"]').click()
      await expect.poll(() => shown(page)).toEqual(['cas.pages.home'])
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      expect(await page.locator(`[data-capsule-id="${TREE}"]`).getAttribute('data-renderer')).toBe('app_map')
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px the Map draws every capsule in the image once, under its home, with its title and id`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      const drawn = await rows(page)
      const ids = Object.keys(cas.capsules)
      expect(drawn).toHaveLength(ids.length)
      expect(drawn.map(row => row.id).toSorted()).toEqual(ids.toSorted())
      const parent = parents(drawn)
      for (const row of drawn) {
        expect({ title: row.title, id: row.shownId, parent: parent[row.id] }, row.id)
          .toEqual({ title: titleOf(row.id), id: row.id, parent: homeOf(row.id) })
      }
      // Nothing is wider than the page.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px search finds a capsule by name or id, keeps its ancestors and clears`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      const search = page.getByLabel(word('cas.map.search'))
      expect(await search.count()).toBe(1)
      const ids = async () => (await rows(page)).map(row => row.id).toSorted()
      // By name, ignoring case: "note" finds the floating note (titled Floating note) and every other match.
      await search.fill('note')
      await expect.poll(ids).toEqual([...kept('note')].toSorted())
      expect(await ids()).toContain('cas.floating')
      expect(titleOf('cas.floating').toLowerCase()).toContain('note')
      await search.fill('NOTE')
      await expect.poll(ids).toEqual([...kept('note')].toSorted())
      // By id: only that capsule and the capsules it lives in.
      const id = 'cas.pages.showcase.compact.count'
      await search.fill(id)
      await expect.poll(ids).toEqual([id, 'cas.pages.showcase.compact', 'cas.pages.showcase', 'cas.app'].toSorted())
      expect([...kept(id)].toSorted()).toEqual(await ids())
      // Text nothing contains leaves no row and says so.
      await search.fill('zz-no-capsule-has-this')
      await expect.poll(ids).toEqual([])
      expect(await page.getByText(word('cas.map.none')).count()).toBe(1)
      // Clearing shows every row again.
      await search.fill('')
      await expect.poll(async () => (await ids()).length).toBe(Object.keys(cas.capsules).length)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px the search field and the tree are reached by Tab, and the arrow keys move between rows`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      const focused = () => page.evaluate(() => {
        const element = document.activeElement
        return element?.dataset.mapRow !== undefined ? `row:${element.dataset.mapRow}` : element?.hasAttribute('data-map-search') ? 'search' : element?.hasAttribute('data-map-layer') ? 'layer' : element?.dataset.mapMode !== undefined ? `mode:${element.dataset.mapMode}` : element?.dataset.capsuleId ?? element?.tagName
      })
      await page.locator(`[data-capsule-id="${TREE}"]`).focus()
      // IMP-0012: the Structure | Canvas switch beside the map's title comes first, then (goal 23) the Layer choice is the
      // stop before the search.
      await page.keyboard.press('Tab')
      expect(await focused()).toBe('mode:structure')
      await page.keyboard.press('Tab')
      expect(await focused()).toBe('mode:canvas')
      await page.keyboard.press('Tab')
      expect(await focused()).toBe('layer')
      await page.keyboard.press('Tab')
      expect(await focused()).toBe('search')
      await page.keyboard.type('note')
      await expect.poll(async () => (await rows(page)).length).toBe(kept('note').size)
      const drawn = await rows(page)
      await page.keyboard.press('Tab')
      expect(await focused()).toBe(`row:${drawn[0].id}`)
      await page.keyboard.press('ArrowDown')
      expect(await focused()).toBe(`row:${drawn[1].id}`)
      await page.keyboard.press('End')
      expect(await focused()).toBe(`row:${drawn.at(-1).id}`)
      await page.keyboard.press('ArrowUp')
      expect(await focused()).toBe(`row:${drawn.at(-2).id}`)
      await page.keyboard.press('Home')
      expect(await focused()).toBe(`row:${drawn[0].id}`)
      // The tree is one Tab stop: Tab leaves it, and Shift+Tab comes back to the row last focused.
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Tab')
      expect(await focused()).not.toMatch(/^row:/)
      await page.keyboard.press('Shift+Tab')
      expect(await focused()).toBe(`row:${drawn[1].id}`)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

// A number as layout.box gives it: at most nine places, no trailing zeros (src/spatial.ts decimal).
const decimal = n => { const text = n.toFixed(9).replace(/\.?0+$/, ''); return text === '-0' ? '0' : text }
for (const width of [1440]) {
  test(`at ${width} px the focused row gives its capsule's box from the box map, and follows a resize`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      const words = word('cas.map.box')
      const reading = id => page.evaluate(id => ({
        line: document.querySelector(`[data-map-row="${id}"] [data-map-box]`)?.textContent ?? null,
        box: window.capsuleBoxes().find(each => each.id === id)?.box ?? null,
      }), id)
      const expected = box => words.replace('{x}', decimal(box.x)).replace('{y}', decimal(box.y))
        .replace('{width}', decimal(box.width)).replace('{height}', decimal(box.height))
      const follows = async id => {
        await expect.poll(async () => { const { line, box } = await reading(id); return box && line === expected(box) ? 'same' : `${line} / ${JSON.stringify(box)}` })
          .toBe('same')
        return (await reading(id)).line
      }
      await page.locator(`[data-capsule-id="${TREE}"] [data-map-search]`).fill(TREE)
      await page.locator(`[data-map-row="${TREE}"] .app-map-title`).click()
      const first = await follows(TREE)
      await page.setViewportSize({ width: 800, height: 900 })
      const second = await follows(TREE)
      expect(second, 'the box followed the resize').not.toBe(first)
      // A layout change no render or resize made, while the page is scrolled: the Map page grows above the tree, and the tree
      // moves down (issue #659: CAS draws no header).
      await page.evaluate(() => { document.body.style.paddingBottom = '3000px'; window.scrollTo(0, 60) })
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(60)
      await page.evaluate(() => { document.querySelector('[data-capsule-id="cas.pages.map"]').style.paddingTop = '45px' })
      const third = await follows(TREE)
      expect(third, 'the box followed the layout change').not.toBe(second)
      await page.evaluate(() => { document.body.style.paddingBottom = ''; window.scrollTo(0, 0)
        document.querySelector('[data-capsule-id="cas.pages.map"]').style.paddingTop = '' })
      // A move that changes nothing's size: the page stays as it is, and only the tree's box moves.
      const still = await follows(TREE)
      await page.evaluate(TREE => { document.querySelector(`[data-capsule-id="${TREE}"]`).style.transform = 'translate(-7px, -9px)' }, TREE)
      expect(await follows(TREE), 'the box followed the move').not.toBe(still)
      const moved = (await reading(TREE)).box
      await page.evaluate(TREE => { document.querySelector(`[data-capsule-id="${TREE}"]`).style.transform = '' }, TREE)
      const back = (await reading(TREE)).box
      expect(moved.x, 'the move moved the tree').toBe(back.x - 7)
      await follows(TREE)
      // Only the focused row gives a box, and a capsule that isn't drawn has none.
      expect(await page.locator('[data-map-box]').count()).toBe(1)
      await page.locator(`[data-capsule-id="${TREE}"] [data-map-search]`).fill('cas.pages.home')
      await page.locator('[data-map-row="cas.pages.home"] .app-map-title').click()
      await expect.poll(() => page.locator('[data-map-box]').count()).toBe(0)
      // A search that hides the focused row moves the box to the first row shown; one that matches nothing shows none.
      await page.locator(`[data-capsule-id="${TREE}"] [data-map-search]`).fill(MAP)
      const top = (await rows(page))[0].id
      await follows(top)
      await page.locator(`[data-capsule-id="${TREE}"] [data-map-search]`).fill('no capsule is called this')
      await expect.poll(() => page.locator('[data-map-box]').count()).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

for (const width of [1440]) {
  test(`at ${width} px a layer keeps its rows, and Locate by keyboard opens the capsule's page and focuses it`, async () => {
    // Issue #659: CAS hides its bottom bar and keeps the command line in the side bar, so nothing it ships sits in a closed
    // bar. This copy draws the bottom bar again, closed until opened, with the command line back in it.
    const image = structuredClone(cas)
    image.capsules['cas.bar.bottom'].settings['placement.shown'].layers.own.value = true
    image.capsules['cas.bar.bottom.command'].home = { capsule: 'cas.bar.bottom', host: 'body',
      revision: image.capsules['cas.bar.bottom'].declaration.revision }
    const { page, errors } = await open(width, image)
    try {
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      const tree = page.locator(`[data-capsule-id="${TREE}"]`)
      const layer = tree.getByRole('combobox', { name: word('cas.map.layer') })
      await layer.selectOption('logic')
      await expect.poll(async () => (await rows(page)).length).toBeLessThan(Object.keys(cas.capsules).length)
      await expect.poll(() => tree.locator('[data-map-row="casmachines.popout"] [data-map-line]').allTextContents()).toContain('States: docked, floating')
      // A capsule no page holds: refused on its row, which says why.
      await tree.locator('[data-map-row="casmachines.popout"]').focus()
      await tree.locator('[data-map-row="casmachines.popout"] [data-map-locate]').click()
      await expect.poll(() => tree.locator('[data-map-row="casmachines.popout"] [role="alert"]').allTextContents()).toEqual([word('cas.map.locate_undrawn')])
      expect(await shown(page)).toEqual([MAP])
      await layer.selectOption('structure')
      // As a person would: type in the search, Tab into the rows it keeps, End to the last (the follow-device switch,
      // which the search also keeps), up one to the Theme field's row, then Tab past Zoom in to Locate.
      await tree.locator('[data-map-search]').focus()
      await page.keyboard.type('cas.pages.settings.theme')
      await page.keyboard.press('Tab')
      await page.keyboard.press('End')
      await expect.poll(() => page.evaluate(() => document.activeElement?.dataset.mapRow)).toBe('cas.pages.settings.theme-follow-device')
      await page.keyboard.press('ArrowUp')
      await expect.poll(() => page.evaluate(() => document.activeElement?.dataset.mapRow)).toBe('cas.pages.settings.theme')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-map-locate'))).toBe(true)
      await page.keyboard.press('Enter')
      await expect.poll(() => shown(page)).toEqual(['cas.pages.settings'])
      await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id'))).toBe('cas.pages.settings.theme')
      expect(await page.locator('[data-locate-notice]').count()).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      // A capsule in a closed bar isn't drawn: Locate focuses the nearest drawn capsule holding it, with a notice whose
      // Dismiss the keyboard reaches; it closes the notice and focuses that capsule again.
      await page.locator('[data-capsule-id="cas.navigation.map"]').click()
      await expect.poll(() => shown(page)).toEqual([MAP])
      await tree.locator('[data-map-search]').focus()
      await page.keyboard.type('cas.bar.bottom.command')
      await page.keyboard.press('Tab')
      await page.keyboard.press('End')
      await expect.poll(() => page.evaluate(() => document.activeElement?.dataset.mapRow)).toBe('cas.bar.bottom.command')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect.poll(() => page.locator('[data-locate-notice]').count()).toBe(1)
      const holder = await page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id'))
      expect(holder).not.toBe('cas.bar.bottom.command')
      const onDismiss = () => page.evaluate(() => document.activeElement?.closest('[data-locate-notice]') !== null)
      for (let n = 0; n < 200 && !await onDismiss(); n++) await page.keyboard.press('Tab')
      expect(await onDismiss(), 'Tab reaches the notice Dismiss button').toBe(true)
      const size = await page.locator('[data-locate-notice] button').boundingBox()
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24)
      await page.keyboard.press('Enter')
      await expect.poll(() => page.locator('[data-locate-notice]').count()).toBe(0)
      expect(await page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id'))).toBe(holder)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
