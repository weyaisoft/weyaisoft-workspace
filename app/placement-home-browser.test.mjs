// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 1981: construct the disappearing-place fixture here; never emit or modify a package.
// Expected red at both widths: the vanished target adds an error. Explicit-home controls verify the fixture and Tab path.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { schemaDigests } from './src/schema-digest'
import { setFixed } from './src/fixtures/compiled'

const demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
async function fixture(target) {
  const capsule = (id, renderer = 'text', parent = 'home', host = 'members') => {
    // Retain the compiled declaration/source envelope required by the real Wasm reader.
    const c = structuredClone(Object.values(demo.capsules).find(c => c.renderer === 'app' && !c.home))
    c.declaration.id = id; c.declaration.type = { id: renderer === 'frame' ? 'panel' : renderer, version: 1 }
    c.renderer = renderer; c.settings = {}; c.text.title_key = `${id}.title`
    setFixed(c, 'behaviour.pop_out', false)
    c.declaration.text.title_key = c.text.title_key
    if (parent) c.home = { capsule: parent, revision: 1, host }
    return c
  }
  const own = (c, key, value) => { setFixed(c, key, value); return c }
  const entries = [capsule('app', 'app', ''), capsule('home', 'group', 'app', 'contents'),
    capsule('removed', 'frame', 'app', 'contents'),
    own(capsule('before'), 'placement.order', 2),
    own(own(capsule('lost'), 'placement.target', target), 'placement.order', 5),
    own(capsule('z-tie'), 'placement.order', 5), own(capsule('after'), 'placement.order', 9)]
  const image = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    programs: {}, scripts: {}, machines: {},
    theme: demo.theme, capsules: Object.fromEntries(entries.map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries(entries.map(c => [c.text.title_key,
      { text: `Title ${c.declaration.id}`, source: { text: 'en-GB', path: `/entries/${c.text.title_key}` } }])) } }
  delete image.capsules.removed // A stale, syntactically valid placement outlives its destination.
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}

const outDir = join(tmpdir(), `capsuleer-placement-home-${process.pid}`)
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

// Round 2 (task-1995-finding-1): constructor/children names an inherited property, not a loaded capsule.
for (const width of [1440, 375]) for (const target of ['removed/children', 'home', 'constructor/children'])
test(`D4 ${target} draws normally at home and Tab reaches it at ${width}px`, async () => {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    const image = await fixture(target)
    await page.route(`${origin}/__placement__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__placement__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const home = page.locator('[data-capsule-id="home"]'), lost = home.locator('[data-capsule-id="lost"]')
    expect(await lost.count()).toBe(1)
    expect(await page.locator('[data-capsule-id="lost"]').count()).toBe(1)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    expect(await lost.getByText('Title lost', { exact: true }).count()).toBe(1)
    expect(await home.locator('[data-capsule-id]').evaluateAll(elements => elements.map(e => e.dataset.capsuleId)))
      .toEqual(['before', 'lost', 'z-tie', 'after'])
    const box = await lost.boundingBox(), homeBox = await home.boundingBox()
    expect(box.width).toBeGreaterThan(0); expect(box.height).toBeGreaterThan(0)
    expect(box.x).toBeGreaterThanOrEqual(homeBox.x)
    expect(box.x + box.width).toBeLessThanOrEqual(homeBox.x + homeBox.width + 1)
    expect(box.y).toBeGreaterThanOrEqual(homeBox.y)
    expect(box.y + box.height).toBeLessThanOrEqual(homeBox.y + homeBox.height + 1)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(box.y + box.height).toBeLessThanOrEqual(width === 375 ? 812 : 900)
    await home.locator('[data-capsule-id="before"]').focus()
    await page.keyboard.press('Tab')
    expect(await lost.evaluate(element => element === document.activeElement)).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)
