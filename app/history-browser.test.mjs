// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 TST-0030
// trace: REQ-0046
// @vitest-environment node
// Ticket 2759: CAS's History page (packages/cas/frame/pages.revisions*.json) in the built app against the store's fake
// (as make-default-browser.test.mjs), at 1440 and 375 px. Without a store the page says the store's reason. With one,
// the person saves their own navigation thickness on Settings, opens History from its header tab, and sees that save at
// the top: its revision, its time, the person as its maker, its intent and its count. The rows fit the viewport.
// Ticket 2782: the person saves two settings, reaches the first save's Undo by keyboard (its focus visible), presses it,
// and sees the undo at the top by them; back on Settings only that setting is restored and the other keeps its save.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const NAV = 'cas.navigation', THICKNESS = 'layout.thickness', PERSON = 'ann'
const HISTORY = 'cas.pages.revisions', LIST = 'cas.pages.revisions.list'
const outDir = tempFolder('history-browser')
let browser, server, origin, cas
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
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

const word = key => cas.text['en-GB'][key].text
const shown = page => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))

for (const width of [1440, 375]) {
  test(`at ${width} px History without a store says the store's reason`, async () => {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.goto(`${origin}/?page=${HISTORY}`)
      const list = page.locator(`[data-capsule-id="${LIST}"]`)
      await list.waitFor()
      expect(await list.getAttribute('data-renderer')).toBe('history')
      await expect.poll(() => list.textContent()).toContain(word('cas.setting.no_store'))
      expect(await list.locator('li').count()).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a saved setting is at the top of History with its maker`, async () => {
    const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
    const [thickness] = Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' &&
      c.family?.binding?.key === `${NAV}/${THICKNESS}`)
    const older = { revision: 3, name: 'core adoption', made_by: { kind: 'system', id: 'capsuleer' }, saved_ms: Date.UTC(2026, 10, 5, 8, 0),
      intent: 'Adopt the core catalogue version 4 this build ships, replacing version 3',
      counts: { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }
    const fake = fakeStore({ image: cas, values: [], at: origin, history: [older] }), errors = []
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await context.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
        headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const field = page.locator(`[data-capsule-id="${thickness.declaration.id}"]`)
    try {
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=cas.pages.settings`)
      await field.getByRole('spinbutton').waitFor()
      await field.getByRole('spinbutton').click()
      await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('320'); await page.keyboard.press('Enter')
      await expect.poll(() => fake.changeSets().length).toBe(1)
      const saved = fake.world.log.at(-1)
      // At 375 px the header keeps its tabs, as it does at 1440 (frame-browser.test.mjs).
      await page.locator('[data-capsule-id="cas.header.history"]').click()
      await expect.poll(() => shown(page)).toEqual([HISTORY])
      const rows = page.locator(`[data-capsule-id="${LIST}"] li`)
      await expect.poll(() => rows.count()).toBe(2)
      const top = rows.first()
      expect(await top.getAttribute('data-revision')).toBe(String(saved.revision))
      expect(await top.locator('.history-revision').textContent()).toBe(`Revision ${saved.revision}`)
      expect(await top.locator('.history-maker').textContent()).toBe(PERSON)
      expect(await top.locator('.history-intent').textContent()).toBe(fake.changeSets()[0].intent)
      expect(await top.locator('.history-counts').textContent()).toBe(`${word('cas.history.count.set')}: 1`)
      expect(await top.locator('time').getAttribute('datetime')).toBe(new Date(saved.saved_ms).toISOString())
      expect(await rows.nth(1).locator('.history-maker').textContent()).toBe('capsuleer (system)')
      // The rows fit the viewport: no sideways scroll, and each row inside it.
      for (const box of await rows.evaluateAll(list => list.map(row => row.getBoundingClientRect().toJSON()))) {
        expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      expect(errors).toEqual([])
    } finally { await context.close() }
  })

  test(`at ${width} px Undo on the first of two saves restores only that setting`, async () => {
    const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
    const field = key => Object.values(cas.capsules).find(c => c.renderer === 'setting_field' && c.family?.binding?.key === key).declaration.id
    const fake = fakeStore({ image: cas, values: [], at: origin }), errors = []
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await context.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
        headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const thickness = page.locator(`[data-capsule-id="${field(`${NAV}/${THICKNESS}`)}"]`).getByRole('spinbutton')
    const opacity = page.locator(`[data-capsule-id="${field('cas.floating/appearance.opacity')}"]`).getByRole('spinbutton')
    const type = async (input, value) => {
      await input.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(value); await page.keyboard.press('Enter')
    }
    try {
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=cas.pages.settings`)
      await thickness.waitFor()
      const unsaved = await thickness.inputValue()
      expect(unsaved).not.toBe('320')
      await type(thickness, '320')
      await expect.poll(() => fake.changeSets().length).toBe(1)
      // The shell reads the store again after a save; the second edit starts once it has.
      const read = () => fake.procedures().lastIndexOf('setting_values') > fake.procedures().lastIndexOf('apply_change_set')
      await expect.poll(read).toBe(true)
      await type(opacity, '55')
      await expect.poll(() => fake.changeSets().length).toBe(2)
      const [first, second] = fake.world.log
      await page.locator('[data-capsule-id="cas.header.history"]').click()
      await expect.poll(() => shown(page)).toEqual([HISTORY])
      const rows = page.locator(`[data-capsule-id="${LIST}"] li`)
      const revisions = () => rows.evaluateAll(list => list.map(row => row.dataset.revision))
      await expect.poll(revisions).toEqual([String(second.revision), String(first.revision)])
      // The Undo of the first save is the next stop after its row's text, and its focus shows.
      const row = rows.nth(1), undo = row.getByRole('button', { name: `Undo revision ${first.revision}` })
      await row.locator('.history-intent').click()
      // A keyboard person Tabs from the list's capsule through Compare two times above the list (goal 24b), then each row's
      // Undo, How it looked… (goal 24d) and Roll back to here… (goal 7), newest first.
      expect(await page.evaluate(() => document.activeElement?.dataset.capsuleId)).toBe(LIST)
      for (const stop of ['compare:from', 'compare:to', 'compare:go']) {
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => document.activeElement?.dataset.historyFocus)).toBe(stop)
      }
      for (const name of [`Undo revision ${second.revision}`, `See how the app looked right after revision ${second.revision}`,
        `${word('cas.history.rollback')} (revision ${second.revision})`, `Undo revision ${first.revision}`]) {
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(name)
      }
      const ring = await undo.evaluate(button => { const style = getComputedStyle(button); return [style.outlineStyle, style.outlineWidth] })
      expect(ring).toEqual(['solid', '3px'])
      const box = await undo.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.height).toBeGreaterThanOrEqual(24)
      await page.keyboard.press('Enter')
      await expect.poll(revisions).toEqual([String(second.revision + 1), String(second.revision), String(first.revision)])
      const top = rows.first()
      expect(await top.locator('.history-intent').textContent()).toBe(`Undo revision ${first.revision}`)
      expect(await top.locator('.history-maker').textContent()).toBe(PERSON)
      expect(await top.locator('.history-counts').textContent()).toBe(`${word('cas.history.count.reset')}: 1`)
      expect(fake.changeSets().at(-1)).toMatchObject({ id: `undo.${first.revision}`, made_by: { kind: 'person', id: PERSON } })
      for (const box of await rows.evaluateAll(list => list.map(row => row.getBoundingClientRect().toJSON()))) {
        expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      // Back on Settings the thickness is as it was before its save; the opacity keeps its own.
      await page.locator('[data-capsule-id="cas.header.settings"]').click()
      await thickness.waitFor()
      await expect.poll(() => thickness.inputValue()).toBe(unsaved)
      expect(await opacity.inputValue()).toBe('55')
      expect(errors).toEqual([])
    } finally { await context.close() }
  })
}
