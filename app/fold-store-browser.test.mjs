// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0029 TST-0013
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// @vitest-environment node
// Ticket 1666 in a real browser: CAS started against a store (the fake store of src/fixtures/store.ts, served from
// the app's own origin so the store address is loopback and same-origin) folds its navigation bar, keeps the fold after
// a reload with the same profile, and shows it unfolded to another profile. At 1440 and 375 px. Run by npm test; it
// builds the app into a temporary folder and needs the same browser as screen-check.mjs. Expected red on the base
// commit: the fold sends no change set, so the store holds no row and the reloaded bar is unfolded.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

const outDir = tempFolder('fold-store')
const NAV = 'cas.navigation.workspace'
let server, browser, origin, cas

beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  // Issue #659: CAS's navigation is now groups in the shell's side bar, which don't fold; the Workspace group draws a
  // heading, so here it folds and its fold is what persists.
  setFixed(cas.capsules[NAV], 'behaviour.foldable', true)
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

// One store for the whole test, kept in this process, so it outlives page reloads as the store does.
async function open(store, profile, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request()
    let response
    try { response = await store.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined, headers: request.headers() }) }
    catch { return route.abort('connectionrefused') }
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const go = () => page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${profile}`)
  await go()
  const control = page.locator(`[data-capsule-id="${NAV}"] > .capsule-heading > .fold-toggle`)
  await control.waitFor()
  return { page, errors, control, reload: async () => { await page.reload(); await control.waitFor() } }
}

for (const width of [1440, 375]) test(`a fold persists for its profile across a reload, and another profile sees it unfolded, at ${width} px`, async () => {
  const store = fakeStore({ image: cas, values: [], at: origin })
  const ann = await open(store, 'ann', width)
  try {
    await expect.poll(() => ann.control.getAttribute('aria-expanded')).toBe('true')
    await ann.control.click()
    await expect.poll(() => store.world.state).toEqual([{ capsule: NAV, field: 'folded', profile: 'ann', value: true, revision: 1 }])
    await expect.poll(() => ann.control.getAttribute('aria-expanded')).toBe('false')
    await ann.reload()
    await expect.poll(() => ann.control.getAttribute('aria-expanded'), { message: 'the fold came back after a reload' }).toBe('false')
    expect(await ann.page.locator(`[data-capsule-id="${NAV}"] [role="alert"]`).count()).toBe(0)
    expect(ann.errors).toEqual([])
  } finally { await ann.page.close() }
  const ben = await open(store, 'ben', width)
  try {
    await ben.page.waitForTimeout(200)
    expect(await ben.control.getAttribute('aria-expanded'), 'another profile sees its own (unfolded) state').toBe('true')
    expect(store.stateReads().some(([profile]) => profile === 'ben')).toBe(true)
    expect(ben.errors).toEqual([])
  } finally { await ben.page.close() }
  // Unfolding writes the next revision, which the next load reads.
  const again = await open(store, 'ann', width)
  try {
    await expect.poll(() => again.control.getAttribute('aria-expanded')).toBe('false')
    await again.control.click()
    await expect.poll(() => store.world.state).toEqual([{ capsule: NAV, field: 'folded', profile: 'ann', value: false, revision: 2 }])
    await again.reload()
    await expect.poll(() => again.control.getAttribute('aria-expanded')).toBe('true')
  } finally { await again.page.close() }
})
