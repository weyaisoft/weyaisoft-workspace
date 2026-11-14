// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0032 IMP-0018 TST-0016
// @vitest-environment node
// Ticket 1901 spec, in the built app with CAS's floating fixture (packages/cas/frame/floating.json, cas.floating).
// Dragging the move grip moves the capsule live and keeps it in the viewport; at 375 px a drag down and away leaves
// the Home text uncovered. The grip has a visible focus ring and steps by arrow keys. With a store, pointer up saves
// float_x and float_y once, as the drawn position relative to the content origin, and a reload draws it there.
// Expected red on the base commit: no grip named from cas.app.move exists in cas.floating's markup.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const FLOAT = 'cas.floating', TEXT = 'cas.pages.home.text', MOVE = 'cas.app.move', ANN = 'ann'
const outDir = tempFolder('float-move-browser')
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
const height = width => width === 375 ? 812 : 900
// The app with CAS (or a changed copy): from a static image, or from a fake store when `values` is given.
async function open(width, { image = cas, values, fake } = {}) {
  const page = await browser.newPage({ viewport: { width, height: height(width) } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  if (values || fake) {
    fake ??= fakeStore({ image, values })
    await page.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
        { method: request.method(), headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
    })
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${ANN}`)
  } else {
    await page.route(`${origin}/__move__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__move__.json`)
  }
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator(`[data-capsule-id="${FLOAT}"]`).waitFor()
  const alerts = await page.locator('[role="alert"]').allTextContents()
  expect(alerts, alerts.join('\n')).toEqual([])
  return { page, errors, fake }
}
const capsule = (page, id = FLOAT) => page.locator(`[data-capsule-id="${id}"]`)
// The grip is a button in cas.floating's own markup, named from the cas.app.move text.
async function grip(page) {
  const name = cas.text['en-GB'][MOVE]?.text
  expect(name, `${MOVE} is in CAS's text`).toBeTruthy()
  const buttons = capsule(page).getByRole('button', { name })
  const own = await buttons.evaluateAll((found, id) =>
    found.map((b, i) => b.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') === id ? i : -1).filter(i => i >= 0), FLOAT)
  expect(own, 'one grip in the capsule\'s own markup').toHaveLength(1)
  return buttons.nth(own[0])
}
const box = locator => locator.boundingBox()
const inside = (b, width) => {
  expect(b).not.toBeNull()
  expect(b.x).toBeGreaterThanOrEqual(-0.5); expect(b.y).toBeGreaterThanOrEqual(-0.5)
  expect(b.x + b.width).toBeLessThanOrEqual(width + 0.5); expect(b.y + b.height).toBeLessThanOrEqual(height(width) + 0.5)
}
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
// Press on the grip's centre, move by (dx, dy) in steps, and release unless `release` is false.
async function drag(page, handle, dx, dy, release = true) {
  const start = await box(handle), x = start.x + start.width / 2, y = start.y + start.height / 2
  await page.mouse.move(x, y); await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  if (release) await page.mouse.up()
}
// The content origin stacking.tsx measures from: the app root's host, or its docked main area.
const contentOrigin = page => page.evaluate(() => {
  const host = document.querySelector('[data-capsule-id="cas.app"] > .host-contents')
  const area = host?.querySelector(':scope:not(.frame-undocked) > .frame-main') ?? host
  const r = area.getBoundingClientRect(); return { x: r.left, y: r.top }
})

for (const width of [1440, 375]) {
  test(`Done 1 and 6: dragging the grip moves cas.floating live and keeps it in the viewport at ${width}px`, async () => {
    const { page, errors } = await open(width)
    try {
      const handle = await grip(page), before = await box(capsule(page))
      const dx = width === 375 ? -40 : 300, dy = 120
      await drag(page, handle, dx, dy, false)
      const during = await box(capsule(page))
      expect(during.x - before.x, 'it follows the pointer before the drop').toBeCloseTo(dx, 0)
      expect(during.y - before.y).toBeCloseTo(dy, 0)
      await page.mouse.up()
      const dropped = await box(capsule(page))
      expect(dropped).toEqual(during)
      inside(dropped, width)
      for (const [x, y] of [[5000, 5000], [-5000, -5000], [5000, -5000]]) {
        await drag(page, await grip(page), x, y)
        inside(await box(capsule(page)), width)
      }
      expect(await page.locator('[role="alert"]').count()).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

test('Done 6: at 375 px a drag down and away leaves the Home text uncovered and the capsule in the viewport', async () => {
  const { page } = await open(375)
  try {
    await drag(page, await grip(page), 0, 5000)
    const moved = await box(capsule(page)), text = await box(capsule(page, TEXT))
    inside(moved, 375)
    expect(moved.y + moved.height, 'it reaches the bottom edge').toBeCloseTo(812, 0)
    expect(overlap(moved, text), `capsule ${JSON.stringify(moved)} covers the Home text ${JSON.stringify(text)}`).toBe(0)
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-capsule-id="cas.pages.home.text"]'),
      { x: text.x + text.width / 2, y: text.y + Math.min(text.height / 2, 20) })).toBe(true)
  } finally { await page.close() }
})

test('Done 2: the grip shows a visible focus ring and arrow keys step 10 px, Shift+arrow 50 px', async () => {
  const { page } = await open(1440)
  try {
    const handle = await grip(page)
    const ring = () => handle.evaluate(e => { const s = getComputedStyle(e)
      return { outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0, shadow: s.boxShadow !== 'none' } })
    const resting = await ring()
    await handle.focus()
    expect(await handle.evaluate(e => e === document.activeElement && e.matches(':focus-visible'))).toBe(true)
    const focused = await ring()
    expect(focused.outline || focused.shadow, 'a focus ring is drawn').toBe(true)
    expect(focused, 'the ring appears with focus').not.toEqual(resting)
    const before = await box(capsule(page))
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowDown')
    const after = await box(capsule(page))
    expect([after.x - before.x, after.y - before.y]).toEqual([10, 50])
    expect(await handle.evaluate(e => e === document.activeElement)).toBe(true)
  } finally { await page.close() }
})

test('Done 1: with placement.moves "nowhere" there is no grip and dragging the capsule moves nothing', async () => {
  const image = structuredClone(cas)
  setFixed(image.capsules[FLOAT], 'placement.moves', 'nowhere')
  const { page } = await open(1440, { image })
  try {
    const name = cas.text['en-GB'][MOVE]?.text ?? 'Move'
    expect(await capsule(page).getByRole('button', { name }).count()).toBe(0)
    const before = await box(capsule(page))
    await drag(page, capsule(page), 200, 100)
    expect(await box(capsule(page))).toEqual(before)
  } finally { await page.close() }
})

test('Done 3 and 5: pointer up saves the drawn position once, relative to the content origin, and a reload draws it there', async () => {
  const fake = fakeStore({ image: cas, values: [stored(FLOAT, 'placement.float_x', 'personal', 200, { person: ANN, changed_by: ANN, revision: 2 })] })
  const { page } = await open(1440, { fake })
  try {
    await drag(page, await grip(page), 150, 90, false)
    await page.waitForTimeout(700)
    expect(fake.changeSets(), 'nothing is saved while the pointer is down').toEqual([])
    await page.mouse.up()
    await expect.poll(() => fake.changeSets().length).toBe(1)
    const dropped = await box(capsule(page)), at = await contentOrigin(page)
    const set = Object.fromEntries(fake.changeSets()[0].set.map(e => [e.value.setting, e]))
    expect(set['placement.float_x'].value.value).toBeCloseTo(dropped.x - at.x, 0)
    expect(set['placement.float_y'].value.value).toBeCloseTo(dropped.y - at.y, 0)
    expect([set['placement.float_x'].replaces_revision, set['placement.float_y'].replaces_revision]).toEqual([2, null])
    await page.waitForTimeout(800)
    expect(fake.changeSets()).toHaveLength(1)
    await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await capsule(page).waitFor()
    const reloaded = await box(capsule(page))
    expect([reloaded.x, reloaded.y]).toEqual([dropped.x, dropped.y])
    expect(await page.locator('[role="alert"]').count()).toBe(0)
  } finally { await page.close() }
})

// Implement round 2 (review task 1921, finding 2), with a real pointer: an arrow key, then a drag held past the
// keyboard delay, saves nothing until the release, then once, where the drag ended.
test('Edge: a drag started during the keyboard delay saves nothing while held, then once on release', async () => {
  const fake = fakeStore({ image: cas, values: [] })
  const { page } = await open(1440, { fake })
  try {
    const handle = await grip(page)
    await handle.focus()
    await page.keyboard.press('ArrowRight')
    await drag(page, handle, 120, 80, false)
    await page.waitForTimeout(900)
    expect(fake.changeSets(), 'no save while the pointer is held').toEqual([])
    await page.mouse.up()
    await expect.poll(() => fake.changeSets().length).toBe(1)
    const dropped = await box(capsule(page)), at = await contentOrigin(page)
    const set = Object.fromEntries(fake.changeSets()[0].set.map(e => [e.value.setting, e.value.value]))
    expect(set['placement.float_x']).toBeCloseTo(dropped.x - at.x, 0)
    expect(set['placement.float_y']).toBeCloseTo(dropped.y - at.y, 0)
    await page.waitForTimeout(800)
    expect(fake.changeSets()).toHaveLength(1)
  } finally { await page.close() }
})

// Implement round 3 (review task 1932), with a real pointer: press the grip and hold it still, press an arrow key,
// then release. Nothing is saved while held; the release saves the key's move once.
test('Gesture: an arrow key with the pointer held still is saved once on release', async () => {
  const fake = fakeStore({ image: cas, values: [] })
  const { page } = await open(1440, { fake })
  try {
    const handle = await grip(page), before = await box(capsule(page)), b = await box(handle)
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.keyboard.press('ArrowDown')
    const moved = await box(capsule(page))
    expect([moved.x - before.x, moved.y - before.y]).toEqual([0, 10])
    await page.waitForTimeout(900)
    expect(fake.changeSets(), 'no save while the pointer is held').toEqual([])
    await page.mouse.up()
    await expect.poll(() => fake.changeSets().length).toBe(1)
    const at = await contentOrigin(page)
    const set = Object.fromEntries(fake.changeSets()[0].set.map(e => [e.value.setting, e.value.value]))
    expect([set['placement.float_x'], set['placement.float_y']]).toEqual([Math.round(moved.x - at.x), Math.round(moved.y - at.y)])
    await page.waitForTimeout(800)
    expect(fake.changeSets()).toHaveLength(1)
  } finally { await page.close() }
})

// Ticket 2445 (TST-0016, "Escape cancels a drag, returning the capsule"): with a real mouse, Escape pressed while the grip
// is held puts the floating capsule back at its starting box; the release then saves nothing, and focus stays where it was.
for (const width of [1440, 375]) {
  test(`Escape during a pointer drag of cas.floating puts it back, saves nothing and keeps focus, at ${width}px`, async () => {
    const fake = fakeStore({ image: cas, values: [] })
    const { page, errors } = await open(width, { fake })
    try {
      const handle = await grip(page), before = await box(capsule(page))
      const dx = width === 375 ? -40 : 300, dy = 120
      await drag(page, handle, dx, dy, false)
      const held = await box(capsule(page))
      expect(held.x - before.x, 'the capsule follows the pointer while it is held').toBeCloseTo(dx, 0)
      const focus = () => page.evaluate(() => { const e = document.activeElement
        return [e?.tagName, e?.getAttribute('aria-label') ?? e?.textContent?.slice(0, 40) ?? '', e?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? ''] })
      const focused = await focus()
      await page.keyboard.press('Escape')
      await expect.poll(() => box(capsule(page))).toEqual(before)
      await page.mouse.move(held.x + 20, held.y + 20, { steps: 3 })
      expect(await box(capsule(page)), 'a cancelled drag no longer follows the pointer').toEqual(before)
      await page.mouse.up()
      await page.waitForTimeout(900)
      expect(await box(capsule(page))).toEqual(before)
      expect(fake.changeSets(), 'releasing after Escape saves nothing').toEqual([])
      expect(await focus(), 'focus stays where it was').toEqual(focused)
      expect(await page.locator('[role="alert"]').count()).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
