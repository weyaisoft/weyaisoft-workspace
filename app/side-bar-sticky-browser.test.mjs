// @vitest-environment node
// A left bar on a long page in the built app (src/frame.tsx, style.css): CAS's navigation, with the home page made
// taller than the window. Fernhouse's walkthrough found its left navigation scrolling off screen with the page on long
// pages, so its tabs were out of reach at the bottom. The bar now stays in view, one window tall, while the page scrolls.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

// Issue #659: CAS's navigation is a group in the shell's side bar, the left bar here, and the shell hides Home's text.
const NAV = 'cas.sidebar', TALL = 'cas.pages.home.text'
const outDir = tempFolder('side-bar-sticky-browser')
let browser, server, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 120000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

test('a left bar stays in view, a window tall, while a page three windows long scrolls to its end', async () => {
  const image = structuredClone(cas)
  expect(image.capsules[NAV].declaration.values['layout.edge'] ?? 'left').toBe('left')
  setFixed(image.capsules[TALL], 'placement.shown', true)
  setFixed(image.capsules[TALL], 'layout.height', 2700)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(`${origin}/__tall__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__tall__.json&page=cas.pages.home`)
    const nav = page.locator(`[data-capsule-id="${NAV}"]`)
    await nav.waitFor()
    const before = await nav.boundingBox()
    const tall = await page.evaluate(() => document.scrollingElement.scrollHeight)
    expect(tall, 'the page is longer than two windows').toBeGreaterThan(1800)
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(900)
    const after = await nav.boundingBox()
    // At the top of the window, a window tall, with its tabs in view. At the very end of the page the frame's own
    // bottom padding lifts it by that much, as a sticky box stops at the end of what holds it.
    expect(after.y).toBeGreaterThanOrEqual(-48)
    expect(after.y).toBeLessThanOrEqual(before.y + 0.5)
    expect(after.y + after.height).toBeLessThanOrEqual(900.5)
    expect(after.height).toBeGreaterThan(800)
    const tab = await nav.locator('[data-renderer="tab"]').first().boundingBox()
    for (const box of await nav.locator('[data-renderer="tab"]').evaluateAll(tabs => tabs.map(t => t.getBoundingClientRect().toJSON())))
      expect([box.top >= 0, box.bottom <= 900]).toEqual([true, true])
    expect(tab.y).toBeGreaterThanOrEqual(0)
    expect(tab.y + tab.height).toBeLessThanOrEqual(900)
    expect(errors).toEqual([])
  } finally { await page.close() }
})
