// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// @vitest-environment node
// trace: REQ-0030 IMP-0017 TST-0014
// Ticket 2029 spec, in the built app against the fake store (as setting-field-edit-browser.test.mjs). The fixture is
// built here, nothing emitted: CAS plus a second field on Settings bound to cas.navigation's name, so two fields share
// one capsule. At 1440 and 375 px the person saves both through their fields, reaches Reset all by keyboard, activates
// it, sees both fields and the drawn bar return to their earlier values, and reloads to check they stay.
// Expected red on the base commit: the field has no Reset all link, so Tab after Reset doesn't reach one.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { schemaDigests } from './src/schema-digest'
import { setting } from './src/image'

const NAV = 'cas.navigation', THICKNESS = 'layout.thickness', NAME = 'text.name', PAGE = 'cas.pages.settings', PERSON = 'ann'
const SECOND = 'spec.navigation-name'
const outDir = join(tmpdir(), `capsuleer-reset-all-${process.pid}`)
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

// CAS's navigation-thickness field and a copy of it bound to the same capsule's name, placed next on Settings.
async function fixture() {
  const image = structuredClone(cas)
  const [thickness] = Object.values(image.capsules).filter(c => c.renderer === 'setting_field' &&
    c.family?.binding?.key === `${NAV}/${THICKNESS}`)
  const second = structuredClone(thickness)
  second.declaration.id = SECOND
  second.family.binding.key = `${NAV}/${NAME}`
  second.text.title_key = `${SECOND}.title`
  if (second.declaration.text) second.declaration.text.title_key = second.text.title_key
  image.capsules[SECOND] = second
  image.text['en-GB'][second.text.title_key] = { text: 'Navigation name', source: { text: 'en-GB', path: `/entries/${second.text.title_key}` } }
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return { image, thickness: thickness.declaration.id }
}

for (const width of [1440, 375]) test(`D5 at ${width}px: save two of the bar's settings, Reset all by keyboard, reload`, async () => {
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const { image, thickness } = await fixture()
  const source = { image, values: [], at: origin }
  const fake = fakeStore(source), errors = []
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    // An accepted reset removes its rows, as the store does (the fake models set only).
    if (response.ok && request.url().endsWith('/apply_change_set')) {
      const change = JSON.parse(JSON.parse(request.postData()).args[0].change_set)
      for (const reset of change.reset ?? []) source.values = source.values.filter(doc => !(doc.capsule === reset.capsule &&
        doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const field = id => page.locator(`[data-capsule-id="${id}"]`)
  const number = () => field(thickness).getByRole('spinbutton')
  const text = () => field(SECOND).getByRole('textbox')
  const nav = () => page.locator(`[data-capsule-id="${NAV}"]`)
  // At 375 px the phone rule fits the top bar to its contents (as setting-field-edit-browser.test.mjs notes), so the
  // side bar's drawn thickness is read at desktop width.
  const barWidth = async () => {
    if (width === 375) {
      await page.setViewportSize({ width: 1440, height: 900 })
      // A non-null box can still be the phone bar stretched across the desktop viewport. Wait for the frame's
      // desktop edge before sampling, so the saved baseline and the reload both measure the side bar.
      await expect.poll(() => nav().getAttribute('data-edge')).toBe(setting(image.capsules[NAV], 'layout.edge') ?? 'left')
    }
    // Implement rounds 1-2: the frame redraws for the new width, so the bar has no box for a moment; wait for one and
    // read the width from that same box (a second read can land in the next redraw).
    let box = null
    await expect.poll(async () => (box = await nav().boundingBox()) !== null).toBe(true)
    const value = Math.round(box.width)
    if (width === 375) await page.setViewportSize({ width, height: 812 })
    return value
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${PAGE}`)
    await number().waitFor(); await text().waitFor()
    const before = { thickness: await number().inputValue(), name: await text().inputValue(), bar: await barWidth() }
    // Two personal values on cas.navigation, each saved through its own field.
    await number().click()
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('320'); await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    // Implement round 1: let the store's re-read after the first save land before editing the second field, so its
    // redraw can't take the keyboard from the text box between the click and the first key.
    await expect.poll(() => field(thickness).locator('[data-part="provenance_tag"]').textContent()).toBe('Yours')
    await text().click()
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('Side menu'); await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(2)
    await expect.poll(barWidth).toBe(320)
    // Implement round 1: the store's re-read after the second save redraws the page, which would move the keyboard
    // mid-Tab; wait until it has landed (the name's provenance is the person's own) before tabbing.
    await expect.poll(() => field(SECOND).locator('[data-part="provenance_tag"]').textContent()).toBe('Yours')
    // Tab from the field's capsule: the editor, Reset, then Reset all, each a keyboard stop of its own.
    await field(thickness).focus()
    for (let n = 0; n < 3; n++) await page.keyboard.press('Tab')
    const focused = await page.evaluate(() => document.activeElement?.textContent ?? '')
    expect(focused, 'Tab reaches Reset all after Reset').toMatch(/^Reset all\b.*\b2\b/)
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(3)
    const resets = fake.changeSets()[2].reset.map(r => [r.capsule, r.setting, r.scope, r.person]).sort()
    expect(resets).toEqual([[NAV, THICKNESS, 'personal', PERSON], [NAV, NAME, 'personal', PERSON]].sort())
    await expect.poll(() => number().inputValue()).toBe(before.thickness)
    await expect.poll(() => text().inputValue()).toBe(before.name)
    await expect.poll(barWidth).toBe(before.bar)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    await page.reload()
    await number().waitFor()
    expect(await number().inputValue(), 'a reload keeps the reset').toBe(before.thickness)
    expect(await text().inputValue()).toBe(before.name)
    // Implement round 1: polled, as above, since the frame lays the bar out again after the resize.
    await expect.poll(barWidth).toBe(before.bar)
    expect(fake.changeSets(), 'the reload writes nothing').toHaveLength(3)
    const box = await field(SECOND).boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(errors).toEqual([])
  } finally { await context.close() }
})
