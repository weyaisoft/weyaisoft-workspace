// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0012 IMP-0013 TST-0011
// @vitest-environment node
// Ticket 2197: expect icon geometry to fail on main: frameProps still applies the saved/session thickness.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const ID = 'cas.sidebar', outDir = tempFolder('bar-icon')
// The other bars (issue #659: the shell's rail too, a window tall, which would push a bottom bar below the screen), and
// the side bar's switcher, page groups and foot: taller than a 200 px top bar, so only the navigation's own tabs stay, as
// the old navigation bar held.
const HIDDEN = ['cas.header', 'cas.bar.right', 'cas.bar.bottom', 'cas.floating', 'cas.rail', 'cas.sidebar.switcher', 'cas.sidebar.foot',
  'cas.navigation.pages', 'cas.navigation.workspace']
let cas, server, browser, origin
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  const connection = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
  await build({ configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true }, plugins: [{
    name: 'ticket-2197-live-fixture', enforce: 'pre',
    transform(code, id) {
      const path = id.split('?')[0].replaceAll('\\', '/')
      if (path.endsWith('/src/store-watch.ts')) return `export * from ${JSON.stringify(connection)};\nimport { live } from ${JSON.stringify(connection)}; window.__barIconLive = live;\n`
    },
  }] })
  server = await preview({ configLoader: 'runner', logLevel: 'silent', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 250000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
  await rm(outDir, { recursive: true, force: true })
})

