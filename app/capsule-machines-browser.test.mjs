// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// trace: REQ-0032 TST-0016
// Ticket 1548 acceptance tests in a real browser: CAS's bars and pop-out capsules follow the machine each capsule's
// settings name, one instance per capsule. window.capsuleMachines() reads { capsule: { show?, pop_out? } }. The bar
// is checked at 1440 and 375 px, a pop-out capsule at 1440 px. Run by npm test; it builds the app into a temporary
// folder and needs the same browser as screen-check.mjs. On the base commit every test fails: capsuleMachines() is
// keyed by machine id ({'casmachines.bar': ...}), nothing runs a pop-out machine and a long press does nothing.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'

const outDir = join(tmpdir(), `capsuleer-capsule-machines-${process.pid}`)
const BOTTOM = 'cas.bar.bottom', SECOND = 'cas.bar.second', TEXT = 'cas.pages.home.text'
// interaction.long_press_ms's catalogue default is 550 ms; hold well past it.
const LONG_PRESS_MS = 900
let server, browser, origin, cas

beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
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

for (const width of [1440, 375]) test(`CAS's bottom bar opens and closes twice at ${width} px by its own instance of machines.bar_show`, async () => {
  const { page, errors, capsule, bar } = await open(cas, width)
  try {
    const both = bar(BOTTOM)
    await expect.poll(both).toEqual(['closed', 'hidden'])
    for (let round = 0; round < 2; round++) {
      await capsule(BOTTOM).click()
      await expect.poll(both).toEqual(['open', 'visible'])
      if (round === 0) {
        await capsule(BOTTOM).evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
        await page.screenshot({ path: join(tmpdir(), `capsule-bar-${width}.png`) })
      }
      await capsule(BOTTOM).click()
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

for (const width of [1440, 375]) test(`a long press with pointer drift floats a capsule and a press docks it, shown on the capsule with a marker and its accessible name, at ${width} px`, async () => {
  const { page, errors, machine, capsule } = await open(cas, width)
  try {
    const text = capsule(TEXT), marker = text.locator('[data-pop-out-marker]')
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('docked')
    expect(await text.getAttribute('data-pop-out')).toBe('docked')
    const docked = await text.getAttribute('aria-label')
    expect(await marker.count()).toBe(0)
    // A short press on a docked capsule takes no transition.
    await text.click()
    await page.waitForTimeout(300)
    expect(await machine(TEXT, 'pop_out')).toBe('docked')
    // A held press is gesture.long_press; the click that ends it isn't also a press, so the capsule stays floating.
    const box = await text.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
    await page.waitForTimeout(LONG_PRESS_MS)
    await page.mouse.up()
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('floating')
    await page.waitForTimeout(300)
    expect(await machine(TEXT, 'pop_out')).toBe('floating')
    expect(await text.getAttribute('data-pop-out')).toBe('floating')
    expect(await marker.isVisible()).toBe(true)
    const floating = await text.getAttribute('aria-label')
    expect(floating).not.toBe(docked)
    expect(floating.toLowerCase()).toContain('floating')
    await page.screenshot({ path: join(tmpdir(), `capsule-pop-out-${width}.png`) })
    // No pop-out window is invented: the page opens nothing new.
    expect(page.context().pages()).toHaveLength(1)
    await text.click()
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
    await bottom.click()
    await expect.poll(bar(BOTTOM)).toEqual(['open', 'visible'])
    await bottom.click()
    await expect.poll(bar(BOTTOM)).toEqual(['closed', 'hidden'])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('a failed show machine leaves pop-out gestures working on that same bar', async () => {
  const image = structuredClone(cas)
  own(image, BOTTOM, 'behaviour.show_machine', 'machines.nowhere')
  const { page, errors, machine, capsule } = await open(image)
  try {
    const bottom = capsule(BOTTOM)
    await expect.poll(() => machine(BOTTOM, 'pop_out')).toBe('docked')
    const box = await bottom.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(LONG_PRESS_MS)
    await page.mouse.up()
    await expect.poll(() => machine(BOTTOM, 'pop_out')).toBe('floating')
    expect(await bottom.locator('[data-pop-out-marker]').isVisible()).toBe(true)
    expect(await machine(BOTTOM, 'show')).toBeUndefined()
    await bottom.click()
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
    await capsule(BOTTOM).click()
    await page.waitForTimeout(300)
    expect(await capsule(BOTTOM).getAttribute('data-state')).toBe('closed')
    expect(await machine(BOTTOM, 'show')).toBeUndefined()
    await expect.poll(() => machine(TEXT, 'pop_out')).toBe('docked')
    expect(errors).toEqual([])
  } finally { await page.close() }
})
