// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// trace: REQ-0023 REQ-0036 ARC-0012 ARC-0013 IMP-0012
// Ticket 1519 acceptance tests in a real browser at 1440 px: the app loads the runtime .wasm built from
// crates/capsule-runtime-wasm (in the build and from the dev server), starts casmachines.bar, and CAS's bottom bar (a
// slide bar that opens by hand) is open exactly when the machine is visible, by pointer, keyboard and every close. A
// module that fails to load leaves normal capsule forms and one app-level error (ticket 1640). window.capsuleMachines() reads each
// capsule's machine states ({ 'cas.bar.bottom': { show: 'hidden' } }, ticket 1548), as window.capsuleBoxes() reads
// boxes; the bar's machine is the one its behaviour.show_machine names (cas.machines.bar_count since goal 12d). Run by npm test;
// it builds the app into a temporary folder and needs the same browser as screen-check.mjs. Ticket 1640's load-fault
// cases are expected red on its base: alerts appear on bound capsules, and closed bars expand to show them.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, createServer, preview } from 'vite'
import { machineBindings } from './src/capsule-machines'
import { setting } from './src/image'
import { loadRuntime } from './src/runtime'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('runtime-browser')
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
// A press on the bottom bar itself: its corner, since its open body holds the command line (ticket 2785), which a press
// on the bar's middle would reach instead.
const CORNER = { position: { x: 4, y: 4 } }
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

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
// Every .wasm request succeeded, and the module itself arrived as WebAssembly.
function served(modules) {
  expect(modules.map(response => response.status()).filter(status => status !== 200)).toEqual([])
  expect(modules.some(response => (response.headers()['content-type'] ?? '').startsWith('application/wasm'))).toBe(true)
}
async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return (await Promise.all(entries.map(e => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]))).flat()
}

// CAS at 1440 x 900 from the given origin, with every .wasm response it received and any page errors.
async function casPage(at = origin, wasm, width = 1440, image = cas) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const errors = [], modules = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => { if (new URL(response.url()).pathname.endsWith('.wasm')) modules.push(response) })
  await page.route('**/*', route => route.request().url().startsWith(`${at}/`) ? route.continue() : route.abort())
  if (wasm) await page.route(url => url.pathname.endsWith('.wasm'), wasm)
  await page.route(`${at}/__frame__.json`, route => route.fulfill({ json: image }))
  await page.goto(`${at}/?image=/__frame__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
  // Ticket 1548: the bar runs its own instance of the machine its behaviour.show_machine names, read per capsule.
  const machine = () => page.evaluate(id => window.capsuleMachines?.()[id]?.show, 'cas.bar.bottom')
  // The bar's drawn state and the machine's, together.
  const both = async () => [await bar.getAttribute('data-state'), await machine()]
  return { page, errors, modules, bar, machine, both }
}

test('npm run build carries the runtime module, and the built app loads it and starts casmachines.bar', async () => {
  // Goal 26b: the compiler module the app checks change sets with is built in beside it.
  const built = (await files(outDir)).filter(path => path.endsWith('.wasm') && path.includes('capsule_runtime_wasm'))
  expect(built).toHaveLength(1)
  // It is the module cargo built from crates/capsule-runtime-wasm, byte for byte.
  expect(sha256(await readFile(built[0]))).toBe(sha256(await readFile(modulePath)))
  const { page, errors, modules, both } = await casPage()
  try {
    await expect.poll(both).toEqual(['closed', 'hidden'])
    served(modules)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('npm run dev serves the runtime module and the app starts casmachines.bar from it', async () => {
  const dev = await createServer({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, hmr: false } })
  await dev.listen()
  try {
    const { page, errors, modules, both } = await casPage(`http://127.0.0.1:${dev.httpServer.address().port}`)
    try {
      await expect.poll(both).toEqual(['closed', 'hidden'])
      served(modules)
      expect(errors).toEqual([])
    } finally { await page.close() }
  } finally { await dev.close() }
})

