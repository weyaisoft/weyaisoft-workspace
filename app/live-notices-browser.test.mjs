// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0025 ARC-0014 IMP-0010 TST-0008
// @vitest-environment node
// Ticket 2645: the live store's two notes, the disconnected status and the store's error, are drawn in the app root's
// flow above its frame, as ticket 2618's layout caption is. In the built app against a fake store, at 1440 px,
// the status alone, the error alone and both together are each inside the viewport, what the page shows at their
// centre, and meet no other visible text and no capsule but the app root; with the held layout caption as well, all
// three stay clear of each other and of every capsule. The temporary build replaces only the revision watcher (src/store-watch.ts) with
// ticket 1741's test connection, so the socket can be up (no status) or lost; generated files are never edited.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'

const outDir = tempFolder('live-notices')
const fixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
let server, browser, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  // Issue #659: CAS starts with the shell's layout lock on, which takes the bars' grips away; these tests drive the
  // grips, so their copy starts unlocked, as layout-lock-browser.test.mjs's unlocked case does.
  cas.capsules['cas.shell'].settings['layout.locked'].layers.own.value = false
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    build: { outDir, emptyOutDir: true }, plugins: [{
      name: 'ticket-2645-fake-connection', enforce: 'pre',
      transform(code, id) {
        const path = id.split('?')[0].replaceAll('\\', '/')
        if (path.endsWith('/src/store-watch.ts')) return `export * from ${JSON.stringify(fixture)};\nimport { live } from ${JSON.stringify(fixture)};\n`
        if (path.endsWith('/src/main.tsx')) return code +
          `\nimport { live as testLive } from ${JSON.stringify(fixture)};\nwindow.__ticket2645 = testLive;\n`
      },
    }] })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 250000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

const ROOT = 'cas.app'
const STATUS = 'The store\'s live updates are disconnected; reconnecting.'
const PROBLEM = 'The store\'s latest changes couldn\'t be read: '
const NOTES = `[data-capsule-id="${ROOT}"] > :is(.live-status, .live-problem)`

async function open(width) {
  const source = { image: structuredClone(cas), values: [], at: origin }
  const store = fakeStore(source)
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request()
    const response = await store.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined, headers: request.headers() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator('.bar-grip').first().waitFor({ state: 'attached' })
  return { page, source, errors }
}
// The socket drops and every reconnect fails, so the status stays up.
const disconnect = page => page.evaluate(() => {
  const live = window.__ticket2645
  Object.defineProperty(live, 'failNextConnect', { get: () => true, set: () => {} })
  live.connections.at(-1).lose()
})
// A revision rises while the store can't send its image, so the error stays up; the socket stays connected.
async function unreadable(page, source) {
  source.reply = { app_image: { status: 500, body: '"the store is down"' } }
  await page.evaluate(() => window.__ticket2645.publish(4n, 4n))
}
const notes = page => page.locator(NOTES).evaluateAll(found => found.map(note => [note.getAttribute('role'), note.textContent]))

// Where one strip at the top of the app root is drawn: whether its box is inside the viewport and is what the page shows
// at its centre, the other visible text whose boxes meet it, the other capsules (the app root holds it) and the other
// strips whose boxes meet it.
const placing = (page, selector) => page.locator(selector).evaluate(strip => {
  const box = strip.getBoundingClientRect(), root = strip.parentElement, overlaps = []
  const meets = rect => rect.width > 0 && rect.height > 0 && rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!node.textContent.trim() || !parent || strip.contains(parent) || parent.closest('script, style')) continue
    const style = getComputedStyle(parent)
    if (style.display === 'none' || style.visibility !== 'visible') continue
    const range = document.createRange()
    range.selectNodeContents(node)
    if ([...range.getClientRects()].some(meets)) overlaps.push(node.textContent.trim())
  }
  const capsules = [...document.querySelectorAll('[data-capsule-id]')].filter(capsule => capsule !== root && meets(capsule.getBoundingClientRect()))
    .map(capsule => capsule.dataset.capsuleId)
  const strips = [...root.querySelectorAll(':scope > :is(.live-status, .live-problem, [data-layout-caption])')]
    .filter(other => other !== strip && meets(other.getBoundingClientRect())).map(other => other.textContent)
  return { inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    shown: strip.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), overlaps, capsules, strips }
})
async function clear(page, selector, words) {
  const { inside, shown, overlaps, capsules, strips } = await placing(page, selector)
  expect(overlaps, `${words}: other text under it`).toEqual([])
  expect(capsules, `${words}: capsules under it`).toEqual([])
  expect(strips, `${words}: other strips under it`).toEqual([])
  expect(inside, `${words}: inside the viewport`).toBe(true)
  expect(shown, `${words}: nothing drawn over it`).toBe(true)
}
const STATUS_NOTE = `[data-capsule-id="${ROOT}"] > .live-status`, PROBLEM_NOTE = `[data-capsule-id="${ROOT}"] > .live-problem`

for (const width of [1440]) {
  test(`at ${width} px the disconnected status alone is drawn above the frame and meets no other text or capsule`, async () => {
    const { page, errors } = await open(width)
    try {
      expect(await notes(page), 'connected, neither note shows').toEqual([])
      await disconnect(page)
      await expect.poll(() => notes(page)).toEqual([['status', STATUS]])
      await clear(page, STATUS_NOTE, 'the status')
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px the store's error alone is drawn above the frame and meets no other text or capsule`, async () => {
    const { page, source, errors } = await open(width)
    try {
      await unreadable(page, source)
      await expect.poll(async () => (await notes(page)).map(([role, words]) => [role, words.startsWith(PROBLEM)])).toEqual([['alert', true]])
      await clear(page, PROBLEM_NOTE, 'the error')
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px both notes, and the held layout caption with them, each stay clear of the others and every capsule`, async () => {
    const { page, source, errors } = await open(width)
    try {
      await unreadable(page, source)
      await page.locator(PROBLEM_NOTE).waitFor()
      await disconnect(page)
      await expect.poll(async () => (await notes(page)).map(([role]) => role)).toEqual(['alert', 'status'])
      expect((await notes(page))[1][1]).toBe(STATUS)
      await clear(page, STATUS_NOTE, 'the status beside the error')
      await clear(page, PROBLEM_NOTE, 'the error beside the status')
      // Ctrl+Alt held with the pointer over the main area and the wheel turned a notch previews CAS's Evening layout.
      const main = page.locator(`[data-capsule-id="${ROOT}"] .frame-main`).first(), box = await main.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height - 4, 40))
      await page.keyboard.down('Control'); await page.keyboard.down('Alt')
      await page.mouse.wheel(0, 100)
      const caption = `[data-capsule-id="${ROOT}"] > [data-layout-caption]`
      await expect.poll(() => page.locator(caption).allTextContents()).toEqual(['Layout: Evening. Let go to apply it, or press Escape.'])
      await clear(page, caption, 'the caption beside both notes')
      await clear(page, STATUS_NOTE, 'the status beside the caption')
      await clear(page, PROBLEM_NOTE, 'the error beside the caption')
      await page.keyboard.press('Escape')
      await page.keyboard.up('Alt'); await page.keyboard.up('Control')
      await expect.poll(() => page.locator(caption).count()).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
