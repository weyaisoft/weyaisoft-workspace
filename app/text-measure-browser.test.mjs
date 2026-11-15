// @vitest-environment node
// A text's body in the built app (src/text-body.tsx, style.css), on CAS's Wholesale page. Fernhouse's walkthrough found
// a notice bar whose text broke at about 620 px inside a full-width frame, and a line ending on one word: every text's
// body was held to 72ch, framed or not. Bare (frameless) prose keeps that reading measure; a framed text fills its frame;
// and no paragraph leaves a lone last word (text-wrap: pretty, or balance where a browser lacks pretty); a heading that
// wraps, such as a title used as a line of help, balances its lines.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

const TEXT = 'cas.pages.wholesale.summary'
const outDir = tempFolder('text-measure-browser')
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

// The summary's body and capsule widths, its body's font size and its paragraphs' wrapping, in the image given.
async function measure(image) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(`${origin}/__text__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__text__.json&page=cas.pages.wholesale`)
    const body = page.locator(`[data-capsule-id="${TEXT}"] > .text-body`)
    await body.waitFor()
    const seen = await body.evaluate(element => {
      const capsule = element.parentElement, style = getComputedStyle(capsule)
      return { body: element.getBoundingClientRect().width, inner: capsule.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        font: parseFloat(getComputedStyle(element).fontSize),
        heading: getComputedStyle(capsule.querySelector(':scope > .capsule-heading')).textWrapStyle, wrap: [...element.querySelectorAll('p')].map(p => getComputedStyle(p).textWrapStyle || getComputedStyle(p).textWrap) }
    })
    expect(errors).toEqual([])
    return seen
  } finally { await page.close() }
}

test('a framed text fills its frame, bare prose keeps a reading measure, and neither leaves a lone last word', async () => {
  const framed = await measure(cas)
  expect(framed.inner, 'the summary is wider than 72ch at 1440 px').toBeGreaterThan(framed.font * 50)
  expect(Math.round(framed.body)).toBe(Math.round(framed.inner))
  expect(framed.wrap.length).toBeGreaterThan(0)
  for (const wrap of framed.wrap) expect(wrap).toContain('pretty')
  expect(framed.heading).toBe('balance')
  const image = structuredClone(cas)
  setFixed(image.capsules[TEXT], 'appearance.frameless', true)
  const bare = await measure(image)
  expect(bare.body).toBeLessThan(bare.inner)
  expect(bare.body).toBeLessThanOrEqual(bare.font * 72)
  for (const wrap of bare.wrap) expect(wrap).toContain('pretty')
}, 60000)
