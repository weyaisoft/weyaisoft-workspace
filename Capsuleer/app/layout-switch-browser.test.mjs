// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0040 TST-0025
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2618: in the built app against a fake store that replies in the real host's shape, at 1440 px, a real
// keyboard holds Ctrl+Alt while a real mouse wheel turns over the page (keymaps.default's switch_layout). Ann's layouts
// are CAS's Evening and Wide, a layout of her own CAS bar's thickness; two steps reach Wide. Each step draws its layout
// with a caption on the app root and writes nothing; letting go applies the chosen layout in one change set, which a
// reload keeps. Escape while held cancels, a refused apply leaves the bar as it was with the reason on the app, and under
// the layout lock, or with no layouts, the held keys change nothing and the caption says why.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'

const outDir = tempFolder('layout-switch')
let server, browser, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  // Issue #659: CAS starts with the shell's layout lock on, which takes the bars' grips away; these tests drive the
  // grips, so their copy starts unlocked, as layout-lock-browser.test.mjs's unlocked case does.
  cas.capsules['cas.shell'].settings['layout.locked'].layers.own.value = false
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
const SWITCHING = name => `Layout: ${name}. Let go to apply it, or press Escape.`
// Goal 12: the app root's layout-switch machine state, as window.capsuleMachines() reports it (none before its first event).
const layoutState = page => page.evaluate(id => window.capsuleMachines?.()[id]?.layout ?? null, ROOT)
// A layout of Ann's in the image, compiled as CAS's own (Ann's Evening) is.
function withLayout(image, id, name, entries) {
  const capsule = structuredClone(image.capsules['layouts.ann.evening'])
  Object.assign(capsule.declaration, { id, layout: { name, entries } })
  capsule.source = { capsule: id, path: '' }
  image.capsules[id] = capsule
  return image
}
const mine = (capsule, setting, value, revision = 1) => stored(capsule, setting, 'personal', value, { person: ANN, changed_by: ANN, revision })

async function open(width, source) {
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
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
const caption = page => page.locator(`[data-capsule-id="${ROOT}"] > [data-layout-caption]`).evaluateAll(found => found.map(c => c.textContent))
const appAlerts = page => page.locator(`[data-capsule-id="${ROOT}"] > [role="alert"]`).allTextContents()
// Where the caption is drawn: whether its box is inside the viewport, whether it is what the page shows at its centre,
// and the other visible text whose boxes meet it.
const placing = page => page.locator(`[data-capsule-id="${ROOT}"] > [data-layout-caption]`).evaluate(caption => {
  const box = caption.getBoundingClientRect(), overlaps = []
  const meets = rect => rect.width > 0 && rect.height > 0 && rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!node.textContent.trim() || !parent || caption.contains(parent) || parent.closest('script, style')) continue
    const style = getComputedStyle(parent)
    if (style.display === 'none' || style.visibility !== 'visible') continue
    const range = document.createRange()
    range.selectNodeContents(node)
    if ([...range.getClientRects()].some(meets)) overlaps.push(node.textContent.trim())
  }
  return { inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    shown: caption.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), overlaps }
})
async function clear(page, words) {
  const { inside, shown, overlaps } = await placing(page)
  expect(overlaps, `${words}: other text under the caption`).toEqual([])
  expect(inside, `${words}: inside the viewport`).toBe(true)
  expect(shown, `${words}: nothing drawn over the caption`).toBe(true)
}
// Holds Ctrl+Alt with the pointer over the page's main area and turns the wheel a notch per entry (down is forward).
async function hold(page, notches) {
  const main = page.locator(`[data-capsule-id="${ROOT}"] .frame-main`).first(), box = await main.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height - 4, 40))
  await page.keyboard.down('Control'); await page.keyboard.down('Alt')
  for (const notch of notches) await page.mouse.wheel(0, notch * 100)
}
const letGo = async page => { await page.keyboard.up('Alt'); await page.keyboard.up('Control') }
// Ann's own thickness, and her Wide layout, which holds the bar 60 px thicker.
async function seeded(width, extra = {}) {
  const source = { image: structuredClone(cas), values: [], ...extra }
  const opened = await open(width, source)
  const bar = await target(opened.page), wide = bar.thickness + 60
  withLayout(source.image, 'layouts.wide', 'Wide', [{ capsule: bar.id, setting: T, value: wide }])
  opened.fake.writeValue(mine(bar.id, T, bar.thickness))
  await opened.load()
  await expect.poll(() => thickness(opened.page, bar)).toBe(bar.thickness)
  return { ...opened, source, bar, wide }
}

