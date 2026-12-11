// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// @vitest-environment node
// trace: ARC-0015
// The eight display forms on one page in the real browser at 1440 px (src/fixtures/forms.ts on a copy of CAS's
// image). Run by npm test; it builds the app into a temporary folder and needs the same browser as screen-check.mjs.
// With CAPSULEER_CAPTURE=1 it also saves screenshots/forms-1440x900.png and screenshots/cas-fold-1440x900.png.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { displays } from './forms'
import { formsImage } from './fixtures/forms'
import { setFixed } from './fixtures/compiled'
import { tempFolder } from '../test-temp.mjs'

const outDir = tempFolder('forms-browser')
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

// Ticket 1158, corrected done lines: keys/raised actions and a heading control, with no menu, refusal or status line.
// Expected on main: controls/localised names are absent; actions/defaults leave bodies visible. The non-foldable
// cases are passing guards. The README limit runs without a browser in forms.test.tsx; other form tests stay unchanged.
function foldImage(foldable = true, folded = false) {
  const fixture = structuredClone(image)
  const panel = fixture.capsules['forms.full']
  for (const [key, value] of Object.entries({ 'behaviour.foldable': foldable, 'behaviour.folded_default': folded,
    'interaction.keymap': 'forms.fold.keys' })) setFixed(panel, key, value)
  fixture.capsules['forms.fold.keys'] = structuredClone(fixture.capsules['keymaps.default'])
  const keys = fixture.capsules['forms.fold.keys']
  keys.declaration.id = 'forms.fold.keys'
  keys.text = { title_key: 'forms.fold.keys.title' }
  setFixed(keys, 'content.keymap.bindings', { bindings: [
        { trigger: { kind: 'chord', chord: { key: 'f', modifiers: ['alt'] } },
          target: { kind: 'action', action: 'fold' }, scope: 'focused' },
      ] })
  fixture.text['en-GB']['forms.fold.keys.title'] = { text: 'Fold keys', source: { text: 'en-GB', path: '/entries/forms.fold.keys.title' } }
  for (const [key, entry] of Object.entries(fixture.text['en-GB'])) if (key.includes('fold')) entry.text = 'Fold fixture'
  return fixture
}

