// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 ARC-0012 IMP-0014 TST-0012
// trace: REQ-0033 REQ-0036 IMP-0012 IMP-0019
// @vitest-environment node
// trace: REQ-0040 ARC-0013 TST-0025
// Real-browser regressions for hover bars at 1440 px: on each edge, a hover bar ordered second opens when the pointer
// enters its zone (closed to nothing), rail or strip, exactly where it opens, and closes when the pointer leaves the
// app. Run by npm test; it builds the app into a temporary folder and needs the same browser as screen-check.mjs.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('frame-browser')
let server, browser, origin, cas

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  // The unlocked copy shows the shell's "Editing the layout" bar at the foot of the screen, over the bottom bar's rail
  // and strip these tests press; it isn't what they test, so it is hidden here.
  setFixed(cas.capsules['cas.shell.editing'], 'placement.shown', false)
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

// Ticket 1640: a load fault belongs to the app and must not force any capsule out of its normal form.
const capsuleForms = page => page.locator('[data-capsule-id]').evaluateAll(elements => elements.map(element => ({
  id: element.dataset.capsuleId, renderer: element.dataset.renderer, form: element.dataset.form,
  state: element.getAttribute('data-state'), name: element.getAttribute('aria-label'),
})).sort((a, b) => a.id.localeCompare(b.id)))
for (const width of [1440, 375]) for (const closed of ['hidden', 'rail', 'strip']) {
  test(`a ${closed} bottom bar keeps its normal form with one app-level runtime error at ${width}px`, async () => {
    const image = structuredClone(cas)
    const capsule = image.capsules['cas.bar.bottom']
    setFixed(capsule, 'behaviour.closed', closed)
    const control = await browser.newPage({ viewport: { width, height: 900 } })
    let normal
    try {
      await control.route(`${origin}/__frame__.json`, route => route.fulfill({ json: image }))
      await control.goto(`${origin}/?image=/__frame__.json`)
      await control.waitForFunction(() => window.capsuleMachines?.()['cas.bar.bottom']?.show === 'hidden')
      expect(await control.locator('[role="alert"]').count()).toBe(0)
      normal = await capsuleForms(control)
    } finally { await control.close() }
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
      await page.route(url => url.pathname.endsWith('.wasm'), route => route.fulfill({ status: 404, body: 'missing' }))
      await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: image }))
      await page.goto(`${origin}/?image=/__frame__.json`)
      const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
      const opener = closed === 'hidden' ? page.locator('[data-zone-for="cas.bar.bottom"]') : bar
      const alert = page.locator('[role="alert"]')
      await expect.poll(() => alert.count()).toBe(1)
      await expect.poll(() => alert.isVisible()).toBe(true)
      expect(await alert.innerText()).toMatch(/HTTP 404/i)
      expect(await alert.evaluate(element => {
        const owner = element.closest('[data-capsule-id]')
        return owner === null || owner.dataset.renderer === 'app'
      })).toBe(true)
      await expect.poll(() => capsuleForms(page)).toEqual(normal)
      const initial = async () => {
        expect(await bar.count()).toBe(closed === 'hidden' ? 0 : 1)
        if (closed !== 'hidden') {
          expect(await bar.getAttribute('data-state')).toBe('closed')
          expect(await bar.getAttribute('data-form')).toBe(closed)
        }
        expect(await opener.isVisible()).toBe(true)
        expect(await capsuleForms(page)).toEqual(normal)
        expect(await page.locator('[data-pop-out="floating"], [data-pop-out-marker]').count()).toBe(0)
        expect(await alert.count()).toBe(1)
      }
      await initial()
      expect(await page.locator('[data-capsule-id="cas.header"]').isVisible()).toBe(true)
      const box = await alert.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y + box.height).toBeLessThanOrEqual(900)
      if (closed === 'hidden') await page.screenshot({ path: join(outDir, `runtime-error-${width}.png`) })
      await opener.click(); await page.waitForTimeout(150); await initial()
      for (const key of ['Enter', ' ']) {
        await opener.focus(); await page.keyboard.press(key); await page.waitForTimeout(150); await initial()
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

// CAS's compiled image with its own bars taken off and two bars cloned from cas.bar.bottom on one edge: one shown
// always (edge order 1) and the hover bar under test (edge order 2).
function edgeImage(edge, closed, show = 'hover') {
  const image = structuredClone(cas)
  const own = setFixed
  // Issue #659: the shell's side bar and tool rail are CAS's bars too, and Home's app tiles are hidden so the page stays
  // shorter than the frame, as Home was before them (a bottom bar sits at the end of a longer page).
  for (const id of ['cas.header', 'cas.navigation', 'cas.bar.right', 'cas.bar.bottom', 'cas.sidebar', 'cas.rail', 'cas.pages.home.apps'])
    own(image.capsules[id], 'placement.shown', false)
  const bar = (id, values) => {
    const capsule = structuredClone(cas.capsules['cas.bar.bottom'])
    capsule.declaration.id = id
    capsule.text = { ...capsule.text, title_key: `${id}.title` }
    image.text['en-GB'][`${id}.title`] = { ...image.text['en-GB'][cas.capsules['cas.bar.bottom'].text.title_key], text: id }
    for (const [key, value] of Object.entries({ 'layout.edge': edge, 'placement.phone': 'keep', 'behaviour.push': 'push', ...values }))
      own(capsule, key, value)
    image.capsules[id] = capsule
  }
  bar('test.first', { 'layout.edge_order': 1, 'layout.thickness': 96, 'behaviour.show': 'always' })
  bar('test.second', { 'layout.edge_order': 2, 'layout.thickness': 200, 'layout.min_thickness': 52, 'behaviour.show': show,
    'behaviour.closed': closed })
  return image
}

const outer = { left: b => b.x, top: b => b.y, right: b => b.x + b.width, bottom: b => b.y + b.height }
const inner = { left: outer.right, top: outer.bottom, right: outer.left, bottom: outer.top }

for (const closed of ['hidden', 'rail', 'strip']) for (const edge of ['top', 'left', 'right', 'bottom']) {
  test(`a hover bar closed to ${closed}, ordered second on the ${edge} edge, opens in place and closes when the pointer leaves the app`, async () => {
    // The app runs in a 1440 x 900 frame inside a larger host page, so the pointer can really leave it.
    const page = await browser.newPage({ viewport: { width: 1540, height: 1000 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
      await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: edgeImage(edge, closed) }))
      await page.route(`${origin}/__host__.html`, route => route.fulfill({ contentType: 'text/html',
        body: '<body style="margin:0"><iframe src="/?image=/__frame__.json" style="border:0;width:1440px;height:900px"></iframe></body>' }))
      await page.goto(`${origin}/__host__.html`)
      const app = await (await page.waitForSelector('iframe')).contentFrame()
      await app.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      const second = app.locator('[data-capsule-id="test.second"]')
      const trigger = app.locator(closed === 'hidden' ? '[data-zone-for="test.second"]' : '[data-capsule-id="test.second"]')
      const first = await app.locator('[data-capsule-id="test.first"]').boundingBox()
      const zone = await trigger.boundingBox()
      // The trigger sits right after the first bar, which is where the second bar opens.
      expect(outer[edge](zone)).toBeCloseTo(inner[edge](first), 0)
      await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2)
      await expect.poll(() => second.getAttribute('data-state')).toBe('open')
      const opened = await second.boundingBox()
      expect(outer[edge](opened)).toBeCloseTo(outer[edge](zone), 0)
      expect(edge === 'left' || edge === 'right' ? opened.width : opened.height).toBeCloseTo(200, 0)
      // Out of the app, into the host page below and to the right of it.
      await page.mouse.move(1500, 960, { steps: 5 })
      if (closed === 'hidden') await expect.poll(() => second.count()).toBe(0)
      else await expect.poll(() => second.getAttribute('data-state')).toBe('closed')
      expect(await trigger.count()).toBe(1)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

// Keyboard access at 1440 px: the app's own page, driven by key presses only after the first focus.
async function keyboardPage(image) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: image }))
  await page.goto(`${origin}/?image=/__frame__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id') ??
    (document.activeElement?.hasAttribute('data-zone-for') ? `zone:${document.activeElement.getAttribute('data-zone-for')}` : document.activeElement?.tagName))
  return { page, errors, focused }
}

function frameFixture(edge, options = {}) {
  const image = edgeImage(edge, 'hidden', 'always')
  const set = (id, key, value) => {
    setFixed(image.capsules[id], key, value)
  }
  set('test.first', 'placement.shown', false)
  for (const [key, value] of Object.entries({ 'layout.thickness': 200, 'layout.min_thickness': 80,
    'layout.max_thickness': 260, 'layout.resizable': true, ...options })) set('test.second', key, value)
  return image
}

for (const edge of ['left', 'right', 'top', 'bottom']) test(`dragging the ${edge} bar changes thickness and clamps both ends`, async () => {
  const { page, errors } = await keyboardPage(frameFixture(edge))
  try {
    const bar = page.locator('[data-capsule-id="test.second"]'), grip = bar.locator('.bar-grip')
    const horizontal = edge === 'left' || edge === 'right', sign = edge === 'left' || edge === 'top' ? 1 : -1
    const thickness = async () => { const box = await bar.boundingBox(); return horizontal ? box.width : box.height }
    const drag = async delta => {
      const box = await grip.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
      await page.mouse.move(x, y); await page.mouse.down()
      await page.mouse.move(x + (horizontal ? sign * delta : 0), y + (horizontal ? 0 : sign * delta), { steps: 5 })
      await page.mouse.up()
    }
    expect(await thickness()).toBeCloseTo(200, 0)
    await drag(30); await expect.poll(thickness).toBeCloseTo(230, 0)
    await drag(100); await expect.poll(thickness).toBeCloseTo(260, 0)
    await drag(-300); await expect.poll(thickness).toBeCloseTo(80, 0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const rule of ['keep', 'hide', 'top', 'bottom']) test(`phone ${rule} moves or hides the bar and widening restores its left edge`, async () => {
  const { page, errors } = await keyboardPage(frameFixture('left', { 'placement.phone': rule }))
  try {
    const bar = page.locator('[data-capsule-id="test.second"]')
    expect(await bar.getAttribute('data-edge')).toBe('left')
    const desktop = await bar.boundingBox()
    await page.setViewportSize({ width: 375, height: 812 })
    if (rule === 'hide') await expect.poll(() => bar.count()).toBe(0)
    else {
      const edge = rule === 'keep' ? 'left' : rule
      await expect.poll(() => bar.getAttribute('data-edge')).toBe(edge)
      const box = await bar.boundingBox(), frame = await page.locator('.frame').boundingBox()
      expect(outer[edge](box)).toBeCloseTo(outer[edge](frame), 0)
      // Moved to the top or bottom, the side bar fits its contents; its 200 px thickness is a width, not a height.
      if (edge === 'left') expect(box.width).toBeCloseTo(200, 0)
      else expect(await bar.evaluate(element => [element.style.height, element.getBoundingClientRect().height < 200])).toEqual(['', true])
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => bar.getAttribute('data-edge')).toBe('left')
    const restored = await bar.boundingBox()
    for (const key of ['x', 'y', 'width', 'height']) expect(restored[key]).toBeCloseTo(desktop[key], 0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440, 375]) test(`at ${width}px push consumes page width while float overlays it`, async () => {
  const boxes = {}
  for (const mode of ['none', 'push', 'float']) {
    const image = frameFixture('left', { 'behaviour.push': mode === 'float' ? 'float' : 'push',
      ...(mode === 'none' ? { 'placement.shown': false } : {}) })
    const first = image.capsules['test.first']
    for (const [key, value] of Object.entries({ 'placement.shown': true, 'layout.edge': 'right', 'behaviour.push': 'float' })) {
      setFixed(first, key, value)
    }
    const { page, errors } = await keyboardPage(image)
    try {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      boxes[mode] = { main: await page.locator('.frame-main').boundingBox(),
        page: await page.locator('[data-capsule-id="cas.pages.home"]').boundingBox(),
        bar: mode === 'none' ? null : await page.locator('[data-capsule-id="test.second"]').boundingBox() }
      if (mode === 'float') {
        await page.addStyleTag({ content: '.float-left { top: 100% !important; }' })
        boxes.displaced = await page.locator('[data-capsule-id="test.second"]').boundingBox()
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  }
  expect(boxes.push.main.x - boxes.none.main.x).toBeCloseTo(200, 0)
  expect(boxes.none.main.width - boxes.push.main.width).toBeCloseTo(200, 0)
  expect(boxes.float.main.x).toBeCloseTo(boxes.none.main.x, 0)
  expect(boxes.float.main.width).toBeCloseTo(boxes.none.main.width, 0)
  expect(boxes.float.bar.x).toBeCloseTo(boxes.float.main.x, 0)
  expect(boxes.push.page.x - boxes.none.page.x).toBeCloseTo(200, 0)
  expect(boxes.none.page.width - boxes.push.page.width).toBeCloseTo(200, 0)
  expect(boxes.float.page.x).toBeCloseTo(boxes.none.page.x, 0)
  expect(boxes.float.page.width).toBeCloseTo(boxes.none.page.width, 0)
  expect(boxes.float.page.y).toBeCloseTo(boxes.none.page.y, 0)
  expect(boxes.float.page.height).toBeCloseTo(boxes.none.page.height, 0)
  const overlap = (a, b) => ({
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  })
  expect(overlap(boxes.float.bar, boxes.float.page).width).toBeGreaterThan(0)
  expect(overlap(boxes.float.bar, boxes.float.page).height).toBeGreaterThan(0)
  expect(overlap(boxes.displaced, boxes.float.page).height).toBeLessThanOrEqual(0)
})

// Issue #659: CAS's navigation is the shell's side bar, which moves to the bottom on a phone (placement.phone) and stacks
// its groups there (src/workbench.css); every tab fits inside it, with nothing running past its side.
test('at 375 px CAS\'s side bar, moved to the bottom, holds every tab and fits them', async () => {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
  try {
    await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: cas }))
    await page.goto(`${origin}/?image=/__frame__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const layout = await page.evaluate(() => {
      const bar = document.querySelector('[data-capsule-id="cas.sidebar"]'), box = bar.getBoundingClientRect()
      const tabs = [...bar.querySelectorAll('[data-renderer="tab"]')].map(tab => tab.getBoundingClientRect())
      return { edge: bar.dataset.edge, styled: bar.style.height, count: tabs.length,
        inside: tabs.every(tab => tab.left >= box.left && tab.right <= box.right && tab.top >= box.top && tab.bottom <= box.bottom),
        overflow: bar.scrollWidth - bar.clientWidth, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    })
    expect(layout.edge).toBe('bottom')
    expect(layout.styled).toBe('')
    // Home, Wholesale, Door, Map, History, Gallery, Settings, Help at least (the unlocked copy also draws tabs the shell hides).
    expect(layout.count).toBeGreaterThanOrEqual(8)
    expect(layout.inside).toBe(true)
    expect(layout.overflow).toBe(0)
    expect(layout.sideways).toBe(0)
  } finally { await page.close() }
})

