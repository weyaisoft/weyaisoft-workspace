// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
// trace: REQ-0047 ARC-0022 TST-0032
// @vitest-environment node
// Real-browser regressions for the Help dialog (BRN-0124: the cas.help capsule, src/dialog.tsx): F1 (keymaps.default's
// help binding) on a focused dock tab of CAS opens a dialog with the tab's title and help text, which fits the viewport
// without moving the frame behind it, and Escape or its close button gives focus back to the tab. Run by npm test; it builds the app into a temporary folder and needs
// the same browser as screen-check.mjs.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

const outDir = tempFolder('help-browser')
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
  const kept = structuredClone(cas), capsule = kept.capsules['cas.bar.right']
  setFixed(capsule, 'placement.phone', 'keep')
  return kept
}
const heights = { 1440: 900, 375: 812, 320: 568 }
const help = 'Activity keeps workspace activity within reach. Select it in the tool dock to show it.'

// Opens CAS at a width with the tool bar open (focus on its edge zone opens it) and focus on the Activity dock tab.
async function focusedTab(width, fixture = image(width), locale = 'en-GB') {
  const page = await browser.newPage({ viewport: { width, height: heights[width] }, deviceScaleFactor: 1 })
  // The page needs the window's focus: keys.ts forgets the focused capsule when the window loses it.
  await page.bringToFront()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: fixture }))
  await page.goto(`${origin}/?image=/__frame__.json&locale=${locale}`)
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