test('pointer presses open and close CAS\'s bottom bar twice, and the bar is open exactly when casmachines.bar is visible', async () => {
  const { page, errors, bar, both } = await casPage()
  try {
    await expect.poll(both).toEqual(['closed', 'hidden'])
    for (let round = 0; round < 2; round++) {
      await bar.click(CORNER)
      await expect.poll(both).toEqual(['open', 'visible'])
      await bar.click(CORNER)
      await expect.poll(both).toEqual(['closed', 'hidden'])
    }
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('Enter and Space reach the same machine event as a press, so keyboard and pointer agree', async () => {
  const { page, errors, bar, both } = await casPage()
  try {
    await bar.focus()
    for (const key of ['Enter', ' ']) {
      await page.keyboard.press(key)
      await expect.poll(both).toEqual(['open', 'visible'])
      await page.keyboard.press(key)
      await expect.poll(both).toEqual(['closed', 'hidden'])
    }
    // Opened by key, closed by pointer; opened by pointer, closed by key.
    await page.keyboard.press('Enter')
    await expect.poll(both).toEqual(['open', 'visible'])
    await bar.click(CORNER)
    await expect.poll(both).toEqual(['closed', 'hidden'])
    await bar.click(CORNER)
    await expect.poll(both).toEqual(['open', 'visible'])
    await bar.focus()
    await page.keyboard.press(' ')
    await expect.poll(both).toEqual(['closed', 'hidden'])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('every other close of the bottom bar (Escape, the pointer leaving a slide bar) also takes casmachines.bar to hidden', async () => {
  const { page, errors, bar, both } = await casPage()
  try {
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect.poll(both).toEqual(['open', 'visible'])
    await page.keyboard.press('Escape')
    await expect.poll(both).toEqual(['closed', 'hidden'])
    await bar.click(CORNER)
    await expect.poll(both).toEqual(['open', 'visible'])
    // Off the bar's slot, into the middle of the page.
    await page.mouse.move(720, 450, { steps: 5 })
    await expect.poll(both).toEqual(['closed', 'hidden'])
    // The machine and the bar still agree: the next press opens it.
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect.poll(both).toEqual(['open', 'visible'])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Compare the whole drawing with a working runtime's initial scene, rather than prescribing a replacement layout.
const capsuleForms = page => page.locator('[data-capsule-id]').evaluateAll(elements => elements.map(element => ({
  id: element.dataset.capsuleId, renderer: element.dataset.renderer, form: element.dataset.form,
  state: element.getAttribute('data-state'), name: element.getAttribute('aria-label'),
})).sort((a, b) => a.id.localeCompare(b.id)))
const initialForms = new Map()
async function normalForms(width) {
  if (!initialForms.has(width)) {
    const control = await casPage(origin, undefined, width)
    try {
      await expect.poll(control.both).toEqual(['closed', 'hidden'])
      expect(await control.page.locator('[role="alert"]').count()).toBe(0)
      initialForms.set(width, await capsuleForms(control.page))
      expect(control.errors).toEqual([])
    } finally { await control.page.close() }
  }
  return initialForms.get(width)
}

for (const width of [1440, 375]) for (const [failure, respond, problem, refuseOpen] of [
  ['missing', route => route.fulfill({ status: 404, body: 'missing' }), /HTTP 404/i],
  ['not WebAssembly', route => route.fulfill({ status: 200, contentType: 'application/wasm', body: 'not wasm' }), /WebAssembly|wasm|magic/i],
  ['refused at open', undefined, /R_SHAPE.*runtime_open_refused/i, true],
]) test(`a runtime module ${failure} shows one app-level error and normal, inert capsules at ${width}px`, async () => {
  const expected = await normalForms(width)
  const image = structuredClone(cas)
  if (refuseOpen) {
    // The renderer reads the envelope; the actual module checks the full schema at open, before any machine starts.
    image.runtime_open_refused = true
    const runtime = await loadRuntime(await readFile(modulePath))
    expect(() => runtime.open(image)).toThrowError(problem)
  }
  const { page, errors, bar } = await casPage(origin, respond, width, image)
  try {
    const alert = page.locator('[role="alert"]')
    await expect.poll(() => alert.count()).toBe(1)
    expect(await alert.isVisible()).toBe(true)
    expect(await alert.innerText()).toMatch(problem)
    const boxOfAlert = await alert.boundingBox()
    expect(boxOfAlert.x).toBeGreaterThanOrEqual(0)
    expect(boxOfAlert.y).toBeGreaterThanOrEqual(0)
    expect(boxOfAlert.x + boxOfAlert.width).toBeLessThanOrEqual(width)
    expect(boxOfAlert.y + boxOfAlert.height).toBeLessThanOrEqual(width === 375 ? 812 : 900)
    // App level permits either an alert outside the capsule tree or one on its root app capsule.
    expect(await alert.evaluate(element => {
      const owner = element.closest('[data-capsule-id]')
      return owner === null || owner.dataset.renderer === 'app'
    })).toBe(true)
    await expect.poll(() => capsuleForms(page)).toEqual(expected)
    // Keep the multi-capsule coverage: the bar and the text's pop-out must both be present, with their normal names.
    const { show, popOut } = machineBindings(cas)
    const affected = expected.filter(({ id }) => Object.hasOwn(show, id) || Object.hasOwn(popOut, id)).map(({ id }) => id)
    expect(affected).toContain('cas.bar.bottom')
    expect(affected).toContain('cas.pages.home.text')
    for (const id of ['cas.header', 'cas.navigation', 'cas.bar.bottom'])
      expect(await page.locator(`[data-capsule-id="${id}"]`).isVisible()).toBe(true)
    const unchanged = async () => {
      await page.waitForTimeout(150)
      expect(await capsuleForms(page)).toEqual(expected)
      expect(await alert.count()).toBe(1)
      expect(await alert.innerText()).toMatch(problem)
      expect(await bar.getAttribute('data-state')).toBe('closed') // hidden show state
      expect(await page.locator('[data-pop-out="floating"], [data-pop-out-marker]').count()).toBe(0) // docked
      // No running instance may have escaped its initial state, whether fallback states are exposed or omitted.
      expect(await page.evaluate(() => Object.values(window.capsuleMachines?.() ?? {}).every(kinds =>
        Object.entries(kinds).every(([kind, state]) => state === (kind === 'show' ? 'hidden' : 'docked'))))).toBe(true)
    }
    for (const key of ['Enter', ' ']) { await bar.focus(); await page.keyboard.press(key); await unchanged() }
    await bar.click(CORNER); await unchanged()
    const text = page.locator('[data-capsule-id="cas.pages.home.text"]')
    await text.click(); await unchanged()
    for (const key of ['Enter', ' ']) { await text.focus(); await page.keyboard.press(key); await unchanged() }
    const box = await text.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(Number(setting(cas.capsules['cas.pages.home.text'], 'interaction.long_press_ms')) + 250)
    await page.mouse.up(); await unchanged()
    expect(errors).toEqual([])
  } finally { await page.close() }
})
