// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 REQ-0046 TST-0030
// trace: TST-0031
// @vitest-environment node
// Goal 24f (REQ-0046): the screen check passes after a rollback. In the built app against the store's fake, the image the
// person's app draws (window.capsuleImage: the store's image with their stored values fitted in) and what it draws from
// (window.capsuleSnapshot: the store's image, their stored values and the profile) are read before any change, after
// three saves (the side bar's thickness, since issue #659 the bar that holds the navigation; the note's opacity; the
// status line) and after Roll back to here… on the revision before them with every capsule chosen. The image after the rollback equals the one before, capsule for
// capsule, and the screen check CLI (screen-check.mjs: every page, keyboard order) passes on all three
// snapshots, drawn as the app draws them.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'
import { fakeStore } from './src/fixtures/store'
import { saveSettings } from './src/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const PERSON = 'ann', HISTORY = 'cas.pages.revisions'
const directory = tempFolder('rollback-screen')
let browser, server, origin, cas
const images = {}, snapshots = {}
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  const outDir = join(directory, 'dist')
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

// Each capsule's JSON, to compare two drawn images capsule for capsule.
const plain = image => Object.fromEntries(Object.entries(image.capsules).map(([id, c]) => [id, JSON.stringify(c)]))
const differing = (a, b) => [...new Set([...Object.keys(a.capsules), ...Object.keys(b.capsules)])]
  .filter(id => plain(a)[id] !== plain(b)[id])

test('after Roll back to here… on the revision before three saves, the app draws the image it drew before them', async () => {
  const older = Array.from({ length: 3 }, (_, n) => ({ revision: n + 1, name: `catalogue.${n + 1}`, made_by: { kind: 'system', id: 'capsuleer' },
    saved_ms: Date.UTC(2026, 10, 1, 8, n), intent: `Step ${n + 1}`,
    counts: { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 1, types: 0 } }))
  const fake = fakeStore({ image: cas, values: [], at: origin, revision: 3, history: older }), errors = []
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const drawn = async () => {
    await page.waitForFunction(() => typeof window.capsuleImage === 'function')
    return page.evaluate(() => window.capsuleImage())
  }
  const snapshot = async () => {
    await page.waitForFunction(() => typeof window.capsuleSnapshot === 'function')
    return page.evaluate(() => window.capsuleSnapshot())
  }
  const address = { store: origin, db: 'capsules', profile: PERSON }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${HISTORY}`)
    await page.locator('li.history-entry').first().waitFor()
    images.before = await drawn(); snapshots.before = await snapshot()
    // Three saves by the person, at revisions 4, 5 and 6.
    await saveSettings(address, 3, [{ capsule: 'cas.sidebar', setting: 'layout.thickness', value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
    await saveSettings(address, 4, [{ capsule: 'cas.floating', setting: 'appearance.opacity', value: 55, replaces_revision: null }], 'Set opacity', fake.fetch)
    await saveSettings(address, 5, [{ capsule: 'cas.app', setting: 'appearance.show_status_line', value: false, replaces_revision: null }], 'Hide status line', fake.fetch)
    await page.reload()
    await page.locator('li.history-entry[data-revision="6"]').waitFor()
    images.changed = await drawn(); snapshots.changed = await snapshot()
    expect(differing(images.before, images.changed).sort()).toEqual(['cas.app', 'cas.floating', 'cas.sidebar'])
    // Roll back to revision 3 with every capsule the panel lists chosen.
    await page.locator('li.history-entry[data-revision="3"]').getByRole('button', { name: /^Roll back to here/ }).click()
    const panel = page.getByRole('region', { name: 'Roll back to revision 3' })
    await expect.poll(() => panel.getByRole('checkbox').count()).toBe(3)
    for (const box of await panel.getByRole('checkbox').all()) expect(await box.isChecked()).toBe(true)
    await panel.getByRole('button', { name: /^Roll back/ }).last().click()
    await expect.poll(() => fake.changeSets().length).toBe(4)
    await page.locator('li.history-entry[data-revision="7"]').waitFor()
    await expect.poll(async () => differing(images.before, await drawn())).toEqual([])
    images.after = await drawn(); snapshots.after = await snapshot()
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})

// The screen check on one snapshot, as its CLI runs.
async function screenCheck(name) {
  expect(snapshots[name], `the ${name} snapshot was read`).toBeDefined()
  const path = join(directory, `${name}.json`)
  await writeFile(path, JSON.stringify(snapshots[name]))
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ['screen-check.mjs', path],
      { windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 8 * 1024 * 1024 })
    return { code: 0, stdout, stderr: '' }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}
for (const name of ['before', 'changed', 'after']) {
  test(`the screen check passes on the image drawn ${name === 'after' ? 'after the rollback' : name === 'changed' ? 'after the saves' : 'before them'}`, async () => {
    const result = await screenCheck(name)
    expect(result.code, result.stderr).toBe(0)
    for (const width of [1440]) expect(result.stdout).toContain(`${width}px passed`)
  })
}
