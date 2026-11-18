// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 IMP-0015 TST-0013
// @vitest-environment node
// #2299 spec. A real browser with the real runtime: the fixture is built in the test from cas-image.json's
// status-line example (a panel whose status output is wired from a const text rule, "Ready") and served by the
// app's own image loader or a fake store. Expected red: no status line is drawn, so the positive checks find no
// [data-part="status_line"] element; the CAS-unchanged check passes on the base.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore, stored } from './src/fixtures/store'
import { schemaDigests } from './src/schema-digest'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const PANEL = 'statusline.panel.main', TWIN = 'statusline.no_status', MESSAGE = 'statusline.panel.main.message'
const outDir = tempFolder('status-line')
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
let cas, browser, server, origin

// A compiled setting entry copied from a capsule whose type allows the setting, with this capsule's own value.
const SAMPLE = { 'placement.target': 'cas.floating', 'placement.order': 'cas.floating', 'placement.float_x': 'cas.floating',
  'placement.float_y': 'cas.floating', 'placement.float_width': 'cas.floating',
  'placement.display': 'cas.pages.settings.layout-lock', 'appearance.show_status_line': 'cas.app' }
function own(image, capsule, key, value) {
  const entry = structuredClone(image.capsules[SAMPLE[key]].settings[key])
  entry.layers.own = { value, source: { capsule: capsule.declaration.id, path: `/values/${key}` } }
  capsule.settings[key] = entry
}
// The status-line example's two panels, placed on the app: one wired to its rule and one with no status port.
async function fixture({ value = 'Ready', show, form, width } = {}) {
  const image = structuredClone(cas)
  const panel = image.capsules[PANEL]
  panel.home = { capsule: 'cas.app', host: 'contents', revision: image.capsules['cas.app'].declaration.revision }
  own(image, panel, 'placement.target', 'home'); own(image, panel, 'placement.order', 90)
  if (show !== undefined) own(image, panel, 'appearance.show_status_line', show)
  if (form) own(image, panel, 'placement.display', form)
  if (width) own(image, panel, 'placement.float_width', width)
  const twin = image.capsules[TWIN]
  twin.home = { capsule: 'cas.app', host: 'contents', revision: image.capsules['cas.app'].declaration.revision }
  own(image, twin, 'placement.target', 'home'); own(image, twin, 'placement.order', 91)
  // The real runtime loads the image too, so the added text entry carries the source map a compiled entry has.
  image.text['en-GB']['statusline.twin.title'] = { text: 'Twin', source: { text: 'en-GB', path: '/entries/statusline.twin.title' } }
  twin.text = { ...twin.text, title_key: 'statusline.twin.title' }
  image.capsules[MESSAGE].declaration.logic.op.value = value
  // The runtime also loads the image and checks the compiled operation against the declaration.
  image.capsules[MESSAGE].execution.op.value = value
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    build: { outDir, emptyOutDir: true }, plugins: [{ name: 'status-line-test-transport', enforce: 'pre',
      transform(code, id) {
        if (id.split('?')[0].replaceAll('\\', '/').endsWith('/src/store-watch.ts'))
          return `export * from ${JSON.stringify(liveFixture)};\nimport { live } from ${JSON.stringify(liveFixture)}; window.__statusLive = live;\n`
      } }] })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 120000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

async function pageAt(width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  return context
}
const status = (page, id = PANEL) => page.locator(`[data-part="status_line"][data-part-of="${id}"]`)

for (const width of [1440]) test(`D1/D4: full, compact and line draw the status text at ${width}px`, async () => {
  const image = await fixture()
  const context = await pageAt(width)
  await context.route(`${origin}/__statusline__.json`, route => route.fulfill({ json: image }))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`${origin}/?image=/__statusline__.json`)
    const panel = page.locator(`[data-capsule-id="${PANEL}"]`)
    await expect.poll(() => panel.count()).toBe(1)
    expect(await page.locator(`[data-capsule-id="${TWIN}"]`).count()).toBe(1)
    await expect.poll(() => status(page).count()).toBe(1)
    const line = status(page)
    expect(await line.textContent()).toBe('Ready')
    // The line is the capsule's status_line part, plain text.
    expect(await line.evaluate(element => element.children.length)).toBe(0)
    expect(await line.evaluate(element => element.dataset.partOf)).toBe(PANEL)
    // full: below the body.
    const box = async locator => await locator.boundingBox()
    const body = await box(page.locator(`[data-capsule-id="${MESSAGE}"]`))
    expect((await box(line)).y).toBeGreaterThanOrEqual(body.y + body.height - 1)
    // Assistive technology: a live region that takes no focus stop.
    expect(await line.evaluate(element => element.getAttribute('role') === 'status' ||
      element.getAttribute('aria-live') === 'polite')).toBe(true)
    expect(await line.evaluate(element => element.tabIndex)).toBe(-1)
    expect(await line.evaluate(element => element.hasAttribute('data-focus-stop'))).toBe(false)
    // The ordinary panel with no status port draws none.
    expect(await status(page, TWIN).count()).toBe(0)
    expect(errors).toEqual([])

    // compact: beside or under the title; line: in place of the title.
    for (const [form, replacesTitle] of [['compact', false], ['line', true]]) {
      const shaped = await fixture({ form })
      await context.unroute(`${origin}/__statusline__.json`)
      await context.route(`${origin}/__statusline__.json`, route => route.fulfill({ json: shaped }))
      await page.goto(`${origin}/?image=/__statusline__.json`)
      await expect.poll(() => panel.count()).toBe(1)
      await expect.poll(() => status(page).count()).toBe(1)
      const heading = panel.locator(':scope > .capsule-heading')
      const headingBox = await heading.boundingBox(), lineBox = await status(page).boundingBox()
      expect(lineBox.y).toBeGreaterThanOrEqual(headingBox.y - 1)
      expect(lineBox.y).toBeLessThanOrEqual(headingBox.y + headingBox.height + 1)
      const titleShown = await heading.isVisible() && (await heading.textContent()).includes('Panel')
      expect(titleShown).toBe(!replacesTitle)
    }
  } finally { await context.close() }
})