for (const width of [1440]) for (const edge of ['left', 'right', 'top', 'bottom']) {
  test(`Done 1: ${edge} icon bar is 40x40 and restores its thickness after changing form at ${width}px`, async () => {
    const image = structuredClone(cas), bar = image.capsules[ID]
    for (const id of HIDDEN) setFixed(image.capsules[id], 'placement.shown', false)
    for (const [key, value] of Object.entries({ 'layout.edge': edge, 'layout.thickness': 200,
      'layout.min_thickness': 52, 'layout.max_thickness': 320, 'layout.resizable': true,
      'behaviour.show': 'always', 'behaviour.push': 'push', 'placement.phone': 'keep', 'placement.display': 'full' }))
      setFixed(bar, key, value)
    const fake = fakeStore({ image, values: [] }), errors = []
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route(`${origin}/api/*`, async route => {
        const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
          { method: request.method(), headers: request.headers(), body: request.postData() })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
      })
      const url = `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann`
      await page.goto(url)
      const element = page.locator(`[data-capsule-id="${ID}"]`)
      await element.waitFor()
      const across = edge === 'left' || edge === 'right'
      const thickness = async () => { const box = await element.boundingBox(); return Math.round(across ? box.width : box.height) }
      expect(await element.getAttribute('data-edge')).toBe(edge)
      expect(await thickness()).toBe(200)
      // A dragged thickness is distinct from the compiled setting: both must survive an icon/full round trip. Since ticket
      // 2397 the drag is also saved as the person's own layout.thickness.
      const grip = await element.locator('.bar-grip').boundingBox(), x = grip.x + grip.width / 2, y = grip.y + grip.height / 2
      const sign = edge === 'left' || edge === 'top' ? 1 : -1
      await page.mouse.move(x, y); await page.mouse.down()
      await page.mouse.move(x + (across ? sign * 10 : 0), y + (across ? 0 : sign * 10), { steps: 3 })
      await page.mouse.up()
      expect(await thickness()).toBe(210)
      const form = async value => {
        setFixed(bar, 'placement.display', value); fake.world.revision++
        await page.evaluate(revision => window.__barIconLive.publish(BigInt(revision), BigInt(revision)), fake.world.revision)
        await expect.poll(() => element.getAttribute('data-form')).toBe(value)
      }
      await form('icon')
      const box = await element.boundingBox(), slot = await page.locator(`[data-slot-for="${ID}"]`).boundingBox()
      expect([Math.round(box.width), Math.round(box.height)], 'the capsule itself takes the icon dimensions').toEqual([40, 40])
      expect(Math.round(across ? slot.width : slot.height), 'the edge reserves icon thickness, with no invisible 200px slot').toBe(40)
      await form('full')
      expect(await thickness(), 'changing form preserves the dragged session thickness').toBe(210)
      expect(bar.settings['layout.thickness'].layers.own.value, 'the compiled thickness is never overwritten with 40').toBe(200)
      // Ticket 2397: the drag is saved once, as the person's own 210, and the icon's 40 is never saved.
      await expect.poll(() => fake.changeSets().length).toBe(1)
      expect(fake.changeSets()[0].set.map(s => [s.value.setting, s.value.scope, s.value.value])).toEqual([['layout.thickness', 'personal', 210]])
      await page.reload()
      await element.waitFor()
      await expect.poll(thickness, 'reload keeps the person\'s saved thickness').toBe(210)
      expect(await page.locator('[role="alert"]').allTextContents()).toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

for (const width of [1440]) for (const edge of ['left', 'right']) for (const fault of ['render', 'stored', 'runtime']) {
  test(`Error fallback: ${fault} error keeps saved and session ${edge} thickness at ${width}px`, async () => {
    const image = structuredClone(cas), bar = image.capsules[ID], values = []
    for (const id of HIDDEN) setFixed(image.capsules[id], 'placement.shown', false)
    for (const [key, value] of Object.entries({ 'layout.edge': edge, 'layout.thickness': 200,
      'layout.min_thickness': 52, 'layout.max_thickness': 320, 'layout.resizable': true,
      'behaviour.show': 'always', 'behaviour.push': 'push', 'behaviour.pop_out': false,
      'placement.phone': 'keep', 'placement.display': 'full' })) setFixed(bar, key, value)
    const healthy = structuredClone(bar.settings), fake = fakeStore({ image, values })
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    try {
      await page.route(`${origin}/api/*`, async route => {
        const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
          { method: request.method(), headers: request.headers(), body: request.postData() })
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
      })
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=ann`)
      const element = page.locator(`[data-capsule-id="${ID}"]`)
      await element.waitFor()
      const thickness = async () => Math.round((await element.boundingBox()).width)
      const publish = async () => {
        fake.world.revision++
        await page.evaluate(revision => window.__barIconLive.publish(BigInt(revision), BigInt(revision)), fake.world.revision)
      }
      for (const expected of [200, 210]) {
        if (expected === 210) {
          const grip = await element.locator('.bar-grip').boundingBox(), x = grip.x + grip.width / 2, y = grip.y + grip.height / 2
          await page.mouse.move(x, y); await page.mouse.down()
          await page.mouse.move(x + (edge === 'left' ? 10 : -10), y, { steps: 3 }); await page.mouse.up()
        }
        expect(await thickness()).toBe(expected)
        setFixed(bar, 'placement.display', 'icon')
        if (fault === 'render') setFixed(bar, 'appearance.icon', 'unknown-icon')
        if (fault === 'stored') values.push(stored(ID, 'appearance.opacity', 'personal', 101, { person: 'ann' }))
        if (fault === 'runtime') {
          setFixed(bar, 'behaviour.pop_out', true)
          setFixed(bar, 'behaviour.pop_out_machine', 'missing.machine')
        }
        await publish()
        await expect.poll(() => element.locator('[role="alert"]').count()).toBeGreaterThan(0)
        await expect.poll(() => element.getAttribute('data-form')).toBe('full')
        expect(await thickness(), 'full error form retains the saved or dragged width').toBe(expected)
        expect(Math.round((await page.locator(`[data-slot-for="${ID}"]`).boundingBox()).width)).toBe(expected)
        // Clearing each error restores icon size without losing either thickness layer. Ticket 2397: the store keeps the
        // person's saved thickness, so clearing the injected value leaves that one in place.
        bar.settings = structuredClone(healthy); values.splice(0, values.length, ...values.filter(v => v.setting === 'layout.thickness'))
        setFixed(bar, 'placement.display', 'icon')
        await publish()
        await expect.poll(() => element.getAttribute('data-form')).toBe('icon')
        expect(await element.locator('[role="alert"]').count()).toBe(0)
        expect(await element.evaluate(e => [e.getBoundingClientRect().width, e.getBoundingClientRect().height])).toEqual([40, 40])
        setFixed(bar, 'placement.display', 'full'); await publish()
        await expect.poll(thickness).toBe(expected)
      }
      expect(bar.settings['layout.thickness'].layers.own.value).toBe(200)
      // Ticket 2397: the one drag is saved once, as the person's own 210; no error form or icon size is ever saved.
      expect(fake.changeSets().map(c => c.set.map(s => [s.value.setting, s.value.scope, s.value.value])))
        .toEqual([[['layout.thickness', 'personal', 210]]])
    } finally { await page.close() }
  })
}
