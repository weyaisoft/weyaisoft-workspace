// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: BRN-0012
// @vitest-environment node
// Ticket 2083 spec: keyboard-only swap between two hosts, both exact positions, four personal writes, focus and reload.
// Expected red: the real app opens Place-in but has no Swap with entry. Fixture/store setup must already succeed.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { swapFixture, TARGET, ORDER } from './src/fixtures/swap'
import { schemaDigests } from './src/schema-digest'
import { fakeStore, PROFILE, STORE } from './src/fixtures/store'

const outDir = join(tmpdir(), `capsuleer-swap-${process.pid}`)
let browser, server, origin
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
}, 60000)

for (const width of [1440, 375]) test(`D4 at ${width}px: keyboard Swap with exchanges both places and orders, keeps focus and survives reload`, async () => {
  const image = swapFixture()
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore({ image, values: [] }), height = width === 375 ? 812 : 900
  const page = await browser.newPage({ viewport: { width, height } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/v1/database/**/call/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  const sequence = host => page.locator(`[data-capsule-id="${host}"]`).evaluate(element =>
    [...element.querySelectorAll('[data-capsule-id]')].filter(c => c.parentElement?.closest('[data-capsule-id]') === element)
      .map(c => c.getAttribute('data-capsule-id')))
  const mover = () => page.locator('[data-capsule-id="alpha"]')
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await mover().waitFor()
    expect(await sequence('left')).toEqual(['before', 'alpha', 'after'])
    expect(await sequence('right')).toEqual(['beta', 'spare'])
    await mover().focus(); await page.keyboard.press('Shift+F10')
    const move = page.getByRole('menuitem', { name: /^Move/ })
    expect(await move.evaluate(item => document.activeElement === item)).toBe(true)
    await page.keyboard.press('Enter')
    const places = page.getByRole('menu').last(), labels = (await places.getByRole('menuitem').allTextContents()).map(s => s.trim())
    // Ticket 2287's Back is the submenu's first entry, so the reorder actions follow it.
    expect(labels.slice(1, 3)).toEqual(['Earlier', 'Later'])
    expect(labels).toContain('Float')
    expect(labels.at(-1), 'Swap with follows reorder actions and destinations').toBe('Swap with')
    await page.keyboard.press('End')
    const swap = places.getByRole('menuitem', { name: /^Swap with\b/ })
    expect(await swap.evaluate(item => document.activeElement === item), 'End reaches Swap with').toBe(true)
    await page.keyboard.press('Enter')
    const partners = page.getByRole('menu').last(), partner = partners.getByRole('menuitem', { name: /Blue parcel/ })
    // The partner list is a submenu too: Back, then the one partner.
    expect(await partners.getByRole('menuitem').count()).toBe(2)
    await page.keyboard.press('ArrowDown')
    expect(await partner.textContent()).toContain('Members')
    expect(await partner.evaluate(item => document.activeElement === item)).toBe(true)
    for (const menu of await page.getByRole('menu').all()) {
      const box = await menu.boundingBox()
      expect(box).not.toBeNull()
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
      expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(height + 1)
    }
    // Back then Right must return to the same submenu without writing anything.
    await page.keyboard.press('ArrowLeft')
    expect(await swap.evaluate(item => document.activeElement === item)).toBe(true)
    expect(fake.changeSets()).toHaveLength(0)
    // Reopening the partner list focuses Back, so step past it to the partner and choose that.
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    await expect.poll(() => sequence('left')).toEqual(['before', 'beta', 'after'])
    await expect.poll(() => sequence('right')).toEqual(['alpha', 'spare'])
    expect(await mover().evaluate(item => document.activeElement === item), 'focus stays with the chosen capsule').toBe(true)
    expect(await page.getByRole('menu').count()).toBe(0)
    const change = fake.changeSets()[0]
    expect(change.set.map(e => [e.value.capsule, e.value.setting, e.value.scope, e.value.person, e.value.value, e.replaces_revision]).sort())
      .toEqual([
        ['alpha', ORDER, 'personal', PROFILE, 17, null], ['alpha', TARGET, 'personal', PROFILE, 'right/members', null],
        ['beta', ORDER, 'personal', PROFILE, 5, null], ['beta', TARGET, 'personal', PROFILE, 'left/members', null],
      ])
    await page.reload(); await mover().waitFor()
    expect(await sequence('left')).toEqual(['before', 'beta', 'after'])
    expect(await sequence('right')).toEqual(['alpha', 'spare'])
    expect(fake.changeSets(), 'reload must not send a second swap').toHaveLength(1)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})
