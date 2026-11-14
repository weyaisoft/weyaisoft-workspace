// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012 TST-0011
// @vitest-environment node
// Goal 6 (REQ-0036): a capsule forced to fail leaves the rest working, at 1440 and 375 px, in the built app against the
// store's fake (as history-browser.test.mjs). The image the fake store emits has Home's text capsule broken one of two
// ways (BREAKS below). Only its place shows the error; every other capsule a whole image draws on Home is drawn; and
// the rest still respond: capsule logic
// runs (the bottom bar opens and closes through its machine), another capsule's menu opens with Shift+F10 and closes
// with Escape, a header tab switches page, a setting saves from Settings (where the app root reports the error once),
// and Home still holds the error, with no page errors. The app is built as it ships: React's production build, so a page error here is one the shipped app
// would raise. (Vitest sets NODE_ENV=test, which would otherwise make Vite bundle React's development build, whose
// error replay reports every render error a boundary catches to the page as uncaught, twice.)
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const PERSON = 'ann', BROKEN = 'cas.pages.home.text', BOTTOM = 'cas.bar.bottom', THICKNESS = 'cas.navigation/layout.thickness'
const outDir = tempFolder('broken-capsule-browser')
let browser, server, origin, cas
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  const nodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try { await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } }) }
  finally { process.env.NODE_ENV = nodeEnv }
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

// The bottom bar's drawn state and its own machine instance's state, together.
const bottom = page => async () => [await page.locator(`[data-capsule-id="${BOTTOM}"]`).getAttribute('data-state'),
  await page.evaluate(id => window.capsuleMachines?.()[id]?.show, BOTTOM)]
// Enter on the bottom bar once it and the app's key scope hold focus (as capsule-machines-browser.test.mjs presses it).
async function pressBottom(page) {
  const bar = page.locator(`[data-capsule-id="${BOTTOM}"]`)
  await bar.focus()
  await expect.poll(() => bar.evaluate(element => [document.activeElement === element, window.capsuleInput?.().focused]))
    .toEqual([true, BOTTOM])
  await page.keyboard.press('Enter')
}
const shown = page => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
// Every capsule drawn on the page: its id, its renderer, and whether it takes up any room.
const drawn = page => page.evaluate(() => [...document.querySelectorAll('[data-capsule-id]')].map(element => {
  const box = element.getBoundingClientRect()
  return { id: element.dataset.capsuleId, renderer: element.dataset.renderer, sized: box.width > 0 && box.height > 0 }
}).sort((a, b) => a.id.localeCompare(b.id)))

// The app on Home at width, against a fake store emitting image; run(page, fake, store), then no page errors. store is
// what the fake keeps: its values change as it accepts change sets.
async function withStore(image, width, run) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 812 : 900 } })
  const store = { image, values: [], at: origin }, fake = fakeStore(store), errors = []
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
    await page.locator('[data-capsule-id="cas.floating"]').waitFor()
    await expect.poll(() => shown(page)).toEqual(['cas.pages.home'])
    await run(page, fake, store)
    expect(errors).toEqual([])
  } finally { await context.close() }
}

// Two breaks (goal 6). content.props null: the capsule's own contract read refuses it inside its boundary, and the
// runtime leaves it out with its schema path, so the capsule shows both. A null declaration: the image reader leaves the
// entry out, so its error shows on Home, the capsule its compiled home names. While its place isn't drawn (on
// Settings), the app root shows the runtime's or reader's report once, naming that place, as for a stored-value error.
const SHAPE = 'R_SHAPE: $.capsules.cas.pages.home.text.declaration.content.props expected object, got null'
const REFUSED = `Invalid compiled capsule entry: ${BROKEN}.`
const BREAKS = [
  { name: 'content.props null', apply: entry => { entry.declaration.content = { props: null } }, holder: BROKEN,
    says: ['text: content.props must be an object.', SHAPE], away: `${BROKEN}: ${SHAPE}`, drawnItself: true },
  { name: 'a null declaration', apply: entry => { entry.declaration = null }, holder: 'cas.pages.home',
    says: [REFUSED], away: `cas.pages.home: ${REFUSED}`, drawnItself: false },
]
// Every alert on the page, with the capsule holding it.
const alertsOn = page => page.evaluate(() => [...document.querySelectorAll('[role="alert"]')].map(alert =>
  [alert.closest('[data-capsule-id]')?.dataset.capsuleId, alert.textContent]))
