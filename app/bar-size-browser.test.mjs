// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2397: in the built app against a fake store that replies in the real host's shape, a real mouse drags a CAS
// bar's resize grip at 1440 and 375 px; releasing saves the bar's thickness as the person's own layout.thickness in one
// change set, and a reload through the same store draws the bar at it. Nothing is saved while the button is held.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { STORE, fakeStore } from './src/fixtures/store'

const outDir = join(tmpdir(), `capsuleer-bar-size-${process.pid}`)
let server, browser, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 250000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } }), errors = []
  const fake = fakeStore({ image: cas, values: [] })
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/v1/database/**/call/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  const load = async () => {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await page.locator('.bar-grip').first().waitFor({ state: 'attached' })
  }
  await load()
  return { page, fake, errors, load }
}
// The first bar with a grip, and how it is laid out: its id, its edge and its drawn thickness along that edge.
async function target(page) {
  return page.locator('.bar-grip').first().evaluate(grip => {
    const bar = grip.closest('[data-capsule-id]'), edge = [...grip.classList].find(c => c.startsWith('grip-')).slice(5)
    const box = bar.getBoundingClientRect()
    return { id: bar.dataset.capsuleId, edge, thickness: Math.round(edge === 'left' || edge === 'right' ? box.width : box.height) }
  })
}
const thickness = (page, id, edge) => page.locator(`[data-capsule-id="${id}"]`).evaluate((bar, side) => {
  const box = bar.getBoundingClientRect()
  return Math.round(side === 'left' || side === 'right' ? box.width : box.height)
}, edge)
// A real mouse drag of the grip by delta px along the bar's axis, toward the bar's inside for a positive delta.
async function drag(page, edge, delta, release = true) {
  const grip = page.locator('.bar-grip').first(), box = await grip.boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2, sign = edge === 'left' || edge === 'top' ? 1 : -1
  await page.mouse.move(x, y)
  await page.mouse.down()
  if (edge === 'left' || edge === 'right') await page.mouse.move(x + sign * delta, y, { steps: 6 })
  else await page.mouse.move(x, y + sign * delta, { steps: 6 })
  if (release) await page.mouse.up()
}

for (const width of [1440, 375]) {
  test(`at ${width} px dragging a CAS bar's grip saves its thickness for the person and a reload keeps it`, async () => {
    const { page, fake, errors, load } = await open(width)
    try {
      const { id, edge, thickness: before } = await target(page)
      await drag(page, edge, 40, false)
      await expect.poll(() => thickness(page, id, edge)).toBe(before + 40)
      await page.waitForTimeout(700)
      expect(fake.changeSets(), 'nothing is saved while the button is held').toEqual([])
      await page.mouse.up()
      await expect.poll(() => fake.changeSets().length).toBe(1)
      const change = fake.changeSets()[0]
      expect(change.set, 'one value in the change set').toHaveLength(1)
      expect(change.set[0].value).toMatchObject({ capsule: id, setting: 'layout.thickness', scope: 'personal', person: 'ann', value: before + 40 })
      expect(change.set[0].replaces_revision).toBeNull()
      expect(await page.locator(`[data-capsule-id="${id}"] [role="alert"]`).allTextContents()).toEqual([])
      await load()
      await expect.poll(() => thickness(page, id, edge)).toBe(before + 40)
      expect(fake.changeSets(), 'reloading writes nothing').toHaveLength(1)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a second drag replaces the person's stored thickness and a reload keeps the newer one`, async () => {
    const { page, fake, load } = await open(width)
    try {
      const { id, edge, thickness: before } = await target(page)
      await drag(page, edge, 30)
      await expect.poll(() => fake.changeSets().length).toBe(1)
      await load()
      await expect.poll(() => thickness(page, id, edge)).toBe(before + 30)
      await drag(page, edge, -20)
      await expect.poll(() => fake.changeSets().length).toBe(2)
      expect(fake.changeSets()[1].set[0].replaces_revision, 'it replaces the value the first drag stored').toBe(1)
      await load()
      await expect.poll(() => thickness(page, id, edge)).toBe(before + 10)
    } finally { await page.close() }
  })

  // Ticket 2549: a drag held on the grip longer than the bar's long-press time (interaction.long_press_ms, 550 ms) popped
  // the bar out mid-drag, which unmounted the grip and dropped the drag and its save without a word. Main's push run
  // reached it under load on the drag straight after a reload; holding the press reaches it every time.
  test(`at ${width} px a drag held past the long-press time straight after a reload is saved and pops nothing out`, async () => {
    const { page, fake, errors, load } = await open(width)
    try {
      const { id, edge, thickness: before } = await target(page)
      await drag(page, edge, 30)
      await expect.poll(() => fake.changeSets().length).toBe(1)
      await load()
      await expect.poll(() => thickness(page, id, edge)).toBe(before + 30)
      const grip = page.locator('.bar-grip').first(), box = await grip.boundingBox()
      const x = box.x + box.width / 2, y = box.y + box.height / 2, sign = edge === 'left' || edge === 'top' ? 1 : -1
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.waitForTimeout(1000)
      if (edge === 'left' || edge === 'right') await page.mouse.move(x - sign * 20, y, { steps: 6 })
      else await page.mouse.move(x, y - sign * 20, { steps: 6 })
      await page.mouse.up()
      await expect.poll(() => fake.changeSets().length).toBe(2)
      expect(fake.changeSets()[1].set[0].value).toMatchObject({ capsule: id, setting: 'layout.thickness', value: before + 10 })
      const bar = page.locator(`[data-capsule-id="${id}"]`).first()
      expect(await bar.evaluate(b => b.dataset.floating ?? null), 'the bar stays docked').toBeNull()
      expect(await thickness(page, id, edge)).toBe(before + 10)
      expect(await page.locator(`[data-capsule-id="${id}"] [role="alert"]`).allTextContents()).toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
