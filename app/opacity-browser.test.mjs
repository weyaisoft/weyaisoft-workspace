// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0032 REQ-0036 ARC-0012 IMP-0012 TST-0016
// @vitest-environment node
// Ticket 1652. Expected red: the capsule setting never changes computed opacity. The healthy scene controls every
// capsule's box, not only the transparent capsule, so display:none or removing it cannot masquerade as opacity.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { PROFILE, STORE, fakeStore, stored } from './src/fixtures/store'

const outDir = join(tmpdir(), `capsuleer-opacity-browser-${process.pid}`)
const OPACITY = 'appearance.opacity', TEXT = 'cas.pages.home.text', PAGE = 'cas.pages.home'
let server, browser, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 120000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

const boxes = page => page.evaluate(() => window.capsuleBoxes().sort((a, b) => a.id.localeCompare(b.id)))
for (const width of [1440, 375]) for (const [name, id, value, scope] of [
  ['own zero', TEXT, 0], ['own half', TEXT, 50], ['own full', TEXT, 100],
  ['personal zero', TEXT, 0, 'personal'], ['shared zero', TEXT, 0, 'shared'],
  ['ancestor zero', PAGE, 0],
]) test(`${name} preserves boxes, input and accessible names at ${width}px`, async () => {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let image = cas
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__opacity__.json`, route => route.fulfill({ json: image }))
  const ready = async () => {
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function' && window.capsuleMachines?.()['cas.bar.bottom']?.show === 'hidden')
    expect(await page.locator('[role="alert"]').count()).toBe(0)
  }
  try {
    await page.goto(`${origin}/?image=/__opacity__.json`); await ready()
    const before = await boxes(page)
    image = structuredClone(cas)
    setFixed(image.capsules[id], OPACITY, scope ? 100 : value)
    if (scope) {
      // Use the real store load path: the runtime must receive the compiled image with descriptors, while Draw
      // receives the resolved image. A resolved image fed through ?image= is not a valid compiler output.
      const fake = fakeStore({ image, values: [stored(id, OPACITY, scope, value),
        stored(id, OPACITY, 'personal', 25, { person: 'person.two' })] })
      await page.route(`${origin}/v1/database/**/call/*`, async route => {
        const request = route.request()
        const response = await fake.fetch(request.url().replace(origin, STORE),
          { method: request.method(), headers: request.headers(), body: request.postData() })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
      })
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
      await ready()
      expect(fake.valueReads()).toEqual([[undefined, PROFILE]])
    } else { await page.reload(); await ready() }
    const capsule = page.locator(`[data-capsule-id="${id}"]`)
    expect(await capsule.evaluate(element => Number(getComputedStyle(element).opacity))).toBe(value / 100)
    const after = await boxes(page)
    expect(after).toEqual(before)
    for (const target of [id, TEXT]) {
      const box = after.find(box => box.id === target)
      expect(box).toBeDefined()
      expect(box.box.width).toBeGreaterThan(0)
      expect(box.box.height).toBeGreaterThan(0)
    }
    if (id === PAGE) expect(await page.locator(`[data-capsule-id="${TEXT}"]`).evaluate(element => {
      let opacity = 1
      for (let current = element; current; current = current.parentElement) opacity *= Number(getComputedStyle(current).opacity)
      return opacity
    })).toBe(0)
    const text = page.locator(`[data-capsule-id="${TEXT}"]`), title = await text.getAttribute('aria-label')
    expect(await page.getByRole('region', { name: title, exact: true }).count()).toBe(1)
    await text.focus()
    expect(await text.evaluate(element => element === document.activeElement)).toBe(true)
    await text.evaluate(element => {
      window.opacityClicks = 0
      element.addEventListener('click', () => window.opacityClicks++)
    })
    await text.click()
    expect(await page.evaluate(() => window.opacityClicks)).toBe(1)
    expect(await boxes(page)).toEqual(before)
    if (name === 'own zero') await page.screenshot({ path: join(tmpdir(), `opacity-zero-${width}.png`) })
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)