for (const width of [1440, 375]) for (const { name, apply, holder: holderId, says, away, drawnItself } of BREAKS) {
  test(`at ${width} px one capsule broken by ${name} shows its error alone and the rest of the shell keeps working`, async () => {
    // What a whole image draws on Home at this width.
    let whole
    await withStore(cas, width, async page => {
      await expect.poll(() => page.locator(`[data-capsule-id="${BROKEN}"]`).textContent()).not.toBe('')
      whole = await drawn(page)
      expect(await page.getByRole('alert').count()).toBe(0)
    })
    expect(whole.find(capsule => capsule.id === BROKEN)?.sized).toBe(true)
    const image = structuredClone(cas)
    apply(image.capsules[BROKEN])
    await withStore(image, width, async (page, fake, store) => {
      // Only the broken capsule's place shows its error: the capsule itself, or the one it would be drawn in.
      const holder = page.locator(`[data-capsule-id="${holderId}"]`)
      const atHome = says.map(text => [holderId, text])
      await expect.poll(() => alertsOn(page)).toEqual(atHome)
      for (const alert of await holder.getByRole('alert').all()) expect(await alert.isVisible()).toBe(true)
      // Every other capsule is drawn as the whole image draws it, taking the same room or none.
      const now = await drawn(page)
      expect(now.filter(capsule => capsule.id !== BROKEN)).toEqual(whole.filter(capsule => capsule.id !== BROKEN))
      if (drawnItself) expect(now.find(capsule => capsule.id === BROKEN)?.sized).toBe(true)
      else expect(now.some(capsule => capsule.id === BROKEN)).toBe(false)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

      // Capsule logic runs: the bottom bar opens and closes through its own machine.
      await expect.poll(bottom(page)).toEqual(['closed', 'hidden'])
      await pressBottom(page)
      await expect.poll(bottom(page)).toEqual(['open', 'visible'])
      await pressBottom(page)
      await expect.poll(bottom(page)).toEqual(['closed', 'hidden'])

      // Another capsule's menu opens with Shift+F10 and closes with Escape, focus back on it.
      const note = page.locator('[data-capsule-id="cas.floating"]')
      await note.focus()
      await page.keyboard.press('Shift+F10')
      await expect.poll(() => page.getByRole('menu').count()).toBe(1)
      expect(await page.getByRole('menuitem').count()).toBeGreaterThan(0)
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menu').count()).toBe(0)
      expect(await note.evaluate(element => element === document.activeElement)).toBe(true)

      // A header tab switches page.
      await page.locator('[data-capsule-id="cas.header.settings"]').focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => shown(page)).toEqual(['cas.pages.settings'])

      // A setting saves from Settings.
      const field = Object.values(cas.capsules).find(c => c.renderer === 'setting_field' && c.family?.binding?.key === THICKNESS)
      const thickness = page.locator(`[data-capsule-id="${field.declaration.id}"]`).getByRole('spinbutton')
      await thickness.waitFor()
      await thickness.focus()
      await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('320'); await page.keyboard.press('Enter')
      // Opening the bottom bar also saved its opening counts (goal 12d); every other change set is the setting's save. One
      // sent while those counts moved the world is refused and sent again against it, so the store keeps the value once.
      await expect.poll(() => store.values.filter(v => v.capsule === 'cas.navigation' && v.setting === 'layout.thickness')
        .map(v => [v.scope, v.person, v.value])).toEqual([['personal', PERSON, 320]])
      const settings = fake.changeSets().filter(change => !String(change.id).startsWith('lasting.'))
      expect(settings.length).toBeGreaterThan(0)
      for (const change of settings) expect(change.set.map(s => [s.value.capsule, s.value.setting, s.value.value]))
        .toEqual([['cas.navigation', 'layout.thickness', 320]])
      await expect.poll(() => thickness.inputValue()).toBe('320')
      // Its place isn't drawn here, so the app root shows its report once, naming that place.
      await expect.poll(() => alertsOn(page)).toEqual([['cas.app', away]])
      expect(await page.getByRole('alert').isVisible()).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

      // Back on Home, by its tab, the broken capsule's place still holds the one error and the rest are drawn.
      await page.locator('[data-capsule-id="cas.header.home"]').focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => shown(page)).toEqual(['cas.pages.home'])
      await expect.poll(() => alertsOn(page)).toEqual(atHome)
      const back = (await drawn(page)).filter(capsule => capsule.id !== BROKEN).map(capsule => capsule.id)
      expect(back).toEqual(whole.filter(capsule => capsule.id !== BROKEN).map(capsule => capsule.id))
    })
  })
}
