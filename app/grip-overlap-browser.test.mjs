// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0036 TST-0020
// @vitest-environment node
// Goal 6: in the built app with CAS's emitted image and a fake store, at 1440 px, on the Home, Settings and Gallery pages, every capsule whose move grip ([data-docked-grip])
// draws keeps that grip clear of its own text: no text node the capsule draws (outside the grip and outside the
// capsules it hosts) meets the grip's box, measured with a Range around each text node so a heading's reserved padding
// doesn't count as text. Nothing scrolls sideways. Expected red on the base commit: each header tab's grip
// lies on its label, and a setting's unit runs under its grip's lower edge.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { PROFILE, STORE, fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

// Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses

// them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).

const cas = structuredClone(unlocked)
const outDir = tempFolder('grip-overlap')
let server, browser, origin
beforeAll(async () => {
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

// The app on a page against the fake store (as drag-move-browser.test.mjs routes it), at a given width.
async function open(width, pageId) {
  const fake = fakeStore({ image: cas, values: [] })
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}&page=${pageId}`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator(`[data-capsule-id="${pageId}"]`).waitFor()
  await page.locator('[data-docked-grip]').first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  return { page, errors }
}

// Each capsule with a drawn grip: the grip's box and every box of its own text that meets it.
const grips = page => page.evaluate(() => {
  const meets = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
  return [...document.querySelectorAll('[data-capsule-id]')].flatMap(capsule => {
    const grip = capsule.querySelector(':scope > [data-docked-grip]')
    if (!grip || getComputedStyle(grip).display === 'none' || grip.getClientRects().length === 0) return []
    const box = grip.getBoundingClientRect(), walker = document.createTreeWalker(capsule, NodeFilter.SHOW_TEXT), hits = []
    let texts = 0
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || grip.contains(node) || node.parentElement.closest('[data-capsule-id]') !== capsule) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0)
      if (rects.length) texts++
      for (const rect of rects) if (meets(rect, box)) hits.push({ text: node.textContent.trim(),
        rect: [rect.left, rect.top, rect.right, rect.bottom].map(Math.round) })
    }
    return [{ id: capsule.dataset.capsuleId, grip: [box.left, box.top, box.right, box.bottom].map(Math.round), texts, hits }]
  })
})

for (const width of [1440]) for (const pageId of ['cas.pages.home', 'cas.pages.settings', 'cas.pages.showcase', 'cas.pages.map', 'cas.pages.revisions', 'cas.pages.support']) {
  test(`at ${width} px on ${pageId}, no move grip lies on its capsule's text and nothing scrolls sideways`, async () => {
    const { page, errors } = await open(width, pageId)
    try {
      if (process.env.CAPSULEER_CAPTURE === '1') await page.screenshot({ path: join('..', 'temp', `capsuleer-grips-${width}-${pageId}.png`) })
      const seen = await grips(page)
      expect(seen.map(one => one.id), 'the header tabs draw their grips').toEqual(expect.arrayContaining(['cas.header.home', 'cas.header.settings']))
      expect(seen.find(one => one.id === 'cas.header.home').texts, 'the Home tab\'s label is measured').toBeGreaterThan(0)
      if (pageId === 'cas.pages.settings') expect(seen.find(one => one.id === 'cas.pages.settings.navigation-thickness')?.texts,
        'a setting field\'s label and unit are measured').toBeGreaterThan(0)
      for (const one of seen) expect(one.hits, `${one.id}'s grip ${one.grip} clears its text`).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        'no sideways scrolling').toBeLessThanOrEqual(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

// PR 673 review: in edit mode on Wholesale, a row of panels (cas.pages.wholesale.top, a plain group) drew its handle in
// the room beside its last panel, just outside Revenue by channel's corner, so that panel showed two handles. Each
// handle a page shows now lies inside its own capsule's dashed outline: a handle with no outline round it is out of sight.
test('at 1440 px on Wholesale in edit mode, every move handle on the page lies inside its own capsule\'s outline', async () => {
  const { page, errors } = await open(1440, 'cas.pages.wholesale')
  try {
    const shown = await page.evaluate(() => [...document.querySelectorAll('[data-capsule-id="cas.pages.wholesale"] [data-docked-grip]')]
      .filter(grip => getComputedStyle(grip).display !== 'none' && grip.getClientRects().length > 0).map(grip => {
        const capsule = grip.parentElement, style = getComputedStyle(capsule)
        return { id: capsule.dataset.capsuleId, outlined: style.outlineStyle === 'dashed' }
      }))
    expect(shown.map(one => one.id), 'the panels draw their handles').toEqual(expect.arrayContaining(['cas.pages.wholesale.channels',
      'cas.pages.wholesale.summary']))
    expect(shown.filter(one => !one.outlined).map(one => one.id), 'handles with no outline of their own').toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
})
