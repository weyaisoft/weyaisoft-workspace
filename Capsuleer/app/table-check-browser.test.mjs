// @vitest-environment node
// FAIL-0125 (Streaks, IMP-0021): a table's row check box in the built app (src/table.tsx, style.css), on CAS's
// Wholesale page with its orders table given the checks prop. The box is Streaks' one-press tick for today, and it
// drew as the browser's own 13 px blue box whatever the app's theme; it now takes the theme's accent and 18 px.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'

const TABLE = 'cas.pages.wholesale.table'
const outDir = tempFolder('table-check-browser')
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

test('FAIL-0125: a table row\'s check box takes the theme\'s accent and a size of its own', async () => {
  const image = structuredClone(cas)
  image.capsules[TABLE].declaration.content.props.checks = 'priority'
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(`${origin}/__checks__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__checks__.json&page=cas.pages.wholesale`)
    const box = page.locator(`[data-capsule-id="${TABLE}"] tbody input[type="checkbox"]`).first()
    await box.waitFor()
    const [drawn, accent] = await box.evaluate(element => {
      const style = getComputedStyle(element), probe = document.createElement('i')
      probe.style.color = 'var(--theme-accent)'
      element.closest('[data-capsule-id]').append(probe)
      const theme = getComputedStyle(probe).color
      probe.remove()
      return [{ width: style.width, height: style.height, accent: style.accentColor }, theme]
    })
    expect(drawn).toEqual({ width: '18px', height: '18px', accent })
    expect(errors).toEqual([])
  } finally { await page.close() }
})
