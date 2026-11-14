// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// @vitest-environment node
// Ticket 1741, Done 6: a revision changes the real 1440px screen without reloading
// or closing its menu. Expected red: the header retains its old text.
// The temporary build replaces only the revision watcher (src/store-watch.ts) with the fake one.
// Run: npm test -- --bail 1 live-store-browser.test.mjs
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('live-store')
const fixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
const watcher = fileURLToPath(new URL('./src/store-watch.ts', import.meta.url))
let server, browser, origin, cas
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    build: { outDir, emptyOutDir: true }, plugins: [{
      name: 'ticket-1741-fake-connection', enforce: 'pre',
      transform(code, id) {
        const path = id.split('?')[0].replaceAll('\\', '/')
        if (path.endsWith('/src/store-watch.ts')) return `export * from ${JSON.stringify(fixture)};\n`
        // Expose the test emitter, and whether the app's watcher is the fake one.
        if (path.endsWith('/src/main.tsx')) return code +
          `\nimport { live as testLive, watchRevision as TestWatch } from ${JSON.stringify(fixture)};\n` +
          `import { watchRevision as BoundWatch } from ${JSON.stringify(watcher)};\n` +
          'window.__ticket1741 = testLive; window.__ticket1741FakeInstalled = BoundWatch === TestWatch;\n'
      },
    }] })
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

test('Done 6: a live revision changes the 1440px screen without reload while its menu and focus stay open', async () => {
  const source = { image: structuredClone(cas), values: [], at: origin }
  source.image.text['en-GB']['cas.header.title'].text = 'Before live update'
  const store = fakeStore(source)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = [], navigations = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()) })
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request()
    const response = await store.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined, headers: request.headers() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann`)
    const header = page.locator('[data-capsule-id="cas.header"]')
    await expect.poll(() => header.textContent()).toContain('Before live update')
    expect(await page.evaluate(() => window.__ticket1741FakeInstalled)).toBe(true)
    await page.locator('[data-capsule-id="cas.navigation"]').click({ button: 'right' })
    const menu = page.getByRole('menu')
    await menu.waitFor()
    const item = menu.getByRole('menuitem').first()
    await item.focus()
    const focused = await item.textContent(), navigationCount = navigations.length
    await page.evaluate(() => { window.__ticket1741Marker = 'same document' })
    source.image = structuredClone(source.image)
    source.image.text['en-GB']['cas.header.title'].text = 'Updated live without reload'
    store.world.revision = 4
    await page.evaluate(() => window.__ticket1741.publish(4n, 4n))
    await expect.poll(() => header.textContent()).toContain('Updated live without reload')
    expect(navigations).toHaveLength(navigationCount)
    expect(await page.evaluate(() => window.__ticket1741Marker)).toBe('same document')
    expect(await menu.isVisible()).toBe(true)
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(focused)
    expect(store.valueReads().at(-1)).toEqual([undefined, 'ann'])
    expect(store.stateReads().at(-1)).toEqual(['ann', undefined])
    expect(errors).toEqual([])
    await page.screenshot({ path: join(outDir, 'live-store-1440.png') })
  } finally { await page.close() }
})