async function openFoldPage(width, options = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const fixture = foldImage(options.foldable, options.folded)
  options.edit?.(fixture)
  await page.route(`${origin}/__fold__.json`, route => route.fulfill({ json: fixture }))
  await page.goto(`${origin}/?image=/__fold__.json&app=forms.app&locale=${options.locale ?? 'en-GB'}`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  return page
}

async function foldBody(page, visible, id = 'forms.full') {
  // Both children make up this fixture's body. A fold must hide all of it; checking only child1 misses partial folds.
  await expect.poll(() => Promise.all([1, 2].map(n => page.locator(`[data-capsule-id="${id}.child${n}"]`).isVisible())))
    .toEqual([visible, visible])
}
async function raiseFold(page, capsule, target = capsule) {
  await page.locator(`[data-capsule-id="${capsule}"]`).evaluate((element, target) => element.dispatchEvent(new CustomEvent('capsule-dispatch', {
    bubbles: true, detail: { capsule: element.dataset.capsuleId, target: { kind: 'action', action: 'fold', capsule: target } },
  })), target)
}

for (const width of [1440]) test(`fold control toggles the body by keyboard and keeps its place at ${width}px`, async () => {
  const page = await openFoldPage(width)
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    const heading = capsule.locator(':scope > .capsule-heading')
    const control = heading.getByRole('button', { name: 'Fold fixture', exact: true })
    await foldBody(page, true)
    expect(await control.count()).toBe(1)
    const before = await capsule.boundingBox()
    const place = await capsule.evaluate(element => ({ parent: element.parentElement.closest('[data-capsule-id]').dataset.capsuleId,
      host: element.parentElement.dataset.host, previous: element.previousElementSibling?.getAttribute('data-capsule-id') }))
    await capsule.focus()
    await page.keyboard.press('Tab')
    expect(await control.evaluate(element => element === document.activeElement)).toBe(true)
    await page.keyboard.press('Enter')
    expect(await heading.isVisible()).toBe(true)
    await foldBody(page, false)
    const after = await capsule.boundingBox()
    expect(after).not.toBeNull()
    expect(after.x).toBeCloseTo(before.x, 0)
    expect(after.y).toBeCloseTo(before.y, 0)
    expect(await capsule.evaluate(element => ({ parent: element.parentElement.closest('[data-capsule-id]').dataset.capsuleId,
      host: element.parentElement.dataset.host, previous: element.previousElementSibling?.getAttribute('data-capsule-id') }))).toEqual(place)
    const button = await control.boundingBox(), head = await heading.boundingBox()
    expect(button.x).toBeGreaterThanOrEqual(head.x - 0.5)
    expect(button.x + button.width).toBeLessThanOrEqual(head.x + head.width + 0.5)
    expect(button.y).toBeGreaterThanOrEqual(head.y - 0.5)
    expect(button.y + button.height).toBeLessThanOrEqual(head.y + head.height + 0.5)
    expect(await capsule.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Space')
    await foldBody(page, true)
    expect(await capsule.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  } finally { await page.close() }
})

test('clicking the heading control folds and unfolds the body', async () => {
  const page = await openFoldPage(1440)
  try {
    const control = page.locator('[data-capsule-id="forms.full"] > .capsule-heading').getByRole('button', { name: 'Fold fixture' })
    expect(await control.count()).toBe(1)
    await control.click()
    await foldBody(page, false)
    await control.click()
    await foldBody(page, true)
  } finally { await page.close() }
})

for (const width of [1440]) test(`folded default starts with the heading but no visible body and survives a viewport change at ${width}px`, async () => {
  const page = await openFoldPage(width, { folded: true })
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    expect(await capsule.locator(':scope > .capsule-heading').isVisible()).toBe(true)
    await foldBody(page, false)
    await page.setViewportSize({ width: 1024, height: 900 })
    await foldBody(page, false)
    const control = capsule.locator(':scope > .capsule-heading').getByRole('button', { name: 'Fold fixture', exact: true })
    expect(await control.count()).toBe(1)
    await control.click()
    await foldBody(page, true)
  } finally { await page.close() }
})

for (const width of [1440]) test(`the existing focused key action folds and unfolds the targeted capsule at ${width}px`, async () => {
  const page = await openFoldPage(width)
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    await capsule.focus()
    await page.keyboard.press('Alt+f')
    expect(await page.evaluate(() => window.capsuleInput().raised.at(-1))).toMatchObject({
      capsule: 'forms.full', target: { kind: 'action', action: 'fold' },
    })
    await foldBody(page, false)
    expect(await capsule.evaluate(element => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Alt+f')
    await foldBody(page, true)
  } finally { await page.close() }
})

test('a routed fold action toggles only its target capsule', async () => {
  const page = await openFoldPage(1440)
  try {
    // As with Help, target.capsule takes precedence over the dispatch source's capsule.
    await raiseFold(page, 'forms.plain', 'forms.full')
    await foldBody(page, false)
    await foldBody(page, true, 'forms.plain')
    await raiseFold(page, 'forms.plain', 'forms.full')
    await foldBody(page, true)
  } finally { await page.close() }
})

// Ticket 1158 review round 1: a bar drawn in full folds too. CAS's header bar resolves behaviour.foldable true and
// names its heading bar_head, not head; the fold action hides its tabs and its heading has one fold control. Issue #659:
// CAS's navigation is a group in the shell's side bar now and the header is hidden, so this copy draws the header again.
for (const width of [1440]) test(`CAS's header bar folds by the fold action and its control at ${width}px`, async () => {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  setFixed(cas.capsules['cas.header'], 'placement.shown', true)
  try {
    await page.route(`${origin}/__header__.json`, route => route.fulfill({ json: cas }))
    await page.goto(`${origin}/?image=/__header__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    const bar = page.locator('[data-capsule-id="cas.header"]')
    const tabs = () => Promise.all(['home', 'settings', 'help'].map(tab => page.locator(`[data-capsule-id="cas.header.${tab}"]`).isVisible()))
    const control = bar.locator(':scope > .capsule-heading > .fold-toggle')
    expect(await bar.getAttribute('data-form')).toBe('full')
    expect(await tabs()).toEqual([true, true, true])
    expect(await control.count()).toBe(1)
    // It keeps its place: its edge, and the side it is fixed to, so folding shortens it towards that edge.
    const place = () => bar.evaluate(element => {
      const box = element.getBoundingClientRect(), edge = element.dataset.edge
      return { edge, side: { top: box.top, bottom: box.bottom, left: box.left, right: box.right }[edge] }
    })
    const before = await place()
    await raiseFold(page, 'cas.header')
    await expect.poll(tabs).toEqual([false, false, false])
    expect(await control.count()).toBe(1)
    expect(await control.getAttribute('aria-expanded')).toBe('false')
    expect(await place()).toEqual(before)
    await control.click()
    await expect.poll(tabs).toEqual([true, true, true])
  } finally { await page.close() }
})

for (const width of [1440]) test(`non-foldable capsules have no fold control and ignore fold actions at ${width}px`, async () => {
  const page = await openFoldPage(width, { foldable: false, folded: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    expect(await capsule.locator(':scope > .capsule-heading').getByRole('button', { name: 'Fold fixture' }).count()).toBe(0)
    await capsule.focus()
    await page.keyboard.press('Alt+f')
    await foldBody(page, true)
    await raiseFold(page, 'forms.plain', 'forms.full')
    await foldBody(page, true)
    expect(await capsule.evaluate(element => element === document.activeElement)).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`a toggled fold survives focus, Help and viewport changes in the session at ${width}px`, async () => {
  const page = await openFoldPage(width)
  try {
    const capsule = page.locator('[data-capsule-id="forms.full"]')
    await capsule.focus()
    await page.keyboard.press('Alt+f')
    await foldBody(page, false)
    await page.locator('[data-capsule-id="forms.plain"]').focus()
    await capsule.evaluate(element => element.dispatchEvent(new CustomEvent('capsule-dispatch', {
      bubbles: true, detail: { capsule: 'forms.full', target: { kind: 'action', action: 'help' } },
    })))
    await page.getByRole('dialog').waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1024, height: 900 })
    await foldBody(page, false)
    await capsule.focus()
    await page.keyboard.press('Alt+f')
    await foldBody(page, true)
  } finally { await page.close() }
})

for (const [name, settings, folded] of [
  ['catalogue defaults', {}, false],
  ['inherited folded default', { 'behaviour.folded_default': { policy: 'on', layers: { type_default: { value: true } } } }, true],
  ['own false over inherited true', { 'behaviour.folded_default': { policy: 'on', layers: { type_default: { value: true }, own: { value: false } } } }, false],
]) test(`fold uses resolved ${name}`, async () => {
  const page = await openFoldPage(1440, { edit: fixture => {
    const panel = fixture.capsules['forms.full']
    delete panel.settings['behaviour.foldable']
    delete panel.settings['behaviour.folded_default']
    for (const [key, entry] of Object.entries(settings)) for (const [layer, fixed] of Object.entries(entry.layers))
      setFixed(panel, key, fixed.value, layer)
  } })
  try {
    await foldBody(page, !folded)
    const control = page.locator('[data-capsule-id="forms.full"] > .capsule-heading').getByRole('button', { name: 'Fold fixture', exact: true })
    expect(await control.count()).toBe(1)
    await control.click()
    await foldBody(page, folded)
  } finally { await page.close() }
})

test('the fold control uses the selected locales text table', async () => {
  const label = '⟦fr-FR fold control⟧'
  const page = await openFoldPage(1440, { locale: 'fr-FR', edit: fixture => {
    fixture.text['fr-FR'] = structuredClone(fixture.text['en-GB'])
    for (const [key, entry] of Object.entries(fixture.text['fr-FR'])) if (key.includes('fold')) entry.text = label
  } })
  try {
    const heading = page.locator('[data-capsule-id="forms.full"] > .capsule-heading')
    expect(await heading.isVisible()).toBe(true)
    await foldBody(page, true)
    const control = heading.getByRole('button', { name: label, exact: true })
    expect(await control.count()).toBe(1)
    await control.click()
    await foldBody(page, false)
    expect(await heading.getByRole('button', { name: 'Fold fixture', exact: true }).count()).toBe(0)
  } finally { await page.close() }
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
})

// A capsule in each form that clips or hides content, each with an error: the icon an icon name outside the set, the
// others a Design token the theme lacks; CAS's navigation closed to a rail and its status bar to a strip.
function broken() {
  const error = { 'design.parts': { head: { base: { background: { token: 'sunset' } } } } }
  const own = setFixed
  const json = formsImage(image, { 'forms.icon': { 'appearance.icon': 'star' }, 'forms.control': error, 'forms.line': error, 'forms.inline': error })
  for (const [id, values] of [['cas.navigation', { 'behaviour.show': 'slide', 'behaviour.closed': 'rail', ...error }], ['cas.bar.bottom', error]])
    for (const [key, value] of Object.entries(values)) own(json.capsules[id], key, value)
  return json
}

for (const [width, height] of [[1440, 900]]) test(`at ${width} px a capsule showing its error shows the whole alert, whatever its form`, async () => {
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
})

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
})

// Ticket 1158: a folded capsule in CAS itself, for the result. The right bar's edge zone opens it, and its dock, drawn
// in full there, folds to its heading.
test.skipIf(process.env.CAPSULEER_CAPTURE !== '1')('capture a folded capsule in CAS at desktop width', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  try {
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await page.locator('[data-zone-for="cas.bar.right"]').click()
    const control = page.locator('[data-capsule-id="cas.dock"] > .capsule-heading > .fold-toggle')
    await control.click()
    expect(await control.getAttribute('aria-expanded')).toBe('false')
    expect(await page.locator('[data-capsule-id="cas.dock"] [data-capsule-id]').count()).toBe(0)
    await page.screenshot({ path: 'screenshots/cas-fold-1440x900.png' })
  } finally { await page.close() }
})