for (const width of [1440]) {
  test(`at ${width} px holding Ctrl+Alt steps with a preview, writes nothing, and letting go applies the layout`, async () => {
    const { page, fake, errors, load, bar, wide } = await seeded(width)
    try {
      const before = fake.changeSets().length
      await hold(page, [1])
      await expect.poll(() => caption(page)).toEqual([SWITCHING('Evening')])
      await page.mouse.wheel(0, 100)
      await expect.poll(() => caption(page)).toEqual([SWITCHING('Wide')])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      expect(await layoutState(page), 'the hold runs on the app root\'s machine').toBe('choosing')
      // A step back goes to Evening, and forward again to Wide; the ring wraps past the end to Ann's own.
      await page.mouse.wheel(0, -100)
      await expect.poll(() => caption(page)).toEqual([SWITCHING('Evening')])
      await page.mouse.wheel(0, 100)
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      expect(fake.changeSets(), 'a held preview writes nothing').toHaveLength(before)
      await letGo(page)
      await expect.poll(() => fake.changeSets().length).toBe(before + 1)
      expect(await layoutState(page), 'letting go applied, which settled the machine').toBe('settled')
      expect(fake.changeSets().at(-1).set).toEqual([{ replaces_revision: 1, value: expect.objectContaining({ capsule: bar.id,
        setting: T, scope: 'personal', person: ANN, value: wide, revision: 2 }) }])
      await expect.poll(() => caption(page)).toEqual([])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await load()
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      expect(await appAlerts(page)).toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px Escape while held, or stepping back to the start, cancels with nothing written`, async () => {
    const { page, fake, bar, wide } = await seeded(width)
    try {
      const before = fake.changeSets().length
      // With focus on the bar, which each preview draws anew, the hold still counts every step.
      await page.locator(`[data-capsule-id="${bar.id}"]`).first().focus()
      await hold(page, [1, 1])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await expect.poll(() => caption(page)).toEqual([SWITCHING('Wide')])
      expect(await layoutState(page)).toBe('choosing')
      await page.keyboard.press('Escape')
      await expect.poll(() => caption(page)).toEqual([])
      await expect.poll(() => thickness(page, bar)).toBe(bar.thickness)
      expect(await layoutState(page), 'Escape cancelled on the machine').toBe('settled')
      await letGo(page)
      await hold(page, [1, 1, -1, -1])
      await expect.poll(() => caption(page)).toEqual(['Your own layout. Let go to keep it.'])
      expect(await layoutState(page)).toBe('choosing')
      await letGo(page)
      await expect.poll(() => caption(page)).toEqual([])
      // With nothing to apply the machine refuses the apply, and the let-go cancels it instead.
      expect(await layoutState(page), 'a let-go with nothing to apply cancels').toBe('settled')
      await page.waitForTimeout(300)
      expect(fake.changeSets(), 'nothing is written').toHaveLength(before)
      expect(await thickness(page, bar)).toBe(bar.thickness)
    } finally { await page.close() }
  })

  test(`at ${width} px a refused apply on letting go leaves the bar as it was and shows the reason on the app`, async () => {
    const { page, source, bar, wide } = await seeded(width)
    try {
      source.reply = { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ message: 'the bar is busy' }] }) } }
      await hold(page, [1, 1])
      await expect.poll(() => thickness(page, bar)).toBe(wide)
      await letGo(page)
      await expect.poll(async () => (await appAlerts(page)).join()).toContain('The layout Wide was not applied, so the shell keeps the layout it had.')
      expect((await appAlerts(page)).join()).toContain('The store refused the change: the bar is busy.')
      expect(await thickness(page, bar)).toBe(bar.thickness)
      expect(source.values.map(v => [v.capsule, v.setting, v.value]), 'the store keeps what it had').toEqual([[bar.id, T, bar.thickness]])
    } finally { await page.close() }
  })

  test(`at ${width} px under the layout lock the held keys change nothing and the caption gives the lock's reason`, async () => {
    const { page, fake, load, bar } = await seeded(width)
    try {
      fake.writeValue(mine('cas.shell', 'layout.locked', true))
      await load(false)
      const before = fake.changeSets().length
      await hold(page, [1, 1])
      await expect.poll(() => caption(page)).toEqual(['The layout is locked'])
      expect(await thickness(page, bar)).toBe(bar.thickness)
      await letGo(page)
      await expect.poll(() => caption(page)).toEqual([])
      await page.waitForTimeout(300)
      expect(fake.changeSets()).toHaveLength(before)
      expect(await thickness(page, bar)).toBe(bar.thickness)
    } finally { await page.close() }
  })

  test(`at ${width} px with no saved layouts the held keys change nothing and the caption says so`, async () => {
    const image = structuredClone(cas)
    delete image.capsules['layouts.ann.evening']
    const { page, fake } = await open(width, { image, values: [] })
    try {
      const bar = await target(page)
      await hold(page, [1])
      await expect.poll(() => caption(page)).toEqual(['You have no saved layouts. Save one from a capsule\'s menu, under Layouts.'])
      await letGo(page)
      await expect.poll(() => caption(page)).toEqual([])
      await page.waitForTimeout(300)
      expect(fake.changeSets()).toEqual([])
      expect(await thickness(page, bar)).toBe(bar.thickness)
    } finally { await page.close() }
  })
}

// Sign-off of round 1: a caption fixed at the foot of the page lay over the bottom bar's title and the live store's note.
// While the keys are held, each caption is inside the viewport, nothing is drawn over it, and its box meets
// no other visible text, the live store's note included (the fake store has no live socket, so the note is up).
for (const width of [1440]) {
  test(`at ${width} px the held caption stays in view and meets no other text`, async () => {
    const { page, fake } = await seeded(width)
    try {
      await page.locator('.live-status').waitFor()
      const before = fake.changeSets().length
      await hold(page, [1])
      for (const [notch, words] of [[0, SWITCHING('Evening')], [1, SWITCHING('Wide')], [1, 'Your own layout. Let go to keep it.']]) {
        if (notch) await page.mouse.wheel(0, notch * 100)
        await expect.poll(() => caption(page)).toEqual([words])
        await clear(page, words)
      }
      await letGo(page)
      await expect.poll(() => caption(page)).toEqual([])
      expect(fake.changeSets()).toHaveLength(before)
    } finally { await page.close() }
  })

  test(`at ${width} px the longest caption, with no saved layouts, stays in view and meets no other text`, async () => {
    const image = structuredClone(cas)
    delete image.capsules['layouts.ann.evening']
    const { page } = await open(width, { image, values: [] })
    try {
      await page.locator('.live-status').waitFor()
      await hold(page, [1])
      await expect.poll(() => caption(page)).toEqual(['You have no saved layouts. Save one from a capsule\'s menu, under Layouts.'])
      await clear(page, 'no layouts')
      await letGo(page)
    } finally { await page.close() }
  })
}
