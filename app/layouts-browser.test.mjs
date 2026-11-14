// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2580: in the built app against a fake store that replies in the real host's shape, at 1440 and 375 px, a real
// mouse and keyboard use the default menu's Layouts submenu. Save layout puts one layout holding the person's own
// thickness of a CAS bar, and a reload lists it; hovering or focusing it draws the bar at the layout's thickness and
// writes nothing, and moving off or Escape draws the person's own again; choosing it applies it in one change set, which
// a reload keeps. A refused apply leaves the bar as it was with the reason on the app, and under the layout lock Save
// layout stays while the layout gives the lock's reason. A layout one of whose capsules the store has since deleted
// still applies the rest from the menu and by the held Ctrl+Alt keys (ticket 2658).
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('layouts')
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
}, 250000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

const ANN = 'ann', T = 'layout.thickness', ROOT = 'cas.app'
// A layout of Ann's in the image, compiled as CAS's own (Ann's Evening) is.
function withLayout(image, id, name, entries) {
  const capsule = structuredClone(image.capsules['layouts.ann.evening'])
  Object.assign(capsule.declaration, { id, layout: { name, entries } })
  capsule.source = { capsule: id, path: '' }
  image.capsules[id] = capsule
  return image
}
const mine = (capsule, value, revision = 1) => stored(capsule, T, 'personal', value, { person: ANN, changed_by: ANN, revision })

