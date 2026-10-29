// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 ARC-0012 IMP-0014 TST-0012
// @vitest-environment node
// Real-browser regressions for hover bars at 1440 px: on each edge, a hover bar ordered second opens when the pointer
// enters its zone (closed to nothing), rail or strip, exactly where it opens, and closes when the pointer leaves the
// app. Run by npm test; it builds the app into a temporary folder and needs the same browser as screen-check.mjs.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

const outDir = join(tmpdir(), `capsuleer-frame-browser-${process.pid}`)
let server, browser, origin, cas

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

// CAS's compiled image with its own bars taken off and two bars cloned from cas.bar.bottom on one edge: one shown
// always (edge order 1) and the hover bar under test (edge order 2).
function edgeImage(edge, closed, show = 'hover') {
  const image = structuredClone(cas)
  const own = (capsule, key, value) => {
    const entry = capsule.settings[key]
    capsule.settings[key] = { ...entry, policy: entry?.policy ?? 'on', layers: { ...entry?.layers, own: { value } } }
  }
  for (const id of ['cas.header', 'cas.navigation', 'cas.bar.right', 'cas.bar.bottom']) own(image.capsules[id], 'placement.shown', false)
  const bar = (id, values) => {
    const capsule = structuredClone(cas.capsules['cas.bar.bottom'])
    capsule.declaration.id = id
    capsule.text = { ...capsule.text, title_key: `${id}.title` }
    image.text['en-GB'][`${id}.title`] = { text: id }
    for (const [key, value] of Object.entries({ 'layout.edge': edge, 'placement.phone': 'keep', 'behaviour.push': 'push', ...values }))
      own(capsule, key, value)
    image.capsules[id] = capsule
  }
  bar('test.first', { 'layout.edge_order': 1, 'layout.thickness': 96, 'behaviour.show': 'always' })
  bar('test.second', { 'layout.edge_order': 2, 'layout.thickness': 200, 'layout.min_thickness': 52, 'behaviour.show': show,
    'behaviour.closed': closed })
  return image
}

const outer = { left: b => b.x, top: b => b.y, right: b => b.x + b.width, bottom: b => b.y + b.height }
const inner = { left: outer.right, top: outer.bottom, right: outer.left, bottom: outer.top }

for (const closed of ['hidden', 'rail', 'strip']) for (const edge of ['top', 'left', 'right', 'bottom']) {
  test(`a hover bar closed to ${closed}, ordered second on the ${edge} edge, opens in place and closes when the pointer leaves the app`, async () => {
    // The app runs in a 1440 x 900 frame inside a larger host page, so the pointer can really leave it.
    const page = await browser.newPage({ viewport: { width: 1540, height: 1000 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
      await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: edgeImage(edge, closed) }))
      await page.route(`${origin}/__host__.html`, route => route.fulfill({ contentType: 'text/html',
        body: '<body style="margin:0"><iframe src="/?image=/__frame__.json" style="border:0;width:1440px;height:900px"></iframe></body>' }))
      await page.goto(`${origin}/__host__.html`)
      const app = await (await page.waitForSelector('iframe')).contentFrame()
      await app.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      const second = app.locator('[data-capsule-id="test.second"]')
      const trigger = app.locator(closed === 'hidden' ? '[data-zone-for="test.second"]' : '[data-capsule-id="test.second"]')
      const first = await app.locator('[data-capsule-id="test.first"]').boundingBox()
      const zone = await trigger.boundingBox()
      // The trigger sits right after the first bar, which is where the second bar opens.
      expect(outer[edge](zone)).toBeCloseTo(inner[edge](first), 0)
      await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2)
      await expect.poll(() => second.getAttribute('data-state')).toBe('open')
      const opened = await second.boundingBox()
      expect(outer[edge](opened)).toBeCloseTo(outer[edge](zone), 0)
      expect(edge === 'left' || edge === 'right' ? opened.width : opened.height).toBeCloseTo(200, 0)
      // Out of the app, into the host page below and to the right of it.
      await page.mouse.move(1500, 960, { steps: 5 })
      if (closed === 'hidden') await expect.poll(() => second.count()).toBe(0)
      else await expect.poll(() => second.getAttribute('data-state')).toBe('closed')
      expect(await trigger.count()).toBe(1)
      expect(errors).toEqual([])
    } finally { await page.close() }
  }, 60000)
}

