// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0045 REQ-0046 TST-0030
// trace: TST-0031
// @vitest-environment node
// Goal 7 (REQ-0046), owner's check in the built app against the store's fake (as history-browser.test.mjs), at 1440 px,
// by keyboard: the person changes three things on Settings (the navigation thickness, the note's opacity, the
// status line), opens History, Tabs to the first change's "Roll back to here…", opens its panel with Enter, unchecks the
// status line with Space, and rolls back. Only the opacity goes back: back on Settings the thickness and the status line keep
// their changes. The rollback is the top History entry, by the person, with Undo. Nothing overflows sideways, and the page
// raises no error.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const PERSON = 'ann', HISTORY = 'cas.pages.revisions', LIST = 'cas.pages.revisions.list'
const outDir = tempFolder('rollback-browser')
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
const fieldOf = key => Object.values(cas.capsules).find(c => c.renderer === 'setting_field' && c.family?.binding?.key === key).declaration.id
const focused = page => page.evaluate(() => {
  const e = document.activeElement
  // Inside the Roll back dialog: a row's check box by its row's key, else the control's capsule (cas.rollback.save).
  const row = e?.closest('dialog') && (e.closest('tr')?.dataset.key ?? e.closest('[data-capsule-id]')?.dataset.capsuleId)
  if (row) return `dialog:${row}`
  return e?.dataset.capsuleId ?? e?.getAttribute('aria-label') ?? e?.getAttribute('data-history-focus') ?? e?.tagName
})
const noOverflow = async (page, width) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  for (const box of await page.locator(`[data-capsule-id="${LIST}"] li`).evaluateAll(list => list.map(row => row.getBoundingClientRect().toJSON()))) {
    expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
  }
}

