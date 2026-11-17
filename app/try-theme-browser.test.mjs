// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 TST-0017
// @vitest-environment node
// Goal 1. The built CAS tries a theme from a file, by keyboard, through the real store client: on Settings, Tab reaches
// Try a theme…, Enter opens the file picker, and the low-contrast fixture is refused with its failing pair shown and
// nothing saved; mint is saved, offered by the Theme field, and picking it restyles the shell at once. At 1440 px,
// with no overflow and no page errors. Only the HTTP store and the generated live connection are replaced.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'

const ROOT = 'cas.app', FIELD = 'cas.pages.settings.theme', SETTINGS = 'cas.pages.settings', PERSON = 'ann'
const outDir = tempFolder('try-theme')
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
const fixture = name => fileURLToPath(new URL(`./fixtures/themes/${name}.json`, import.meta.url))
let cas, mint, browser, server, origin
// The names the Theme field offers: the image's themes, by id order, each as the text of its label_key; extra adds a saved one.
const themeNames = (extra = {}) => Object.entries({ ...Object.fromEntries(Object.entries(cas.themes).map(([id, theme]) => [id, cas.text['en-GB'][theme.label_key].text])), ...extra })
  .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, name]) => name)
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  mint = JSON.parse(await readFile(fixture('mint'), 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'try-theme-test-transport', enforce: 'pre', transform(code, id) {
      if (id.split('?')[0].replaceAll('\\', '/').endsWith('/src/store-watch.ts')) return `export * from ${JSON.stringify(liveFixture)};\nimport { live } from ${JSON.stringify(liveFixture)};\n`
    } }] })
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

const rgb = hex => `rgb(${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
const background = (p, id) => p.locator(`[data-capsule-id="${id}"]`).evaluate(element => getComputedStyle(element).backgroundColor)
// Nothing wider than the viewport: the page doesn't scroll sideways and the Theme field stays inside it. The live
// regions, drawn beside the capsules, sit in the page's top left corner: left below the app, they once made a page that
// fits 1 px taller than the viewport, so it scrolled.
async function noOverflow(p, width) {
  const sizes = await p.evaluate(field => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth,
    right: document.querySelector(`[data-capsule-id="${field}"]`).getBoundingClientRect().right,
    regions: [...document.querySelectorAll('[data-setting-announce]')].map(element => element.getBoundingClientRect())
      .map(box => [box.right + scrollX, box.bottom + scrollY]) }), FIELD)
  expect(sizes.page, `no sideways scroll at ${width}px`).toBeLessThanOrEqual(sizes.view)
  expect(sizes.regions, 'both live regions are drawn').toHaveLength(2)
  for (const [right, bottom] of sizes.regions)
    expect([right, bottom], `a live region sits in the page's top left corner at ${width}px`).toEqual([1, 1])
  expect(sizes.right, `the Theme field fits at ${width}px`).toBeLessThanOrEqual(sizes.view)
}

for (const width of [1440]) test(`a theme tried from a file by keyboard is refused with its pair, or saved, offered and picked, at ${width}px`, async () => {
  const source = { image: structuredClone(cas), values: [], at: origin }
  const fake = fakeStore(source), errors = []
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  // File choosers are intercepted from the start: waitForEvent alone turns interception on with a round trip that a slow
  // machine can lose to the Enter it waits on, and a chooser opened before then is never reported.
  page.on('filechooser', () => {})
  const field = page.locator(`[data-capsule-id="${FIELD}"]`)
  const refusal = field.locator('[data-part="refusal"]')
  const focused = () => page.evaluate(() => document.activeElement?.textContent)
  // Tab from the field's capsule until the keyboard reaches Try a theme…, then Enter opens the file picker.
  const tryByKeyboard = async name => {
    // A file picker opens only from a page in front with the keyboard's activation, as a person's would.
    await page.bringToFront()
    await field.focus()
    for (let presses = 0; presses < 8 && await focused() !== 'Try a theme…'; presses++) await page.keyboard.press('Tab')
    expect(await focused(), 'Tab reaches Try a theme…').toBe('Try a theme…')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
    await chooser.setFiles(fixture(name))
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${SETTINGS}`)
    await field.locator('select').waitFor()
    const button = field.getByRole('button', { name: 'Try a theme…' })
    const box = await button.boundingBox()
    expect(box.height, 'a compact link, not a full-size button').toBeLessThan(32)
    const before = await background(page, ROOT)
    expect(before).toBe(rgb(cas.themes.dark.tokens.surface.value))
    await noOverflow(page, width)

    await tryByKeyboard('low-contrast')
    await expect.poll(() => refusal.textContent()).toContain('theme low-contrast frame pair text_2 on surface_2')
    expect(await refusal.textContent()).toContain('is 4.26:1; requires 4.5:1')
    // The refusal is spoken by the app's assertive live region, and the field's plain refusal is the Try button's
    // description.
    const spoken = page.locator('[data-setting-announce="refusal"]')
    expect(await spoken.getAttribute('aria-live')).toBe('assertive')
    expect(await spoken.textContent()).toContain('theme low-contrast frame pair text_2 on surface_2')
    expect(await field.getByRole('alert').count(), 'the field raises no alert of its own').toBe(0)
    const refusalId = await refusal.getAttribute('id')
    expect((await button.getAttribute('aria-describedby')).split(' ')).toContain(refusalId)
    expect(fake.changeSets().map(change => change.check_only), 'only the check-only run').toEqual([true])
    expect(await field.locator('option').allTextContents()).toEqual(themeNames())
    await noOverflow(page, width)
    await page.screenshot({ path: join(outDir, `try-theme-refused-${width}.png`), fullPage: true })

    await tryByKeyboard('mint')
    await expect.poll(() => field.locator('option').allTextContents()).toEqual(themeNames({ mint: 'Mint' }))
    expect(fake.changeSets().map(change => change.check_only)).toEqual([true, true, false])
    expect(await refusal.count(), 'an accepted theme leaves no refusal').toBe(0)
    expect((await page.locator('[data-setting-announce="added"]').textContent()).trim(), 'announced to a screen reader').toBe('Mint added to Theme.')
    // Pick Mint in the field. A closed select saves each option the keys pass (Market sits before Mint), so it is chosen by value.
    await field.locator('select').selectOption('mint')
    await expect.poll(() => fake.changeSets().length).toBe(4)
    expect(fake.changeSets()[3].set[0].value).toMatchObject({ capsule: ROOT, setting: 'appearance.theme', person: PERSON, value: 'mint' })
    await expect.poll(() => background(page, ROOT)).toBe(rgb(mint.tokens.surface.value))
    // Issue #659 (the Workbench look): the page has no background of its own and draws on the frame's surface.
    expect(await background(page, SETTINGS), 'the page draws on the frame').toBe('rgba(0, 0, 0, 0)')
    expect(before).not.toBe(await background(page, ROOT))
    await noOverflow(page, width)
    await page.screenshot({ path: join(outDir, `try-theme-mint-${width}.png`), fullPage: true })
    expect(errors).toEqual([])
  } finally { await context.close() }
})
