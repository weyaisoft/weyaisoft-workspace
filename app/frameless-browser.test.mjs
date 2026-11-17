// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0030 REQ-0032 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// @vitest-environment node
// Ticket 1657, narrowed by the lead: existing floating bars overlap page content; no free floating placement.
// Expected red: own decorations and titles remain, and the fixed float wrapper wins regardless of settings.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setting } from './src/image'
import { setFixed } from './src/fixtures/compiled'
import { PROFILE, STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const PAGE = 'cas.pages.home', TEXT = 'cas.pages.home.text', PANEL = 'cas.sidebar', BAR = 'cas.bar.bottom'
const FRAMELESS = 'appearance.frameless', TITLE = 'appearance.show_title', LAYER = 'layout.layer', TOP = 'layout.on_top'
const outDir = tempFolder('frameless-browser')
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
const capsule = (page, id) => page.locator(`[data-capsule-id="${id}"]`)
async function open(image, width, values) {
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  if (values) {
    const fake = fakeStore({ image, values })
    await page.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
        { method: request.method(), headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
    })
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
  } else {
    await page.route(`${origin}/__frameless__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__frameless__.json`)
  }
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  const alerts = await page.locator('[role="alert"]').allTextContents()
  expect(alerts, alerts.join('\n')).toEqual([])
  return { page, errors }
}
async function tabsReach(page, ids) {
  const seen = new Set()
  await capsule(page, 'cas.app').focus()
  for (let step = 0; step < 200 && ids.some(id => !seen.has(id)); step++) {
    await page.keyboard.press('Tab')
    seen.add(await page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id')))
  }
  for (const id of ids) expect(seen.has(id), `${id} must remain a keyboard stop`).toBe(true)
}
async function hiddenTitle(page, image, id) {
  const title = image.text['en-GB'][image.capsules[id].text.title_key].text
  const titles = capsule(page, id).getByText(title, { exact: true })
  expect(await titles.count() ? await titles.first().isVisible() : false).toBe(false)
  expect(await capsule(page, id).getAttribute('aria-label')).toBe(title)
}

for (const width of [1440]) test(`frameless and title-less keeps only its normal text content at ${width}px`, async () => {
  const image = structuredClone(cas)
  for (const [key, value] of Object.entries({ [FRAMELESS]: true, [TITLE]: false,
    'design.parts': { page: { base: { background: '#123456', border_width: 4, border_style: 'solid', shadow: 'deep' } } } }))
    setFixed(image.capsules[PAGE], key, value)
  const { page, errors } = await open(image, width)
  try {
    const style = await capsule(page, PAGE).evaluate(element => {
      const s = getComputedStyle(element)
      return { background: s.backgroundColor, image: s.backgroundImage, border: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
        shadow: s.boxShadow, opacity: s.opacity }
    })
    expect(style).toEqual({ background: 'rgba(0, 0, 0, 0)', image: 'none', border: ['0px', '0px', '0px', '0px'], shadow: 'none', opacity: '1' })
    await hiddenTitle(page, image, PAGE)
    expect(await capsule(page, TEXT).isVisible()).toBe(true)
    expect(await capsule(page, TEXT).getByText(image.text['en-GB'][image.capsules[TEXT].text.title_key].text, { exact: true }).isVisible()).toBe(true)
    const childStyle = await capsule(page, TEXT).evaluate(element => {
      const s = getComputedStyle(element); return [s.backgroundColor, s.borderTopWidth, s.opacity]
    })
    expect(childStyle[0]).not.toBe('rgba(0, 0, 0, 0)')
    expect(parseFloat(childStyle[1])).toBeGreaterThan(0)
    expect(childStyle[2]).toBe('1')
    const boxes = await page.evaluate(() => window.capsuleBoxes())
    for (const id of [PAGE, TEXT]) {
      expect(boxes.filter(box => box.id === id)).toHaveLength(1)
      expect(boxes.find(box => box.id === id).box.width).toBeGreaterThan(0)
      expect(boxes.find(box => box.id === id).box.height).toBeGreaterThan(0)
    }
    await tabsReach(page, [PAGE, TEXT])
    await page.screenshot({ path: join(outDir, `frameless-content-${width}.png`) })
    expect(errors).toEqual([])
  } finally { await page.close() }
})

function overlapImage(panelTop, panelLayer, barTop, barLayer) {
  const image = structuredClone(cas)
  // Page policy turns its layer settings off. An existing bar, placed in the page's main host, supplies ordinary
  // stackable content behind the bottom bar. This uses existing placement, not a new floating-position mechanism.
  for (const [key, value] of Object.entries({ 'placement.target': `${PAGE}/main`, 'placement.order': 99, 'placement.phone': 'keep',
    [TOP]: panelTop, [LAYER]: panelLayer }))
    setFixed(image.capsules[PANEL], key, value)
  // Issue #659 made cas.navigation a group, which takes no layer settings; the side bar that holds it is the bar here.
  const title = image.capsules['cas.navigation.home'].text.title_key
  image.text['en-GB'][title].text = 'Stacking content '.repeat(300)
  for (const [key, value] of Object.entries({ 'behaviour.show': 'always', 'behaviour.push': 'float', 'layout.thickness': 96,
    'placement.phone': 'keep', [TOP]: barTop, [LAYER]: barLayer })) setFixed(image.capsules[BAR], key, value)
  return image
}
async function overlapWinner(page, barId = BAR) {
  return page.evaluate(({ panelId, barId }) => {
    const panel = document.querySelector(`[data-capsule-id="${panelId}"]`), bar = document.querySelector(`[data-capsule-id="${barId}"]`)
    const a = panel.getBoundingClientRect(), b = bar.getBoundingClientRect()
    const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right), top = Math.max(a.top, b.top), bottom = Math.min(a.bottom, b.bottom)
    if (right - left < 10 || bottom - top < 10) throw Error('fixture must have a real overlap')
    const x = (left + right) / 2, documentY = scrollY + (top + bottom) / 2
    scrollTo(0, documentY - innerHeight / 2)
    const hit = document.elementFromPoint(x, documentY - scrollY)
    return bar.contains(hit) ? barId : panel.contains(hit) ? panelId : hit?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')
  }, { panelId: PANEL, barId })
}
for (const width of [1440]) for (const [name, panelTop, panelLayer, barTop, barLayer, winner] of [
  ['higher bar layer', false, 1, false, 2, BAR], ['higher content layer', false, 2, false, 1, PANEL],
  ['bar on_top beats content layer 99', false, 99, true, 1, BAR],
  ['content on_top beats bar layer 99', true, 1, false, 99, PANEL],
  ['two on_top capsules use layer', true, 99, true, 1, PANEL],
  ['equal priorities retain the current float order', false, 1, false, 1, BAR],
]) test(`${name} at ${width}px`, async () => {
  const image = overlapImage(panelTop, panelLayer, barTop, barLayer), { page, errors } = await open(image, width)
  try {
    expect(await overlapWinner(page)).toBe(winner)
    await tabsReach(page, [PANEL, BAR])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`two floating bars on one edge retain their separate priorities at ${width}px`, async () => {
  const image = overlapImage(false, 50, false, 1), higher = 'cas.header'
  setFixed(image.capsules[BAR], 'layout.edge_order', 1)
  for (const [key, value] of Object.entries({ 'layout.edge': 'bottom', 'layout.edge_order': 2, 'behaviour.push': 'float',
    'layout.thickness': 96, 'placement.phone': 'keep', [LAYER]: 99, [TOP]: false })) setFixed(image.capsules[higher], key, value)
  const { page } = await open(image, width)
  try {
    // Giving the shared float wrapper its highest child's priority would incorrectly lift the lower bar too.
    expect(await overlapWinner(page, BAR)).toBe(PANEL)
    expect(await overlapWinner(page, higher)).toBe(higher)
  } finally { await page.close() }
})

for (const scope of ['shared', 'personal']) test(`stored ${scope} values control all four settings across stacking contexts`, async () => {
  const image = overlapImage(false, 1, false, 99)
  setFixed(image.capsules[PANEL], FRAMELESS, false); setFixed(image.capsules[PANEL], TITLE, true)
  const values = [[FRAMELESS, true], [TITLE, false], [TOP, true], [LAYER, 2]].map(([key, value]) => stored(PANEL, key, scope, value))
  const { page, errors } = await open(image, 1440, values)
  try {
    await hiddenTitle(page, image, PANEL)
    expect(await capsule(page, PANEL).evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
    expect(await overlapWinner(page)).toBe(PANEL)
    await tabsReach(page, [PANEL, BAR])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`frameless removes a floating bar's own shadow without hiding its text at ${width}px`, async () => {
  const image = overlapImage(false, 1, true, 99)
  setFixed(image.capsules[BAR], FRAMELESS, true); setFixed(image.capsules[BAR], TITLE, false)
  setFixed(image.capsules[TEXT], 'placement.target', `${BAR}/body`)
  const { page } = await open(image, width)
  try {
    expect(await capsule(page, BAR).evaluate(element => {
      const style = getComputedStyle(element); return { shadow: style.boxShadow, opacity: style.opacity }
    })).toEqual({ shadow: 'none', opacity: '1' })
    await hiddenTitle(page, image, BAR)
    expect(await capsule(page, TEXT).isVisible()).toBe(true)
    expect(await capsule(page, TEXT).getByText(image.text['en-GB'][image.capsules[TEXT].text.title_key].text, { exact: true }).isVisible()).toBe(true)
    expect(await overlapWinner(page)).toBe(BAR)
    await tabsReach(page, [BAR, TEXT])
  } finally { await page.close() }
})

for (const width of [1440]) test(`title-less Fold and Help remain keyboard and menu actions at ${width}px`, async () => {
  const image = structuredClone(cas), id = 'cas.dock'
  setFixed(image.capsules['cas.bar.right'], 'behaviour.show', 'always')
  setFixed(image.capsules['cas.bar.right'], 'placement.phone', 'keep')
  for (const [key, value] of Object.entries({ [FRAMELESS]: true, [TITLE]: false, 'behaviour.foldable': true }))
    setFixed(image.capsules[id], key, value)
  const bindings = setting(image.capsules['keymaps.default'], 'content.keymap.bindings')
  setFixed(image.capsules['keymaps.default'], 'content.keymap.bindings', { bindings: [...bindings.bindings,
    { trigger: { kind: 'chord', chord: { key: 'f', modifiers: ['alt'] } }, target: { kind: 'action', action: 'fold' }, scope: 'focused' }] })
  const { page } = await open(image, width)
  try {
    await hiddenTitle(page, image, id)
    const panel = capsule(page, id), notes = capsule(page, 'cas.dock.notes')
    await panel.focus(); await page.keyboard.press('Alt+f')
    expect(await notes.count()).toBe(0)
    await page.keyboard.press('Alt+f'); expect(await notes.isVisible()).toBe(true)
    await page.keyboard.press('Shift+F10')
    const fold = page.getByRole('menuitem', { name: /^Fold/ })
    expect(await fold.getAttribute('aria-disabled')).not.toBe('true')
    await fold.focus(); await page.keyboard.press('Enter'); expect(await notes.count()).toBe(0)
    await panel.focus(); await page.keyboard.press('F1')
    expect(await page.getByRole('dialog').isVisible()).toBe(true)
    await page.keyboard.press('Escape')
    await panel.focus(); await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: /^Help/ }).focus(); await page.keyboard.press('Enter')
    expect(await page.getByRole('dialog').isVisible()).toBe(true)
  } finally { await page.close() }
})
