// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
// @vitest-environment node
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('motion-browser')
let server, browser, origin, cas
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

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  for (const reducedMotion of ['reduce', 'no-preference']) {
    test(`${viewport.width}px ${reducedMotion}: sliding bar and theme animations`, async () => {
      const page = await browser.newPage({ viewport, reducedMotion })
      try {
        await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
        await page.route(`${origin}/cas-image.json`, route => route.fulfill({ json: cas }))
        await page.goto(`${origin}/?image=/cas-image.json`)
        const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
        await expect.poll(() => bar.getAttribute('data-state')).toBe('closed')
        expect(await bar.getAttribute('data-show')).toBe('slide')
        const result = await page.evaluate(async () => {
          // Exercise every named theme keyframe, including content without a data-part and a pseudo-element.
          const names = ['pulse', 'glow', 'shimmer', 'fade-in', 'slide-in']
          for (const name of names) {
            const node = document.createElement('span')
            node.style.animation = `capsule-${name} 10s infinite`
            document.body.append(node)
          }
          const style = document.createElement('style')
          style.textContent = 'body::after { content: ""; animation: capsule-pulse 10s infinite; }'
          document.head.append(style)
          const element = document.querySelector('[data-capsule-id="cas.bar.bottom"]')
          const closed = element.getBoundingClientRect().height
          const opened = new Promise(resolve => {
            const observer = new MutationObserver(() => {
              if (element.getAttribute('data-state') !== 'open') return
              observer.disconnect()
              requestAnimationFrame(() => resolve({ height: element.getBoundingClientRect().height,
                fits: element.scrollHeight <= element.clientHeight + 1,
                running: document.getAnimations().filter(animation => animation.playState === 'running')
                  .map(animation => ({ name: animation.animationName, property: animation.transitionProperty })) }))
            })
            observer.observe(element, { attributes: true, attributeFilter: ['data-state'] })
          })
          element.click()
          return { closed, ...await opened }
        })
        expect(result.closed).toBeCloseTo(8, 0)
        if (reducedMotion === 'reduce') {
          // Open, it is at once its thickness, or taller to hold its command line (ticket 2785), with nothing cut off.
          expect(result.height).toBeGreaterThanOrEqual(40)
          expect(result.fits).toBe(true)
          expect(result.running).toEqual([])
          expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
        } else {
          expect(result.running.some(animation => animation.property === 'height')).toBe(true)
          for (const name of ['pulse', 'glow', 'shimmer', 'fade-in', 'slide-in'])
            expect(result.running.some(animation => animation.name === `capsule-${name}`)).toBe(true)
        }
      } finally { await page.close() }
    })
  }
}
