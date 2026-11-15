// @vitest-environment node
// A line chart's axes in the built app (src/chart.tsx), on CAS's Wholesale channels chart. Fernhouse's walkthrough found
// its soil moisture chart's y axis with no % although the values are percentages, and the last date label running past
// the plot to the card's edge. A percent series now writes % after each y axis number, and a line's last x label ends at
// the plot's right edge instead of centring on it.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'

const CHART = 'cas.pages.wholesale.channels'
const outDir = tempFolder('chart-axis-browser')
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

// The chart's y axis numbers, where its last x label ends and where the plot's grid ends, in the image given.
async function axes(image) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(`${origin}/__chart__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__chart__.json&page=cas.pages.wholesale`)
    const svg = page.locator(`[data-capsule-id="${CHART}"] .chart-space svg`)
    await svg.waitFor()
    const seen = await svg.evaluate(element => {
      const labels = [...element.querySelectorAll('.chart-axis text')]
      const y = labels.filter(text => text.getAttribute('text-anchor') === 'end' && text.hasAttribute('dy')).map(text => text.textContent)
      const x = labels.filter(text => !text.hasAttribute('dy'))
      const grid = element.querySelector('.chart-grid line').getBoundingClientRect()
      return { y, lastX: x.at(-1).getBoundingClientRect().right, plotRight: grid.right }
    })
    expect(errors).toEqual([])
    return seen
  } finally { await page.close() }
}

test('a line chart\'s last x label ends at the plot\'s edge, and a percent series writes % on its y axis', async () => {
  const plain = await axes(cas)
  expect(plain.y.length).toBeGreaterThan(1)
  for (const label of plain.y) expect(label).not.toContain('%')
  expect(plain.lastX).toBeLessThanOrEqual(plain.plotRight + 0.5)
  const image = structuredClone(cas)
  for (const field of Object.values(image.capsules[CHART].ports[0].value_type.item.fields)) if (field.kind === 'decimal') field.unit = 'percent'
  const percent = await axes(image)
  expect(percent.y.length).toBeGreaterThan(1)
  for (const label of percent.y) expect(label).toMatch(/^[\d.,]+[km]?%$/)
}, 60000)
