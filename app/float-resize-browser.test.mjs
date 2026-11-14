// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2154 spec: fixtures are built in memory, never emitted. Expected red: no resize button and no layout.height.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { STORE, fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const ID = 'cas.floating', DOCKED = 'cas.pages.home.text', NAME = 'Resize fixture', W = 'layout.width', H = 'layout.height'
const outDir = tempFolder('float-resize')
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
function fixture(long = false) {
  const image = structuredClone(cas), capsule = image.capsules[ID]
  for (const [key, value] of Object.entries({ 'placement.target': 'float', 'placement.moves': 'anywhere',
    'placement.float_x': 10, 'placement.float_y': 10, 'placement.float_width': 260,
    'layout.resize_x': true, 'layout.resizable': true, [W]: 260, [H]: 180,
    'layout.min_width': 160, 'layout.max_width': 700, 'layout.min_height': 100, 'layout.max_height': 600,
    'appearance.show_title': true, 'behaviour.foldable': false })) setFixed(capsule, key, value)
  image.text['en-GB']['cas.app.resize'] = { ...image.text['en-GB']['cas.app.move'], text: NAME }
  // A body-form capsule outside the header exercises the docked move grip's generic spacing rule.
  for (const [key, value] of Object.entries({ 'placement.target': 'home', 'placement.moves': 'anywhere',
    'placement.display': 'full', 'appearance.frameless': false })) setFixed(image.capsules[DOCKED], key, value)
  if (long) image.text['en-GB'][capsule.text.title_key].text = 'Scrollable floating content. '.repeat(200)
  return image
}
const capsule = page => page.locator(`[data-capsule-id="${ID}"]`)
// Review round 1: the smallest allowed height, where two 24 px grips in the same corner would cover each other.
function smallFixture() {
  const image = fixture(), capsule = image.capsules[ID]
  for (const [key, value] of Object.entries({ [W]: 280, [H]: 40, 'layout.min_width': 40, 'layout.min_height': 40,
    'layout.max_width': 700, 'layout.max_height': 600, 'placement.float_x': 10, 'placement.float_y': 10 }))
    setFixed(capsule, key, value)
  return image
}
async function open(width, long = false, given = fixture(long)) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } }), errors = []
  const fake = fakeStore({ image: given, values: [] })
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await capsule(page).waitFor()
  expect(await capsule(page).getAttribute('data-floating')).toBe('true')
  expect(await page.locator('[role="alert"]').allTextContents()).toEqual([])
  if (long) expect(await capsule(page).innerText()).toContain('Scrollable floating content.')
  return { page, fake, errors }
}
async function grip(page) {
  const buttons = capsule(page).getByRole('button', { name: NAME, exact: true })
  expect(await buttons.count(), 'the fixture has one resize button named from its text').toBe(1)
  return buttons
}
async function size(page, width, height) {
  await expect.poll(async () => {
    const b = await capsule(page).boundingBox()
    return [Math.round(b.width), Math.round(b.height)]
  }).toEqual([width, height])
}
async function inside(page, viewport) {
  const b = await capsule(page).boundingBox(), g = await (await grip(page)).boundingBox()
  expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0)
  expect(b.x + b.width).toBeLessThanOrEqual(viewport + 0.5)
  expect(b.y + b.height).toBeLessThanOrEqual((viewport === 375 ? 812 : 900) + 0.5)
  expect(g.x).toBeGreaterThanOrEqual(b.x); expect(g.y).toBeGreaterThanOrEqual(b.y)
  expect(g.x + g.width).toBeLessThanOrEqual(b.x + b.width + 0.5)
  expect(g.y + g.height).toBeLessThanOrEqual(b.y + b.height + 0.5)
  expect(b.x + b.width - g.x - g.width, 'grip near the right corner').toBeLessThanOrEqual(32)
  expect(b.y + b.height - g.y - g.height, 'grip near the bottom corner').toBeLessThanOrEqual(32)
}
async function focusClearance(page, id, name) {
  const body = page.locator(`[data-capsule-id="${id}"]`)
  expect(await body.getAttribute('data-form'), 'measure a body form, not a header tab').toBe('full')
  await body.focus()
  const ring = await body.evaluate(element => {
    const s = getComputedStyle(element)
    return { focused: element === document.activeElement, style: s.outlineStyle,
      width: parseFloat(s.outlineWidth), inset: Math.max(0, -parseFloat(s.outlineOffset)) }
  })
  expect(ring.focused).toBe(true); expect(ring.style).not.toBe('none'); expect(ring.width).toBeGreaterThan(0)
  const handle = body.getByRole('button', { name, exact: true })
  expect(await handle.count(), `${id} has its own ${name} grip`).toBe(1)
  const b = await body.boundingBox(), g = await handle.boundingBox()
  const edge = Math.min(g.x - b.x, g.y - b.y, b.x + b.width - g.x - g.width, b.y + b.height - g.y - g.height)
  expect(edge, `${id}'s ${name} grip stays inside its capsule`).toBeGreaterThanOrEqual(0)
  expect(edge - ring.inset, `${id}'s ${name} grip clears the focused capsule's outline by 4 px`).toBeGreaterThanOrEqual(4)
}
const sets = change => Object.fromEntries(change.set.map(e => [e.value.setting, e.value.value]))

