// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
// @vitest-environment node
// #2317 spec. Real CAS, real browser: the drawn app capsule's state.reduced_motion decides whether the app animates,
// whatever the device's prefers-reduced-motion says. The sliding bottom bar carries the engine's 200 ms width/height
// transition (style.css) and a header tab carries a themed pulse animation, so both halves of today's media rule are
// measured. Expected red: the app ignores the setting, so on and off draw exactly as follow_device does.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const ROOT = 'cas.app', MOTION = 'state.reduced_motion', BAR = 'cas.bar.bottom', TAB = 'cas.header.title'
const outDir = tempFolder('reduced-motion')
let cas, browser, server, origin
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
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

// follow_device is the catalogue default, so its image is CAS untouched: the entry is left out of the compiled image.
function image(value) {
  const copy = structuredClone(cas)
  if (value !== 'follow_device') setFixed(copy.capsules[ROOT], MOTION, value)
  // A text capsule draws its outer Design part as 'frame'; the theme's pulse token is the animation the media rule removes.
  setFixed(copy.capsules[TAB], 'design.parts', { frame: { base: { animation: 'pulse' } } })
  return copy
}
async function drawing(width, device, value) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 }, reducedMotion: device })
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/cas-image.json`, route => route.fulfill({ json: image(value) }))
    await page.goto(`${origin}/?image=/cas-image.json`)
    const bar = page.locator(`[data-capsule-id="${BAR}"]`)
    await expect.poll(() => bar.getAttribute('data-state')).toBe('closed')
    expect(await bar.getAttribute('data-show'), 'the bottom bar slides, so it carries the engine transition').toBe('slide')
    return await page.evaluate(([bar, tab]) => {
      const sliding = document.querySelector(`[data-capsule-id="${bar}"]`)
      const pulsing = document.querySelector(`[data-part-of="${tab}"][data-part="frame"]`)
      const transition = getComputedStyle(sliding), animation = getComputedStyle(pulsing)
      return { transitionDuration: transition.transitionDuration, transitionProperty: transition.transitionProperty,
        animationName: animation.animationName, animationDuration: animation.animationDuration,
        animations: document.getAnimations().length }
    }, [BAR, TAB])
  } finally { await page.close() }
}

for (const width of [1440, 375]) {
  for (const device of ['reduce', 'no-preference']) {
    for (const value of ['follow_device', 'on', 'off']) {
      test(`D1 ${width}px device ${device} setting ${value}: motion ${value === 'on' || (value === 'follow_device' && device === 'reduce') ? 'off' : 'on'}`, async () => {
        const drawn = await drawing(width, device, value)
        const reduced = value === 'on' || (value === 'follow_device' && device === 'reduce')
        if (reduced) {
          // Today's media rule, now driven by the setting: no animation or transition anywhere, including pseudo-elements.
          expect(drawn.transitionDuration.split(',').every(duration => duration.trim() === '0s')).toBe(true)
          expect(drawn.animationName).toBe('none')
          expect(drawn.animations, 'no animation or transition is running anywhere').toBe(0)
        } else {
          // off keeps motion on a device that asks for less; follow_device on a device that does not ask draws as today.
          expect(drawn.transitionProperty).toContain('height')
          expect(drawn.transitionDuration.split(',').every(duration => duration.trim() === '0.2s')).toBe(true)
          expect(drawn.animationName).toBe('capsule-pulse')
          expect(drawn.animationDuration).toBe('1.6s')
          expect(drawn.animations, 'the themed animation is running').toBeGreaterThan(0)
        }
      })
    }
  }
}
