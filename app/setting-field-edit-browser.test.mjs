// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// @vitest-environment node
// #1972 D5/D6. The built CAS edits through the real store client, reloads and receives a revision in another window.
// Only the HTTP store and generated live connection are replaced. Expected red: the control is disabled.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'

const NAV = 'cas.navigation', SETTING = 'layout.thickness', PAGE = 'cas.pages.settings', PERSON = 'ann'
const outDir = join(tmpdir(), `capsuleer-setting-edit-${process.pid}`)
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
let browser, server, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'ticket-1972-live-transport', enforce: 'pre', transform(code, id) {
      const path = id.split('?')[0].replaceAll('\\', '/')
      if (path.endsWith('/src/module_bindings/index.ts')) return code +
        `\nimport { DbConnection as Fake, live } from ${JSON.stringify(liveFixture)};\nDbConnection.builder = Fake.builder; live.tables = tables; window.__settingsLive = live;\n`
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

for (const width of [1440, 375]) test(`D5/D6 save, live second window, reload and reset navigation thickness at ${width}px`, async () => {
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const source = { image: structuredClone(cas), values: [], at: origin }
  const fake = fakeStore(source), errors = []
  // Match the real field by its binding rather than requiring a particular capsule id.
  const fields = Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' &&
    c.family?.binding?.key === `${NAV}/${SETTING}`)
  expect(fields).toHaveLength(1)
  const fieldId = fields[0].declaration.id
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
  const page = await context.newPage(), second = await context.newPage()
  const url = `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${PAGE}`
  const field = p => p.locator(`[data-capsule-id="${fieldId}"]`)
  const control = p => field(p).getByRole('spinbutton', { name: 'Thickness' })
  const nav = p => p.locator(`[data-capsule-id="${NAV}"]`)
  const notify = async p => {
    await expect.poll(() => p.evaluate(() => window.__settingsLive?.connections.some(c => c.isActive))).toBe(true)
    await p.evaluate(revision => window.__settingsLive.publish(BigInt(revision), BigInt(revision)), fake.world.revision)
  }
  try {
    for (const p of [page, second]) {
      p.on('pageerror', error => errors.push(error.message))
      await p.goto(url)
      await control(p).waitFor()
    }
    const original = await control(page).inputValue()
    expect(await control(page).isEnabled(), 'a personal setting is editable with a store').toBe(true)
    // Round 3 (review finding task-2012-finding-1): edit the way a person does, with the mouse and the keyboard. The
    // control is a focus stop of its own, so a click leaves the keyboard in the editor; keys.ts used to hand focus
    // straight back to the field's capsule, and typing then went nowhere (fill() hid that by setting the value).
    await control(page).click()
    expect(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'a click leaves focus in the editor').toBe('number')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('320')
    expect(await control(page).inputValue()).toBe('320')
    await page.keyboard.press('Enter')
    await control(page).blur()
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toHaveLength(1)
    expect(fake.changeSets()[0].set[0]).toMatchObject({ replaces_revision: null,
      value: { capsule: NAV, setting: SETTING, scope: 'personal', person: PERSON, value: 320 } })
    await notify(second)
    await expect.poll(() => control(second).inputValue()).toBe('320')
    await expect.poll(() => field(page).locator('[data-part="provenance_tag"]').textContent()).toMatch(/personal/i)
    // At 375px the phone rule fits the top bar to its contents. Check the saved side-bar thickness at desktop
    // width, then return to the requested width for Reset; do not replace the established mobile fitting rule.
    if (width === 375) await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await nav(page).boundingBox()).width)).toBe(320)
    await page.reload()
    await expect.poll(() => control(page).inputValue()).toBe('320')
    await expect.poll(async () => Math.round((await nav(page).boundingBox()).width)).toBe(320)
    if (width === 375) await page.setViewportSize({ width, height: 812 })
    // Tab from the field's capsule reaches the editor, and the next Tab reaches Reset: both are keyboard stops of
    // their own, so the field's capsule no longer swallows the keyboard.
    await field(page).focus()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'Tab reaches the editor').toBe('number')
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.className), 'Tab reaches Reset').toContain('reset-link')
    const reset = field(page).getByRole('button', { name: /^Reset$/ }) // exactly Reset: 2029 adds Reset all beside it
    expect(await reset.isEnabled()).toBe(true)
    await reset.click()
    await expect.poll(() => fake.changeSets().length).toBe(2)
    expect(fake.changeSets()[1]).toMatchObject({ set: [], put: [], delete: [], state: [], text: {}, reset: [
      { capsule: NAV, setting: SETTING, scope: 'personal', person: PERSON, revision: 1 },
    ] })
    await expect.poll(() => control(page).inputValue()).toBe(original)
    await notify(second)
    await expect.poll(() => control(second).inputValue()).toBe(original)
    expect(await reset.isDisabled()).toBe(true)
    if (width === 375) await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await nav(page).boundingBox()).width)).toBe(Number(original))
    if (width === 375) await page.setViewportSize({ width, height: 812 })
    await field(page).scrollIntoViewIfNeeded()
    const box = await field(page).boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(errors).toEqual([])
    await page.screenshot({ path: join(outDir, `settings-edit-${width}.png`), fullPage: true })
  } finally { await context.close() }
}, 60000)
