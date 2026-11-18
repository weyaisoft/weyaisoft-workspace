// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0032 REQ-0036 ARC-0012 IMP-0012 TST-0016
// @vitest-environment node
// Ticket 1652. Expected red: the capsule setting never changes computed opacity. The healthy scene controls every
// capsule's box, not only the transparent capsule, so display:none or removing it cannot masquerade as opacity.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { PROFILE, STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('opacity-browser')
const OPACITY = 'appearance.opacity', TEXT = 'cas.pages.home.text', PAGE = 'cas.pages.home'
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

const boxes = page => page.evaluate(() => window.capsuleBoxes().sort((a, b) => a.id.localeCompare(b.id)))
for (const width of [1440]) for (const [name, id, value, scope] of [
  ['own zero', TEXT, 0], ['own half', TEXT, 50], ['own full', TEXT, 100],
  ['personal zero', TEXT, 0, 'personal'], ['shared zero', TEXT, 0, 'shared'],
  ['ancestor zero', PAGE, 0],
]) test(`${name} preserves boxes, input and accessible names at ${width}px`, async () => {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let image = cas
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__opacity__.json`, route => route.fulfill({ json: image }))
  const ready = async () => {
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function' && window.capsuleMachines?.()['cas.bar.bottom']?.show === 'hidden')
    // The app's own web fonts (Inter) load after the first frame and move the text; a box map taken before that differs.
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
    expect(await page.locator('[role="alert"]').count()).toBe(0)
  }
  try {
    await page.goto(`${origin}/?image=/__opacity__.json`); await ready()
    let before = await boxes(page)
    image = structuredClone(cas)
    setFixed(image.capsules[id], OPACITY, scope ? 100 : value)
    if (scope) {
      // Use the real store load path: the runtime must receive the compiled image with descriptors, while Draw
      // receives the resolved image. A resolved image fed through ?image= is not a valid compiler output.
      const source = { image, values: [] }, fake = fakeStore(source)
      await page.route(`${origin}/api/*`, async route => {
        const request = route.request()
        const response = await fake.fetch(request.url().replace(origin, STORE),
          { method: request.method(), headers: request.headers(), body: request.postData() })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
      })
      // The fake store has no live socket, so its disconnected note takes a strip above the frame (ticket 2645): the
      // boxes to keep are the store load's own, before the stored value arrives.
      const load = async () => { await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
        await ready(); await page.locator('.live-status').waitFor() }
      await load()
      before = await boxes(page)
      source.values = [stored(id, OPACITY, scope, value), stored(id, OPACITY, 'personal', 25, { person: 'person.two' })]
      await load()
      expect(fake.valueReads()).toEqual([[undefined, PROFILE], [undefined, PROFILE]])
    } else { await page.reload(); await ready() }
    const capsule = page.locator(`[data-capsule-id="${id}"]`)
    expect(await capsule.evaluate(element => Number(getComputedStyle(element).opacity))).toBe(value / 100)
    const after = await boxes(page)
    expect(after).toEqual(before)
    for (const target of [id, TEXT]) {
      const box = after.find(box => box.id === target)
      expect(box).toBeDefined()
      expect(box.box.width).toBeGreaterThan(0)
      expect(box.box.height).toBeGreaterThan(0)
    }
    if (id === PAGE) expect(await page.locator(`[data-capsule-id="${TEXT}"]`).evaluate(element => {
      let opacity = 1
      for (let current = element; current; current = current.parentElement) opacity *= Number(getComputedStyle(current).opacity)
      return opacity
    })).toBe(0)
    const text = page.locator(`[data-capsule-id="${TEXT}"]`), title = await text.getAttribute('aria-label')
    expect(await page.getByRole('region', { name: title, exact: true }).count()).toBe(1)
    await text.focus()
    expect(await text.evaluate(element => element === document.activeElement)).toBe(true)
    await text.evaluate(element => {
      window.opacityClicks = 0
      element.addEventListener('click', () => window.opacityClicks++)
    })
    await text.click()
    expect(await page.evaluate(() => window.opacityClicks)).toBe(1)
    expect(await boxes(page)).toEqual(before)
    if (name === 'own zero') await page.screenshot({ path: join(outDir, `opacity-zero-${width}.png`) })
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Round 2, task-1663-finding-1: capsule opacity composes with the outer Design part in every state.
async function compositionPage(width, image) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__composition__.json`, route => route.fulfill({ json: image }))
  await page.goto(`${origin}/?image=/__composition__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function' && window.capsuleMachines?.()['cas.bar.bottom']?.show === 'hidden')
  // The app's own web fonts (Inter) load after the first frame and move the text; a box map taken before that differs.
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
  expect(await page.locator('[role="alert"]').count()).toBe(0)
  return page
}
const computedOpacity = locator => locator.evaluate(element => Number(getComputedStyle(element).opacity))
for (const width of [1440]) test(`nested capsules apply their own opacity once at ${width}px`, async () => {
  const image = structuredClone(cas)
  setFixed(image.capsules[PAGE], OPACITY, 50)
  setFixed(image.capsules[TEXT], OPACITY, 50)
  setFixed(image.capsules[TEXT], 'design.parts', { frame: { base: { opacity: 25 } } })
  const page = await compositionPage(width, image)
  try {
    const capsule = page.locator(`[data-capsule-id="${TEXT}"]`)
    expect(await computedOpacity(capsule)).toBeCloseTo(0.125)
    expect(await capsule.evaluate(element => {
      let opacity = 1
      for (let current = element; current; current = current.parentElement) opacity *= Number(getComputedStyle(current).opacity)
      return opacity
    })).toBeCloseTo(0.0625)
  } finally { await page.close() }
})

for (const width of [1440]) for (const percent of [50, 0]) {
  test(`Design states multiply capsule ${percent}% at ${width}px`, async () => {
    const image = structuredClone(cas), factor = percent / 100
    setFixed(image.capsules[TEXT], OPACITY, percent)
    const states = { hover: 100, active: 80, focus: 60, selected: 40, disabled: 20 }
    setFixed(image.capsules[TEXT], 'design.parts', { frame: {
      base: { opacity: 25 }, ...Object.fromEntries(Object.entries(states).map(([state, opacity]) => [state, { opacity }])),
    } })
    const page = await compositionPage(width, image)
    try {
      const capsule = page.locator(`[data-capsule-id="${TEXT}"]`), before = await boxes(page)
      await page.mouse.move(0, 0)
      expect(await computedOpacity(capsule)).toBeCloseTo(0.25 * factor)
      for (const [state, value] of Object.entries(states)) {
        await capsule.evaluate(element => { element.blur(); element.removeAttribute('data-selected'); element.removeAttribute('aria-disabled') })
        await page.mouse.move(0, 0)
        if (state === 'hover' || state === 'active') await capsule.hover()
        if (state === 'active') {
          await page.mouse.down()
          // The pointer also focuses a capsule; isolate :active from the existing, higher-priority focus rule.
          await capsule.evaluate(element => element.blur())
        }
        if (state === 'focus') await capsule.focus()
        if (state === 'selected') await capsule.evaluate(element => { element.dataset.selected = 'true' })
        if (state === 'disabled') await capsule.evaluate(element => element.setAttribute('aria-disabled', 'true'))
        expect(await computedOpacity(capsule), state).toBeCloseTo(value / 100 * factor)
        if (state === 'active') await page.mouse.up()
        expect(await boxes(page), state).toEqual(before)
      }
      if (percent === 50) await page.screenshot({ path: join(outDir, `opacity-composed-${width}.png`) })
    } finally { await page.close() }
  })

  test(`opacity animations retain capsule ${percent}% and do not multiply inner parts twice at ${width}px`, async () => {
    const image = structuredClone(cas), factor = percent / 100
    setFixed(image.capsules[TEXT], OPACITY, percent)
    setFixed(image.capsules[TEXT], 'design.parts', {
      frame: { base: { opacity: 25, animation: 'pulse' } }, title: { base: { opacity: 50, animation: 'pulse' } },
    })
    const page = await compositionPage(width, image)
    try {
      const capsule = page.locator(`[data-capsule-id="${TEXT}"]`), title = capsule.locator('[data-part="title"]')
      for (const part of [capsule, title]) await part.evaluate(element => {
        const animations = element.getAnimations()
        if (animations.length !== 1) throw Error(`expected one opacity animation, found ${animations.length}`)
        animations[0].pause(); animations[0].currentTime = 800
      })
      expect(await computedOpacity(capsule)).toBeCloseTo(0.6 * factor)
      expect(await computedOpacity(title)).toBeCloseTo(0.6)
    } finally { await page.close() }
  })
}