for (const width of [1440]) {
  test(`at ${width} px three changes, one rolled back from History by keyboard, and only that one goes back`, async () => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    // Four older entries, so with the panel open the History list runs past the bottom of the screen, as a store's does.
    const older = Array.from({ length: 4 }, (_, n) => ({ revision: n + 1, name: `catalogue.${n + 1}`, made_by: { kind: 'system', id: 'capsuleer' },
      saved_ms: Date.UTC(2026, 10, 1, 8, n), intent: `Step ${n + 1}`,
      counts: { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 1, types: 0 } }))
    const fake = fakeStore({ image: cas, values: [], at: origin, revision: 4, history: older }), errors = []
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await context.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
        headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const thickness = page.locator(`[data-capsule-id="${fieldOf('cas.navigation/layout.thickness')}"]`).getByRole('spinbutton')
    const opacity = page.locator(`[data-capsule-id="${fieldOf('cas.floating/appearance.opacity')}"]`).getByRole('spinbutton')
    const status = page.locator(`[data-capsule-id="${fieldOf('cas.app/appearance.show_status_line')}"]`).getByRole('switch')
    const read = () => fake.procedures().lastIndexOf('setting_values') > fake.procedures().lastIndexOf('apply_change_set')
    const type = async (input, value) => {
      await input.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(value); await page.keyboard.press('Enter')
    }
    try {
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=cas.pages.settings`)
      await thickness.waitFor()
      const unsavedOpacity = await opacity.inputValue()
      expect(await status.isChecked()).toBe(true)
      // Three changes, each saved and read back before the next.
      await type(thickness, '320')
      await expect.poll(() => fake.world.log.length).toBe(5); await expect.poll(read).toBe(true)
      await type(opacity, '55')
      await expect.poll(() => fake.world.log.length).toBe(6); await expect.poll(read).toBe(true)
      await status.focus(); await page.keyboard.press('Space')
      await expect.poll(() => fake.world.log.length).toBe(7); await expect.poll(read).toBe(true)
      const first = fake.world.log[4]
      await page.locator('[data-capsule-id="cas.header.history"]').click()
      await expect.poll(() => shown(page)).toEqual([HISTORY])
      const rows = page.locator(`[data-capsule-id="${LIST}"] li.history-entry`)
      await expect.poll(() => rows.count()).toBe(7)
      // Compare two times and Where was it keep their compact titles (the rollback panel's title rule they share, PR 787 review).
      expect(await page.locator('.history-compare .rollback-title').evaluateAll(list => list.map(e => [e.textContent,
        getComputedStyle(e).fontSize === getComputedStyle(e.parentElement).fontSize, getComputedStyle(e).marginTop])))
        .toEqual([['Compare two times', true, '0px'], ['Where was it?', true, '0px']])
      // By keyboard: from the list's capsule, Tab to the first change's Roll back to here… (past the newer rows' controls,
      // each row's Undo, How it looked… and Roll back to here…).
      await rows.nth(2).locator('.history-intent').click()
      expect(await focused(page)).toBe(LIST)
      const control = `${word('cas.history.rollback')} (revision ${first.revision})`
      for (let n = 0; n < 20 && await focused(page) !== control; n++) await page.keyboard.press('Tab')
      expect(await focused(page)).toBe(control)
      const link = page.getByRole('button', { name: control })
      expect(await link.evaluate(e => [getComputedStyle(e).outlineStyle, getComputedStyle(e).outlineWidth])).toEqual(['solid', '3px'])
      // Compact: a link on its row, not a full-size button.
      const linkBox = await link.boundingBox()
      expect(linkBox.height).toBeLessThan(40)
      expect(await link.evaluate(e => getComputedStyle(e).textDecorationLine)).toBe('underline')
      await page.keyboard.press('Enter')
      const panel = page.getByRole('dialog', { name: `Roll back to revision ${first.revision}` })
      await panel.waitFor()
      expect(await panel.evaluate(e => e.contains(document.activeElement)), 'focus is in the dialog').toBe(true)
      const boxes = panel.getByRole('checkbox')
      await expect.poll(() => boxes.count()).toBe(2)
      expect(await panel.locator('tbody tr').evaluateAll(list => list.map(row => row.dataset.key))).toEqual(['cas.app', 'cas.floating'])
      expect(await panel.textContent()).toContain(`Opacity 55 → ${unsavedOpacity}`)
      // A mouse click toggles a row too.
      const note = panel.getByRole('checkbox', { name: /Floating note/ })
      for (const want of [false, true]) {
        await note.click()
        expect(await note.isChecked()).toBe(want)
      }
      // From the dialog's close button, Tab to the status line's row and uncheck it with Space; Tab on to Roll back.
      await panel.getByRole('button', { name: word('keys.close') }).focus()
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('dialog:cas.app')
      await page.keyboard.press('Space')
      expect(await boxes.first().isChecked()).toBe(false)
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('dialog:cas.floating')
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('dialog:cas.rollback.save')
      await noOverflow(page, width)
      const panelBox = await panel.boundingBox()
      expect(panelBox.x).toBeGreaterThanOrEqual(0); expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(width)
      await page.screenshot({ path: join(outDir, `capsuleer-rollback-panel-${width}.png`) })
      await page.keyboard.press('Enter')
      await expect.poll(() => fake.world.log.length).toBe(8)
      expect(fake.changeSets().at(-1)).toMatchObject({ intent: `Roll back Floating note to revision ${first.revision}`, set: [],
        reset: [{ capsule: 'cas.floating', setting: 'appearance.opacity', scope: 'personal', person: PERSON }] })
      // The dialog closes, focus is back on its control, and the rollback is the top entry by the person, with Undo.
      await expect.poll(() => panel.count()).toBe(0)
      await expect.poll(() => focused(page)).toBe(control)
      await expect.poll(() => rows.count()).toBe(8)
      const top = rows.first()
      expect(await top.locator('.history-intent').textContent()).toBe(`Roll back Floating note to revision ${first.revision}`)
      expect(await top.locator('.history-maker').textContent()).toBe(PERSON)
      expect(await top.getByRole('button', { name: `Undo revision ${fake.world.revision}` }).count()).toBe(1)
      await noOverflow(page, width)
      await page.screenshot({ path: join(outDir, `capsuleer-rollback-after-${width}.png`) })
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      // Back on Settings only the opacity went back.
      await page.locator('[data-capsule-id="cas.header.settings"]').click()
      await thickness.waitFor()
      await expect.poll(() => opacity.inputValue()).toBe(unsavedOpacity)
      expect(await thickness.inputValue()).toBe('320')
      expect(await status.isChecked()).toBe(false)
      expect(errors).toEqual([])
    } finally { await context.close() }
  })

  test(`at ${width} px Escape closes the Roll back dialog and focus returns to its control`, async () => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const fake = fakeStore({ image: cas, values: [], at: origin }), errors = []
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await context.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
        headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const opacity = page.locator(`[data-capsule-id="${fieldOf('cas.floating/appearance.opacity')}"]`).getByRole('spinbutton')
    try {
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=cas.pages.settings`)
      await opacity.waitFor()
      await opacity.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('40'); await page.keyboard.press('Enter')
      await expect.poll(() => fake.world.log.length).toBe(1)
      await page.locator('[data-capsule-id="cas.header.history"]').click()
      const rows = page.locator(`[data-capsule-id="${LIST}"] li.history-entry`)
      await expect.poll(() => rows.count()).toBe(1)
      const revision = fake.world.log[0].revision, control = `${word('cas.history.rollback')} (revision ${revision})`
      await page.getByRole('button', { name: control }).focus()
      await page.keyboard.press('Enter')
      const panel = page.getByRole('dialog', { name: `Roll back to revision ${revision}` })
      await panel.waitFor()
      await expect.poll(() => panel.textContent()).toContain(word('cas.history.rollback.none').replace('{revision}', String(revision)))
      // With nothing to roll back there is no Roll back button: Tab goes from the close button to Cancel.
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('dialog:cas.rollback.cancel')
      await page.keyboard.press('Escape')
      await expect.poll(() => panel.count()).toBe(0)
      expect(await focused(page)).toBe(control)
      expect(await page.getByRole('button', { name: control }).getAttribute('aria-haspopup')).toBe('dialog')
      expect(await shown(page)).toEqual([HISTORY])
      expect(errors).toEqual([])
    } finally { await context.close() }
  })
}
