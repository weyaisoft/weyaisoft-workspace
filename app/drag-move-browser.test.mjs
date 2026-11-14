// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0040 TST-0025
// @vitest-environment node
// trace: REQ-0032 TST-0016
// Ticket 2123 spec, in the built app with CAS's emitted image and a fake store. At 1440 and 375 px a real mouse
// drags a header capsule (cas.header.help) by its grip: while the pointer is held every host place its Place-in list
// offers is outlined dashed and the one under the pointer solid, nothing is saved and the capsule stays in the
// header; the release saves placement.target as the person's value, the capsule draws in the Home page's main host
// without a reload with the keyboard still on it, and a reload draws it there from the store.
// The contract is in src/drag-move.test.tsx's header (the outline is [data-drop-target="at/host"], marked
// data-drop-over under the pointer; the grip is in the capsule's own markup, named by cas.app.move, tabIndex -1).
// Expected red on the base commit: only a floating capsule draws a grip, so there is no grip to drag.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { placesFor } from './src/place-in'
import { PROFILE, STORE, fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const DRAGGED = 'cas.header.help', TARGET = 'cas.pages.home/main'
// Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
// them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
const cas = structuredClone(unlocked)
const outDir = tempFolder('drag-move')
let server, browser, origin
beforeAll(async () => {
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

// The app against the fake store (as place-in-browser.test.mjs routes it), at a given width.
async function open(width, fake) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator(`[data-capsule-id="${DRAGGED}"]`).waitFor()
  return { page, errors }
}
// The capsule whose host draws id: its nearest enclosing capsule.
const holder = (page, id = DRAGGED) => page.locator(`[data-capsule-id="${id}"]`).evaluate(element =>
  element.parentElement?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? null)
// What an outline draws itself with: the shape, not its colour.
const shape = element => {
  const style = getComputedStyle(element)
  return style.outlineStyle && style.outlineStyle !== 'none' ? style.outlineStyle : style.borderStyle
}
// Goal 12: the capsule's drag machine state, as window.capsuleMachines() reports it (none before its first event).
const dragState = (page, id = DRAGGED) => page.evaluate(id => window.capsuleMachines?.()[id]?.drag ?? null, id)

for (const width of [1440, 375]) test(`D4 at ${width}px, a real mouse drags a header capsule into the Home page's main host, and a reload keeps it`, async () => {
  const fake = fakeStore({ image: cas, values: [] })
  let { page, errors } = await open(width, fake)
  try {
    expect(await holder(page), 'the capsule starts docked in the header').toBe('cas.header')
    const name = cas.text['en-GB']['cas.app.move']?.text
    expect(name, 'CAS has the grip\'s word').toBeTruthy()
    const capsule = page.locator(`[data-capsule-id="${DRAGGED}"]`)
    const own = await capsule.getByRole('button', { name }).evaluateAll((found, id) => found.filter(b =>
      b.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') === id).length, DRAGGED)
    expect(own, 'one grip in the capsule\'s own markup').toBe(1)
    const grip = capsule.getByRole('button', { name }).first()
    expect(await grip.getAttribute('tabindex'), 'the docked grip is not a keyboard stop').toBe('-1')
    // The hosts Place-in offers, from what this app draws.
    const drawn = await page.evaluate(() => [...document.querySelectorAll('[data-capsule-id]')]
      .map(element => element.getAttribute('data-capsule-id')))
    const places = placesFor(cas, DRAGGED, 'en-GB', new Set(drawn)) ?? []
    const hosts = places.map(place => place.target).filter(target => target.includes('/')).sort()
    expect(hosts).toContain(TARGET)
    // QA round 1: every header capsule that draws a grip keeps it inside the capsule's own box, and at desktop width
    // clear of the tab's edge and its 3 px focus ring, beside the label rather than across the tab's corner.
    const header = await page.evaluate(() => [...document.querySelectorAll('[data-capsule-id^="cas.header."]')]
      .filter(child => child.querySelector(':scope > [data-docked-grip]'))
      .map(child => {
        const tab = child.getBoundingClientRect(), held = child.querySelector(':scope > [data-docked-grip]').getBoundingClientRect()
        return { id: child.getAttribute('data-capsule-id'),
          inside: held.left >= tab.left && held.top >= tab.top && held.right <= tab.right && held.bottom <= tab.bottom,
          edge: Math.min(held.left - tab.left, held.top - tab.top, tab.right - held.right, tab.bottom - held.bottom) }
      }))
    expect(header.map(one => one.id), 'the header capsules that draw a grip').toEqual(expect.arrayContaining([DRAGGED]))
    for (const one of header) expect(one.inside, `${one.id}'s grip lies inside its tab`).toBe(true)
    if (width === 1440) for (const one of header)
      expect(one.edge, `${one.id}'s grip clears the tab edge and focus ring`).toBeGreaterThanOrEqual(4)
    const start = await grip.boundingBox()
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    const target = page.locator(`[data-drop-target="${TARGET}"]`)
    await target.waitFor({ state: 'attached' })
    const box = await target.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 })
    // Every allowed host is outlined dashed, the one under the pointer solid; the page host the outline covers.
    const outlines = await page.evaluate(() => [...document.querySelectorAll('[data-drop-target]')].map(element => {
      const style = getComputedStyle(element)
      return { target: element.getAttribute('data-drop-target'),
        shape: style.outlineStyle && style.outlineStyle !== 'none' ? style.outlineStyle : style.borderStyle,
        over: element.hasAttribute('data-drop-over') }
    }))
    expect(outlines.map(o => o.target).sort(), 'one outline per host place, and no Home or Float').toEqual(hosts)
    expect(outlines.filter(o => o.over).map(o => o.target), 'the host under the pointer').toEqual([TARGET])
    expect(await dragState(page), 'the drag runs on the capsule\'s machine').toBe('dragging')
    for (const outline of outlines) expect(outline.shape, `${outline.target} is outlined`).toBe(outline.over ? 'solid' : 'dashed')
    const host = await page.locator('[data-capsule-id="cas.pages.home"]').boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(host.x - 2); expect(box.width).toBeGreaterThan(20)
    expect(box.x + box.width).toBeLessThanOrEqual(host.x + host.width + 2)
    expect(fake.changeSets(), 'nothing is saved while the pointer is held').toEqual([])
    expect(await holder(page), 'the drawn place waits for the release').toBe('cas.header')
    if (process.env.CAPSULEER_CAPTURE === '1') await page.screenshot({ path: join('..', 'temp', `capsuleer-drag-${width}-held.png`) })
    await page.mouse.up()
    await expect.poll(() => holder(page)).toBe('cas.pages.home')
    expect(await dragState(page), 'letting go over a place took the machine back to resting').toBe('resting')
    expect(await page.locator('[data-drop-target]').count(), 'the outlines go on release').toBe(0)
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-capsule-id="cas.header.help"]')),
      'the keyboard stays with the capsule').toBe(true)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    const sets = fake.changeSets().map(change => change.set.map(entry =>
      [entry.value.capsule, entry.value.setting, entry.value.scope, entry.value.value]))
    expect(sets).toEqual([[['cas.header.help', 'placement.target', 'personal', TARGET]]])
    expect(errors).toEqual([])
    if (process.env.CAPSULEER_CAPTURE === '1') await page.screenshot({ path: join('..', 'temp', `capsuleer-drag-${width}-dropped.png`) })
    await page.close()
    ;({ page, errors } = await open(width, fake))
    expect(await holder(page), 'a reload draws it from the stored target').toBe('cas.pages.home')
    expect(fake.changeSets(), 'the reload saves nothing').toHaveLength(1)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Goal 12 (decision drag_and_layout_machines): Escape while held, or letting go where no place is offered, takes the drag
// machine back to resting with nothing saved and the outlines gone; the capsule stays where it was.
test('D4 at 1440px, Escape or a let-go over no place ends the drag on its machine and saves nothing', async () => {
  const fake = fakeStore({ image: cas, values: [] })
  const { page, errors } = await open(1440, fake)
  try {
    const name = cas.text['en-GB']['cas.app.move'].text
    const grip = page.locator(`[data-capsule-id="${DRAGGED}"]`).getByRole('button', { name }).first()
    const start = await grip.boundingBox()
    const target = page.locator(`[data-drop-target="${TARGET}"]`)
    // Escape while held.
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await target.waitFor({ state: 'attached' })
    const box = await target.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
    expect(await dragState(page)).toBe('dragging')
    await page.keyboard.press('Escape')
    await expect.poll(() => dragState(page)).toBe('resting')
    expect(await page.locator('[data-drop-target]').count(), 'Escape clears the outlines').toBe(0)
    await page.mouse.up()
    // A let-go back where it started, over no offered place.
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await target.waitFor({ state: 'attached' })
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2, { steps: 4 })
    expect(await page.locator('[data-drop-over]').count(), 'no place is under the pointer').toBe(0)
    await page.mouse.up()
    await expect.poll(() => dragState(page)).toBe('resting')
    expect(await page.locator('[data-drop-target]').count()).toBe(0)
    expect(await holder(page), 'the capsule stays docked in the header').toBe('cas.header')
    expect(fake.changeSets(), 'nothing is saved').toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
})
