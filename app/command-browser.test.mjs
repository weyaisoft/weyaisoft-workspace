// trace: BRN-0026 REQ-0047 ARC-0022 TST-0032
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// @vitest-environment node
// Ticket 2785: CAS's command line (packages/cas/frame/bar.bottom.command.json) in the built app against the store's
// fake, as history-browser.test.mjs, at 1440 and 375 px and with the keyboard alone. Tab reaches the field with its focus
// visible; the done line's command saves one change set (one History entry), the note fades to 60% and the Home tab
// reads Start, and the field clears and says Saved, with the bar open around it throughout and focus still in the field:
// the store refresh after the save keeps the bar's machine state (src/bar-runtime.ts) and the line's Saved
// (src/command.tsx). A refused command keeps its text, shows its reason and choices under the field and saves nothing;
// Escape clears it. The command line fits the viewport.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'

const PERSON = 'ann', LINE = 'cas.bar.bottom.command'
const DONE = 'cas.floating set setting appearance.opacity value 60 : cas.header.home set setting text.name value "Start"'
const outDir = join(tmpdir(), `capsuleer-command-browser-${process.pid}`)
let browser, server, origin, cas
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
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

const word = key => cas.text['en-GB'][key].text
async function withStore(width, run) {
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const fake = fakeStore({ image: cas, values: [], at: origin }), errors = []
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/v1/database/**`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  let pointer = 0
  await page.exposeFunction('countPointer', () => { pointer++ })
  await page.addInitScript(() => addEventListener('pointerdown', () => window.countPointer(), true))
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
    // The bottom bar starts closed to its strip; Tab opens it on the way to its field.
    await page.locator('[data-capsule-id="cas.bar.bottom"]').waitFor({ state: 'attached' })
    await run(page, fake)
    expect(pointer).toBe(0)
    expect(errors).toEqual([])
  } finally { await context.close() }
}
// Tab until the command line's field has focus, as a person would: the bottom bar opens manually (its behaviour.opens),
// so Enter on the bar opens it, and the next Tab enters it.
async function tabTo(page) {
  const path = []
  for (let n = 0; n < 200; n++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => `${document.activeElement?.closest('[data-capsule-id]')?.dataset.capsuleId}:${document.activeElement?.tagName}`)
    if (at === `${LINE}:INPUT`) return
    if (at === 'cas.bar.bottom:SECTION' && await page.locator('[data-capsule-id="cas.bar.bottom"]').getAttribute('data-state') === 'closed') {
      await page.keyboard.press('Enter')
      await expect.poll(() => page.locator('[data-capsule-id="cas.bar.bottom"]').getAttribute('data-state')).toBe('open')
    }
    path.push(at)
  }
  throw Error(`Tab never reached the command line: ${path.slice(0, 60).join(' ')}`)
}

for (const width of [1440, 375]) {
  test(`at ${width} px the command line saves the done line's command as one change set`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input')
      await tabTo(page)
      expect(await line.getAttribute('data-renderer')).toBe('command')
      // Its label is the capsule's title, and its focus is visible.
      expect(await input.evaluate(e => e.labels[0].textContent)).toBe(word('cas.bar.bottom.command.title'))
      expect(await input.evaluate(e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none' &&
        parseFloat(getComputedStyle(e).outlineWidth) >= 2)).toBe(true)
      // It fits the viewport, with the field wide enough to type in.
      const box = await input.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(width === 375 ? 812 : 900)
      expect(box.width).toBeGreaterThanOrEqual(120)
      // Typing saves nothing.
      await page.keyboard.type(DONE)
      expect(fake.changeSets()).toHaveLength(0)
      const before = fake.world.log.length
      // From Enter on, every frame sees the bottom bar open with the field in it.
      await page.evaluate(line => {
        window.barSeen = new Set()
        const look = () => {
          const bar = document.querySelector('[data-capsule-id="cas.bar.bottom"]')
          window.barSeen.add(`${bar?.getAttribute('data-state')}:${!!bar?.querySelector(`[data-capsule-id="${line}"] input`)}`)
          requestAnimationFrame(look)
        }
        look()
      }, LINE)
      await page.keyboard.press('Enter')
      await expect.poll(() => fake.changeSets().length).toBe(1)
      expect(fake.world.log.length).toBe(before + 1)
      const [change] = fake.changeSets()
      expect(change.intent).toBe(`Command: ${DONE}`)
      expect(change.set.map(s => [s.value.capsule, s.value.setting, s.value.value, s.value.scope, s.value.person])).toEqual([
        ['cas.floating', 'appearance.opacity', 60, 'personal', PERSON], ['cas.header.home', 'text.name', 'Start', 'personal', PERSON]])
      expect(change.reset).toEqual([])
      // The note fades and the Home tab reads Start.
      await expect.poll(() => page.locator('[data-capsule-id="cas.floating"]').evaluate(e => getComputedStyle(e).opacity)).toBe('0.6')
      await expect.poll(() => page.locator('[data-capsule-id="cas.header.home"]').textContent()).toContain('Start')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      // The field is clear, still has focus, and says Saved.
      await expect.poll(() => line.locator('[role="status"]').textContent(), { timeout: 5000 }).toBe(word('cas.command.saved'))
      expect(await input.inputValue()).toBe('')
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      expect(await page.evaluate(() => [...window.barSeen])).toEqual(['open:true'])
    })
  })

  test(`at ${width} px a refused command saves nothing and shows its reason and choices until Escape`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input')
      await tabTo(page)
      const text = 'cas.floating rename value x'
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
      const alert = line.getByRole('alert')
      await expect.poll(() => alert.textContent()).toContain('cas.floating has no action rename.')
      expect(await alert.textContent()).toBe('Not saved. cas.floating has no action rename.Choices: reset, set')
      expect(await input.inputValue()).toBe(text)
      expect(await input.getAttribute('aria-invalid')).toBe('true')
      // The reason sits under the field and inside the viewport.
      const [field, reason] = [await input.boundingBox(), await alert.boundingBox()]
      expect(reason.y).toBeGreaterThanOrEqual(field.y + field.height - 1)
      expect(reason.x + reason.width).toBeLessThanOrEqual(width + 1)
      expect(fake.changeSets()).toHaveLength(0)
      // Escape clears the text and the reason, keeps focus in the field, and closes nothing.
      await page.keyboard.press('Escape')
      expect(await input.inputValue()).toBe('')
      expect(await line.getByRole('alert').count()).toBe(0)
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      expect(fake.changeSets()).toHaveLength(0)
    })
  })
}

test('without a store the command line says the store\'s reason and saves nothing', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`${origin}/`)
    const line = page.locator(`[data-capsule-id="${LINE}"]`)
    await page.locator('[data-capsule-id="cas.bar.bottom"]').waitFor({ state: 'attached' })
    await tabTo(page)
    await page.keyboard.type('cas.floating set setting appearance.opacity value 60')
    await page.keyboard.press('Enter')
    await expect.poll(() => line.getByRole('alert').textContent()).toBe(`Not saved. ${word('cas.setting.no_store')}`)
    expect(errors).toEqual([])
  } finally { await page.close() }
})