async function open(width, source) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } }), errors = []
  const fake = fakeStore(source)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  // The layout lock takes the bars' grips away, so a locked load waits for the app instead.
  const load = async (grips = true) => {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${ANN}`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await page.locator(grips ? '.bar-grip' : `[data-capsule-id="${ROOT}"]`).first().waitFor({ state: 'attached' })
  }
  await load()
  return { page, fake, errors, load }
}
// The first bar with a grip: its id, its edge and its drawn thickness along that edge.
async function target(page) {
  return page.locator('.bar-grip').first().evaluate(grip => {
    const bar = grip.closest('[data-capsule-id]'), edge = [...grip.classList].find(c => c.startsWith('grip-')).slice(5)
    const box = bar.getBoundingClientRect()
    return { id: bar.dataset.capsuleId, edge, thickness: Math.round(edge === 'left' || edge === 'right' ? box.width : box.height) }
  })
}
const thickness = (page, { id, edge }) => page.locator(`[data-capsule-id="${id}"]`).first().evaluate((bar, side) => {
  const box = bar.getBoundingClientRect()
  return Math.round(side === 'left' || side === 'right' ? box.width : box.height)
}, edge)
const item = (page, name) => page.getByRole('menuitem', { name, exact: true })
// The app root's menu by a real right-click on the page's main area, then its Layouts submenu by the pointer.
async function layoutsMenu(page) {
  const main = page.locator(`[data-capsule-id="${ROOT}"] .frame-main`).first(), box = await main.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + Math.min(box.height - 4, 40), { button: 'right' })
  await item(page, 'Layouts').click()
  await item(page, 'Save layout').waitFor()
}
const appAlerts = page => page.locator(`[data-capsule-id="${ROOT}"] > [role="alert"]`).allTextContents()
// Holds Ctrl+Alt with the pointer over the page's main area and turns the wheel a notch per step (ticket 2618).
async function hold(page, notches) {
  const main = page.locator(`[data-capsule-id="${ROOT}"] .frame-main`).first(), box = await main.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height - 4, 40))
  await page.keyboard.down('Control'); await page.keyboard.down('Alt')
  for (const notch of notches) await page.mouse.wheel(0, notch * 100)
}
const letGo = async page => { await page.keyboard.up('Alt'); await page.keyboard.up('Control') }
const HELP = 'cas.navigation.help', ORDER = 'placement.order'

for (const width of [1440, 375]) {
  test(`at ${width} px a layout is saved, listed after a reload, previewed without a write and applied`, async () => {
    const source = { image: structuredClone(cas), values: [] }
    const { page, fake, errors, load } = await open(width, source)
    try {
      const bar = await target(page), wide = bar.thickness + 60
      // Ann's own thickness, then Save layout under a name, by the keyboard.
      fake.writeValue(mine(bar.id, wide))
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await layoutsMenu(page)
      await item(page, 'Save layout').click()
      const dialog = page.getByRole('dialog', { name: 'Save layout' })
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Wide')
      await page.keyboard.press('Enter')
      await dialog.waitFor({ state: 'detached' })
      expect(fake.changeSets()).toHaveLength(1)
      const saved = fake.changeSets()[0]
      expect(saved.put).toHaveLength(1)
      expect(saved.set ?? []).toEqual([])
      expect(saved.put[0].capsule).toMatchObject({ type: { id: 'layout' }, owner: { kind: 'person', id: ANN },
        layout: { name: 'Wide', entries: [{ capsule: bar.id, setting: T, value: wide }] } })
      // Another writer puts Ann's bar back; the reload lists Wide.
      fake.writeValue(mine(bar.id, bar.thickness, 2))
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(bar.thickness)
      await layoutsMenu(page)
      expect(await page.getByRole('menu').last().getByRole('menuitem').allTextContents()).toEqual(['Back', 'Save layout', 'Evening', 'Wide'])
      // Hovering Wide draws it; the pointer on Save layout draws Ann's own.
      await item(page, 'Wide').hover()
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await item(page, 'Save layout').hover()
      await expect.poll(() => thickness(page, bar)).toBe(bar.thickness)
      // Focus by the keyboard draws it too, and Escape out of the submenu draws Ann's own.
      await item(page, 'Save layout').focus()
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
      await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Wide')
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await page.keyboard.press('Escape')
      await expect.poll(() => thickness(page, bar)).toBe(bar.thickness)
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menu').count()).toBe(0)
      expect(fake.changeSets(), 'a preview writes nothing').toHaveLength(1)
      // Choosing Wide applies it in one change set, and a reload keeps it.
      await layoutsMenu(page)
      await item(page, 'Wide').click()
      await expect.poll(() => fake.changeSets().length).toBe(2)
      expect(fake.changeSets()[1].set).toEqual([{ replaces_revision: 2, value: expect.objectContaining({ capsule: bar.id,
        setting: T, scope: 'personal', person: ANN, value: wide, revision: 3 }) }])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      expect(await appAlerts(page)).toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a refused apply leaves the layout the shell had and shows the reason on the app`, async () => {
    const source = { image: structuredClone(cas), values: [] }
    const { page, fake, load } = await open(width, source)
    try {
      const bar = await target(page)
      // Ticket 2707: Ann's own thickness is thicker than drawn, not thinner. On a phone the header's tabs wrap and its
      // thickness is its least height, so it can't be drawn thinner than its tabs.
      const own = bar.thickness + 20
      withLayout(source.image, 'layouts.ann.wide', 'Wide', [{ capsule: bar.id, setting: T, value: bar.thickness + 60 }])
      fake.writeValue(mine(bar.id, own))
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(own)
      // The store now refuses every change.
      source.reply = { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ message: 'the bar is busy' }] }) } }
      await layoutsMenu(page)
      await item(page, 'Wide').click()
      await expect.poll(async () => (await appAlerts(page)).join()).toContain('The layout Wide was not applied, so the shell keeps the layout it had.')
      expect((await appAlerts(page)).join()).toContain('The store refused the change: the bar is busy.')
      expect(await thickness(page, bar)).toBe(own)
      await page.waitForTimeout(300)
      expect(await thickness(page, bar), 'nothing is half applied').toBe(own)
      expect(source.values.map(v => [v.capsule, v.setting, v.value]), 'the store keeps what it had').toEqual([[bar.id, T, own]])
    } finally { await page.close() }
  })

  test(`at ${width} px under the layout lock Save layout stays and a layout gives the lock's reason`, async () => {
    const source = { image: structuredClone(cas), values: [] }
    const { page, fake, load } = await open(width, source)
    try {
      const bar = await target(page)
      withLayout(source.image, 'layouts.ann.wide', 'Wide', [{ capsule: bar.id, setting: T, value: bar.thickness + 60 }])
      fake.writeValue(stored(ROOT, 'layout.locked', 'personal', true, { person: ANN, changed_by: ANN }))
      await load(false)
      // Ticket 2707: the lock takes the tabs' grips away, so on a phone the header's tabs may fit one row again and
      // it draws thinner than before the lock; what the preview must leave alone is the thickness drawn under it.
      const locked = await thickness(page, bar)
      await layoutsMenu(page)
      expect(await item(page, 'Save layout').getAttribute('aria-disabled')).toBeNull()
      expect(await item(page, 'Wide').getAttribute('aria-disabled')).toBe('true')
      expect(await item(page, 'Wide').locator('.menu-reason').textContent()).toBe('The layout is locked')
      await item(page, 'Wide').hover()
      await page.waitForTimeout(300)
      expect(await thickness(page, bar), 'a locked layout previews nothing').toBe(locked)
    } finally { await page.close() }
  })

  // Ticket 2658: Wide records Ann's bar thickness and her order of the help tab, and the help tab is then deleted. The
  // menu and the held keys each apply the rest in one change set the store accepts, and Wide itself stays as saved.
  test(`at ${width} px a layout whose capsule was deleted applies the rest from the menu and by the held keys`, async () => {
    const source = { image: structuredClone(cas), values: [] }
    const { page, fake, errors, load } = await open(width, source)
    try {
      const bar = await target(page), wide = bar.thickness + 60
      fake.writeValue(mine(bar.id, wide))
      fake.writeValue(stored(HELP, ORDER, 'personal', 5, { person: ANN, changed_by: ANN }))
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await layoutsMenu(page)
      await item(page, 'Save layout').click()
      const dialog = page.getByRole('dialog', { name: 'Save layout' })
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Wide')
      await page.keyboard.press('Enter')
      await dialog.waitFor({ state: 'detached' })
      const layout = fake.changeSets()[0].put[0].capsule
      expect(layout.layout.entries).toEqual(expect.arrayContaining([{ capsule: bar.id, setting: T, value: wide }, { capsule: HELP, setting: ORDER, value: 5 }]))
      expect(layout.layout.entries).toHaveLength(2)
      // The store deletes the help tab, and another writer puts Ann's bar back.
      delete source.image.capsules[HELP]
      fake.writeValue(mine(bar.id, bar.thickness, 2))
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(bar.thickness)
      await layoutsMenu(page)
      await item(page, 'Wide').hover()
      await expect.poll(() => thickness(page, bar), 'the rest of the layout is drawn').toBe(wide)
      await item(page, 'Wide').click()
      await expect.poll(() => fake.changeSets().length).toBe(2)
      const applied = fake.changeSets()[1]
      expect(applied.set).toEqual([{ replaces_revision: 2, value: expect.objectContaining({ capsule: bar.id,
        setting: T, scope: 'personal', person: ANN, value: wide, revision: 3 }) }])
      expect(applied.reset, 'her other layout value is reset, as before').toEqual([{ capsule: HELP, setting: ORDER, scope: 'personal', person: ANN, revision: 1 }])
      expect(applied.put, 'Wide isn\'t rewritten').toEqual([])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      expect(await appAlerts(page)).toEqual([])
      // Ann's bar put back again; holding Ctrl+Alt two notches reaches Wide (after CAS's Evening), and letting go applies it.
      fake.writeValue(mine(bar.id, bar.thickness, 4))
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(bar.thickness)
      await hold(page, [1, 1])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await letGo(page)
      await expect.poll(() => fake.changeSets().length).toBe(3)
      expect(fake.changeSets()[2].set).toEqual([{ replaces_revision: 4, value: expect.objectContaining({ capsule: bar.id,
        setting: T, scope: 'personal', person: ANN, value: wide, revision: 5 }) }])
      expect(fake.changeSets()[2].reset).toEqual([])
      expect(fake.changeSets()[2].put).toEqual([])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      expect(await appAlerts(page)).toEqual([])
      expect(source.image.capsules[layout.id].declaration.layout.entries, 'the saved layout stays as it was').toEqual(layout.layout.entries)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