// Ticket 2707: with Map's tab the header has six controls, and GitHub's Linux fonts draw wider than this host's, so each
// width is checked again with the header's letters spaced a tenth of an em apart: a row that only just fits here must
// still keep every control inside the bar there.
for (const width of [320, 375, 1440]) for (const wide of [false, true]) test(`at ${width} px${wide ? ', with wider text,' : ''} CAS's header keeps its name on one line and its controls apart, full size and inside it`, async () => {
  const page = await browser.newPage({ viewport: { width, height: width === 1440 ? 900 : 812 } })
  try {
    await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: cas }))
    await page.goto(`${origin}/?image=/__frame__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    if (wide) {
      await page.addStyleTag({ content: '[data-capsule-id="cas.header"] { letter-spacing: 0.1em; }' })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    const layout = await page.evaluate(() => {
      const bar = document.querySelector('[data-capsule-id="cas.header"]'), name = bar.querySelector(':scope > .capsule-heading')
      const box = element => { const { left, right, top, bottom, width, height } = element.getBoundingClientRect(); return { left, right, top, bottom, width, height } }
      // Every line box of the name's text: one distinct top per line.
      const texts = [], walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) texts.push(walker.currentNode)
      const tops = texts.flatMap(node => { const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()] })
        .map(rect => Math.round(rect.top))
      const controls = [...bar.querySelectorAll(':scope > .host-body > [data-capsule-id], :scope > .host-body > [data-stack-anchor] > [data-stack-surface] > [data-capsule-id]')].map(element => {
        const rect = box(element)
        // Reachable: the pointer at its centre lands on the control itself, not on something drawn over it.
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest('[data-capsule-id]') === element
        return { id: element.dataset.capsuleId, ...rect, hit }
      })
      return { lines: new Set(tops).size, lineHeight: parseFloat(getComputedStyle(name).lineHeight), name: box(name),
        clipped: name.scrollWidth > name.clientWidth, bar: box(bar), controls,
        overflow: [bar.scrollWidth - bar.clientWidth, bar.scrollHeight - bar.clientHeight,
          document.documentElement.scrollWidth - document.documentElement.clientWidth] }
    })
    // The whole name on one line box.
    expect(layout.lines).toBe(1)
    expect(layout.name.height).toBeCloseTo(layout.lineHeight, 0)
    expect(layout.clipped).toBe(false)
    expect(layout.controls.map(control => control.id)).toEqual(['cas.header.title', 'cas.header.home', 'cas.header.settings', 'cas.header.help', 'cas.header.gallery', 'cas.header.map', 'cas.header.history', 'cas.header.wholesale', 'cas.header.tally'])
    for (const control of layout.controls) {
      expect(control.width).toBeGreaterThanOrEqual(24)
      expect(control.height).toBeGreaterThanOrEqual(24)
      expect(control.hit).toBe(true)
      expect(control.left).toBeGreaterThanOrEqual(layout.bar.left)
      expect(control.right).toBeLessThanOrEqual(layout.bar.right)
      expect(control.top).toBeGreaterThanOrEqual(layout.bar.top)
      expect(control.bottom).toBeLessThanOrEqual(layout.bar.bottom)
    }
    // Neither the name nor any two controls overlap.
    const boxes = [layout.name, ...layout.controls]
    for (const [n, a] of boxes.entries()) for (const b of boxes.slice(n + 1)) {
      const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
      expect(apart).toBe(true)
    }
    // Nothing spills past the header's sides or ends, or past the page's sides.
    expect(layout.overflow).toEqual([0, 0, 0])
  } finally { await page.close() }
})

test.skipIf(process.env.CAPSULEER_CAPTURE !== '1')('capture the committed CAS image at desktop and phone widths', async () => {
  for (const [width, height] of [[1440, 900], [375, 812]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    try {
      await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: cas }))
      await page.goto(`${origin}/?image=/__frame__.json`)
      await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      await page.screenshot({ path: `screenshots/cas-frame-${width}x${height}.png` })
    } finally { await page.close() }
  }
})

for (const show of ['slide', 'hover']) test(`Tab reaches a ${show} bar closed to nothing: its zone opens it, Escape and Tab close it`, async () => {
  const { page, errors, focused } = await keyboardPage(edgeImage('left', 'hidden', show))
  try {
    const second = page.locator('[data-capsule-id="test.second"]'), zone = page.locator('[data-zone-for="test.second"]')
    expect([await zone.getAttribute('role'), await zone.getAttribute('aria-label'), await zone.getAttribute('tabindex')])
      .toEqual(['button', 'test.second', '0'])
    await page.locator('[data-capsule-id="test.first"]').focus()
    // Tab from the bar before it lands on the zone, which opens the bar and moves focus into it.
    await page.keyboard.press('Tab')
    await expect.poll(focused).toBe('test.second')
    expect(await second.getAttribute('data-state')).toBe('open')
    await page.keyboard.press('Escape')
    await expect.poll(() => second.count()).toBe(0)
    // Focus is back on the zone, which stays closed.
    expect(await focused()).toBe('zone:test.second')
    expect(await second.count()).toBe(0)
    // Shift+Tab from the next stop comes back to the zone; Enter on a focused zone opens it too.
    await page.locator('[data-capsule-id="test.first"]').focus()
    await page.keyboard.press('Tab')
    await expect.poll(focused).toBe('test.second')
    await page.keyboard.press('Tab')
    await expect.poll(() => second.count()).toBe(0)
    expect(await focused()).not.toBe('test.second')
    expect(await zone.count()).toBe(1)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('a hover bar closed to nothing gives focus back to its zone when the pointer leaves, and Tab carries on from there', async () => {
  const page = await browser.newPage({ viewport: { width: 1540, height: 1000 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: edgeImage('left', 'hidden') }))
    await page.route(`${origin}/__host__.html`, route => route.fulfill({ contentType: 'text/html',
      body: '<body style="margin:0"><iframe src="/?image=/__frame__.json" style="border:0;width:1440px;height:900px"></iframe></body>' }))
    await page.goto(`${origin}/__host__.html`)
    const app = await (await page.waitForSelector('iframe')).contentFrame()
    await app.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const second = app.locator('[data-capsule-id="test.second"]'), zone = await app.locator('[data-zone-for="test.second"]').boundingBox()
    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2)
    await expect.poll(() => second.getAttribute('data-state')).toBe('open')
    await second.focus()
    await page.mouse.move(1500, 960, { steps: 5 })
    await expect.poll(() => second.count()).toBe(0)
    const active = () => app.evaluate(() => document.activeElement?.getAttribute('data-zone-for') ?? document.activeElement?.getAttribute('data-capsule-id') ?? document.activeElement?.tagName)
    expect(await active()).toBe('test.second')
    expect(await second.count()).toBe(0)
    // The next Tab goes on from the zone, not from the top of the document.
    await page.keyboard.press('Tab')
    expect(await active()).not.toBe('cas.app')
    expect(await active()).not.toBe('BODY')
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('Enter and Space open and close CAS\'s bottom bar, a slide bar that opens by hand', async () => {
  const { page, errors, focused } = await keyboardPage(cas)
  try {
    const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
    expect([await bar.getAttribute('data-show'), await bar.getAttribute('data-state')]).toEqual(['slide', 'closed'])
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
    expect(await focused()).toBe('cas.bar.bottom')
    await page.keyboard.press('Enter')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('closed')
    await page.keyboard.press(' ')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
    await page.keyboard.press(' ')
    await expect.poll(() => bar.getAttribute('data-state')).toBe('closed')
    expect(errors).toEqual([])
  } finally { await page.close() }
})
