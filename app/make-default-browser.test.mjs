// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// @vitest-environment node
// Ticket 2373 spec, in the built app against the fake store (as reset-all-browser.test.mjs). At 1440 and 375 px the person
// saves their own thickness through CAS's navigation-thickness field, reaches Make default by keyboard, activates it, and
// sees the field show the value with the shared tag, Reset and Make default disabled, one change set holding a shared put
// and a personal reset, and the value kept after a reload (the fake models set; the route below models reset).
// Expected red on the base commit: the field has no Make default button, so the first lookup for it times out.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'

const NAV = 'cas.navigation', THICKNESS = 'layout.thickness', PAGE = 'cas.pages.settings', PERSON = 'ann'
const outDir = join(tmpdir(), `capsuleer-make-default-${process.pid}`)
let browser, server, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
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

for (const width of [1440, 375]) test(`D4 at ${width}px: save a thickness, Make default by keyboard, the shared tag shows, a reload keeps it`, async () => {
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const [thickness] = Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' &&
    c.family?.binding?.key === `${NAV}/${THICKNESS}`)
  const id = thickness.declaration.id
  const source = { image: cas, values: [], at: origin }
  const fake = fakeStore(source), errors = []
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/v1/database/**`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    // An accepted reset removes its rows, as the store does (the fake models set only).
    if (response.ok && request.url().endsWith('/apply_change_set')) {
      const change = JSON.parse(JSON.parse(request.postData())[1])
      for (const reset of change.reset ?? []) source.values = source.values.filter(doc => !(doc.capsule === reset.capsule &&
        doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const field = page.locator(`[data-capsule-id="${id}"]`)
  const number = () => field.getByRole('spinbutton')
  const make = () => field.getByRole('button', { name: /^Make default\b/ })
  const tag = () => field.locator('[data-part="provenance_tag"]').textContent()
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${PAGE}`)
    await number().waitFor()
    await make().waitFor({ timeout: 10000 })
    await expect.poll(async () => await make().isDisabled(), { message: 'with no value of the person\'s, Make default is disabled' }).toBe(true)
    await number().click()
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('320'); await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    await expect.poll(tag).toBe('Yours')
    await expect.poll(async () => await make().isEnabled()).toBe(true)
    // Tab from the editor through Reset and Reset all to Make default: each is a keyboard stop of its own.
    await number().focus()
    for (let n = 0; n < 3; n++) await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.textContent ?? ''), 'Tab reaches Make default').toMatch(/^Make default\b/)
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(2)
    const change = fake.changeSets()[1]
    expect(change.set.map(s => [s.value.scope, s.value.value, s.value.person ?? null])).toEqual([['shared', 320, null]])
    expect(change.reset.map(r => [r.capsule, r.setting, r.scope, r.person])).toEqual([[NAV, THICKNESS, 'personal', PERSON]])
    await expect.poll(tag).toMatch(/shared/i)
    expect(await number().inputValue()).toBe('320')
    await expect.poll(async () => await make().isDisabled()).toBe(true)
    expect(await field.getByRole('button', { name: /^Reset$/ }).isDisabled()).toBe(true)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    await page.reload()
    await number().waitFor()
    expect(await number().inputValue(), 'a reload keeps the shared default').toBe('320')
    expect(await tag()).toMatch(/shared/i)
    expect(fake.changeSets(), 'the reload writes nothing').toHaveLength(2)
    // The buttons fit inside the viewport.
    const box = await make().boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(errors).toEqual([])
  } finally { await context.close() }
})
