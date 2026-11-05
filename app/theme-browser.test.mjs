// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 TST-0017
// @vitest-environment node
// #2679. The built CAS picks its theme through the real store client: Light from the app's Settings restyles the frame,
// a page, a bar and the floating note at once with no navigation, a reload keeps it and Reset brings dark back. Only the
// HTTP store and the generated live connection are replaced.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'

const ROOT = 'cas.app', SETTING = 'appearance.theme', PERSON = 'ann', HOME = 'cas.pages.home', SETTINGS = 'cas.pages.settings'
const BAR = 'cas.bar.bottom', NOTE = 'cas.floating'
const outDir = join(tmpdir(), `capsuleer-theme-${process.pid}`)
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
let cas, browser, server, origin
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'theme-test-transport', enforce: 'pre', transform(code, id) {
      if (id.split('?')[0].replaceAll('\\', '/').endsWith('/src/module_bindings/index.ts')) return code +
        `\nimport { DbConnection as Fake, live } from ${JSON.stringify(liveFixture)};\nDbConnection.builder = Fake.builder; live.tables = tables; window.__themeLive = live;\n`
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
// Every capsule's computed colours and form read in one go, so they show what one frame drew.
const drawn = (p, ids) => p.evaluate(ids => Object.fromEntries(ids.map(id => {
  const element = document.querySelector(`[data-capsule-id="${id}"]`)
  if (!element) return [id, null]
  const style = getComputedStyle(element)
  return [id, { background: style.backgroundColor, text: style.color, form: element.dataset.form }]
})), ids)
// Once the frame shows the theme, the frame, the page, the bar and (on Home) the floating note all do, in the same read:
// the frame and pages draw on surface, other capsules on surface_2 and a bar's closed strip on line_2, all in text.
async function drawnIn(p, theme, page) {
  const token = name => rgb(cas.themes[theme].tokens[name].value)
  const ids = [ROOT, page, BAR, ...(page === HOME ? [NOTE] : [])]
  await expect.poll(async () => (await drawn(p, [ROOT]))[ROOT]?.background).toBe(token('surface'))
  const seen = await drawn(p, ids)
  const surface = id => id === ROOT || id === page ? 'surface' : seen[id]?.form === 'strip' ? 'line_2' : 'surface_2'
  expect(seen, `every capsule is ${theme} at once`).toEqual(Object.fromEntries(ids.map(id =>
    [id, { background: token(surface(id)), text: token('text'), form: seen[id]?.form }])))
}

test('the image carries both shipped themes, dark by default, and CAS has one field bound to the app\'s theme', () => {
  expect(Object.keys(cas.themes).sort()).toEqual(['dark', 'light'])
  expect(cas.theme).toEqual(cas.themes.dark)
  expect(cas.themes.light.colour_scheme).toBe('light')
  const fields = Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' && c.family?.binding?.key === `${ROOT}/${SETTING}`)
  expect(fields.map(c => c.declaration.id)).toEqual(['cas.pages.settings.theme'])
  expect(fields[0].home).toMatchObject({ capsule: SETTINGS, host: 'main' })
  expect(cas.text['en-GB'][fields[0].text.title_key].text).toBe('Theme')
})

for (const width of [1440, 375]) test(`Light from Settings restyles the whole shell at once, a reload keeps it and Reset brings dark back at ${width}px`, async () => {
  const source = { image: structuredClone(cas), values: [], at: origin }
  const fake = fakeStore(source), errors = []
  const fieldId = 'cas.pages.settings.theme'
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/v1/database/**`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    if (response.ok && request.url().endsWith('/apply_change_set')) {
      const change = JSON.parse(JSON.parse(request.postData())[1])
      for (const reset of change.reset ?? []) source.values = source.values.filter(doc => !(doc.capsule === reset.capsule &&
        doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const at = shown => `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${shown}`
  // A navigation or reload would drop this mark, so it still being there shows the change drew in place.
  const mark = () => page.evaluate(() => { window.__themeMark = true })
  const marked = () => page.evaluate(() => window.__themeMark === true)
  try {
    await page.goto(at(HOME))
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await drawnIn(page, 'dark', HOME)
    expect(await page.locator(`[data-capsule-id="${ROOT}"]`).evaluate(element => getComputedStyle(element).colorScheme)).toBe('dark')
    await mark()
    // The app capsule's Settings lists the same compiled field the Settings page has.
    await page.locator(`[data-capsule-id="${ROOT}"]`).focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: /^Settings/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    const choice = dialog.locator(`[data-capsule-id="${fieldId}"] select`)
    expect(await choice.inputValue()).toBe('dark')
    expect(await choice.isEnabled(), 'a personal setting is editable with a store').toBe(true)
    await choice.selectOption('light')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toEqual([expect.objectContaining({ replaces_revision: null,
      value: expect.objectContaining({ capsule: ROOT, setting: SETTING, scope: 'personal', person: PERSON, value: 'light' }) })])
    await drawnIn(page, 'light', HOME)
    expect(await page.locator(`[data-capsule-id="${ROOT}"]`).evaluate(element => getComputedStyle(element).colorScheme)).toBe('light')
    expect(await marked(), 'no navigation or reload').toBe(true)
    expect(page.url()).toBe(at(HOME))
    await page.screenshot({ path: join(outDir, `cas-light-${width}.png`), fullPage: true })
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await page.reload()
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await drawnIn(page, 'light', HOME)

    // The Settings page's field shows the person's own Light, and its Reset brings dark back in place.
    await page.goto(at(SETTINGS))
    const field = page.locator(`[data-capsule-id="${fieldId}"]`)
    await expect.poll(() => field.locator('select').inputValue()).toBe('light')
    expect(await field.locator('[data-part="provenance_tag"]').textContent()).toBe('Yours')
    await drawnIn(page, 'light', SETTINGS)
    await mark()
    await field.getByRole('button', { name: /^Reset$/ }).click()
    await expect.poll(() => fake.changeSets().length).toBe(2)
    expect(fake.changeSets()[1]).toMatchObject({ set: [], reset: [
      { capsule: ROOT, setting: SETTING, scope: 'personal', person: PERSON, revision: 1 }] })
    await drawnIn(page, 'dark', SETTINGS)
    expect(await field.locator('select').inputValue()).toBe('dark')
    expect(await marked(), 'Reset draws in place').toBe(true)
    await page.goto(at(HOME))
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await drawnIn(page, 'dark', HOME)
    expect(errors).toEqual([])
  } finally { await context.close() }
})