for (const width of [1440]) test(`D2/D3: the value follows its logic and a personal setting at ${width}px`, async () => {
  const source = { image: await fixture(), values: [], at: origin }
  const fake = fakeStore(source)
  const context = await pageAt(width)
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const publish = async revision => {
    await expect.poll(() => page.evaluate(() => window.__statusLive?.connections.some(c => c.isActive))).toBe(true)
    await page.evaluate(at => window.__statusLive.publish(BigInt(at), BigInt(at)), revision)
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann&page=cas.pages.home`)
    await expect.poll(() => page.locator(`[data-capsule-id="${PANEL}"]`).count()).toBe(1)
    await expect.poll(() => status(page).count()).toBe(1)
    expect(await status(page).textContent()).toBe('Ready')
    // A new image whose rule says something else: the line follows the capsule's logic with no reload.
    source.image = await fixture({ value: 'Busy' })
    fake.world.revision = 4
    await publish(4)
    await expect.poll(async () => status(page).count() ? status(page).textContent() : null).toBe('Busy')
    // A personal stored value turns it off and on again, with no reload.
    fake.writeValue(stored(PANEL, 'appearance.show_status_line', 'personal', false, { person: 'ann', revision: 1 }))
    await publish(fake.world.revision)
    await expect.poll(() => status(page).count()).toBe(0)
    fake.writeValue(stored(PANEL, 'appearance.show_status_line', 'personal', true, { person: 'ann', revision: 2 }))
    await publish(fake.world.revision)
    await expect.poll(async () => status(page).count() ? status(page).textContent() : null).toBe('Busy')
    // A refused value shows as the setting's error and the next layer's value is used.
    fake.writeValue(stored(PANEL, 'appearance.show_status_line', 'personal', 'yes', { person: 'ann', revision: 3 }))
    await publish(fake.world.revision)
    await expect.poll(() => status(page).count()).toBe(1)
    // The live read is asynchronous, and the line was already up, so wait for the refusal rather than reading it once.
    await expect.poll(async () => (await page.locator(`[data-capsule-id="${PANEL}"] [role="alert"]`).allTextContents())
      .some(text => text.includes('appearance.show_status_line') && text.includes('ignored'))).toBe(true)
    expect(errors).toEqual([])
  } finally { await context.close() }
})

// Decision status_line_wraps (goal 15d UI check): a status line in full or compact form wraps at the part's width, so
// none of it is lost at 320 px; in line form it stands in for the title, so it stays one line cut off with an ellipsis.
for (const form of [undefined, 'compact', 'line']) test(`D1: a long status text ${form === 'line' ? 'is cut off with an ellipsis' : 'wraps'} in ${form ?? 'full'} form`, async () => {
  const image = await fixture({ value: 'Ready and waiting for a much longer status than this panel can show', form })
  const panel = image.capsules[PANEL]
  own(image, panel, 'placement.target', 'float'); own(image, panel, 'placement.float_x', 20); own(image, panel, 'placement.float_y', 120)
  own(image, panel, 'placement.float_width', 200)
  const context = await pageAt(1440)
  await context.route(`${origin}/__statusline__.json`, route => route.fulfill({ json: image }))
  const page = await context.newPage()
  try {
    await page.goto(`${origin}/?image=/__statusline__.json`)
    await expect.poll(() => page.locator(`[data-capsule-id="${PANEL}"]`).count()).toBe(1)
    await expect.poll(() => status(page).count()).toBe(1)
    const css = await status(page).evaluate(element => {
      const style = getComputedStyle(element)
      return { textOverflow: style.textOverflow, whiteSpace: style.whiteSpace, overflow: style.overflow,
        clipped: element.scrollWidth > element.clientWidth, tall: element.getBoundingClientRect().height > parseFloat(style.fontSize) * 2 }
    })
    if (form === 'line') {
      expect(css.textOverflow).toBe('ellipsis')
      expect(css.whiteSpace).toBe('nowrap')
      expect(['hidden', 'clip']).toContain(css.overflow)
      expect(css.clipped, 'the long text overflows the part').toBe(true)
    } else {
      // It wraps; pre-line also keeps the line break a text carries (BRN-0133), and collapses spaces as normal does.
      expect(css.whiteSpace).toBe('pre-line')
      expect(css.clipped, 'none of the text is cut off').toBe(false)
      expect(css.tall, 'the text takes more than one line').toBe(true)
    }
  } finally { await context.close() }
})

for (const width of [1440]) test(`D5: CAS draws no status line at ${width}px`, async () => {
  const context = await pageAt(width)
  await context.route(`${origin}/__cas__.json`, route => route.fulfill({ json: cas }))
  const page = await context.newPage()
  try {
    await page.goto(`${origin}/?image=/__cas__.json`)
    await expect.poll(() => page.locator('[data-capsule-id]').count()).toBeGreaterThan(5)
    expect(await page.locator('[data-part="status_line"]').count()).toBe(0)
  } finally { await context.close() }
})
