// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025 TST-0029
// @vitest-environment node
// Goal 27d (TST-0029): signals flip exactly when their conditions do, in the real browser with the real runtime, at 1440 px.
// CAS's Gallery has a capsule that watches its own signals (packages/cas/frame/pages.showcase.signals*): its
// script runs on each flip and its status line gives the values it was told. Focus moving in and out flips focused;
// scrolling it into and out of the window flips visible; a resize that moves it flips moved, and back where it was,
// moved is false again. Nothing changes its resolved state, so changed stays false and its status ready.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'

const SIGNALS = '[data-capsule-id="cas.pages.showcase.signals"]'
const outDir = tempFolder('signals-browser')
let server, browser, origin

beforeAll(async () => {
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

const said = (changed, moved, visible, focused) =>
  `Changed ${changed} · moved ${moved} · visible ${visible} · focused ${focused} · ready`

for (const width of [1440]) test(`at ${width} px each signal flips when its condition does`, async () => {
  const size = { width, height: 900 }
  const page = await browser.newPage({ viewport: size })
  await page.route('**/*.woff2', route => route.abort())
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  // The app's web fonts (Inter) load after the first frame and shift the page, which the signals report as a move, so the
  // run goes without them: their requests are refused and that refusal's console error is left out.
  page.on('console', message => { if (message.type() === 'error' && !/\.woff2/.test(message.location().url)) errors.push(message.text()) })
  try {
    await page.goto(`${origin}/?page=cas.pages.showcase`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const line = () => page.evaluate(s => document.querySelector(`${s} [data-part="status_line"]`)?.textContent ?? null, SIGNALS)
    const inWindow = () => page.evaluate(s => { const box = document.querySelector(s).getBoundingClientRect()
      return box.bottom > 0 && box.top < innerHeight }, SIGNALS)
    // It sits below the first screen at 1440 px, so nothing has flipped: the first observation raises nothing.
    expect(await inWindow()).toBe(false)
    await expect.poll(line).toBe('No signal has flipped yet')
    // Focus moves in; focusing scrolls it into the window.
    await page.locator(SIGNALS).focus()
    await expect.poll(line).toBe(said(false, false, true, true))
    expect(await inWindow()).toBe(true)
    // Focus moves to the header tab, which scrolls back to the top: out of the window and not focused.
    await page.locator('[data-capsule-id="cas.header.home"]').focus()
    await expect.poll(line).toBe(said(false, false, false, false))
    expect(await inWindow()).toBe(false)
    // Scrolled into the window with no change of focus: only visible flips.
    await page.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), SIGNALS)
    await expect.poll(line).toBe(said(false, false, true, false))
    // A narrower window moves it; it stays in the window, so only moved flips. Back at the first size it is where it was.
    const before = await page.evaluate(s => JSON.stringify(document.querySelector(s).getBoundingClientRect()), SIGNALS)
    await page.setViewportSize({ width: width - 40, height: size.height })
    await page.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), SIGNALS)
    await expect.poll(line).toBe(said(false, true, true, false))
    await page.setViewportSize(size)
    await page.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), SIGNALS)
    await expect.poll(() => page.evaluate(s => JSON.stringify(document.querySelector(s).getBoundingClientRect()), SIGNALS)).toBe(before)
    await expect.poll(line).toBe(said(false, false, true, false))
    expect(errors).toEqual([])
  } finally { await page.close() }
})