test('a missing close name uses the base table to name the close button', async () => {
  const fixture = structuredClone(cas)
  fixture.text['en-GB']['keys.close'] = { ...fixture.text['en-GB']['keys.close'], text: 'Dismiss' }
  fixture.text['fr-FR'] = structuredClone(fixture.text['en-GB'])
  delete fixture.text['fr-FR']['keys.close']
  const { page, focused, errors } = await focusedTab(1440, fixture, 'fr-FR')
  try {
    await page.keyboard.press('F1')
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.count()).toBe(1)
    const close = dialog.getByRole('button', { name: 'Dismiss' })
    expect(await close.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await dialog.innerText()).not.toContain('keys.close')
    await close.click()
    await expect.poll(() => dialog.count()).toBe(0)
    await expect.poll(focused).toBe('cas.dock.activity')
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('when every close name is missing there is no close button, and Escape still closes the dialog', async () => {
  const fixture = structuredClone(cas)
  delete fixture.text['en-GB']['keys.close']
  const { page, focused, errors } = await focusedTab(1440, fixture)
  try {
    await page.keyboard.press('F1')
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.count()).toBe(1)
    expect(await dialog.locator('.capsule-dialog-close').count()).toBe(0)
    expect(await dialog.innerText()).not.toMatch(/\bClose\b|keys\.close/)
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    await expect.poll(focused).toBe('cas.dock.activity')
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('adding a CAS global F1 binding clashes with the built-in focused F1 binding', async () => {
  const fixture = structuredClone(cas), keymap = structuredClone(cas.capsules['keymaps.default'])
  keymap.declaration.id = 'cas.help.keys'
  keymap.settings['content.keymap.bindings'].layers.own.value.bindings = [{
    trigger: { kind: 'chord', chord: { key: 'f1', modifiers: [] } },
    target: { kind: 'action', action: 'help' }, scope: 'global',
  }]
  fixture.capsules['cas.help.keys'] = keymap
  setFixed(fixture.capsules['cas.dock.activity'], 'interaction.keymap', 'cas.help.keys')
  const { page } = await focusedTab(1440, fixture)
  try {
    await page.keyboard.press('F1')
    const input = await page.evaluate(() => window.capsuleInput())
    expect(input.raised).toEqual([])
    expect(input.errors).toEqual([])
    expect(input.clashes.some(clash => ['keymaps.default', 'cas.help.keys'].every(id => clash.keymaps.includes(id)))).toBe(true)
    expect(await page.getByRole('dialog').count()).toBe(0)
  } finally { await page.close() }
})

for (const scope of ['focused', 'global']) test(`Help follows the ${scope} binding's target capsule`, async () => {
  const fixture = structuredClone(cas)
  const bindings = fixture.capsules['keymaps.default'].settings['content.keymap.bindings'].layers.own.value.bindings
  const binding = bindings.find(binding => binding.target.action === 'help')
  binding.scope = scope
  // A focused binding can explicitly name another capsule; a global one defaults to the focused capsule.
  if (scope === 'focused') binding.target.capsule = 'cas.dock.notes'
  const { page } = await focusedTab(1440, fixture)
  try {
    await page.keyboard.press('F1')
    const title = scope === 'focused' ? 'Notes' : 'Activity'
    await expect.poll(() => page.getByRole('dialog', { name: 'Help' }).count()).toBe(1)
    expect(await page.getByRole('dialog').locator('[data-capsule-id="cas.help.subject"]').innerText()).toBe(title)
    expect(await page.getByRole('dialog').innerText()).toContain(scope === 'focused'
      ? 'Notes keeps workspace notes within reach.' : help)
    expect(await page.evaluate(() => window.capsuleInput().clashes)).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440, 375, 320]) test(`at ${width} px F1 on a dock tab opens its Help, which fits, keeps the frame still and gives focus back`, async () => {
  const { page, errors, bar, focused } = await focusedTab(width)
  try {
    const before = await boxes(page)
    await page.keyboard.press('F1')
    const dialog = page.getByRole('dialog', { name: 'Help' })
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
    const rgb = token => `rgb(${[1, 3, 5].map(i => parseInt(cas.theme.tokens[token].value.slice(i, i + 2), 16)).join(', ')})`
    expect(shown.token.toLowerCase()).toBe(cas.theme.tokens.surface_2.value.toLowerCase())
    expect(shown.background).toBe(rgb('surface_2'))
    // The close control is an icon on the title row, named by the text table's keys.close and focused on opening.
    // Its target is at least 24 by 24 px (WCAG 2.2), its icon takes the theme's colour, its focus ring shows, and
    // the title beside it keeps its room.
    const close = dialog.getByRole('button', { name: cas.text['en-GB']['keys.close'].text })
    const control = await close.evaluate(element => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element)
      const title = element.closest('dialog').querySelector('[data-part="title"][data-part-of="cas.help"]')
      return { focused: element === document.activeElement, text: element.textContent.trim(), icon: !!element.querySelector('svg'),
        width: box.width, height: box.height, colour: style.color, ring: [element.matches(':focus-visible'), style.outlineStyle, style.outlineWidth],
        row: Math.abs((box.top + box.bottom) / 2 - (title.getBoundingClientRect().top + title.getBoundingClientRect().bottom) / 2) < 4,
        room: title.getBoundingClientRect().right <= box.left && title.scrollWidth <= title.clientWidth }
    })
    expect(control).toEqual({ focused: true, text: '', icon: true, width: control.width, height: control.height,
      colour: rgb('text_2'), ring: [true, 'solid', '3px'], row: true, room: true })
    expect(Math.min(control.width, control.height)).toBeGreaterThanOrEqual(24)
    // The frame behind it hasn't moved or resized, and the tool bar is still open.
    expect(await boxes(page)).toEqual(before)
    expect(await bar.getAttribute('data-state')).toBe('open')
    expect(await page.evaluate(() => window.capsuleInput().clashes)).toEqual([])
    // Escape, Enter or Space on the focused icon, and a click on it, each close it, gone from the page at once, not
    // only closed, and give focus back to the tab.
    for (const [index, shut] of [() => page.keyboard.press('Escape'), () => page.keyboard.press('Enter'),
      () => page.keyboard.press('Space'), () => close.click()].entries()) {
      if (index) {
        await page.keyboard.press('F1')
        await expect.poll(() => dialog.count()).toBe(1)
        expect(await close.evaluate(element => element === document.activeElement)).toBe(true)
      }
      await shut()
      await expect.poll(() => page.locator('dialog').count()).toBe(0)
      expect(await focused()).toBe('cas.dock.activity')
    }
    expect(await bar.getAttribute('data-state')).toBe('open')
    expect(await boxes(page)).toEqual(before)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Ticket 2748: the floating note's Help lists what it accepts, Reset and Set by their catalogue words, each with how many
// settings it can change, in the cas.help.actions table, inside a dialog that still fits the viewport.
for (const width of [1440, 375]) test(`at ${width} px the floating note's Help shows What you can do, Set and Reset among it`, async () => {
  const page = await browser.newPage({ viewport: { width, height: heights[width] }, deviceScaleFactor: 1 })
  await page.bringToFront()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__frame__.json`, route => route.fulfill({ json: cas }))
    await page.goto(`${origin}/?image=/__frame__.json&locale=en-GB`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const word = key => cas.text['en-GB'][key].text
    await page.locator('[data-capsule-id="cas.floating"]').focus()
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id'))).toBe('cas.floating')
    await page.keyboard.press('F1')
    const dialog = page.getByRole('dialog', { name: word('cas.help.title') })
    await expect.poll(() => dialog.count()).toBe(1)
    expect(await dialog.locator('[data-capsule-id="cas.help.subject"]').innerText()).toBe(word('cas.floating.title'))
    const table = dialog.locator('[data-capsule-id="cas.help.actions"]')
    expect(word('cas.help.can_do')).toBe('What you can do')
    expect(await table.innerText()).toContain(word('cas.help.can_do'))
    const rows = await table.locator('tbody tr').evaluateAll(rows => rows.map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent)))
    // Core 24 (BRN-0135): the orders a command can give it too, which change no setting it counts.
    const actions = ['focus', 'hide', 'move', 'rename', 'reset', 'set', 'show']
    expect(rows.map(row => row[0])).toEqual(actions.map(action => word(`action.${action}.label`)))
    expect(rows.map(row => row[2])).toEqual(actions.map(action => word(`action.${action}.help`)))
    for (const [n, row] of rows.entries()) expect(row[1]).toMatch(['reset', 'set'].includes(actions[n]) ? /^\d+$/ : /^$/)
    const shown = await dialog.evaluate(element => ({ text: element.innerText, box: element.getBoundingClientRect().toJSON(),
      overflow: [element.scrollWidth - element.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth] }))
    expect(shown.text).not.toMatch(/action\.|cas\./)
    expect(shown.box.left).toBeGreaterThanOrEqual(0)
    expect(shown.box.right).toBeLessThanOrEqual(width)
    expect(shown.box.bottom).toBeLessThanOrEqual(heights[width])
    expect(shown.overflow).toEqual([0, 0])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test.skipIf(process.env.CAPSULEER_CAPTURE !== '1')('capture CAS\'s Help panel at desktop width', async () => {
  const { page } = await focusedTab(1440)
  try {
    await page.keyboard.press('F1')
    await expect.poll(() => page.getByRole('dialog', { name: 'Help' }).count()).toBe(1)
    await page.screenshot({ path: 'screenshots/cas-help-1440x900.png' })
  } finally { await page.close() }
})