for (const width of [1440, 375]) {
  test(`Harness: in-memory resize fixture loads from the store without errors at ${width}px`, async () => {
    const { page, fake, errors } = await open(width)
    try {
      expect(fake.changeSets()).toEqual([]); expect(errors).toEqual([])
      await page.screenshot({ path: join(outDir, `capsuleer-resize-${width}-base.png`) })
    } finally { await page.close() }
  }, 250000)

  // Lead addition: measure the existing move grip separately, so a missing Resize button cannot mask its regression.
  for (const id of [ID, DOCKED]) test(`Lead addition: focused ${id} move grip clears the focus ring at ${width}px`, async () => {
    const { page, fake, errors } = await open(width)
    try {
      await focusClearance(page, id, cas.text['en-GB']['cas.app.move'].text)
      expect(fake.changeSets()).toEqual([]); expect(errors).toEqual([])
      await page.screenshot({ path: join(outDir, `capsuleer-resize-${width}-${id}-focus.png`) })
    } finally { await page.close() }
  }, 250000)

  test(`Lead addition: focused floating resize grip clears the focus ring at ${width}px`, async () => {
    const { page } = await open(width)
    try { await focusClearance(page, ID, NAME) } finally { await page.close() }
  }, 250000)

  test(`Done 1-4: real mouse and keyboard resize, grip containment and reload persistence at ${width}px`, async () => {
    const { page, fake, errors } = await open(width)
    try {
      const handle = await grip(page)
      await size(page, 260, 180); await inside(page, width)
      const b = await handle.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2
      await page.mouse.move(x, y); await page.mouse.down()
      await page.mouse.move(x + 40, y + 30, { steps: 8 })
      await size(page, 300, 210); await inside(page, width)
      await page.waitForTimeout(700)
      expect(fake.changeSets(), 'nothing saved while held').toEqual([])
      await page.mouse.up()
      await expect.poll(() => fake.changeSets().length).toBe(1)
      expect(sets(fake.changeSets()[0])).toEqual({ [W]: 300, [H]: 210 })
      for (const entry of fake.changeSets()[0].set) expect(entry.value).toMatchObject({ capsule: ID, scope: 'personal', person: 'ann' })
      await (await grip(page)).focus()
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowUp')
      await size(page, 310, 160)
      await expect.poll(() => fake.changeSets().length).toBe(2)
      expect(sets(fake.changeSets()[1])).toEqual({ [W]: 310, [H]: 160 })
      expect(await (await grip(page)).evaluate(e => e === document.activeElement)).toBe(true)
      await inside(page, width)
      await page.screenshot({ path: join(outDir, `capsuleer-resize-${width}-saved.png`) })
      await page.reload(); await capsule(page).waitFor()
      await size(page, 310, 160); await inside(page, width)
      expect(fake.changeSets()).toHaveLength(2)
      expect(await page.locator('[role="alert"]').allTextContents()).toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  }, 250000)

  test(`Done 1: overflowing content scrolls inside the sized capsule at ${width}px`, async () => {
    const { page, fake, errors } = await open(width, true)
    try {
      await size(page, 260, 180)
      const scrolled = await capsule(page).evaluate(element => {
        const scroller = [element, ...element.querySelectorAll('*')].find(node => {
          const s = getComputedStyle(node)
          return /auto|scroll/.test(s.overflowY) && node.scrollHeight > node.clientHeight
        })
        if (!scroller) return false
        scroller.scrollTop = 80
        return scroller.scrollTop > 0
      })
      expect(scrolled, 'the overflowing content has a working internal scroll area').toBe(true)
      await inside(page, width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect(fake.changeSets(), 'displaying and scrolling never writes clamped values').toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  }, 250000)

  // Review round 1: at the smallest allowed height both grips used to draw in the same corner, so Resize covered Move
  // and dragging Move resized the capsule and saved dimensions instead of moving it.
  test(`Review round 1: both grips stay reachable at the smallest height, and each keeps its own gesture at ${width}px`, async () => {
    const { page, fake, errors } = await open(width, false, smallFixture())
    try {
      await size(page, 280, 40)
      const body = capsule(page), moveText = cas.text['en-GB']['cas.app.move'].text
      // Both grips clear the focused capsule's ring and stay inside it at this size, whatever their placement.
      await focusClearance(page, ID, moveText); await focusClearance(page, ID, NAME)
      const move = await body.getByRole('button', { name: moveText, exact: true }).boundingBox()
      const resize = await (await grip(page)).boundingBox()
      expect(move.x + move.width <= resize.x || resize.x + resize.width <= move.x ||
        move.y + move.height <= resize.y || resize.y + resize.height <= move.y,
      'the Move and Resize grips do not cover each other').toBe(true)
      // A drag from the Move grip moves the capsule and never resizes it.
      const start = await body.boundingBox()
      await page.mouse.move(move.x + move.width / 2, move.y + move.height / 2); await page.mouse.down()
      await page.mouse.move(move.x + move.width / 2 + 40, move.y + move.height / 2 + 60, { steps: 8 })
      await expect.poll(async () => {
        const b = await body.boundingBox()
        return [Math.round(b.x - start.x), Math.round(b.y - start.y)]
      }).toEqual([40, 60])
      await size(page, 280, 40)
      expect(fake.changeSets(), 'nothing is saved while the pointer is held').toEqual([])
      await page.mouse.up()
      await expect.poll(() => fake.changeSets().length).toBe(1)
      expect(sets(fake.changeSets()[0]), 'a Move drag saves the position, not a size')
        .toEqual({ 'placement.float_x': 50, 'placement.float_y': 70 })
      await size(page, 280, 40)
      // A drag from the Resize grip then changes only the height.
      const handle = await (await grip(page)).boundingBox()
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down()
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 + 20, { steps: 6 })
      await size(page, 280, 60)
      await page.mouse.up()
      await expect.poll(() => fake.changeSets().length).toBe(2)
      expect(sets(fake.changeSets()[1]), 'a Resize drag saves the size only').toEqual({ [H]: 60 })
      await page.screenshot({ path: join(outDir, `capsuleer-resize-${width}-small.png`) })
      expect(errors).toEqual([])
    } finally { await page.close() }
  }, 250000)
}
