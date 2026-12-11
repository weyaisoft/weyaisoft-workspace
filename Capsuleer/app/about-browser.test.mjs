// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018
// @vitest-environment node
// trace: REQ-0032 IMP-0018 TST-0016
// Ticket 2095 spec, in the built app with CAS's emitted image (nothing rebuilt or changed here). At 1440 px
// the header's brand (a button in cas.header's heading reading "Capsuleer") opens the About dialog (BRN-0124: the
// cas.about capsule, src/dialog.tsx) by click and by keyboard (Enter and Space). The panel is a modal dialog that fits
// the viewport, has the keyboard on its close button,
// leaves the frame behind it where it was, and closes with Escape, giving focus back to the brand. The contract is in
// src/about.test.tsx's header.
// Ticket 2141 expected red: CAS lacks cas.about.open_named and the brand still says "About this app".
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('about-browser')
const heights = { 1440: 900 }
let server, browser, origin, cas

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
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

// The capsules whose boxes must not move while the panel is up.
const frame = page => page.evaluate(() => ['cas.app', 'cas.header', 'cas.navigation', 'cas.bar.right'].map(id => {
  const element = document.querySelector(`[data-capsule-id="${id}"]`)
  if (!element) return { id }
  const { x, y, width, height } = element.getBoundingClientRect()
  return { id, x, y, width, height, state: element.getAttribute('data-state') }
}))

for (const width of [1440]) for (const by of ['click', 'Enter', 'Space'])
test(`D4 at ${width}px, ${by} on the brand opens About, which fits, and Escape gives focus back`, async () => {
  const height = heights[width]
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  await page.bringToFront() // keys.ts forgets the focused capsule when the window loses focus
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__cas__.json`, route => route.fulfill({ json: cas }))
    await page.goto(`${origin}/?image=/__cas__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const heading = page.locator('[data-part="bar_head"][data-part-of="cas.header"]')
    await heading.waitFor()
    const brand = heading.getByRole('button').filter({ hasText: /^\s*Capsuleer\s*$/ })
    expect(await brand.count(), 'the header\'s brand is a button').toBe(1)
    expect(await brand.isVisible()).toBe(true)
    expect(await brand.evaluate(b => b.hasAttribute('data-focus-stop')), 'a focus stop of its own').toBe(true)
    // Ticket 2141 replaces the old brand-only key with a template containing the visible title.
    const name = cas.text['en-GB']['cas.about.open_named']?.text?.replace('{name}', 'Capsuleer')
    expect(name, 'CAS has the brand\'s name').toBeDefined()
    expect(await brand.getAttribute('aria-label') ?? (await brand.innerText()).trim()).toBe(name)
    const before = await frame(page)
    if (by === 'click') await brand.click()
    else {
      await brand.focus()
      expect(await brand.evaluate(b => b === document.activeElement), 'the keyboard stays on the brand').toBe(true)
      await page.keyboard.press(by === 'Enter' ? 'Enter' : 'Space')
    }
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.count()).toBe(1)
    expect(await dialog.evaluate(d => d.open && d.matches(':modal')), 'a modal dialog').toBe(true)
    expect(await page.getByRole('dialog', { name: cas.text['en-GB']['cas.about.title']?.text, exact: true }).count(),
      'named by the title text').toBe(1)
    const text = await dialog.innerText()
    expect(text).toContain(cas.text['en-GB']['cas.app.title'].text)
    expect(text).toContain(cas.capsules['cas.app'].text.description)
    expect(text).toContain(cas.built_against.schema_index.slice(0, 12))
    expect(text).toContain(Object.keys(cas.capsules).length.toLocaleString('en-GB'))
    expect(text).not.toMatch(/cas\.about\./)
    // It fits the viewport and doesn't make the page scroll sideways.
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1); expect(box.y + box.height).toBeLessThanOrEqual(height + 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    expect(await dialog.evaluate(d => d.scrollWidth - d.clientWidth), 'no content spills sideways').toBe(0)
    const rgb = token => `rgb(${[1, 3, 5].map(i => parseInt(cas.theme.tokens[token].value.slice(i, i + 2), 16)).join(', ')})`
    expect(await dialog.evaluate(d => getComputedStyle(d).backgroundColor), 'theme surface').toBe(rgb('surface_2'))
    expect(await dialog.evaluate(d => getComputedStyle(d).color), 'theme text').toBe(rgb('text'))
    // The keyboard is on its close button, and the frame behind it hasn't moved or closed a bar.
    const close = dialog.getByRole('button', { name: cas.text['en-GB']['keys.close'].text })
    expect(await close.evaluate(b => b === document.activeElement), 'focus moves to the close button').toBe(true)
    expect(await frame(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    await expect.poll(() => brand.evaluate(b => b === document.activeElement), { message: 'focus back on the brand' }).toBe(true)
    expect(await frame(page)).toEqual(before)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('D3 About holds an already open bar through pointer leave and window blur, using the loaded theme', async () => {
  const fixture = structuredClone(cas)
  fixture.theme.tokens.surface_2.value = '#223344'
  fixture.theme.tokens.text.value = '#f1e2d3'
  const page = await browser.newPage({ viewport: { width: 1440, height: heights[1440] }, deviceScaleFactor: 1 })
  await page.bringToFront()
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__about__.json`, route => route.fulfill({ json: fixture }))
    await page.goto(`${origin}/?image=/__about__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await page.locator('[data-zone-for="cas.bar.right"]').focus()
    const bar = page.locator('[data-capsule-id="cas.bar.right"]')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
    const before = await frame(page)
    const brand = page.locator('[data-part="bar_head"][data-part-of="cas.header"]').getByRole('button')
      .filter({ hasText: /^\s*Capsuleer\s*$/ })
    expect(await brand.count(), "the header's brand is a button").toBe(1)
    // Activate directly so pointer/focus leaving the bar before About opens cannot shut it first.
    // The matrix above separately proves real pointer and keyboard activation.
    await brand.evaluate(b => b.click())
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.count()).toBe(1)
    expect(await dialog.evaluate(d => getComputedStyle(d).backgroundColor)).toBe('rgb(34, 51, 68)')
    expect(await dialog.evaluate(d => getComputedStyle(d).color)).toBe('rgb(241, 226, 211)')
    await bar.evaluate(b => b.parentElement.dispatchEvent(new PointerEvent('pointerleave')))
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    expect(await bar.getAttribute('data-state')).toBe('open')
    expect(await frame(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    expect(await bar.getAttribute('data-state')).toBe('open')
    expect(await frame(page)).toEqual(before)
    expect(await brand.evaluate(b => b === document.activeElement)).toBe(true)
  } finally { await page.close() }
})

test('D2 the close button closes About too', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: heights[1440] }, deviceScaleFactor: 1 })
  await page.bringToFront()
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__cas__.json`, route => route.fulfill({ json: cas }))
    await page.goto(`${origin}/?image=/__cas__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const brand = page.locator('[data-part="bar_head"][data-part-of="cas.header"]').getByRole('button')
      .filter({ hasText: /^\s*Capsuleer\s*$/ })
    expect(await brand.count(), "the header's brand is a button").toBe(1)
    await brand.click()
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.count()).toBe(1)
    const close = dialog.getByRole('button', { name: cas.text['en-GB']['keys.close'].text })
    expect(await close.evaluate(c => c === document.activeElement)).toBe(true)
    await close.click()
    await expect.poll(() => dialog.count()).toBe(0)
    await expect.poll(() => brand.evaluate(b => b === document.activeElement)).toBe(true)
  } finally { await page.close() }
})
