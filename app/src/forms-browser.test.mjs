// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// @vitest-environment node
// trace: ARC-0015
// The eight display forms on one page in the real browser at 1440 px (src/fixtures/forms.ts on a copy of CAS's
// image). Run by npm test; it builds the app into a temporary folder and needs the same browser as screen-check.mjs.
// With CAPSULEER_CAPTURE=1 it also saves screenshots/forms-1440x900.png.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { displays } from './forms'
import { formsImage } from './fixtures/forms'

const outDir = join(tmpdir(), `capsuleer-forms-browser-${process.pid}`)
let server, browser, origin, image

beforeAll(async () => {
  image = formsImage(JSON.parse(await readFile('cas-image.json', 'utf8')))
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

// Ticket 1158: exercise resolved settings and action routing with a real page. Main has no fold control or handler.
function foldImage(foldable = true, folded = false) {
  const fixture = structuredClone(image)
  const panel = fixture.capsules['forms.full']
  for (const [key, value] of Object.entries({ 'behaviour.foldable': foldable, 'behaviour.folded_default': folded,
    'interaction.keymap': 'forms.fold.keys' })) panel.settings[key] = { policy: 'on', layers: { own: { value } } }
  fixture.capsules['forms.fold.keys'] = { declaration: { id: 'forms.fold.keys', revision: 1, type: { id: 'keymap', version: 1 } },
    renderer: 'keymap', text: { title_key: 'forms.fold.keys.title' }, ports: [], settings: {
      'content.keymap.bindings': { policy: 'on', layers: { own: { value: { bindings: [
        { trigger: { kind: 'chord', chord: { key: 'f', modifiers: ['alt'] } },
          target: { kind: 'action', action: 'fold' }, scope: 'focused' },
      ] } } } },
    } }
  fixture.text['en-GB']['forms.fold.keys.title'] = { text: 'Fold keys' }
  for (const [key, entry] of Object.entries(fixture.text['en-GB'])) if (key.includes('fold')) entry.text = 'Fold fixture'
  return fixture
}

async function openFoldPage(width, options = {}) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
  await page.route(`${origin}/__fold__.json`, route => route.fulfill({ json: foldImage(options.foldable, options.folded) }))
  await page.goto(`${origin}/?image=/__fold__.json&app=forms.app`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  return page
}

for (const width of [1440, 375]) test(`fold control toggles the body by keyboard and keeps its place at ${width}px`, async () => {
  const page = await openFoldPage(width)
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    const heading = capsule.locator(':scope > .capsule-heading')
    const child = page.locator('[data-capsule-id="forms.full.child1"]')
    const control = heading.getByRole('button', { name: 'Fold fixture' })
    expect(await child.isVisible()).toBe(true)
    expect(await control.count()).toBe(1)
    const before = await capsule.boundingBox()
    await control.focus()
    await page.keyboard.press('Enter')
    expect(await heading.isVisible()).toBe(true)
    expect(await child.isVisible()).toBe(false)
    expect((await capsule.boundingBox()).x).toBeCloseTo(before.x, 0)
    expect(await capsule.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Space')
    expect(await child.isVisible()).toBe(true)
    expect(await capsule.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  } finally { await page.close() }
}, 60000)

test('clicking the heading control folds and unfolds the body', async () => {
  const page = await openFoldPage(1440)
  try {
    const control = page.locator('[data-capsule-id="forms.full"] > .capsule-heading').getByRole('button', { name: 'Fold fixture' })
    const child = page.locator('[data-capsule-id="forms.full.child1"]')
    expect(await control.count()).toBe(1)
    await control.click()
    expect(await child.isVisible()).toBe(false)
    await control.click()
    expect(await child.isVisible()).toBe(true)
  } finally { await page.close() }
}, 60000)

test('folded default starts with the heading but no visible body and survives a viewport change', async () => {
  const page = await openFoldPage(1440, { folded: true })
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    expect(await capsule.locator(':scope > .capsule-heading').isVisible()).toBe(true)
    expect(await page.locator('[data-capsule-id="forms.full.child1"]').isVisible()).toBe(false)
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.locator('[data-capsule-id="forms.full.child1"]').isVisible()).toBe(false)
  } finally { await page.close() }
}, 60000)

test('the existing focused key action folds and unfolds the targeted capsule', async () => {
  const page = await openFoldPage(1440)
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    const child = page.locator('[data-capsule-id="forms.full.child1"]')
    await capsule.focus()
    await page.keyboard.press('Alt+f')
    expect(await child.isVisible()).toBe(false)
    expect(await capsule.evaluate(element => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Alt+f')
    expect(await child.isVisible()).toBe(true)
  } finally { await page.close() }
}, 60000)

test('a routed fold action toggles only its target capsule', async () => {
  const page = await openFoldPage(1440)
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    const child = page.locator('[data-capsule-id="forms.full.child1"]')
    const other = page.locator('[data-capsule-id="forms.plain.child1"]')
    await capsule.evaluate(element => element.dispatchEvent(new CustomEvent('capsule-dispatch', {
      bubbles: true, detail: { capsule: 'forms.full', target: { kind: 'action', action: 'fold' } },
    })))
    expect(await child.isVisible()).toBe(false)
    expect(await other.isVisible()).toBe(true)
    await capsule.evaluate(element => element.dispatchEvent(new CustomEvent('capsule-dispatch', {
      bubbles: true, detail: { capsule: 'forms.full', target: { kind: 'action', action: 'fold' } },
    })))
    expect(await child.isVisible()).toBe(true)
  } finally { await page.close() }
}, 60000)

test('non-foldable capsules have no fold control and ignore the fold key', async () => {
  const page = await openFoldPage(1440, { foldable: false, folded: true })
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    expect(await capsule.locator(':scope > .capsule-heading').getByRole('button', { name: 'Fold fixture' }).count()).toBe(0)
    await capsule.focus()
    await page.keyboard.press('Alt+f')
    expect(await page.locator('[data-capsule-id="forms.full.child1"]').isVisible()).toBe(true)
  } finally { await page.close() }
}, 60000)

