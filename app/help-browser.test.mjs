// trace: BRN-0007 REQ-0034 IMP-0020 TST-0018
// @vitest-environment node
// Real-browser regressions for the Help panel: F1 (keymaps.default's help binding) on a focused dock tab of CAS opens
// a dialog with the tab's title and help text, which fits the viewport without moving the frame behind it, and Escape
// or its close button gives focus back to the tab. Run by npm test; it builds the app into a temporary folder and needs
// the same browser as screen-check.mjs.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

const outDir = join(tmpdir(), `capsuleer-help-browser-${process.pid}`)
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

// CAS hides its tool bar on a phone; at the narrow widths the test keeps it, so a dock tab can take focus there too.
function image(width) {
  if (width >= 700) return cas
  const kept = structuredClone(cas), capsule = kept.capsules['cas.bar.right'], entry = capsule.settings['placement.phone']
  capsule.settings['placement.phone'] = { ...entry, policy: entry?.policy ?? 'on', layers: { ...entry?.layers, own: { value: 'keep' } } }
  return kept
}
const heights = { 1440: 900, 375: 812, 320: 568 }
const help = 'Activity keeps workspace activity within reach. Select it in the tool dock to show it.'

// Opens CAS at a width with the tool bar open (focus on its edge zone opens it) and focus on the Activity dock tab.
async function focusedTab(width) {
  const page = await browser.newPage({ viewport: { width, height: heights[width] }, deviceScaleFactor: 1 })
  // The page needs the window's focus: keys.ts forgets the focused capsule when the window loses it.
  await page.bringToFront()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: image(width) }))
  await page.goto(`${origin}/?image=/__frame__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id') ?? document.activeElement?.tagName)
  await page.locator('[data-zone-for="cas.bar.right"]').focus()
  const bar = page.locator('[data-capsule-id="cas.bar.right"]')
  await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
  // The opened bar takes focus first (src/frame.tsx); then the tab inside it.
  await expect.poll(focused).toBe('cas.bar.right')
  const tab = page.locator('[data-capsule-id="cas.dock.activity"]')
  await tab.focus()
  await expect.poll(focused).toBe('cas.dock.activity')
  return { page, errors, bar, tab, focused }
}
const boxes = page => page.evaluate(() => ['cas.app', 'cas.bar.right', 'cas.dock', 'cas.dock.activity'].map(id => {
  const { x, y, width, height } = document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
  return { id, x, y, width, height }
}))

for (const width of [1440, 375, 320]) test(`at ${width} px F1 on a dock tab opens its Help, which fits, keeps the frame still and gives focus back`, async () => {
  const { page, errors, bar, focused } = await focusedTab(width)
  try {
    const before = await boxes(page)
    await page.keyboard.press('F1')
    const dialog = page.getByRole('dialog', { name: 'Activity' })
    await expect.poll(() => dialog.count()).toBe(1)
    const shown = await dialog.evaluate(element => ({
      text: element.innerText, inside: element.contains(document.activeElement), modal: element.matches(':modal'),
      box: element.getBoundingClientRect().toJSON(), overflow: [element.scrollWidth - element.clientWidth,
        document.documentElement.scrollWidth - document.documentElement.clientWidth],
      background: getComputedStyle(element).backgroundColor, token: getComputedStyle(element).getPropertyValue('--theme-surface_2').trim(),
    }))
    expect(shown.text).toContain('Activity')
    expect(shown.text).toContain(help)
    expect(shown.text).not.toMatch(/cas\.|_key/)
    expect([shown.inside, shown.modal]).toEqual([true, true])
    // Inside the viewport, with nothing spilling sideways from it or the page.
    expect(shown.box.left).toBeGreaterThanOrEqual(0)
    expect(shown.box.top).toBeGreaterThanOrEqual(0)
    expect(shown.box.right).toBeLessThanOrEqual(width)
    expect(shown.box.bottom).toBeLessThanOrEqual(heights[width])
    expect(shown.overflow).toEqual([0, 0])
    // Drawn from the theme's tokens.
    const hex = cas.theme.tokens.surface_2.value, rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
    expect(shown.token.toLowerCase()).toBe(hex.toLowerCase())
    expect(shown.background).toBe(`rgb(${rgb.join(', ')})`)
    // The frame behind it hasn't moved or resized, and the tool bar is still open.
    expect(await boxes(page)).toEqual(before)
    expect(await bar.getAttribute('data-state')).toBe('open')
    expect(await page.evaluate(() => window.capsuleInput().clashes)).toEqual([])
    await page.keyboard.press('Escape')
    // Gone from the page at once, not only closed.
    await expect.poll(() => page.locator('dialog').count()).toBe(0)
    expect(await focused()).toBe('cas.dock.activity')
    // Its close button closes it as well.
    await page.keyboard.press('F1')
    await expect.poll(() => dialog.count()).toBe(1)
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect.poll(() => dialog.count()).toBe(0)
    expect(await focused()).toBe('cas.dock.activity')
    expect(await bar.getAttribute('data-state')).toBe('open')
    expect(await boxes(page)).toEqual(before)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)

test.skipIf(process.env.CAPSULEER_CAPTURE !== '1')('capture CAS\'s Help panel at desktop width', async () => {
  const { page } = await focusedTab(1440)
  try {
    await page.keyboard.press('F1')
    await expect.poll(() => page.getByRole('dialog', { name: 'Activity' }).count()).toBe(1)
    await page.screenshot({ path: 'screenshots/cas-help-1440x900.png' })
  } finally { await page.close() }
}, 60000)
