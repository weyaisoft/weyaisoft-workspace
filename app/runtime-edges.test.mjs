// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 TST-0025
// @vitest-environment node
// trace: REQ-0023 REQ-0036 ARC-0012 ARC-0013 IMP-0012
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { loadRuntime, RuntimeRefusal } from './src/runtime'
import { setting } from './src/image'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const BAR = 'casmachines.bar', outDir = tempFolder('runtime-edges')
let server, browser, origin, cas, bytes
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  // Nothing here moves a capsule, so the layout stays locked: unlocked, the Editing the layout bar sits over the bottom bar.
  cas.capsules['cas.shell'].settings['layout.locked'].layers.own.value = true
  bytes = await readFile('../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm')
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

test('Response and offset byte views load; closing a session releases it without affecting another', async () => {
  const padded = new Uint8Array(bytes.length + 8)
  padded.set(bytes, 4)
  const runtime = await loadRuntime(padded.subarray(4, 4 + bytes.length))
  const first = runtime.open(cas), second = runtime.open(cas)
  first.start(BAR); second.start(BAR)
  first.close(); first.close()
  for (const call of [() => first.state(BAR), () => first.start(BAR), () => first.event(BAR, 'gesture.press')]) {
    expect(call).toThrow(RuntimeRefusal)
    try { call() } catch (error) { expect(error.code).toBe('R_SESSION') }
  }
  expect(second.state(BAR)).toBe('hidden')
  second.close()
  const responseRuntime = await loadRuntime(new Response(bytes))
  const session = responseRuntime.open(cas)
  expect(session.start(BAR).state).toBe('hidden')
  session.close()
})

async function open(image = cas, wasm, width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route(`${origin}/__edge__.json`, route => route.fulfill({ json: image }))
  if (wasm) await page.route(url => url.pathname.endsWith('.wasm'), wasm)
  await page.goto(`${origin}/?image=/__edge__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
  // Ticket 1548: the bar's own machine instance, read per capsule.
  const both = async () => [await bar.getAttribute('data-state'), await page.evaluate(id => window.capsuleMachines()[id]?.show, 'cas.bar.bottom')]
  return { page, bar, both, errors }
}

test('window blur closes the machine, restores focus, and the next press still opens it', async () => {
  const { page, bar, both, errors } = await open()
  try {
    await bar.focus(); await page.keyboard.press('Enter')
    await expect.poll(both).toEqual(['open', 'visible'])
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect.poll(both).toEqual(['closed', 'hidden'])
    expect(await bar.evaluate(element => document.activeElement === element)).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(both).toEqual(['open', 'visible'])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Ticket 1548: the missing machine is the one the bar's behaviour.show_machine resolves to (its own since goal 12d). A
// whole-runtime failure leaves no machine running; a missing bar machine is that bar's alone.
for (const [failure, image, wasm, whole] of [
  ['network failure', () => cas, route => route.abort(), true],
  ['missing ABI', () => cas, route => route.fulfill({ contentType: 'application/wasm', body: Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]) }), true],
  ['missing machine', () => { const image = structuredClone(cas); delete image.machines[setting(cas.capsules['cas.bar.bottom'], 'behaviour.show_machine')]; return image }, undefined, false],
]) for (const width of whole ? [1440] : [1440]) test(whole ? `${failure} shows one app-level alert at ${width}px` : `${failure} stays inside the bar and cannot open it through view state`, async () => {
  const { page, bar, errors } = await open(image(), wasm, width)
  try {
    // Ticket 1640 changes whole-runtime faults only; the missing-machine assertions remain capsule-local.
    const alert = whole ? page.locator('[role="alert"]') : bar.locator('[role="alert"]')
    if (whole) {
      await expect.poll(() => alert.count()).toBe(1)
      expect(await alert.evaluate(element => {
        const owner = element.closest('[data-capsule-id]')
        return owner === null || owner.dataset.renderer === 'app'
      })).toBe(true)
      expect(await alert.innerText()).toMatch(failure === 'missing ABI' ? /missing.*runtime ABI/i : /fetch|network/i)
      expect(await bar.getAttribute('data-form')).toBe(setting(cas.capsules['cas.bar.bottom'], 'behaviour.closed'))
      expect(await page.locator('[data-pop-out="floating"], [data-pop-out-marker]').count()).toBe(0)
    }
    expect(await alert.isVisible()).toBe(true)
    expect(await page.locator('[data-capsule-id="cas.header"]').isVisible()).toBe(true)
    await bar.focus(); await page.keyboard.press('Enter'); await bar.click()
    expect(await bar.getAttribute('data-state')).toBe('closed')
    if (!whole) expect(await page.evaluate(() => window.capsuleMachines()['cas.bar.bottom']?.show)).toBeUndefined()
    if (whole) {
      expect(await page.locator('[role="alert"]').count()).toBe(1)
      expect(await bar.getAttribute('data-form')).toBe(setting(cas.capsules['cas.bar.bottom'], 'behaviour.closed'))
      expect(await page.evaluate(() => Object.values(window.capsuleMachines()).every(kinds =>
        Object.entries(kinds).every(([kind, state]) => state === (kind === 'show' ? 'hidden' : 'docked'))))).toBe(true)
    }
    expect(errors).toEqual([])
  } finally { await page.close() }
})
