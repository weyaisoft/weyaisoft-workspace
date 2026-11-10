// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024 TST-0019 TST-0028 REQ-0050 ARC-0023 IMP-0028 TST-0035
// @vitest-environment node
// Goal 16 (REQ-0050, decision matrix_in_app_map): the Map page's Types capsule (packages/cas/frame/pages.map.types.json)
// in the real browser with the real image, at 1440, 375 and 320 px. It sits above the capsule tree, folded; unfolding
// it shows one closed row per type in the capability matrix, and a row opens to the type's renderer, forms, parts, hosts,
// events and actions as capsuleer-schemas/matrix gives them. All of it by keyboard, with nothing wider than the page.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

const MAP = 'cas.pages.map', TREE = 'cas.pages.map.tree', TYPES = 'cas.pages.map.types'
const outDir = join(tmpdir(), `capsuleer-map-types-browser-${process.pid}`)
let cas, types, contains, server, browser, origin

beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  types = JSON.parse(await readFile('../capsuleer-schemas/matrix/types.json', 'utf8')).types
  contains = JSON.parse(await readFile('../capsuleer-schemas/matrix/contains.json', 'utf8')).types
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
const list = (key, items, gaps = {}) => Object.entries({ ...gaps, list: items.length ? items.join(', ') : word('cas.map.type_none') })
  .reduce((text, [gap, value]) => text.replaceAll(`{${gap}}`, value), word(key))
// The lines a type's row should open to, from the matrix files.
const linesOf = id => {
  const type = types.find(each => each.id === id), held = contains.find(each => each.type === id)
  return [list('cas.map.type_renderer', type.renderer ? [type.renderer] : []), list('cas.map.type_forms', type.forms),
    list('cas.map.type_parts', held?.parts.map(part => part.name) ?? []),
    ...(held?.hosts ?? []).map(host => list('cas.map.type_host', host.accepts, { host: host.name })),
    list('cas.map.type_events', type.events_raised), list('cas.map.type_actions', type.actions_accepted)]
}

for (const width of [1440, 375, 320]) {
  test(`at ${width} px the Types capsule sits folded above the tree, and opens by keyboard to each type's matrix row`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      await page.goto(`${origin}/`)
      await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      await page.locator('[data-capsule-id="cas.header.map"]').click()
      const capsule = page.locator(`[data-capsule-id="${TYPES}"]`)
      await expect.poll(() => capsule.count()).toBe(1)
      const top = async id => (await page.locator(`[data-capsule-id="${id}"]`).boundingBox()).y
      expect(await top(TYPES)).toBeLessThan(await top(TREE))
      expect(await capsule.locator('[data-map-type]').count(), 'folded: no rows').toBe(0)
      // Keyboard only: into the capsule, Tab to its fold toggle, Enter unfolds it.
      await capsule.focus()
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.dataset.part)).toBe('fold_toggle')
      await page.keyboard.press('Enter')
      await expect.poll(() => capsule.locator('[data-map-type]').count()).toBe(types.length)
      expect(await capsule.locator('[data-map-type]').evaluateAll(rows => rows.map(row => row.dataset.mapType))).toEqual(types.map(t => t.id))
      expect(await capsule.locator('details[open]').count(), 'every row starts closed').toBe(0)
      // Tab reaches the first row; Tab again the next; Enter opens it to its matrix lines.
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.closest('[data-map-type]')?.dataset.mapType)).toBe(types[0].id)
      await page.keyboard.press('Tab')
      const second = types[1].id
      expect(await page.evaluate(() => document.activeElement?.closest('[data-map-type]')?.dataset.mapType)).toBe(second)
      const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)
      expect(outline, 'the focused row shows a ring').not.toBe('none')
      await page.keyboard.press('Enter')
      const row = capsule.locator(`[data-map-type="${second}"]`)
      await expect.poll(() => row.locator('details').evaluate(details => details.open)).toBe(true)
      expect(await row.locator('p').allTextContents()).toEqual(linesOf(second))
      // A type with hosts, opened by click, lists what each holds.
      const host = types.find(t => contains.find(each => each.type === t.id)?.hosts.length)
      await capsule.locator(`[data-map-type="${host.id}"] summary`).click()
      expect(await capsule.locator(`[data-map-type="${host.id}"] p`).allTextContents()).toEqual(linesOf(host.id))
      // Nothing is wider than the page, and no line is cut off.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      expect(await capsule.locator('p').evaluateAll(lines => lines.filter(line => line.scrollWidth > line.clientWidth).length)).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
