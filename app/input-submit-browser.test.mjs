// @vitest-environment node
// An input's send button and width in the built app (src/interact.tsx, style.css), on CAS's Door page. Fernhouse's
// walkthrough found its journal's note field 360 px wide in a full-width card, with no way to save but Enter. A text or
// number input's submit_key draws a button after the field that sends what is typed as Enter does, and an input whose
// contents fill it (layout.place_contents fill) is as wide as its capsule.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

const GUEST = 'cas.pages.tally.add.guest', LAST = 'cas.pages.tally.now.last_chip', LABEL = 'cas.pages.tally.check_in.title'
const outDir = tempFolder('input-submit-browser')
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

test('a submit_key button sends what is typed as Enter does, and a filled input is as wide as its capsule', async () => {
  const image = structuredClone(cas), guest = image.capsules[GUEST]
  guest.declaration.content.props.submit_key = LABEL
  setFixed(guest, 'layout.place_contents', 'fill')
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(`${origin}/__door__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__door__.json&page=cas.pages.tally`)
    const capsule = page.locator(`[data-capsule-id="${GUEST}"]`)
    const button = capsule.locator('button.input-submit')
    await button.waitFor()
    expect(await button.textContent()).toBe(image.text['en-GB'][LABEL].text)
    // The field fills the row the button leaves it, across the whole capsule.
    const [field, sent, inner] = await capsule.evaluate(element => {
      const style = getComputedStyle(element)
      return [element.querySelector('input').getBoundingClientRect(), element.querySelector('button.input-submit').getBoundingClientRect(),
        element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)].map(box => typeof box === 'number' ? box : box.toJSON())
    })
    expect(sent.left).toBeGreaterThan(field.right)
    expect(Math.round(field.width + 8 + sent.width)).toBe(Math.round(inner))
    expect(sent.height).toBeCloseTo(field.height, 0)
    await capsule.locator('input').fill('Ana Ruiz')
    await button.click()
    await expect.poll(() => page.locator(`[data-capsule-id="${LAST}"]`).textContent()).toContain('Ana Ruiz')
    expect(await capsule.locator('input').inputValue()).toBe('')
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)
