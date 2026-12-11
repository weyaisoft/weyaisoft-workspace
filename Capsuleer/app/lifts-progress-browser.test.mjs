// @vitest-environment node
// Issue #974: Lifts (packages/apps/lifts), compiled by the store as scripts/cas.py --world lifts loads it and drawn in the
// built app at 1440 by 900 under the Workbench look. Its Progress page put the Lifts table and the chosen lift's panel in
// one row of fixed widths (300 + 20 + 1034 px), sized for main's narrower page margin, so under the Workbench margin the
// row ran 25 px past the page column on each side while the title and the Volume chart sat inside it. The row now shares
// the column by weight, so every capsule in it lies inside the column the title and the Volume chart line up to.
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { convexTest } from 'convex-test'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { api } from './convex/_generated/api'
import schema from './convex/schema'
import { baseline, seed } from './seed-world'
import { tempFolder } from './test-temp.mjs'

const modules = import.meta.glob('./convex/**/*.*s')
const KEY = 'a'.repeat(64), ROW = 'blank.progress.cols', COLUMN = ['blank.progress.head', 'blank.progress.volume']
const outDir = tempFolder('lifts-progress-browser')
let server, browser, origin, image
beforeAll(async () => {
  // As convex/apps-world.test.ts loads an app: the store compiles its image in a scheduled function.
  vi.useFakeTimers(); vi.stubEnv('CAS_STORE_KEY', KEY)
  try {
    const t = convexTest(schema, modules)
    await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: baseline() }), finish: true })
    await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/apps/lifts/seed', change_set: JSON.stringify(seed('packages/apps/lifts')) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    image = JSON.parse((await t.query(api.store.app_image, { key: KEY })).image)
  } finally { vi.useRealTimers(); vi.unstubAllEnvs() }
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 250000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

test('at 1440 px, Lifts\' Progress row lies inside the page column its title and Volume chart line up to', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(`${origin}/__lifts__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__lifts__.json&page=blank.progress`)
    await page.locator(`[data-capsule-id="${ROW}"]`).waitFor()
    const box = id => page.locator(`[data-capsule-id="${id}"]`).first().evaluate(e => {
      const r = e.getBoundingClientRect()
      return [r.left, r.right]
    })
    const [left, right] = await box(COLUMN[0])
    expect(await box(COLUMN[1]), 'the Volume chart lines up with the title').toEqual([left, right])
    const members = await page.locator(`[data-capsule-id="${ROW}"] > * [data-capsule-id], [data-capsule-id="${ROW}"] [data-capsule-id]`)
      .evaluateAll((all, row) => all.filter(e => e.parentElement.closest('[data-capsule-id]').dataset.capsuleId === row)
        .map(e => { const r = e.getBoundingClientRect(); return { id: e.dataset.capsuleId, left: r.left, right: r.right } }), ROW)
    expect(members.map(m => m.id).sort(), 'the row holds the Lifts table and the chosen lift').toEqual(['blank.progress.lifts', 'blank.progress.panel'])
    for (const m of members) expect([m.id, m.left >= left - 0.5, m.right <= right + 0.5], `${m.id} ${m.left}..${m.right} in ${left}..${right}`)
      .toEqual([m.id, true, true])
    expect(errors).toEqual([])
  } finally { await page.close() }
})
