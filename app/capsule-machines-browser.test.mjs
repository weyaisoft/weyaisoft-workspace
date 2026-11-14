// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// trace: REQ-0032 TST-0016
// Ticket 1548 acceptance tests in a real browser: CAS's bars and pop-out capsules follow the machine each capsule's
// settings name, one instance per capsule. window.capsuleMachines() reads { capsule: { show?, pop_out? } }. The bar
// is checked at 1440 and 375 px, a pop-out capsule at 1440 px. Run by npm test; it builds the app into a temporary
// folder and needs the same browser as screen-check.mjs. On the base commit every test fails: capsuleMachines() is
// keyed by machine id ({'casmachines.bar': ...}), nothing runs a pop-out machine and a long press does nothing.
// Ticket 2529: a long press now opens the capsule's menu, and the menu's Pop out and Dock drive the pop-out machine.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('capsule-machines')
const BOTTOM = 'cas.bar.bottom', SECOND = 'cas.bar.second', TEXT = 'cas.pages.home.text'
// A press on the bottom bar itself: its corner, since its open body holds the command line (ticket 2785), which a press
// on the bar's middle would reach instead.
const CORNER = { position: { x: 4, y: 4 } }
// interaction.long_press_ms's catalogue default is 550 ms; hold well past it.
const LONG_PRESS_MS = 900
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

function own(image, id, key, value) {
  setFixed(image.capsules[id], key, value)
}

// CAS at `width` x 900, with any page errors and the machine state each capsule's instance reads.
async function open(image = cas, width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__machines__.json`, route => route.fulfill({ json: image }))
  await page.goto(`${origin}/?image=/__machines__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const machine = (id, kind) => page.evaluate(([id, kind]) => window.capsuleMachines?.()[id]?.[kind], [id, kind])
  const capsule = id => page.locator(`[data-capsule-id="${id}"]`)
  // A bar's drawn state and its own instance's state, together.
  const bar = id => async () => [await capsule(id).getAttribute('data-state'), await machine(id, 'show')]
  return { page, errors, machine, capsule, bar }
}

// A DOM focus request is not evidence that the active page and the app's key scope have received it. The machine
// already ran during the pointer checks; verify its state and both focus owners before sending a keyboard event.
async function pressBar(page, id, key, state) {
  await page.bringToFront()
  const target = page.locator(`[data-capsule-id="${id}"]`)
  await target.focus()
  await expect.poll(() => target.evaluate((element, id) => [document.hasFocus(), document.activeElement === element,
    window.capsuleInput?.().focused, window.capsuleMachines?.()[id]?.show], id))
    .toEqual([true, true, id, state])
  await page.keyboard.press(key)
}