// Keyboard access at 1440 px: the app's own page, driven by key presses only after the first focus.
async function keyboardPage(image) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: image }))
  await page.goto(`${origin}/?image=/__frame__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id') ??
    (document.activeElement?.hasAttribute('data-zone-for') ? `zone:${document.activeElement.getAttribute('data-zone-for')}` : document.activeElement?.tagName))
  return { page, errors, focused }
}

for (const show of ['slide', 'hover']) test(`Tab reaches a ${show} bar closed to nothing: its zone opens it, Escape and Tab close it`, async () => {
  const { page, errors, focused } = await keyboardPage(edgeImage('left', 'hidden', show))
  try {
    const second = page.locator('[data-capsule-id="test.second"]'), zone = page.locator('[data-zone-for="test.second"]')
    expect([await zone.getAttribute('role'), await zone.getAttribute('aria-label'), await zone.getAttribute('tabindex')])
      .toEqual(['button', 'test.second', '0'])
    await page.locator('[data-capsule-id="test.first"]').focus()
    // Tab from the bar before it lands on the zone, which opens the bar and moves focus into it.
    await page.keyboard.press('Tab')
    await expect.poll(focused).toBe('test.second')
    expect(await second.getAttribute('data-state')).toBe('open')
    await page.keyboard.press('Escape')
    await expect.poll(() => second.count()).toBe(0)
    // Focus is back on the zone, which stays closed.
    expect(await focused()).toBe('zone:test.second')
    expect(await second.count()).toBe(0)
    // Shift+Tab from the next stop comes back to the zone; Enter on a focused zone opens it too.
    await page.locator('[data-capsule-id="test.first"]').focus()
    await page.keyboard.press('Tab')
    await expect.poll(focused).toBe('test.second')
    await page.keyboard.press('Tab')
    await expect.poll(() => second.count()).toBe(0)
    expect(await focused()).not.toBe('test.second')
    expect(await zone.count()).toBe(1)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)

test('a hover bar closed to nothing gives focus back to its zone when the pointer leaves, and Tab carries on from there', async () => {
  const page = await browser.newPage({ viewport: { width: 1540, height: 1000 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: edgeImage('left', 'hidden') }))
    await page.route(`${origin}/__host__.html`, route => route.fulfill({ contentType: 'text/html',
      body: '<body style="margin:0"><iframe src="/?image=/__frame__.json" style="border:0;width:1440px;height:900px"></iframe></body>' }))
    await page.goto(`${origin}/__host__.html`)
    const app = await (await page.waitForSelector('iframe')).contentFrame()
    await app.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const second = app.locator('[data-capsule-id="test.second"]'), zone = await app.locator('[data-zone-for="test.second"]').boundingBox()
    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2)
    await expect.poll(() => second.getAttribute('data-state')).toBe('open')
    await second.focus()
    await page.mouse.move(1500, 960, { steps: 5 })
    await expect.poll(() => second.count()).toBe(0)
    const active = () => app.evaluate(() => document.activeElement?.getAttribute('data-zone-for') ?? document.activeElement?.getAttribute('data-capsule-id') ?? document.activeElement?.tagName)
    expect(await active()).toBe('test.second')
    expect(await second.count()).toBe(0)
    // The next Tab goes on from the zone, not from the top of the document.
    await page.keyboard.press('Tab')
    expect(await active()).not.toBe('cas.app')
    expect(await active()).not.toBe('BODY')
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)

test('Enter and Space open and close CAS\'s bottom bar, a slide bar that opens by hand', async () => {
  const { page, errors, focused } = await keyboardPage(cas)
  try {
    const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
    expect([await bar.getAttribute('data-show'), await bar.getAttribute('data-state')]).toEqual(['slide', 'closed'])
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
    expect(await focused()).toBe('cas.bar.bottom')
    await page.keyboard.press('Enter')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('closed')
    await page.keyboard.press(' ')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
    await page.keyboard.press(' ')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('closed')
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)
