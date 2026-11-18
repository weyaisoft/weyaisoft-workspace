// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// @vitest-environment node
// Ticket 1683 in a real browser at 1440 px: CAS with its navigation bar kept on the device (state.fold_kept device,
// set in the served image) folds the bar, reloads and finds it still folded, without a store and with one; with a store
// no change set is sent. A fresh browser context (another device) starts unfolded. Run by npm test; it builds the app
// into a temporary folder and needs the same browser as screen-check.mjs. Expected red on the base commit: device acts
// as none, so the reloaded bar is unfolded.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('fold-device')
const NAV = 'cas.navigation.workspace'
let server, browser, origin, device

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  const cas = structuredClone(unlocked)
  device = structuredClone(cas)
  // The side bar's Workspace group stands in for the old navigation bar; CAS ships it unfoldable, so this copy lets it fold.
  setFixed(device.capsules[NAV], 'behaviour.foldable', true)
  setFixed(device.capsules[NAV], 'state.fold_kept', 'device')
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

// A page in `context` at 1440 px, served the device-kept image directly or by `store`.
async function open(context, store) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: device }))
  if (store) await page.route(`${origin}/api/*`, async route => {
    const request = route.request()
    const response = await store.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined, headers: request.headers() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  await page.goto(store ? `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann` : `${origin}/?image=/__frame__.json`)
  const control = page.locator(`[data-capsule-id="${NAV}"] > .capsule-heading > .fold-toggle`)
  await control.waitFor()
  const state = () => control.getAttribute('aria-expanded')
  return { page, errors, control, state, reload: async () => { await page.reload(); await control.waitFor() } }
}

for (const withStore of [false, true]) test(`a device-kept fold survives a reload at 1440 px ${withStore ? 'with a store, sending it nothing' : 'without a store'}`, async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const store = withStore ? fakeStore({ image: device, values: [], at: origin }) : undefined
  try {
    const first = await open(context, store)
    await expect.poll(first.state).toBe('true')
    await first.control.click()
    await expect.poll(first.state).toBe('false')
    await first.reload()
    await expect.poll(first.state, { message: 'the fold came back after a reload' }).toBe('false')
    expect(await first.page.locator(`[data-capsule-id="${NAV}"] [role="alert"]`).count()).toBe(0)
    // Unfolding is kept too.
    await first.control.click()
    await expect.poll(first.state).toBe('true')
    await first.reload()
    await first.page.waitForTimeout(200)
    expect(await first.state(), 'the unfold came back after a reload').toBe('true')
    if (store) {
      expect(store.changeSets(), 'device folds never reach the store').toEqual([])
      expect(store.world.state).toEqual([])
    }
    expect(first.errors).toEqual([])
    await first.control.click()
    await expect.poll(first.state).toBe('false')
  } finally { await context.close() }
  // Another browser context is another device: its storage is its own.
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const fresh = await open(other, store)
    await fresh.page.waitForTimeout(200)
    expect(await fresh.state(), 'another device starts from the folded default').toBe('true')
    expect(fresh.errors).toEqual([])
  } finally { await other.close() }
})