test('README records that per-person fold state needs the store', async () => {
  const readme = await readFile('README.md', 'utf8')
  expect(readme).toMatch(/fold_kept/i)
  expect(readme).toMatch(/fold[^\n]*(?:store|persist)|(?:store|persist)[^\n]*fold/i)
})

test('at 1440 px all eight forms draw on one page, visible, themed and as their form says', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  try {
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/__forms__.json`, route => route.fulfill({ json: image }))
    await page.goto(`${origin}/?image=/__forms__.json&app=forms.app`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const drawn = await page.evaluate(displays => Object.fromEntries(displays.map(form => {
      const element = document.querySelector(`[data-capsule-id="forms.${form}"]`), box = element.getBoundingClientRect()
      const style = getComputedStyle(element), heading = element.querySelector(':scope > .capsule-heading')
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      const children = [1, 2].map(n => document.querySelector(`[data-capsule-id="forms.${form}.child${n}"]`)?.getBoundingClientRect())
      return [form, { form: element.dataset.form, inView: box.width > 0 && box.height > 0 && box.bottom <= innerHeight && box.right <= innerWidth,
        atCentre: element.contains(hit), colour: style.color, border: style.borderTopWidth,
        headingHeight: heading ? Math.round(heading.getBoundingClientRect().height) : 0,
        icon: element.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null,
        row: children.every(Boolean) && Math.round(children[0].top) === Math.round(children[1].top),
        children: children.filter(Boolean).length }]
    })), displays)
    const text = 'rgb(230, 233, 239)'
    for (const form of displays) {
      expect(drawn[form], form).toMatchObject({ form, inView: true, atCentre: true, colour: text })
      expect(drawn[form].children, form).toBe(['full', 'plain', 'toolbar'].includes(form) ? 2 : 0)
    }
    expect(drawn.icon.icon).toBe('Shown icon')
    expect(drawn.icon.headingHeight).toBe(0)
    expect([drawn.plain.border, drawn.inline.border, drawn.full.border]).toEqual(['0px', '0px', '1px'])
    // full stacks its children in a column, toolbar lays them in a row.
    expect([drawn.full.row, drawn.toolbar.row]).toEqual([false, true])
    // line and inline keep to one line of the title size (15 px at line height 1.5).
    for (const form of ['line', 'inline', 'compact', 'control']) expect(drawn[form].headingHeight, form).toBeLessThanOrEqual(23)
    // inline flows in text: it stays inline, as wide as its own words, on the line it shares with the text either side.
    const flow = await page.evaluate(() => {
      const box = id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
      const inline = document.querySelector('[data-capsule-id="forms.inline"]')
      const words = inline.querySelector(':scope > .capsule-heading').getBoundingClientRect()
      return { display: getComputedStyle(inline).display, width: box('forms.inline').width, words: words.width,
        host: inline.closest('.capsule-host').getBoundingClientRect().width,
        tops: ['forms.before', 'forms.inline', 'forms.after'].map(id => Math.round(box(id).top)),
        lefts: ['forms.before', 'forms.inline', 'forms.after'].map(id => box(id).left) }
    })
    expect(['inline', 'inline-block']).toContain(flow.display)
    expect(flow.width).toBeCloseTo(flow.words, 0)
    expect(flow.width).toBeLessThan(flow.host / 4)
    expect(new Set(flow.tops).size).toBe(1)
    expect(flow.lefts[0]).toBeLessThan(flow.lefts[1])
    expect(flow.lefts[1]).toBeLessThan(flow.lefts[2])
    expect(await page.evaluate(() => window.capsuleBoxes().length)).toBe(await page.locator('[data-capsule-id]').count())
    expect(errors).toEqual([])
    if (process.env.CAPSULEER_CAPTURE === '1') await page.screenshot({ path: 'screenshots/forms-1440x900.png' })
  } finally { await page.close() }
}, 60000)

// A capsule in each form that clips or hides content, each with an error: the icon an icon name outside the set, the
// others a Design token the theme lacks; CAS's navigation closed to a rail and its status bar to a strip.
function broken() {
  const error = { 'design.parts': { head: { base: { background: { token: 'sunset' } } } } }
  const own = (capsule, key, value) => {
    const entry = capsule.settings[key]
    capsule.settings[key] = { ...entry, policy: entry?.policy ?? 'on', layers: { ...entry?.layers, own: { value } } }
  }
  const json = formsImage(image, { 'forms.icon': { 'appearance.icon': 'star' }, 'forms.control': error, 'forms.line': error, 'forms.inline': error })
  for (const [id, values] of [['cas.navigation', { 'behaviour.show': 'slide', 'behaviour.closed': 'rail', ...error }], ['cas.bar.bottom', error]])
    for (const [key, value] of Object.entries(values)) own(json.capsules[id], key, value)
  return json
}

for (const [width, height] of [[1440, 900], [375, 812]]) test(`at ${width} px a capsule showing its error shows the whole alert, whatever its form`, async () => {
  const page = await browser.newPage({ viewport: { width, height } })
  try {
    const json = broken()
    await page.route(`${origin}/__forms__.json`, route => route.fulfill({ json }))
    const shown = []
    for (const [app, ids] of [['forms.app', ['forms.icon', 'forms.control', 'forms.line', 'forms.inline']], ['cas.app', ['cas.navigation', 'cas.bar.bottom']]]) {
      await page.goto(`${origin}/?image=/__forms__.json&app=${app}`)
      await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      shown.push(...await page.evaluate(ids => ids.map(id => {
        const capsule = document.querySelector(`[data-capsule-id="${id}"]`), alert = capsule?.querySelector(':scope > [role="alert"]')
        if (!alert) return `${id}: no alert`
        const a = alert.getBoundingClientRect(), c = capsule.getBoundingClientRect()
        if (!a.width || !a.height) return `${id}: an empty alert`
        if (a.left < c.left - 0.5 || a.right > c.right + 0.5 || a.top < c.top - 0.5 || a.bottom > c.bottom + 0.5) return `${id}: the alert reaches outside the capsule`
        for (let element = alert; ; element = element.parentElement) {
          if (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight) return `${id}: ${element === capsule ? 'the capsule' : element.tagName} clips the alert`
          if (element === capsule) break
        }
        return `${id}: shown in ${capsule.dataset.form}`
      }), ids))
    }
    expect(shown).toEqual(['forms.icon', 'forms.control', 'forms.line', 'forms.inline', 'cas.navigation', 'cas.bar.bottom'].map(id => `${id}: shown in full`))
  } finally { await page.close() }
}, 60000)

test('the icon is its capsule\'s icon Design part: its style reaches the glyph', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  try {
    const styled = formsImage(JSON.parse(await readFile('cas-image.json', 'utf8')),
      { 'forms.icon': { 'design.parts': { icon: { base: { text_colour: '#ff0000' } } } } })
    await page.route(`${origin}/__forms__.json`, route => route.fulfill({ json: styled }))
    await page.goto(`${origin}/?image=/__forms__.json&app=forms.app`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const glyph = await page.evaluate(() => {
      const svg = document.querySelector('[data-capsule-id="forms.icon"] [data-part="icon"] svg'), style = getComputedStyle(svg)
      return [style.color, style.stroke]
    })
    expect(glyph).toEqual(['rgb(255, 0, 0)', 'rgb(255, 0, 0)'])
  } finally { await page.close() }
}, 60000)