for (const width of [1440, 375]) test(`CAS's bottom bar opens and closes twice at ${width} px by its own instance of its show machine`, async () => {
  const { page, errors, capsule, bar } = await open(cas, width)
  try {
    const both = bar(BOTTOM)
    await expect.poll(both).toEqual(['closed', 'hidden'])
    for (let round = 0; round < 2; round++) {
      await capsule(BOTTOM).click(CORNER)
      await expect.poll(both).toEqual(['open', 'visible'])
      if (round === 0) {
        await capsule(BOTTOM).evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
        await page.screenshot({ path: join(outDir, `capsule-bar-${width}.png`) })
      }
      await capsule(BOTTOM).click(CORNER)
      await expect.poll(both).toEqual(['closed', 'hidden'])
    }
    // The keyboard reaches the same instance.
    // Finish leaving the shrinking pointer-operated slot before a key opens it again.
    await page.mouse.move(0, 0)
    await pressBar(page, BOTTOM, 'Enter', 'hidden')
    await expect.poll(both).toEqual(['open', 'visible'])
    await pressBar(page, BOTTOM, ' ', 'visible')
    await expect.poll(both).toEqual(['closed', 'hidden'])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('two bars on one machine open and close separately at 1440 px', async () => {
  const image = structuredClone(cas)
  const clone = structuredClone(cas.capsules[BOTTOM])
  clone.declaration.id = SECOND
  clone.text = { ...clone.text, title_key: `${SECOND}.title` }
  image.text['en-GB'][`${SECOND}.title`] = { ...image.text['en-GB'][cas.capsules[BOTTOM].text.title_key], text: 'Second bar' }
  image.capsules[SECOND] = clone
  own(image, SECOND, 'layout.edge_order', 2)
  const { page, errors, bar } = await open(image)
  try {
    await expect.poll(async () => [await bar(BOTTOM)(), await bar(SECOND)()])
      .toEqual([['closed', 'hidden'], ['closed', 'hidden']])
    // Opening the other bar changes slot geometry. A parked pointer can then leave the first slot and legitimately
    // close it; use the keyboard for both independent instances, with the pointer clear of the bottom slots.
    await page.mouse.move(0, 0)
    await pressBar(page, BOTTOM, 'Enter', 'hidden')
    await expect.poll(async () => [await bar(BOTTOM)(), await bar(SECOND)()])
      .toEqual([['open', 'visible'], ['closed', 'hidden']])
    await pressBar(page, SECOND, 'Enter', 'hidden')
    await expect.poll(async () => [await bar(BOTTOM)(), await bar(SECOND)()])
      .toEqual([['open', 'visible'], ['open', 'visible']])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('keyboard waits for the bar to own focus even when a focus request returns before it lands', async () => {
  const { page, errors, capsule, bar } = await open()
  try {
    await expect.poll(bar(BOTTOM)).toEqual(['closed', 'hidden'])
    await page.evaluate(id => {
      const root = document.querySelector('[data-capsule-id="cas.app"]')
      root.focus()
      const bar = document.querySelector(`[data-capsule-id="${id}"]`)
      let released = false
      // Gate delivery rather than sleep: this remains reproducible when the browser or test is starved.
      document.addEventListener('focusin', event => {
        if (event.target === bar && !released) { window.__barFocusRequested = true; root.focus() }
      }, true)
      window.__releaseBarFocus = () => { released = true; bar.focus() }
      document.addEventListener('keydown', event => { window.__barKeyTarget = event.target.dataset.capsuleId })
    }, BOTTOM)
    // Demonstrate the former ordering: a requested focus followed immediately by Enter targets the app, not the bar.
    await capsule(BOTTOM).focus()
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => window.__barKeyTarget)).toBe('cas.app')
    expect(await bar(BOTTOM)()).toEqual(['closed', 'hidden'])
    await page.evaluate(() => { window.__barFocusRequested = false; delete window.__barKeyTarget })
    let sent = false
    const pressed = pressBar(page, BOTTOM, 'Enter', 'hidden').then(() => { sent = true })
    void pressed.catch(() => {})
    try {
      await expect.poll(() => page.evaluate(() => window.__barFocusRequested)).toBe(true)
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      expect(sent, 'no key is sent while the focus request is still pending').toBe(false)
      expect(await page.evaluate(() => window.__barKeyTarget)).toBeUndefined()
      await page.evaluate(() => window.__releaseBarFocus())
      await pressed
    } finally { await pressed.catch(() => {}) }
    await expect.poll(bar(BOTTOM)).toEqual(['open', 'visible'])
    expect(await page.evaluate(() => window.__barKeyTarget)).toBe(BOTTOM)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Ticket 2529 (REQ-0032): a long press opens the capsule's menu at the pointer, as a right-click there does, and pops
// nothing out; the menu's Pop out floats a docked capsule and its Dock docks a floating one (menu.pop_out, menu.dock).
async function hold(page, x, y) {
  await page.mouse.move(x, y); await page.mouse.down()
  await page.mouse.move(x + 1, y)
  await page.waitForTimeout(LONG_PRESS_MS)
  await page.mouse.up()
}
async function choose(page, name) {
  const item = page.getByRole('menuitem', { name })
  await expect.poll(() => item.count()).toBe(1)
  await item.click()
}
// Goal 13 (REQ-0041): break a capsule and read its trace. The pop-out machine's open step reads a capsule nothing gives,
// so the bar's Pop out fails there: its alert says where and why, and its Show trace lists the run's steps, ending at the
// one that failed, without opening or closing the bar. Tabbing from the bar reaches the toggle and stays on it, and Enter
// and Space work it there, not the bar. Its words are the image's cas.trace.show and cas.trace.hide text: the test gives
// them other words, so a toggle that fell back to its English defaults would not be found.
for (const width of [1440, 375]) test(`a capsule whose machine run fails says where and why and shows its trace, at ${width} px`, async () => {
  const image = structuredClone(cas)
  own(image, BOTTOM, 'behaviour.pop_out_machine', 'machines.pop_out')
  image.capsules['machines.pop_out.open'].declaration.bindings.find(binding => binding.port === 'capsule').source.ref = 'event.nowhere'
  expect([cas.text['en-GB']['cas.trace.show']?.text, cas.text['en-GB']['cas.trace.hide']?.text]).toEqual(['Show trace', 'Hide trace'])
  image.text['en-GB']['cas.trace.show'].text = 'Show steps'
  image.text['en-GB']['cas.trace.hide'].text = 'Hide steps'
  const { page, errors, machine, capsule } = await open(image, width)
  try {
    const bottom = capsule(BOTTOM), alert = bottom.locator('[role="alert"]')
    await expect.poll(() => machine(BOTTOM, 'pop_out')).toBe('docked')
    expect(await alert.count()).toBe(0)
    // Issue #659: Home's app tiles make the page taller than the window, and the bar sits at its end.
    await bottom.scrollIntoViewIfNeeded()
    const box = await bottom.boundingBox()
    await hold(page, box.x + CORNER.position.x, box.y + CORNER.position.y)
    await choose(page, 'Pop out')
    await expect.poll(() => alert.textContent()).toMatch(/^The capsule machine failed at machines\.pop_out\.open: .+ \(unknown_input\)$/)
    expect(await machine(BOTTOM, 'pop_out')).toBe('docked')
    const state = await bottom.getAttribute('data-state'), toggle = bottom.locator('.machine-trace-toggle')
    // One Tab per control in the bar at most: a toggle that hands its focus back to the bar is never reached.
    const stops = await bottom.evaluate(bar => bar.querySelectorAll('button, input, select, textarea, a[href], [tabindex]').length)
    const focused = () => toggle.evaluate(button => button === document.activeElement)
    await bottom.focus()
    for (let tab = 0; tab < stops && !await focused(); tab++) await page.keyboard.press('Tab')
    expect(await focused()).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('true')
    await page.keyboard.press(' ')
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('false')
    expect(await bottom.getAttribute('data-state')).toBe(state)
    await bottom.getByRole('button', { name: 'Show steps' }).click()
    expect(await bottom.getAttribute('data-state')).toBe(state)
    expect(await bottom.getByRole('button', { name: 'Hide steps' }).getAttribute('aria-expanded')).toBe('true')
    const steps = bottom.getByRole('list', { name: 'Trace of machines.pop_out' }).getByRole('listitem')
    expect(await steps.count()).toBeGreaterThan(1)
    expect(await steps.last().textContent()).toMatch(/^machines\.pop_out\.open · \S+ · failed: unknown_input/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440, 375]) test(`a long press opens a capsule's menu at the pointer; its Pop out floats the capsule and its Dock docks it, shown with a marker and its accessible name, at ${width} px`, async () => {
  const { page, errors, machine, capsule } = await open(cas, width)
  try {
    const text = capsule(TEXT), marker = text.locator('[data-pop-out-marker]'), menu = page.getByRole('menu')
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('docked')
    expect(await text.getAttribute('data-pop-out')).toBe('docked')
    const docked = await text.getAttribute('aria-label')
    expect(await marker.count()).toBe(0)
    // A short press on a docked capsule takes no transition.
    await text.click()
    await page.waitForTimeout(300)
    expect(await machine(TEXT, 'pop_out')).toBe('docked')
    // A right-click at the capsule's centre places the menu; a long press there opens the same menu in the same place.
    const box = await text.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.click(x, y, { button: 'right' })
    await expect.poll(() => menu.isVisible()).toBe(true)
    const placed = await menu.boundingBox()
    await page.keyboard.press('Escape')
    await expect.poll(() => menu.count()).toBe(0)
    await hold(page, x, y)
    await expect.poll(() => menu.isVisible(), { message: 'a long press opens the menu' }).toBe(true)
    // A pointer event's position keeps its fraction of a pixel and a contextmenu's is whole, so allow under a pixel.
    const held = await menu.boundingBox()
    for (const side of ['x', 'y', 'width', 'height']) expect(Math.abs(held[side] - placed[side]), `at the pointer, as the right-click (${side})`).toBeLessThan(1)
    await page.waitForTimeout(300)
    expect(await machine(TEXT, 'pop_out'), 'a long press pops nothing out').toBe('docked')
    expect(await page.getByRole('menuitem', { name: 'Dock' }).count()).toBe(0)
    await choose(page, 'Pop out')
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('floating')
    expect(await text.getAttribute('data-pop-out')).toBe('floating')
    expect(await marker.isVisible()).toBe(true)
    const floating = await text.getAttribute('aria-label')
    expect(floating).not.toBe(docked)
    expect(floating.toLowerCase()).toContain('floating')
    await page.screenshot({ path: join(outDir, `capsule-pop-out-${width}.png`) })
    // No pop-out window is invented: the page opens nothing new.
    expect(page.context().pages()).toHaveLength(1)
    // A press no longer docks; the menu's Dock does, and Pop out is gone while it floats.
    await text.click()
    await page.waitForTimeout(300)
    expect(await machine(TEXT, 'pop_out')).toBe('floating')
    const now = await text.boundingBox()
    await hold(page, now.x + now.width / 2, now.y + now.height / 2)
    await expect.poll(() => menu.isVisible()).toBe(true)
    expect(await page.getByRole('menuitem', { name: 'Pop out' }).count()).toBe(0)
    await choose(page, 'Dock')
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('docked')
    expect(await text.getAttribute('data-pop-out')).toBe('docked')
    expect(await marker.count()).toBe(0)
    expect(await text.getAttribute('aria-label')).toBe(docked)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('a failed pop-out machine on a bar leaves its working show machine interactive', async () => {
  const image = structuredClone(cas)
  own(image, BOTTOM, 'behaviour.pop_out_machine', 'machines.nowhere')
  const { page, errors, capsule, bar } = await open(image)
  try {
    const bottom = capsule(BOTTOM)
    await expect.poll(() => bottom.locator('[role="alert"]').isVisible()).toBe(true)
    await bottom.click(CORNER)
    await expect.poll(bar(BOTTOM)).toEqual(['open', 'visible'])
    await bottom.click(CORNER)
    await expect.poll(bar(BOTTOM)).toEqual(['closed', 'hidden'])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('a failed show machine leaves pop-out working on that same bar, through its menu', async () => {
  const image = structuredClone(cas)
  own(image, BOTTOM, 'behaviour.show_machine', 'machines.nowhere')
  const { page, errors, machine, capsule } = await open(image)
  try {
    const bottom = capsule(BOTTOM)
    await expect.poll(() => machine(BOTTOM, 'pop_out')).toBe('docked')
    // Issue #659: Home's app tiles make the page taller than the window, and the bar sits at its end.
    await bottom.scrollIntoViewIfNeeded()
    const box = await bottom.boundingBox()
    // Ticket 2529: the long press opens the bar's menu, whose Pop out and Dock drive the pop-out machine.
    await hold(page, box.x + CORNER.position.x, box.y + CORNER.position.y)
    await choose(page, 'Pop out')
    await expect.poll(() => machine(BOTTOM, 'pop_out')).toBe('floating')
    expect(await bottom.locator('[data-pop-out-marker]').isVisible()).toBe(true)
    expect(await machine(BOTTOM, 'show')).toBeUndefined()
    const now = await bottom.boundingBox()
    await page.mouse.click(now.x + CORNER.position.x, now.y + CORNER.position.y, { button: 'right' })
    await choose(page, 'Dock')
    await expect.poll(() => machine(BOTTOM, 'pop_out')).toBe('docked')
    expect(await bottom.locator('[role="alert"]').isVisible()).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('a bar whose machine fails to start shows a contained error on that bar alone; other capsules still run', async () => {
  const image = structuredClone(cas)
  own(image, BOTTOM, 'behaviour.show_machine', 'machines.nowhere')
  const { page, errors, machine, capsule } = await open(image)
  try {
    const alert = capsule(BOTTOM).locator('[role="alert"]')
    await expect.poll(() => alert.isVisible()).toBe(true)
    expect(await page.locator('[role="alert"]').count()).toBe(1)
    await capsule(BOTTOM).click(CORNER)
    await page.waitForTimeout(300)
    expect(await capsule(BOTTOM).getAttribute('data-state')).toBe('closed')
    expect(await machine(BOTTOM, 'show')).toBeUndefined()
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('docked')
    expect(errors).toEqual([])
  } finally { await page.close() }
})
