// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// Ticket 1519 acceptance tests in a real browser at 1440 px: the app loads the runtime .wasm built from
// crates/capsule-runtime-wasm (in the build and from the dev server), starts casmachines.bar, and CAS's bottom bar (a
// slide bar that opens by hand) is open exactly when the machine is visible, by pointer, keyboard and every close. A
// module that fails to load leaves the frame drawn with a contained error. window.capsuleMachines() reads each
// capsule's machine states ({ 'cas.bar.bottom': { show: 'hidden' } }, ticket 1548), as window.capsuleBoxes() reads
// boxes; the bar's machine is the one its behaviour.show_machine names (machines.bar_show by default). Run by npm test;
// it builds the app into a temporary folder and needs the same browser as screen-check.mjs. On the base commit every
// test fails: the build has no .wasm and window.capsuleMachines is missing.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, createServer, preview } from 'vite'
import { machineBindings } from './src/capsule-machines'

const outDir = join(tmpdir(), `capsuleer-runtime-browser-${process.pid}`)
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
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
async function casPage(at = origin, wasm) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = [], modules = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => { if (new URL(response.url()).pathname.endsWith('.wasm')) modules.push(response) })
  await page.route('**/*', route => route.request().url().startsWith(`${at}/`) ? route.continue() : route.abort())
  if (wasm) await page.route(url => url.pathname.endsWith('.wasm'), wasm)
  await page.route(`${at}/__frame__.json`, route => route.fulfill({ json: cas }))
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
  const built = (await files(outDir)).filter(path => path.endsWith('.wasm'))
  expect(built).toHaveLength(1)
  // It is the module cargo built from crates/capsule-runtime-wasm, byte for byte.
  expect(sha256(await readFile(built[0]))).toBe(sha256(await readFile(modulePath)))
  const { page, errors, modules, both } = await casPage()
  try {
    await expect.poll(both).toEqual(['closed', 'hidden'])
    served(modules)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)

test('npm run dev serves the runtime module and the app starts casmachines.bar from it', async () => {
  const dev = await createServer({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, hmr: false } })
  await dev.listen()
  try {
    const { page, errors, modules, both } = await casPage(`http://127.0.0.1:${dev.httpServer.address().port}`)
    try {
      await expect.poll(both, { timeout: 30000 }).toEqual(['closed', 'hidden'])
      served(modules)
      expect(errors).toEqual([])
    } finally { await page.close() }
  } finally { await dev.close() }
}, 90000)

test('pointer presses open and close CAS\'s bottom bar twice, and the bar is open exactly when casmachines.bar is visible', async () => {
  const { page, errors, bar, both } = await casPage()
  try {
    await expect.poll(both).toEqual(['closed', 'hidden'])
    for (let round = 0; round < 2; round++) {
      await bar.click()
      await expect.poll(both).toEqual(['open', 'visible'])
      await bar.click()
      await expect.poll(both).toEqual(['closed', 'hidden'])
    }
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)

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
    await bar.click()
    await expect.poll(both).toEqual(['closed', 'hidden'])
    await bar.click()
    await expect.poll(both).toEqual(['open', 'visible'])
    await bar.focus()
    await page.keyboard.press(' ')
    await expect.poll(both).toEqual(['closed', 'hidden'])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)

test('every other close of the bottom bar (Escape, the pointer leaving a slide bar) also takes casmachines.bar to hidden', async () => {
  const { page, errors, bar, both } = await casPage()
  try {
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect.poll(both).toEqual(['open', 'visible'])
    await page.keyboard.press('Escape')
    await expect.poll(both).toEqual(['closed', 'hidden'])
    await bar.click()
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
}, 60000)

for (const [failure, respond] of [
  ['missing', route => route.fulfill({ status: 404, body: 'missing' })],
  ['not WebAssembly', route => route.fulfill({ status: 200, contentType: 'application/wasm', body: 'not wasm' })],
]) test(`a runtime module that is ${failure} leaves CAS drawn with a visible, contained error, and its bar no longer opens by React state`, async () => {
  const { page, errors, bar } = await casPage(origin, respond)
  try {
    const alert = page.locator('[role="alert"]')
    // A failed module now affects every bound capsule, including pop-outs, rather than just the first bar.
    const { show, popOut } = machineBindings(cas)
    const drawn = await page.locator('[data-capsule-id]').evaluateAll(elements => elements.map(element => element.dataset.capsuleId))
    const affected = drawn.filter(id => Object.hasOwn(show, id) || Object.hasOwn(popOut, id)).sort()
    expect(affected).toContain('cas.bar.bottom')
    expect(affected).toContain('cas.pages.home.text')
    expect(await alert.evaluateAll(elements => elements.map(element => element.closest('[data-capsule-id]').dataset.capsuleId).sort()))
      .toEqual(affected)
    for (const id of affected) expect(await page.locator(`[data-capsule-id="${id}"] > [role="alert"]`).isVisible()).toBe(true)
    // Contained in a capsule, as the per-capsule error boundary does; the rest of the frame still draws.
    expect(await alert.evaluateAll(elements => elements.every(element => element.closest('[data-capsule-id]') !== null))).toBe(true)
    for (const id of ['cas.header', 'cas.navigation', 'cas.bar.bottom'])
      expect(await page.locator(`[data-capsule-id="${id}"]`).isVisible()).toBe(true)
    // Neither a key nor a press opens it: with no machine, nothing decides the bar is open.
    await bar.focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    expect(await bar.getAttribute('data-state')).toBe('closed')
    await bar.click()
    await page.waitForTimeout(300)
    expect(await bar.getAttribute('data-state')).toBe('closed')
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)
